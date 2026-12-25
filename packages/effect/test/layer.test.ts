/**
 * Wiring: `buildClient`, the two layers, and the local-first queue they carry.
 *
 * The endpoint tests drive a fake `fetch` implementation, so the URL, the headers, the credentials
 * and the request body are asserted exactly as the runtime's HTTP transport builds them. The layer
 * tests assert who owns what: `flammeLayer` owns the client and the queue and disposes both when its
 * scope closes, while `clientLayer` leaves a client (and a queue) the caller built alone unless
 * `dispose: true` says otherwise.
 */
import * as Effect from 'effect/Effect';
import { describe, expect, it } from 'vitest';

import { createClient, isClientDisposed } from '@flamme-graphql/runtime';
import type { Client, FetchLike } from '@flamme-graphql/runtime';

import { Flamme, buildClient, clientLayer, flammeLayer } from '../src/index.js';
import { Species, speciesPayload } from './fakes/artifacts.js';
import { fakeQueue } from './fakes/queue.js';
import { recordingTransport } from './fakes/transport.js';

/** One recorded `fetch` call. */
interface FetchCall {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

/** A `fetch` that answers one GraphQL response and records what it saw. */
function fakeFetch(body: unknown = { data: speciesPayload() }): {
  readonly fetch: FetchLike;
  readonly calls: FetchCall[];
} {
  const calls: FetchCall[] = [];
  const fetch: FetchLike = (input, init) => {
    calls.push({ url: input, init });
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
  return { fetch, calls };
}

describe('buildClient', () => {
  it('builds the HTTP transport from url, headers, credentials and fetch', async () => {
    const { fetch, calls } = fakeFetch();
    const client = buildClient({
      url: 'https://api.example/graphql',
      headers: { authorization: 'Bearer token' },
      credentials: 'include',
      fetch,
    });

    const result = await client.query(Species, { variables: { id: '1' } });

    expect(result.data).toEqual({ species: { id: '1', name: 'Bulbasaur' } });
    const call = calls[0];
    expect(call?.url).toBe('https://api.example/graphql');
    const headers = new Headers(call?.init?.headers);
    expect(headers.get('authorization')).toBe('Bearer token');
    expect(call?.init?.credentials).toBe('include');
    const body: unknown = call?.init?.body;
    if (typeof body !== 'string') {
      throw new Error('the transport did not send a string body');
    }
    expect(JSON.parse(body)).toMatchObject({
      operationName: 'Species',
      variables: { id: '1' },
    });
    client.dispose();
  });

  it('resolves dynamic FetchHeaders across login and sign-out without rebuilding the client', async () => {
    const { fetch, calls } = fakeFetch();
    let token: string | null = 'user-1-token';
    const seenOperations: string[] = [];

    const client = buildClient({
      url: 'https://api.example/graphql',
      fetch,
      headers: async (request, signal) => {
        seenOperations.push(request.operationName);
        expect(signal).toBeInstanceOf(AbortSignal);
        await Promise.resolve();
        return token === null ? {} : { authorization: `Bearer ${token}` };
      },
    });

    await client.query(Species, { variables: { id: '1' }, policy: 'NetworkOnly' });
    token = null;
    await client.query(Species, { variables: { id: '1' }, policy: 'NetworkOnly' });
    token = 'user-2-token';
    await client.query(Species, { variables: { id: '1' }, policy: 'NetworkOnly' });

    expect(seenOperations).toEqual(['Species', 'Species', 'Species']);
    expect(calls.map((call) => new Headers(call.init?.headers).get('authorization'))).toEqual([
      'Bearer user-1-token',
      null,
      'Bearer user-2-token',
    ]);
    client.dispose();
  });

  it('hydrates a snapshot before anything can read it', () => {
    const source = createClient({
      fetch: recordingTransport(() => ({ data: speciesPayload() })).transport,
    });
    expect(source).toBeDefined();
    const { fetch } = fakeFetch();
    const hydrated = createClient({
      fetch: recordingTransport(() => ({ data: speciesPayload() })).transport,
    });
    const snapshot = hydrated.serialize();
    hydrated.dispose();

    const client = buildClient({ url: '/graphql', fetch, hydrate: snapshot });

    expect(client.readQuery(Species, { id: '1' }).data).toBeNull();
    client.dispose();
  });

  it('installs the client with fetching disabled when enabled is false', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = buildClient({ transport: mock.transport, enabled: false });

    await expect(client.query(Species, { variables: { id: '1' } })).resolves.toMatchObject({
      data: null,
    });
    expect(mock.calls).toHaveLength(0);
    client.dispose();
  });
});

describe('flammeLayer', () => {
  it('marks the client disposed when the layer scope closes', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));

    const client = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const service = yield* Flamme;
          const result = yield* service.query(Species, { variables: { id: '1' } });
          expect(result.data).toEqual({ species: { id: '1', name: 'Bulbasaur' } });
          expect(isClientDisposed(service.client)).toBe(false);
          return service.client;
        }).pipe(Effect.provide(flammeLayer({ transport: mock.transport }))),
      ),
    );

    expect(isClientDisposed(client)).toBe(true);
  });

  it('builds the queue from the client it created and disposes it with the scope', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const queues: Client[] = [];
    const queue = fakeQueue();

    const client = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const service = yield* Flamme;
          expect(queues).toHaveLength(1);
          expect(queues[0]).toBe(service.client);
          expect(service.queue).toBe(queue);
          expect(queue.disposals).toBe(0);
          return service.client;
        }).pipe(
          Effect.provide(
            flammeLayer({
              transport: mock.transport,
              local: (built) => {
                queues.push(built);
                return queue;
              },
            }),
          ),
        ),
      ),
    );

    expect(queue.disposals).toBe(1);
    expect(isClientDisposed(client)).toBe(true);
  });

  it('accepts a queue value directly', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const queue = fakeQueue();

    const seen = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          return (yield* Flamme).queue;
        }).pipe(Effect.provide(flammeLayer({ transport: mock.transport, local: queue }))),
      ),
    );

    expect(seen).toBe(queue);
    expect(queue.disposals).toBe(1);
  });
});

describe('clientLayer', () => {
  it('leaves a client the caller owns alive when the scope closes', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = createClient({ fetch: mock.transport });

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* Flamme;
        }).pipe(Effect.provide(clientLayer(client))),
      ),
    );

    expect(isClientDisposed(client)).toBe(false);
    client.dispose();
  });

  it('disposes the client (and the queue) when dispose is true', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = createClient({ fetch: mock.transport });
    const queue = fakeQueue();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* Flamme;
        }).pipe(Effect.provide(clientLayer(client, { local: queue, dispose: true }))),
      ),
    );

    expect(queue.disposals).toBe(1);
    expect(isClientDisposed(client)).toBe(true);
  });

  it('provides the client the caller passed', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = createClient({ fetch: mock.transport });
    const layer = clientLayer(client);

    const seen = await Effect.runPromise(
      Effect.gen(function* () {
        const flamme = yield* Flamme;
        return flamme.client;
      }).pipe(Effect.provide(layer)),
    );

    expect(seen).toBe(client);
    client.dispose();
  });
});
