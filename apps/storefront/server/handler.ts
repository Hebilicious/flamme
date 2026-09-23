/**
 * The connect-style middleware both storefront endpoints are served by.
 *
 * Each endpoint is one in-memory `graphql-js` schema (`server/shop.ts`, `server/cms.ts`). The handler
 * reads `{ query, variables, operationName }` from a POST body and always answers JSON: `{ data,
 * errors }` for a document, `{ errors }` with a 400 for a body that is not a GraphQL request at all.
 *
 * The resolvers live in the schema's `rootValue`: a root field whose value is a function is called
 * with the field's arguments (graphql-js's default field resolver), which is all a five-field
 * in-memory API needs.
 */
import { Buffer } from 'node:buffer';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { graphql, type GraphQLSchema } from 'graphql';

/** The middleware shape `vite.config.ts` mounts. */
export type GraphqlHandler = (request: IncomingMessage, response: ServerResponse) => Promise<void>;

/** The payload a client POSTs, once it has been validated. */
interface GraphqlPayload {
  readonly query: string;
  readonly variables: Record<string, unknown> | undefined;
  readonly operationName: string | undefined;
}

/** A request that is not a GraphQL request answers 400; a document that fails still answers 200. */
const BAD_REQUEST = 400;

/** Narrows an unknown JSON value to a plain object, without a type assertion. */
function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The whole request body, decoded as UTF-8. */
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

/** The parsed payload, or the one message that says why the body is not one. */
async function readPayload(request: IncomingMessage): Promise<GraphqlPayload | string> {
  let body: unknown;
  try {
    const text = await readBody(request);
    body = text.trim() === '' ? {} : JSON.parse(text);
  } catch {
    return 'The request body is not valid JSON.';
  }
  if (!isJsonObject(body)) {
    return 'The request body must be a JSON object: { query, variables, operationName }.';
  }
  const query = body['query'];
  if (typeof query !== 'string' || query.trim() === '') {
    return 'The request needs a "query" string.';
  }
  const variables = body['variables'];
  if (variables !== undefined && variables !== null && !isJsonObject(variables)) {
    return '"variables" must be a JSON object.';
  }
  const operationName = body['operationName'];
  if (operationName !== undefined && operationName !== null && typeof operationName !== 'string') {
    return '"operationName" must be a string.';
  }
  return {
    query,
    variables: isJsonObject(variables) ? variables : undefined,
    operationName: typeof operationName === 'string' ? operationName : undefined,
  };
}

/** Writes one JSON answer and ends the response. */
function writeJson(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status;
  response.setHeader('content-type', 'application/json; charset=utf-8');
  // A fixture endpoint is not cacheable: two requests must be able to answer differently.
  response.setHeader('cache-control', 'no-store');
  response.end(JSON.stringify(body));
}

/** One endpoint: a schema, its root resolvers, and the HTTP surface in front of them. */
export function createGraphqlHandler(schema: GraphQLSchema, rootValue?: unknown): GraphqlHandler {
  return async (request, response) => {
    const payload = await readPayload(request);
    if (typeof payload === 'string') {
      writeJson(response, BAD_REQUEST, { errors: [{ message: payload }] });
      return;
    }
    // `graphql()` owns parsing, validation and execution, and reports a bad document in `errors`
    // rather than by rejecting, so one call is the whole answer.
    const result = await graphql({
      schema,
      source: payload.query,
      ...(rootValue === undefined ? {} : { rootValue }),
      ...(payload.variables === undefined ? {} : { variableValues: payload.variables }),
      ...(payload.operationName === undefined ? {} : { operationName: payload.operationName }),
    });
    writeJson(response, 200, result);
  };
}
