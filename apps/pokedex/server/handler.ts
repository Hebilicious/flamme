/**
 * Connect-style HTTP middleware for the fixture API, ready to mount from a Vite
 * plugin's `configureServer` hook:
 *
 * ```ts
 * import { graphqlHandler } from './server/handler.js';
 *
 * export function pokedexApi() {
 *   return {
 *     name: 'pokedex-api',
 *     configureServer(server) {
 *       server.middlewares.use('/graphql', graphqlHandler);
 *     },
 *   };
 * }
 * ```
 *
 * One handler instance owns one schema instance, so favourites live for as long
 * as the dev server does. Reads `{ query, variables, operationName }` from a
 * POST body or from the query string, and always answers JSON: `{ data }` on
 * success, `{ errors }` for a malformed request or a bad document.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Buffer } from 'node:buffer';

import {
  execute,
  Kind,
  parse,
  validate,
  type DocumentNode,
  type ExecutionArgs,
  type GraphQLSchema,
  type OperationDefinitionNode,
} from 'graphql';

import { createContext, type PokedexContext } from './context.js';
import {
  hasIncrementalDirectives,
  planIncremental,
  streamPatches,
  trimStreamedLists,
  valueAtPath,
  wantsIncremental,
  type IncrementalPlan,
} from './incremental.js';
import { createSchema } from './schema.js';

export interface GraphQLHandlerOptions {
  /** Reuse an existing schema (and therefore its favourites). */
  schema?: GraphQLSchema;
  /** Context the schema's resolvers read; defaults to a fresh one. */
  context?: PokedexContext;
  /**
   * Milliseconds to wait before writing each `@defer` patch, so a browser (or a test driving a real
   * socket) can observe the initial payload before the deferred data. `0` writes them back to back.
   */
  deferDelayMs?: number;
  /**
   * Write one empty part immediately after the initial payload of an incremental response.
   *
   * The client's `parseMultipart` emits a part only when the *next* boundary arrives, so without
   * this the initial payload is not observable until the first patch exists — which is the opposite
   * of what `deferDelayMs` is for. The empty part's boundary is what lets the parser emit the
   * initial payload straight away; the parser fix that would remove the need for it is recorded in
   * `research/parity-router-report.md`. Off by default: it is a fixture accommodation, not
   * GraphQL-over-HTTP wire behaviour a real server should ship.
   */
  announceFirstPayload?: boolean;
}

export type GraphQLHandler = (
  request: IncomingMessage,
  response: ServerResponse,
) => Promise<void>;

interface GraphQLRequestPayload {
  query: unknown;
  variables: Record<string, unknown> | undefined;
  operationName: string | undefined;
}

type PayloadResult = { payload: GraphQLRequestPayload } | { error: string };

const GRAPHQL_ERROR_STATUS = 400;

/** Narrows an unknown JSON value to a plain object, without a type assertion. */
function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asVariables(value: unknown): Record<string, unknown> | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value === 'string') {
    const parsed: unknown = JSON.parse(value);
    if (!isJsonObject(parsed)) {
      throw new Error('"variables" must be a JSON object.');
    }
    return parsed;
  }
  if (!isJsonObject(value)) {
    throw new Error('"variables" must be a JSON object.');
  }
  return value;
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  await new Promise<void>((resolve, reject) => {
    request.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });
    request.on('end', resolve);
    request.on('error', reject);
  });
  return Buffer.concat(chunks).toString('utf8');
}

async function readPostPayload(request: IncomingMessage): Promise<PayloadResult> {
  let body: unknown;
  try {
    const text = await readBody(request);
    body = text.trim() === '' ? {} : JSON.parse(text);
  } catch {
    return { error: 'POST body contains invalid JSON.' };
  }
  if (!isJsonObject(body)) {
    return { error: 'POST body must be a JSON object.' };
  }

  try {
    return {
      payload: {
        query: body['query'],
        variables: asVariables(body['variables']),
        operationName: normalizeOperationName(body['operationName']),
      },
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Invalid request body.' };
  }
}

function normalizeOperationName(value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new Error('"operationName" must be a string.');
  }
  return value;
}

function readGetPayload(request: IncomingMessage): PayloadResult {
  const url = new URL(request.url ?? '/', 'http://localhost');
  try {
    return {
      payload: {
        query: url.searchParams.get('query') ?? undefined,
        variables: asVariables(url.searchParams.get('variables')),
        operationName: normalizeOperationName(url.searchParams.get('operationName')),
      },
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Invalid query string.' };
  }
}

function writeJson(response: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type',
  });
  response.end(text);
}

function writeErrors(response: ServerResponse, status: number, messages: string[]): void {
  writeJson(response, status, { errors: messages.map((message) => ({ message })) });
}

/** The multipart boundary the specification's own example uses. */
const BOUNDARY = '-';

/** Writes one `multipart/mixed` part: delimiter, headers, blank line, JSON body. */
function writePart(response: ServerResponse, body: unknown): void {
  response.write(
    `\r\n--${BOUNDARY}\r\ncontent-type: application/json; charset=utf-8\r\n\r\n${JSON.stringify(body)}\r\n`,
  );
}

/** Resolves after `ms`, or immediately when `ms` is 0. */
async function delay(ms: number): Promise<void> {
  if (ms <= 0) {
    return;
  }
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Answers one incremental request (§7.13): the initial payload, then one part per patch, then the
 * terminating boundary. The initial payload carries `hasNext: true` and every patch carries the
 * `hasNext` of the part that follows it, so the client always knows whether more is coming.
 */
async function writeIncremental(
  response: ServerResponse,
  plan: IncrementalPlan,
  args: {
    readonly schema: GraphQLSchema;
    readonly contextValue: unknown;
    readonly variableValues: Readonly<Record<string, unknown>> | undefined;
    readonly deferDelayMs: number;
    readonly announceFirstPayload: boolean;
  },
): Promise<void> {
  const initial = await execute({
    schema: args.schema,
    document: plan.initial,
    contextValue: args.contextValue,
    variableValues: args.variableValues,
  });
  const streamed = plan.streams.flatMap((target) => streamPatches(initial.data, target));
  const total = streamed.length + plan.defers.length;
  const trimmed = trimStreamedLists(initial.data, plan.streams);

  response.writeHead(200, {
    'content-type': `multipart/mixed; boundary="${BOUNDARY}"`,
    'cache-control': 'no-cache',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type',
  });

  writePart(response, {
    ...initial,
    ...(trimmed === undefined ? {} : { data: trimmed }),
    // A plan with no patch at all (a stream whose list was already complete) answers in one part.
    ...(total === 0 ? {} : { hasNext: true }),
  });

  if (total > 0 && args.announceFirstPayload) {
    // An empty part: its boundary is what lets a boundary-delimited client parser emit the initial
    // payload before the first patch's body exists (`GraphQLHandlerOptions.announceFirstPayload`).
    response.write(`\r\n--${BOUNDARY}\r\ncontent-type: application/json; charset=utf-8\r\n\r\n\r\n`);
  }

  let sent = 0;
  for (const patch of streamed) {
    sent += 1;
    writePart(response, { incremental: [patch], hasNext: sent < total });
  }
  for (const target of plan.defers) {
    // eslint-disable-next-line no-await-in-loop -- the patches are written in order, with a delay
    await delay(args.deferDelayMs);
    // eslint-disable-next-line no-await-in-loop -- one follow-up execution per deferred selection
    const value = await execute({
      schema: args.schema,
      document: target.query,
      contextValue: args.contextValue,
      variableValues: args.variableValues,
    });
    const atPath = valueAtPath(value.data, target.path);
    // A deferred selection under a list field applies to every element: one patch per element, with
    // the index in the path (the specification's "one label, several payloads" case). Everywhere
    // else the patch carries the object the deferred fields belong to.
    const entries = Array.isArray(atPath)
      ? atPath.map((element, index) => ({
          data: element,
          path: [...target.path, index],
          ...(target.label === undefined ? {} : { label: target.label }),
        }))
      : [
          {
            ...(atPath === undefined ? { data: value.data } : { data: atPath }),
            path: target.path,
            ...(target.label === undefined ? {} : { label: target.label }),
          },
        ];
    sent += 1;
    writePart(response, {
      incremental: entries,
      hasNext: sent < total,
      ...(value.errors === undefined ? {} : { errors: value.errors }),
    });
  }

  response.end(`\r\n--${BOUNDARY}--\r\n`);
}

export function createGraphqlHandler(options: GraphQLHandlerOptions = {}): GraphQLHandler {
  const deferDelayMs = options.deferDelayMs ?? 0;
  const context = options.context ?? createContext();
  const schema = options.schema ?? createSchema(context);
  // With an externally supplied schema, its own context stays authoritative
  // unless the caller also passes one explicitly; otherwise the context created
  // here *is* the schema's context, so it must be handed to every execution.
  const contextValue = options.schema === undefined ? context : options.context;

  return async function handle(request, response): Promise<void> {
    const method = (request.method ?? 'GET').toUpperCase();

    if (method === 'OPTIONS') {
      response.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': 'content-type',
      });
      response.end();
      return;
    }

    if (method !== 'GET' && method !== 'POST') {
      writeErrors(response, 405, [`Unsupported method ${method}.`]);
      return;
    }

    try {
      const result = method === 'POST' ? await readPostPayload(request) : readGetPayload(request);
      if ('error' in result) {
        writeErrors(response, GRAPHQL_ERROR_STATUS, [result.error]);
        return;
      }

      const { query, variables, operationName } = result.payload;
      if (typeof query !== 'string' || query.trim() === '') {
        writeErrors(response, GRAPHQL_ERROR_STATUS, ['Must provide a query string.']);
        return;
      }

      let document: DocumentNode;
      try {
        document = parse(query);
      } catch (error) {
        writeErrors(response, GRAPHQL_ERROR_STATUS, [
          error instanceof Error ? error.message : 'Unable to parse the query.',
        ]);
        return;
      }

      const validationErrors = validate(schema, document);
      if (validationErrors.length > 0) {
        writeJson(response, GRAPHQL_ERROR_STATUS, { errors: validationErrors });
        return;
      }

      // §7.13: only a request that advertised 20220824 incremental delivery *and* a document that
      // uses the directives switches the response to multipart/mixed. Everything else, including a
      // `@defer` document from a client that did not ask, keeps the single JSON part byte for byte.
      if (wantsIncremental(request.headers['accept']) && hasIncrementalDirectives(document)) {
        const operation = operationOf(document, operationName);
        const plan =
          operation === undefined
            ? null
            : planIncremental(operation, document, variables ?? {});
        if (plan !== null) {
          await writeIncremental(response, plan, {
            schema,
            contextValue,
            variableValues: variables,
            deferDelayMs,
            announceFirstPayload: options.announceFirstPayload === true,
          });
          return;
        }
      }

      const executionArgs: ExecutionArgs = {
        schema,
        document,
        contextValue,
        variableValues: variables,
        operationName,
      };

      writeJson(response, 200, await execute(executionArgs));
    } catch (error) {
      writeErrors(response, 500, [
        error instanceof Error ? error.message : 'Unexpected server error.',
      ]);
    }
  };
}

/** The operation a request names, or the document's only one. */
function operationOf(
  document: DocumentNode,
  operationName: string | undefined,
): OperationDefinitionNode | undefined {
  const operations = document.definitions.filter(
    (definition): definition is OperationDefinitionNode =>
      definition.kind === Kind.OPERATION_DEFINITION,
  );
  if (operationName === undefined) {
    return operations[0];
  }
  return operations.find((operation) => operation.name?.value === operationName);
}

let sharedHandler: GraphQLHandler | undefined;

/**
 * Module-level handler bound to one lazily created schema, for the common case
 * of a dev server that mounts `/graphql` once.
 */
export function graphqlHandler(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  sharedHandler ??= createGraphqlHandler();
  return sharedHandler(request, response);
}
