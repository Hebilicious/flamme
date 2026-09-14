/**
 * `query`, `prefetch` and the `Flamme` service: the success path, the typed failures, retry through
 * a `Schedule`, and the layer a program is provided with. Every test runs the effect with
 * `Effect.runPromise`, which is how an Effect user consumes it.
 */
import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import { describe, expect, it } from 'vitest';

import { GraphQLHttpError, HttpError, createClient } from '@flamme/runtime';

import {
  Flamme,
  clientLayer,
  flammeLayer,
  makeClientRuntime,
  makeFlammeService,
  makeRuntime,
  prefetch,
  query,
  type FlammeService,
} from '../src/index.js';
import { Species, speciesPayload } from './fakes/artifacts.js';
import { recordingTransport } from './fakes/transport.js';

/** A client over a mock transport, plus the mock itself. */
function clientOver(answer: Parameters<typeof recordingTransport>[0]) {
  const mock = recordingTransport(answer);
  const client = createClient({ fetch: mock.transport });
  return { client, mock, layer: clientLayer(client) };
}

describe('query', () => {
  it('resolves with the runtime QueryResult, exactly as the Vue layer sees it', async () => {
    const { client, layer, mock } = clientOver(() => ({ data: speciesPayload() }));
    const program = query(Species, { variables: { id: '1' } });

    const result = await Effect.runPromise(program.pipe(Effect.provide(layer)));

    expect(result.data).toEqual({ species: { id: '1', name: 'Bulbasaur' } });
    expect(result.source).toBe('network');
    expect(result.fetching).toBe(false);
    expect(result.partial).toBe(false);
    expect(result.errors).toBeNull();
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]?.request.operationName).toBe('Species');
    expect(mock.calls[0]?.request.variables).toEqual({ id: '1' });
    client.dispose();
  });

  it('defaults the variables to an empty record', async () => {
    const { client, layer, mock } = clientOver(() => ({ data: speciesPayload() }));

    await Effect.runPromise(query(Species).pipe(Effect.provide(layer)));

    expect(mock.calls[0]?.request.variables).toEqual({});
    client.dispose();
  });

  it('memoizes a cache-hit query instead of sending a second request', async () => {
    const { client, layer, mock } = clientOver(() => ({ data: speciesPayload() }));
    const program = Effect.gen(function* () {
      yield* query(Species, { variables: { id: '1' } });
      return yield* query(Species, { variables: { id: '1' } });
    });

    const result = await Effect.runPromise(program.pipe(Effect.provide(layer)));

    expect(mock.calls).toHaveLength(1);
    expect(result.source).toBe('cache');
    client.dispose();
  });

  it('fails a CacheOnly read that has no data with FlammeCacheMissError', async () => {
    const { client, layer } = clientOver(() => ({ data: speciesPayload() }));
    const program = query(Species, { variables: { id: '1' }, policy: 'CacheOnly' }).pipe(
      Effect.provide(layer),
      Effect.catchTag('FlammeCacheMissError', (error) =>
        Effect.succeed([error.artifact, error.variables] as const),
      ),
    );

    await expect(Effect.runPromise(program)).resolves.toEqual(['Species', { id: '1' }]);
    client.dispose();
  });

  it('maps a transport rejection to FlammeTransportError', async () => {
    const { client, layer } = clientOver(() => Promise.reject(new Error('socket closed')));
    const program = query(Species, { variables: { id: '1' } }).pipe(
      Effect.provide(layer),
      Effect.catchTag('FlammeTransportError', () => Effect.succeed('FlammeTransportError')),
    );

    await expect(Effect.runPromise(program)).resolves.toBe('FlammeTransportError');
    client.dispose();
  });

  it('maps a non-2xx response to FlammeHttpError, and catchTag narrows it', async () => {
    const { client, layer } = clientOver(() => {
      throw new HttpError('The endpoint answered 500.', 500, 'boom');
    });
    const program = query(Species, { variables: { id: '1' } }).pipe(
      Effect.provide(layer),
      Effect.catchTag('FlammeHttpError', (error) => Effect.succeed([error.status, error.body])),
    );

    await expect(Effect.runPromise(program)).resolves.toEqual([500, 'boom']);
    client.dispose();
  });

  it('maps a 2xx body that is not a GraphQL response to FlammeGraphQLHttpError', async () => {
    const { client, layer } = clientOver(() => {
      throw new GraphQLHttpError('not JSON', 200, '<html></html>');
    });
    const program = query(Species, { variables: { id: '1' } }).pipe(
      Effect.provide(layer),
      Effect.catchTag('FlammeGraphQLHttpError', (error) => Effect.succeed(`http:${error.status}`)),
    );

    await expect(Effect.runPromise(program)).resolves.toBe('http:200');
    client.dispose();
  });

  it('fails the effect with the error list when the response has errors and no data', async () => {
    const { client, layer } = clientOver(() => ({
      errors: [{ message: 'Species not found' }],
      data: null,
    }));
    const program = Effect.gen(function* () {
      return yield* query(Species, { variables: { id: '404' } });
    }).pipe(
      Effect.provide(layer),
      Effect.catchTag('FlammeGraphQLError', (error) => Effect.succeed(error.errors.length)),
    );

    await expect(Effect.runPromise(program)).resolves.toBe(1);
    client.dispose();
  });

  it('retries through a Schedule and resolves with the second attempt', async () => {
    const { client, layer, mock } = clientOver((attempt) => {
      if (attempt === 1) {
        throw new Error('flake');
      }
      return { data: speciesPayload() };
    });
    const program = query(Species, { variables: { id: '1' } }).pipe(
      Effect.retry(Schedule.recurs(1)),
      Effect.provide(layer),
    );

    const result = await Effect.runPromise(program);

    expect(result.data).toEqual({ species: { id: '1', name: 'Bulbasaur' } });
    expect(mock.calls).toHaveLength(2);
    client.dispose();
  });

  it('fails with FlammeDisposedError when the client is disposed first', async () => {
    const { client, layer } = clientOver(() => ({ data: speciesPayload() }));
    const program = query(Species).pipe(
      Effect.provide(layer),
      Effect.catchTag('FlammeDisposedError', () => Effect.succeed('disposed' as const)),
    );

    client.dispose();
    await expect(Effect.runPromise(program)).resolves.toBe('disposed');
  });
});

describe('prefetch', () => {
  it('warms the cache and discards the value', async () => {
    const { client, layer, mock } = clientOver(() => ({ data: speciesPayload() }));
    const program = Effect.gen(function* () {
      yield* prefetch(Species, { variables: { id: '1' } });
      return yield* query(Species, { variables: { id: '1' } });
    });

    const result = await Effect.runPromise(program.pipe(Effect.provide(layer)));

    expect(mock.calls).toHaveLength(1);
    expect(result.source).toBe('cache');
    expect(result.data).toEqual({ species: { id: '1', name: 'Bulbasaur' } });
    client.dispose();
  });
});

describe('the Flamme service', () => {
  it('is what the free functions are, with the requirement discharged', async () => {
    const { client, layer, mock } = clientOver(() => ({ data: speciesPayload() }));
    const program = Effect.gen(function* () {
      const flamme: FlammeService = yield* Flamme;
      expect(flamme.client).toBe(client);
      expect(flamme.queue).toBeNull();
      return yield* flamme.query(Species, { variables: { id: '1' } });
    });

    const result = await Effect.runPromise(program.pipe(Effect.provide(layer)));

    expect(result.data).toEqual({ species: { id: '1', name: 'Bulbasaur' } });
    expect(mock.calls).toHaveLength(1);
    client.dispose();
  });

  it('is provided by a layer flammeLayer builds from an endpoint', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const program = Effect.gen(function* () {
      const flamme: FlammeService = yield* Flamme;
      return yield* flamme.query(Species, { variables: { id: '1' } });
    });

    const result = await Effect.runPromise(
      program.pipe(Effect.provide(flammeLayer({ transport: mock.transport }))),
    );

    expect(result.data).toEqual({ species: { id: '1', name: 'Bulbasaur' } });
    expect(mock.calls).toHaveLength(1);
  });

  it('binds a service to a client directly with makeFlammeService', async () => {
    const { client } = clientOver(() => ({ data: speciesPayload() }));
    const service = makeFlammeService(client);

    const result = await Effect.runPromise(service.query(Species, { variables: { id: '1' } }));

    expect(result.data).toEqual({ species: { id: '1', name: 'Bulbasaur' } });
    client.dispose();
  });
});

describe('ManagedRuntime entry points', () => {
  it('makeRuntime builds the layer once and reuses the client between runs', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const runtime = makeRuntime({ transport: mock.transport });

    const first = await runtime.runPromise(query(Species, { variables: { id: '1' } }));
    const second = await runtime.runPromise(query(Species, { variables: { id: '1' } }));

    expect(first.source).toBe('network');
    expect(second.source).toBe('cache');
    expect(mock.calls).toHaveLength(1);
    await runtime.dispose();
  });

  it('makeClientRuntime runs over a client the caller owns', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = createClient({ fetch: mock.transport });
    const runtime = makeClientRuntime(client);

    const result = await runtime.runPromise(query(Species, { variables: { id: '1' } }));

    expect(result.data).toEqual({ species: { id: '1', name: 'Bulbasaur' } });
    await runtime.dispose();
    // the caller owns the client: the runtime did not dispose it
    expect(() => client.readQuery(Species, { id: '1' })).not.toThrow();
    client.dispose();
  });
});
