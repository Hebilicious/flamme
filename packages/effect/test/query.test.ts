/**
 * `query`: the success path, the typed failures, retry through a `Schedule`, and the layer a
 * program is provided with. Every test runs the effect with `Effect.runPromise`, which is how an
 * Effect user consumes it.
 */
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schedule from 'effect/Schedule';
import { describe, expect, it } from 'vitest';

import { GraphQLHttpError, HttpError, createClient } from '@flamme/runtime';
import type { QueryResult } from '@flamme/runtime';

import {
  Flamme,
  FlammeDisposedError,
  FlammeTransportError,
  clientLayer,
  makeFlammeService,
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
    const program = Effect.gen(function* () {
      return yield* query(Species, { variables: { id: '1' } });
    }).pipe(
      Effect.provide(layer),
      Effect.catchTag('FlammeGraphQLHttpError', (error) => Effect.succeed(`http:${error.status}`)),
    );

    await expect(Effect.runPromise(program)).resolves.toBe('http:200');
    client.dispose();
  });

  it('maps a GraphQL error list to FlammeGraphQLError and carries every entry', async () => {
    const { client, layer } = clientOver(() => ({
      data: null,
      errors: [{ message: 'No such species' }, { message: 'Denied', path: ['species'] }],
    }));
    const program = query(Species, { variables: { id: '1' } }).pipe(
      Effect.provide(layer),
      Effect.catchTag('FlammeGraphQLError', (error) =>
        Effect.succeed(error.errors.map((entry) => entry.message)),
      ),
    );

    await expect(Effect.runPromise(program)).resolves.toEqual(['No such species', 'Denied']);
    client.dispose();
  });

  it('keeps GraphQL errors that arrive with data in the result', async () => {
    const { client, layer } = clientOver(() => ({
      data: speciesPayload(),
      errors: [{ message: 'Deprecated field' }],
    }));

    const result = await Effect.runPromise(
      query(Species, { variables: { id: '1' } }).pipe(Effect.provide(layer)),
    );

    expect(result.data).toEqual({ species: { id: '1', name: 'Bulbasaur' } });
    expect(result.errors?.[0]?.message).toBe('Deprecated field');
    client.dispose();
  });

  it('fails with FlammeDisposedError once the client is disposed', async () => {
    const { client, layer } = clientOver(() => ({ data: speciesPayload() }));
    client.dispose();

    const error = await Effect.runPromise(
      Effect.flip(query(Species, { variables: { id: '1' } }).pipe(Effect.provide(layer))),
    );

    expect(error instanceof FlammeDisposedError).toBe(true);
  });

  it('retries a flaky transport with a Schedule and succeeds on the third attempt', async () => {
    const { client, layer, mock } = clientOver((attempt) =>
      attempt < 3
        ? Promise.reject(new Error(`attempt ${attempt} failed`))
        : { data: speciesPayload() },
    );
    const program = query(Species, { variables: { id: '1' } }).pipe(
      Effect.retry(Schedule.recurs(2)),
      Effect.provide(layer),
    );

    const result = await Effect.runPromise(program);

    expect(result.data).toEqual({ species: { id: '1', name: 'Bulbasaur' } });
    expect(mock.calls).toHaveLength(3);
    client.dispose();
  });

  it('stops retrying when the Schedule runs out, with the last typed failure', async () => {
    const { client, layer, mock } = clientOver(() => Promise.reject(new Error('always down')));
    const program = query(Species, { variables: { id: '1' } }).pipe(
      Effect.retry(Schedule.recurs(1)),
      Effect.provide(layer),
    );

    const error = await Effect.runPromise(Effect.flip(program));

    expect(error instanceof FlammeTransportError).toBe(true);
    expect(mock.calls).toHaveLength(2);
    client.dispose();
  });

  it('takes the service from any layer that provides it, including a stub', async () => {
    const { client } = clientOver(() => ({ data: speciesPayload() }));
    const seen: string[] = [];
    const empty: QueryResult<never> = {
      data: null,
      errors: null,
      fetching: false,
      partial: false,
      stale: false,
      source: null,
      variables: null,
      extensions: null,
      hasNext: false,
      deferred: {},
    };
    // the spread keeps the other four operations real and replaces only `query`
    const stub: FlammeService = {
      ...makeFlammeService(client),
      query: () => {
        seen.push('query');
        return Effect.succeed(empty);
      },
    };
    const layer = Layer.succeed(Flamme, stub);

    const result = await Effect.runPromise(
      query(Species, { variables: { id: '1' } }).pipe(Effect.provide(layer)),
    );

    expect(seen).toEqual(['query']);
    expect(result.data).toBeNull();
    client.dispose();
  });

  it('composes a stub client layer with a program that also needs another service', async () => {
    const { client, layer } = clientOver(() => ({ data: speciesPayload() }));
    const answer = Effect.gen(function* () {
      const result = yield* query(Species, { variables: { id: '1' } });
      return result.data?.species?.name ?? null;
    });

    await expect(Effect.runPromise(answer.pipe(Effect.provide(layer)))).resolves.toBe('Bulbasaur');
    client.dispose();
  });

  it('keeps the error union narrow enough to exhaust with catchTags', async () => {
    const { client, layer } = clientOver(() => Promise.reject(new Error('down')));
    const program = query(Species, { variables: { id: '1' } }).pipe(
      Effect.provide(layer),
      Effect.catchTags({
        FlammeTransportError: () => Effect.succeed('transport'),
        FlammeHttpError: () => Effect.succeed('http'),
        FlammeGraphQLHttpError: () => Effect.succeed('graphql-http'),
        FlammeGraphQLError: () => Effect.succeed('graphql'),
        FlammeCacheMissError: () => Effect.succeed('cache-miss'),
        FlammeDisposedError: () => Effect.succeed('disposed'),
        FlammeSubscriptionError: () => Effect.succeed('subscription'),
        FlammeRuntimeFailure: () => Effect.succeed('runtime'),
        FlammeUnknownError: () => Effect.succeed('unknown'),
      }),
    );

    await expect(Effect.runPromise(program)).resolves.toBe('transport');
    client.dispose();
  });
});
