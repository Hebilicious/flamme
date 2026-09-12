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
  parse,
  validate,
  type DocumentNode,
  type ExecutionArgs,
  type GraphQLSchema,
} from 'graphql';

import { createContext, type PokedexContext } from './context.js';
import { createSchema } from './schema.js';

export interface GraphQLHandlerOptions {
  /** Reuse an existing schema (and therefore its favourites). */
  schema?: GraphQLSchema;
  /** Context the schema's resolvers read; defaults to a fresh one. */
  context?: PokedexContext;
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

export function createGraphqlHandler(options: GraphQLHandlerOptions = {}): GraphQLHandler {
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
