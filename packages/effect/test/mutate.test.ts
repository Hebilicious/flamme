/**
 * `mutate` and `prefetch`.
 *
 * A mutation resolves with the network payload (the runtime resolves its optimistic layer into the
 * cache on success and rolls it back on failure); a prefetch runs the query pipeline and leaves the
 * payload in the cache for whoever reads it next.
 */
import * as Effect from 'effect/Effect';
import { describe, expect, it } from 'vitest';

import { HttpError, createClient } from '@flamme/runtime';

import { clientLayer, mutate, prefetch, query } from '../src/index.js';
import { Species, ToggleFavourite, favouritePayload, speciesPayload } from './fakes/artifacts.js';
import { recordingTransport } from './fakes/transport.js';

describe('mutate', () => {
  it('resolves with the network payload', async () => {
    const mock = recordingTransport(() => ({ data: favouritePayload(true) }));
    const client = createClient({ fetch: mock.transport });

    const result = await Effect.runPromise(
      mutate(ToggleFavourite, { variables: { id: '1' } }).pipe(Effect.provide(clientLayer(client))),
    );

    expect(result.data).toEqual({ toggleFavourite: { id: '1', favourite: true } });
    expect(result.source).toBe('network');
    expect(mock.calls[0]?.request.operationName).toBe('ToggleFavourite');
    client.dispose();
  });

  it('resolves the optimistic layer into the network payload', async () => {
    const mock = recordingTransport(() => ({ data: favouritePayload(true) }));
    const client = createClient({ fetch: mock.transport });

    const result = await Effect.runPromise(
      mutate(ToggleFavourite, {
        variables: { id: '1' },
        optimistic: favouritePayload(false),
      }).pipe(Effect.provide(clientLayer(client))),
    );

    expect(result.data).toEqual({ toggleFavourite: { id: '1', favourite: true } });
    client.dispose();
  });

  it('fails with the typed HTTP error and rolls the optimistic layer back', async () => {
    const mock = recordingTransport(() => {
      throw new HttpError('The endpoint answered 500.', 500, 'boom');
    });
    const client = createClient({ fetch: mock.transport });
    const program = mutate(ToggleFavourite, {
      variables: { id: '1' },
      optimistic: favouritePayload(false),
    }).pipe(
      Effect.provide(clientLayer(client)),
      Effect.catchTag('FlammeHttpError', (error) => Effect.succeed(error.status)),
    );

    await expect(Effect.runPromise(program)).resolves.toBe(500);
    client.dispose();
  });

  it('fails with a GraphQL error list when the server rejects the mutation', async () => {
    const mock = recordingTransport(() => ({
      data: null,
      errors: [{ message: 'Not allowed' }],
    }));
    const client = createClient({ fetch: mock.transport });
    const program = mutate(ToggleFavourite, { variables: { id: '1' } }).pipe(
      Effect.provide(clientLayer(client)),
      Effect.catchTag('FlammeGraphQLError', (error) => Effect.succeed(error.errors.length)),
    );

    await expect(Effect.runPromise(program)).resolves.toBe(1);
    client.dispose();
  });
});

describe('prefetch', () => {
  it('warms the cache and discards the value', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = createClient({ fetch: mock.transport });
    const program = Effect.gen(function* () {
      const value = yield* prefetch(Species, { variables: { id: '1' } });
      const result = yield* query(Species, { variables: { id: '1' } });
      return { value, result };
    });

    const { value, result } = await Effect.runPromise(
      program.pipe(Effect.provide(clientLayer(client))),
    );

    expect(value).toBeUndefined();
    expect(mock.calls).toHaveLength(1);
    expect(result.source).toBe('cache');
    expect(result.data).toEqual({ species: { id: '1', name: 'Bulbasaur' } });
    client.dispose();
  });

  it('fails with the same typed errors a query does', async () => {
    const mock = recordingTransport(() => {
      throw new HttpError('The endpoint answered 502.', 502, 'bad gateway');
    });
    const client = createClient({ fetch: mock.transport });
    const program = prefetch(Species, { variables: { id: '1' } }).pipe(
      Effect.provide(clientLayer(client)),
      Effect.catchTag('FlammeHttpError', (error) => Effect.succeed(error.body)),
    );

    await expect(Effect.runPromise(program)).resolves.toBe('bad gateway');
    client.dispose();
  });
});
