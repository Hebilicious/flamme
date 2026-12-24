/**
 * Unit tests for the app's own modules: the transport, the client factory, the serialized-cache
 * hydration path and the router's id resolution.
 */
import { createServer, type Server } from 'node:http';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { GraphQLHttpError, HttpError } from '@flamme-graphql/runtime';
import { Info } from '$flamme';

import { ENDPOINT, createAppClient, createTransport, transport } from '../src/client.js';
import { DEFAULT_SPECIES_ID } from '../src/species-id.js';
import { createGraphqlHandler } from '../server/handler.js';
import { mountApp, waitFor } from './helpers/app.js';
import { createMockTransport, FIXTURE_SPECIES } from './helpers/mock-transport.js';

/** A real fixture endpoint, for the transport's success and HTTP-error paths. */
let server: Server;
let endpoint: string;

beforeAll(async () => {
  const handler = createGraphqlHandler();
  server = createServer((request, response) => {
    void handler(request, response);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('the fixture server did not report a port');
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

describe('createTransport', () => {
  it('posts the operation and returns the fixture payload', async () => {
    const post = createTransport(endpoint);
    const response = await post(
      {
        query: Info.raw,
        operationName: 'Info',
        hash: Info.hash,
        variables: { id: 1 },
        artifact: Info,
      },
      new AbortController().signal,
    );
    expect(response.errors).toBeUndefined();
    expect(response.data).not.toBeNull();
  });

  it('raises a GraphQLHttpError when the endpoint answers a body that is not a JSON object', async () => {
    const odd = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('null');
    });
    await new Promise<void>((resolve) => {
      odd.listen(0, '127.0.0.1', resolve);
    });
    const address = odd.address();
    if (address === null || typeof address === 'string') {
      throw new Error('the odd server did not report a port');
    }
    try {
      const post = createTransport(`http://127.0.0.1:${address.port}/graphql`);
      const failing = post(
        {
          query: Info.raw,
          operationName: 'Info',
          hash: Info.hash,
          variables: { id: 1 },
          artifact: Info,
        },
        new AbortController().signal,
      );
      await expect(failing).rejects.toBeInstanceOf(GraphQLHttpError);
      await expect(failing).rejects.toThrow(/not an object/);
    } finally {
      await new Promise<void>((resolve, reject) => {
        odd.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
    }
  });

  it('raises an HttpError for a non-2xx answer', async () => {
    const post = createTransport(endpoint);
    const failing = post(
      {
        query: 'query Nope { nope }',
        operationName: 'Nope',
        hash: 'x',
        variables: {},
        artifact: Info,
      },
      new AbortController().signal,
    );
    await expect(failing).rejects.toBeInstanceOf(HttpError);
    await expect(failing).rejects.toMatchObject({ status: 400 });
  });

  it('defaults to the app endpoint', () => {
    expect(ENDPOINT).toBe('/graphql');
    expect(typeof transport).toBe('function');
  });
});

describe('createAppClient', () => {
  it('hydrates a serialized cache and serves the read from it', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const mounted = await mountApp({ transport: mock.transport, path: '/' });
    await waitFor(
      () => mounted.wrapper.find('[data-testid="dex-number"]').text() === '1',
      mounted.client,
      'dex 1',
    );
    const payload = mounted.client.serialize();
    mounted.dispose();

    const hydrated = createAppClient({ fetch: mock.transport, hydrate: payload });
    expect(hydrated.client.readQuery(Info, { id: 1 }).data).not.toBeNull();
    hydrated.dispose();
  });

  it('builds a client that can be disposed twice', () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const app = createAppClient({ fetch: mock.transport });
    app.dispose();
    app.dispose();
    expect(app.client).toBeDefined();
  });
});

describe('the router resolves the optional id', () => {
  it('redirects / to the default id, which renders dex 1', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const app = await mountApp({ transport: mock.transport, path: '/' });
    await waitFor(
      () => app.wrapper.find('[data-testid="dex-number"]').text() === String(DEFAULT_SPECIES_ID),
      app.client,
      'dex 1',
    );
    expect(app.router.currentRoute.value.path).toBe('/1');
    app.dispose();
  });

  it('falls back to dex 1 for a non-numeric segment', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const app = await mountApp({ transport: mock.transport, path: '/bulbasaur' });
    await waitFor(
      () => app.wrapper.find('[data-testid="dex-number"]').text() === String(DEFAULT_SPECIES_ID),
      app.client,
      'dex 1',
    );
    expect(app.wrapper.text()).toContain('Bulbasaur');
    app.dispose();
  });

  it('passes an out-of-range id through so the error view renders', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const app = await mountApp({ transport: mock.transport, path: '/0' });
    await waitFor(
      () => app.wrapper.find('[data-testid="error-panel"]').exists(),
      app.client,
      'the error panel',
    );
    expect(app.wrapper.text()).toContain('No Pokémon found with id 0');
    app.dispose();
  });
});
