/**
 * TDD spec for the connect-style HTTP handler that serves the fixture API
 * (the same middleware a Vite plugin mounts from `configureServer`), including
 * its request-error paths.
 */
import { createServer, type Server } from 'node:http';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createContext } from '../context.js';
import { createGraphqlHandler, graphqlHandler, type GraphQLHandler } from '../handler.js';
import { createSchema } from '../schema.js';

interface HttpResponse {
  status: number;
  body: Record<string, unknown>;
}

let server: Server;
let endpoint: string;

const handler = createGraphqlHandler();

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  if (response.status === 204) {
    return {};
  }
  const body: unknown = await response.json();
  if (!isJsonObject(body)) {
    throw new Error('Expected the handler to answer with a JSON object');
  }
  return body;
}

function errorMessages(body: Record<string, unknown>): string[] {
  const errors: unknown = body['errors'];
  if (!isUnknownArray(errors)) {
    return [];
  }
  const messages: string[] = [];
  for (const entry of errors) {
    const message = isJsonObject(entry) ? entry['message'] : undefined;
    if (typeof message === 'string') {
      messages.push(message);
    }
  }
  return messages;
}

async function post(
  body: unknown,
  headers: Record<string, string> = { 'content-type': 'application/json' },
  target: string = endpoint,
): Promise<HttpResponse> {
  const response = await fetch(target, {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: response.status, body: await readJson(response) };
}

async function get(query: string, target: string = endpoint): Promise<HttpResponse> {
  const response = await fetch(`${target}?query=${encodeURIComponent(query)}`);
  return { status: response.status, body: await readJson(response) };
}

/** Runs `handler` behind a throwaway HTTP server. */
async function withServer<TResult>(
  target: GraphQLHandler,
  run: (base: string) => Promise<TResult>,
): Promise<TResult> {
  const instance = createServer((request, response) => {
    void target(request, response);
  });
  await new Promise<void>((resolve) => {
    instance.listen(0, '127.0.0.1', resolve);
  });
  const address = instance.address();
  if (address === null || typeof address === 'string') {
    throw new Error('Expected the test server to listen on a TCP port');
  }
  try {
    return await run(`http://127.0.0.1:${address.port}/graphql`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      instance.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }
}

beforeAll(async () => {
  server = createServer((request, response) => {
    void handler(request, response);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('Expected the test server to listen on a TCP port');
  }
  endpoint = `http://127.0.0.1:${address.port}/graphql`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
});

describe('graphql handler', () => {
  it('answers a POST with { data }', async () => {
    const result = await post({ query: 'query { species(id: 1) { id name } }' });
    expect(result.status).toBe(200);
    expect(result.body['errors']).toBeUndefined();
    expect(result.body['data']).toEqual({ species: { id: 1, name: 'Bulbasaur' } });
  });

  it('binds POST variables', async () => {
    const result = await post({
      query: 'query ($id: Int!) { species(id: $id) { id name } }',
      variables: { id: 25 },
    });
    expect(result.status).toBe(200);
    expect(result.body['data']).toEqual({ species: { id: 25, name: 'Pikachu' } });
  });

  it('binds POST variables sent as a JSON string', async () => {
    const result = await post({
      query: 'query ($id: Int!) { species(id: $id) { id name } }',
      variables: '{"id":7}',
    });
    expect(result.status).toBe(200);
    expect(result.body['data']).toEqual({ species: { id: 7, name: 'Squirtle' } });
  });

  it('selects the operation named by operationName', async () => {
    const result = await post({
      query: 'query First { species(id: 1) { name } } query Second { species(id: 2) { name } }',
      operationName: 'Second',
    });
    expect(result.status).toBe(200);
    expect(result.body['data']).toEqual({ species: { name: 'Ivysaur' } });
  });

  it('answers a GET with { data }', async () => {
    const result = await get('query { species(id: 7) { id name } }');
    expect(result.status).toBe(200);
    expect(result.body['data']).toEqual({ species: { id: 7, name: 'Squirtle' } });
  });

  it('binds GET variables sent as a JSON string', async () => {
    const response = await fetch(
      `${endpoint}?query=${encodeURIComponent('query ($id: Int!) { species(id: $id) { id } }')}&variables=${encodeURIComponent('{"id":1}')}`,
    );
    expect(response.status).toBe(200);
    expect(await readJson(response)).toEqual({ data: { species: { id: 1 } } });
  });

  it('answers a POST with a bad query with { errors }', async () => {
    const result = await post({ query: '{ nope }' });
    expect(result.status).toBe(400);
    expect(result.body['data']).toBeUndefined();
    expect(errorMessages(result.body)[0]).toContain('Cannot query field "nope"');
  });

  it('answers a GET with a bad query with { errors }', async () => {
    const result = await get('{ nope }');
    expect(result.status).toBe(400);
    expect(errorMessages(result.body)[0]).toContain('Cannot query field "nope"');
  });

  it('answers an unparseable query with { errors }', async () => {
    const result = await post({ query: 'query { species(id: 1) {' });
    expect(result.status).toBe(400);
    expect(errorMessages(result.body)[0]).toBeTruthy();
  });

  it('answers a malformed POST body with { errors }', async () => {
    const result = await post('{ not json');
    expect(result.status).toBe(400);
    expect(errorMessages(result.body)[0]).toBe('POST body contains invalid JSON.');
  });

  it('answers a non-object POST body with { errors }', async () => {
    const result = await post([{ query: '{ species(id: 1) { id } }' }]);
    expect(result.status).toBe(400);
    expect(errorMessages(result.body)[0]).toBe('POST body must be a JSON object.');
  });

  it('answers an empty POST body with { errors }', async () => {
    const result = await post('');
    expect(result.status).toBe(400);
    expect(errorMessages(result.body)[0]).toBe('Must provide a query string.');
  });

  it('answers a POST without a query with { errors }', async () => {
    const result = await post({ variables: { id: 1 } });
    expect(result.status).toBe(400);
    expect(errorMessages(result.body)[0]).toBe('Must provide a query string.');
  });

  it('rejects non-object variables', async () => {
    const result = await post({ query: '{ species(id: 1) { id } }', variables: [1, 2] });
    expect(result.status).toBe(400);
    expect(errorMessages(result.body)[0]).toBe('"variables" must be a JSON object.');
  });

  it('rejects non-object variables sent as a string', async () => {
    const response = await fetch(
      `${endpoint}?query=${encodeURIComponent('{ species(id: 1) { id } }')}&variables=${encodeURIComponent('[1]')}`,
    );
    expect(response.status).toBe(400);
    expect(errorMessages(await readJson(response))[0]).toBe('"variables" must be a JSON object.');
  });

  it('rejects malformed GET variables JSON', async () => {
    const response = await fetch(
      `${endpoint}?query=${encodeURIComponent('{ species(id: 1) { id } }')}&variables=${encodeURIComponent('{oops')}`,
    );
    expect(response.status).toBe(400);
    expect(errorMessages(await readJson(response))[0]).toBeTruthy();
  });

  it('rejects a non-string operationName', async () => {
    const named = await fetch(
      `${endpoint}?query=${encodeURIComponent('{ species(id: 1) { id } }')}&operationName=${encodeURIComponent('42')}`,
    );
    expect(named.status).toBe(200);

    const posted = await post({ query: '{ species(id: 1) { id } }', operationName: 42 });
    expect(posted.status).toBe(400);
    expect(errorMessages(posted.body)[0]).toBe('"operationName" must be a string.');
  });

  it('answers an OPTIONS preflight', async () => {
    const response = await fetch(endpoint, { method: 'OPTIONS' });
    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-methods')).toBe('GET, POST, OPTIONS');
  });

  it('rejects an unsupported method', async () => {
    const response = await fetch(endpoint, { method: 'PUT' });
    expect(response.status).toBe(405);
    expect(errorMessages(await readJson(response))[0]).toBe('Unsupported method PUT.');
  });

  it('keeps favourites in memory for the lifetime of the handler', async () => {
    const mutation = await post({
      query: 'mutation ($id: Int!) { toggleFavorite(id: $id) { species { id favorite } } }',
      variables: { id: 151 },
    });
    expect(mutation.body['data']).toEqual({
      toggleFavorite: { species: { id: 151, favorite: true } },
    });

    const favorites = await post({ query: 'query { favorites { id name } }' });
    expect(favorites.body['data']).toEqual({ favorites: [{ id: 151, name: 'Mew' }] });

    // Put the shared state back so other tests are order-independent.
    await post({
      query: 'mutation ($id: Int!) { toggleFavorite(id: $id) { species { id } } }',
      variables: { id: 151 },
    });
  });

  it('reuses an externally supplied schema and its context', async () => {
    const context = createContext();
    const schema = createSchema(context);
    const external = createGraphqlHandler({ schema });

    await withServer(external, async (base) => {
      await post(
        { query: 'mutation { toggleFavorite(id: 4) { species { id favorite } } }' },
        undefined,
        base,
      );
      const favorites = await post({ query: 'query { favorites { id } }' }, undefined, base);
      expect(favorites.body['data']).toEqual({ favorites: [{ id: 4 }] });
    });
  });

  it('accepts an explicit context alongside a schema', async () => {
    const context = createContext();
    const withContext = createGraphqlHandler({ schema: createSchema(context), context });

    await withServer(withContext, async (base) => {
      const result = await post({ query: 'query { species(id: 1) { id } }' }, undefined, base);
      expect(result.status).toBe(200);
      expect(result.body['data']).toEqual({ species: { id: 1 } });
    });
  });

  it('exposes a ready-made singleton handler', async () => {
    const result = await withServer(graphqlHandler, (base) =>
      post({ query: 'query { species(id: 1) { name } }' }, undefined, base),
    );
    expect(result.body['data']).toEqual({ species: { name: 'Bulbasaur' } });
  });
});
