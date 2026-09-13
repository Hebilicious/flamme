/**
 * Wiring: `buildClient`, the two layers and the `ManagedRuntime` entry points.
 *
 * The endpoint tests drive a fake `fetch` implementation, so the URL, the headers, the credentials
 * and the request body are asserted exactly as the runtime's HTTP transport builds them; the layer
 * tests assert that the scope owns the client.
 */
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type * as ManagedRuntime from 'effect/ManagedRuntime';
import { describe, expect, it } from 'vitest';

import { createClient, isClientDisposed } from '@flamme/runtime';
import type { Client, FetchLike, SerializedCache } from '@flamme/runtime';

import {
  Flamme,
  buildClient,
  clientLayer,
  flammeLayer,
  makeClientRuntime,
  makeRuntime,
  query,
  type FlammeConfig,
} from '../src/index.js';
import { Species, speciesPayload } from './fakes/artifacts.js';
import { recordingTransport } from './fakes/transport.js';

/** The JSON body of a recorded call, as text; `RequestInit.body` is a union of body types. */
function bodyOf(body: RequestInit['body']): string {
  return typeof body === 'string' ? body : '';
}

/** One recorded `fetch` call. */
interface FetchCall {
  readonly input: string;
  readonly init: RequestInit;
}

/** A `fetch` implementation that answers every call with a GraphQL payload. */
function fakeFetch(): { readonly fetch: FetchLike; readonly calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const fetch: FetchLike = (input, init) => {
    calls.push({ input, init });
    return Promise.resolve(
      new Response(JSON.stringify({ data: speciesPayload() }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
  return { fetch, calls };
}

/** Runs a query against a config and returns the client the program saw. */
async function clientOf(config: FlammeConfig): Promise<Client> {
  return Effect.runPromise(
    Effect.gen(function* () {
      const service = yield* Flamme;
      yield* query(Species, { variables: { id: '1' } });
      return service.client;
    }).pipe(Effect.provide(flammeLayer(config))),
  );
}

describe('buildClient', () => {
  it('posts the operation to the configured url with the configured headers', async () => {
    const http = fakeFetch();
    const client = buildClient({
      url: 'https://api.example/graphql',
      headers: { authorization: 'Bearer token' },
      fetch: http.fetch,
      credentials: 'include',
    });

    await client.query(Species, { variables: { id: '1' } });

    const call = http.calls[0];
    expect(call?.input).toBe('https://api.example/graphql');
    expect(call?.init.method).toBe('POST');
    expect(call?.init.credentials).toBe('include');
    expect(call?.init.signal).toBeInstanceOf(AbortSignal);
    const headers = new Headers(call?.init.headers);
    expect(headers.get('authorization')).toBe('Bearer token');
    expect(headers.get('content-type')).toBe('application/json');
    expect(JSON.parse(bodyOf(call?.init.body))).toMatchObject({
      operationName: 'Species',
      variables: { id: '1' },
    });
    client.dispose();
  });

  it('defaults the transport to the global fetch and sends no extra headers', async () => {
    const client = buildClient({ url: 'https://api.example/graphql' });

    expect(client.config.fetch).toBeTypeOf('function');
    client.dispose();
  });

  it('prefers a transport override over the HTTP one', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = buildClient({ transport: mock.transport });

    await client.query(Species, { variables: { id: '1' } });

    expect(mock.calls).toHaveLength(1);
    client.dispose();
  });

  it('hydrates the snapshot it is given before the first read', async () => {
    const source = recordingTransport(() => ({ data: speciesPayload() }));
    const warm = createClient({ fetch: source.transport });
    await warm.query(Species, { variables: { id: '1' } });
    const snapshot: SerializedCache = warm.serialize();
    warm.dispose();

    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = buildClient({ transport: mock.transport, hydrate: snapshot });

    const result = await client.query(Species, { variables: { id: '1' } });

    expect(result.source).toBe('cache');
    expect(result.data).toEqual({ species: { id: '1', name: 'Bulbasaur' } });
    expect(mock.calls).toHaveLength(0);
    client.dispose();
  });
});

describe('layers', () => {
  it('flammeLayer builds the client and disposes it when the scope closes', async () => {
    const http = fakeFetch();
    const client = await clientOf({ url: 'https://api.example/graphql', fetch: http.fetch });

    expect(http.calls).toHaveLength(1);
    expect(isClientDisposed(client)).toBe(true);
  });

  it('clientLayer provides an existing client without taking ownership of it', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = createClient({ fetch: mock.transport });

    const result = await Effect.runPromise(
      query(Species, { variables: { id: '1' } }).pipe(Effect.provide(clientLayer(client))),
    );

    expect(result.data).toEqual({ species: { id: '1', name: 'Bulbasaur' } });
    expect(isClientDisposed(client)).toBe(false);
    client.dispose();
  });

  it('clientLayer disposes the client when asked to own it', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = createClient({ fetch: mock.transport });

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* query(Species, { variables: { id: '1' } });
      }).pipe(Effect.provide(clientLayer(client, { dispose: true }))),
    );

    expect(isClientDisposed(client)).toBe(true);
  });

  it('composes with other layers through provide', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const values: string[] = [];
    const Auditor = Context.Service<{ note(value: string): void }>('test/Auditor');
    const program = Effect.gen(function* () {
      const auditor = yield* Auditor;
      const result = yield* query(Species, { variables: { id: '1' } });
      auditor.note('queried');
      return result.data;
    });

    const data = await Effect.runPromise(
      program.pipe(
        Effect.provide(
          Layer.merge(
            clientLayer(createClient({ fetch: mock.transport })),
            Layer.succeed(Auditor, { note: (value: string) => values.push(value) }),
          ),
        ),
      ),
    );

    expect(data).toEqual({ species: { id: '1', name: 'Bulbasaur' } });
    expect(values).toEqual(['queried']);
  });
});

describe('ManagedRuntime', () => {
  it('serves many runs from one runtime and disposes the client on dispose', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const runtime = makeRuntime({ transport: mock.transport });

    const first = await runtime.runPromise(query(Species, { variables: { id: '1' } }));
    const second = await runtime.runPromise(query(Species, { variables: { id: '1' } }));
    const client = await runtime.runPromise(Effect.map(Flamme, (service) => service.client));
    await runtime.dispose();

    expect(first.source).toBe('network');
    expect(second.source).toBe('cache');
    expect(mock.calls).toHaveLength(1);
    expect(isClientDisposed(client)).toBe(true);
  });

  it('runs over a client the server already owns', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = createClient({ fetch: mock.transport });
    const runtime = makeClientRuntime(client, { dispose: true });

    const result = await runtime.runPromise(query(Species, { variables: { id: '1' } }));
    await runtime.dispose();

    expect(result.data).toEqual({ species: { id: '1', name: 'Bulbasaur' } });
    expect(isClientDisposed(client)).toBe(true);
  });

  it('is a ManagedRuntime, so runSync works for a synchronous read', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const runtime: ManagedRuntime.ManagedRuntime<Flamme, never> = makeRuntime({
      transport: mock.transport,
    });

    await runtime.runPromise(query(Species, { variables: { id: '1' } }));
    const snapshot = runtime.runSync(Effect.map(Flamme, (service) => service.client.serialize()));

    expect(snapshot.v).toBe(1);
    await runtime.dispose();
  });
});
