/**
 * Web Fetch GraphQL handler for the Pokédex fixture API, suitable for Cloudflare Workers.
 *
 * Mirrors `server/handler.ts`: supports `GET`, `POST`, `OPTIONS`, schema validation, idempotent
 * offline-outbox mutation receipts (`@flamme-graphql/local/server`), and `multipart/mixed`
 * incremental delivery for `@defer` and `@stream`.
 */
import {
  execute,
  Kind,
  OperationTypeNode,
  parse,
  validate,
  type DocumentNode,
  type ExecutionArgs,
  type GraphQLSchema,
  type OperationDefinitionNode,
} from 'graphql';

import {
  createMemoryReceiptStore,
  fingerprintOf,
  readIdempotency,
  refusalOf,
  runIdempotent,
  type ReceiptStore,
} from '@flamme-graphql/local/server';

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
import { createSchemaFromTypeDefs } from './schema-builder.js';

/** Options for {@link createFetchGraphqlHandler}. */
export interface FetchGraphQLHandlerOptions {
  /** Bundled GraphQL SDL string. Ignored when `schema` is provided directly. */
  readonly typeDefs?: string;
  readonly schema?: GraphQLSchema;
  readonly context?: PokedexContext;
  readonly deferDelayMs?: number;
  readonly receipts?: ReceiptStore<unknown>;
  readonly scope?: (request: Request) => string;
}

interface GraphQLRequestPayload {
  query: unknown;
  variables: Record<string, unknown> | undefined;
  operationName: string | undefined;
  extensions: unknown;
}

type PayloadResult = { payload: GraphQLRequestPayload } | { error: string };

const GRAPHQL_ERROR_STATUS = 400;
const FIXTURE_USER_ID = 'fixture-user';
const BOUNDARY = '-';
const ENCODER = new TextEncoder();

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

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function errorResponse(status: number, messages: readonly string[]): Response {
  return jsonResponse(status, { errors: messages.map((message) => ({ message })) });
}

async function readPostPayload(request: Request): Promise<PayloadResult> {
  let body: unknown;
  try {
    const text = await request.text();
    body = text.trim() === '' ? {} : JSON.parse(text);
  } catch {
    return { error: 'Request body must be valid JSON.' };
  }
  if (!isJsonObject(body)) {
    return { error: 'Request body must be a JSON object.' };
  }
  try {
    return {
      payload: {
        query: body['query'],
        variables: asVariables(body['variables']),
        operationName:
          typeof body['operationName'] === 'string' ? body['operationName'] : undefined,
        extensions: body['extensions'],
      },
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Invalid "variables" field.' };
  }
}

function readGetPayload(request: Request): PayloadResult {
  const url = new URL(request.url);
  const rawVariables = url.searchParams.get('variables');
  const rawExtensions = url.searchParams.get('extensions');
  try {
    return {
      payload: {
        query: url.searchParams.get('query'),
        variables: asVariables(rawVariables),
        operationName: url.searchParams.get('operationName') ?? undefined,
        extensions: rawExtensions === null ? undefined : JSON.parse(rawExtensions),
      },
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Invalid query parameters.' };
  }
}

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

function delay(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function encodePart(body: unknown): Uint8Array {
  return ENCODER.encode(
    `\r\n--${BOUNDARY}\r\nContent-Type: application/json; charset=utf-8\r\n\r\n${JSON.stringify(body)}`,
  );
}

function incrementalResponse(
  plan: IncrementalPlan,
  args: {
    schema: GraphQLSchema;
    contextValue: unknown;
    variableValues: Record<string, unknown> | undefined;
    deferDelayMs: number;
  },
): Response {
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        const initial = await execute({
          schema: args.schema,
          document: plan.initial,
          contextValue: args.contextValue,
          variableValues: args.variableValues,
        });
        const streamed = plan.streams.flatMap((target) => streamPatches(initial.data, target));
        const trimmedData = trimStreamedLists(initial.data, plan.streams);
        const total = streamed.length + plan.defers.length;

        controller.enqueue(
          encodePart({
            ...(trimmedData === undefined ? {} : { data: trimmedData }),
            ...(initial.errors === undefined ? {} : { errors: initial.errors }),
            hasNext: total > 0,
          }),
        );

        let sent = 0;
        for (const patch of streamed) {
          sent += 1;
          controller.enqueue(encodePart({ incremental: [patch], hasNext: sent < total }));
        }
        for (const target of plan.defers) {
          // oxlint-disable-next-line eslint/no-await-in-loop -- patches stream in sequence with a visible delay
          await delay(args.deferDelayMs);
          // oxlint-disable-next-line eslint/no-await-in-loop -- one follow-up execution per deferred selection
          const value = await execute({
            schema: args.schema,
            document: target.query,
            contextValue: args.contextValue,
            variableValues: args.variableValues,
          });
          const atPath = valueAtPath(value.data, target.path);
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
          controller.enqueue(
            encodePart({
              incremental: entries,
              hasNext: sent < total,
              ...(value.errors === undefined ? {} : { errors: value.errors }),
            }),
          );
        }

        controller.enqueue(ENCODER.encode(`\r\n--${BOUNDARY}--\r\n`));
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'content-type': `multipart/mixed; boundary="${BOUNDARY}"`,
      'cache-control': 'no-store',
    },
  });
}

/** Creates a Web Fetch GraphQL handler for Cloudflare Workers and edge runtimes. */
export function createFetchGraphqlHandler(
  options: FetchGraphQLHandlerOptions,
): (request: Request) => Promise<Response> {
  const deferDelayMs = options.deferDelayMs ?? 300;
  const context = options.context ?? createContext();
  const schema = options.schema ?? createSchemaFromTypeDefs(options.typeDefs ?? '', context);
  const contextValue = options.schema === undefined ? context : options.context;
  const receipts = options.receipts ?? createMemoryReceiptStore<unknown>();
  const scopeOf = options.scope ?? ((): string => FIXTURE_USER_ID);

  return async function handle(request: Request): Promise<Response> {
    const method = request.method.toUpperCase();

    if (method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-allow-headers': 'content-type',
        },
      });
    }

    if (method !== 'GET' && method !== 'POST') {
      return errorResponse(405, [`Unsupported method ${method}.`]);
    }

    try {
      const result = method === 'POST' ? await readPostPayload(request) : readGetPayload(request);
      if ('error' in result) {
        return errorResponse(GRAPHQL_ERROR_STATUS, [result.error]);
      }

      const { query, variables, operationName, extensions } = result.payload;
      if (typeof query !== 'string' || query.trim() === '') {
        return errorResponse(GRAPHQL_ERROR_STATUS, ['Must provide a query string.']);
      }

      let document: DocumentNode;
      try {
        document = parse(query);
      } catch (error) {
        return errorResponse(GRAPHQL_ERROR_STATUS, [
          error instanceof Error ? error.message : 'Unable to parse the query.',
        ]);
      }

      const validationErrors = validate(schema, document);
      if (validationErrors.length > 0) {
        return jsonResponse(GRAPHQL_ERROR_STATUS, { errors: validationErrors });
      }

      const idempotency =
        operationOf(document, operationName)?.operation === OperationTypeNode.MUTATION
          ? readIdempotency(extensions)
          : null;

      if (
        idempotency === null &&
        wantsIncremental(request.headers.get('accept') ?? undefined) &&
        hasIncrementalDirectives(document)
      ) {
        const operation = operationOf(document, operationName);
        const plan =
          operation === undefined ? null : planIncremental(operation, document, variables ?? {});
        if (plan !== null) {
          return incrementalResponse(plan, {
            schema,
            contextValue,
            variableValues: variables,
            deferDelayMs,
          });
        }
      }

      const executionArgs: ExecutionArgs = {
        schema,
        document,
        contextValue,
        variableValues: variables,
        operationName,
      };

      if (idempotency !== null) {
        const outcome = await runIdempotent({
          store: receipts,
          context: contextValue,
          scope: scopeOf(request),
          request: idempotency,
          fingerprint: fingerprintOf(query, operationName, variables),
          execute: async (transactionContext) =>
            execute({ ...executionArgs, contextValue: transactionContext }),
        });
        if (outcome.kind === 'executed' || outcome.kind === 'replayed') {
          return jsonResponse(200, outcome.result);
        }
        const refusal = refusalOf(outcome.kind);
        return jsonResponse(refusal.status, {
          errors: [{ message: refusal.message, extensions: { code: refusal.code } }],
        });
      }

      return jsonResponse(200, await execute(executionArgs));
    } catch (error) {
      return errorResponse(500, [
        error instanceof Error ? error.message : 'Unexpected server error.',
      ]);
    }
  };
}
