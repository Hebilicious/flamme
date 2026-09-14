/**
 * `mutate`: the network path, the optimistic layer, and the local-first queue.
 *
 * Without a queue, a mutation resolves with `{ status: 'confirmed', data }` and the runtime's
 * optimistic layer resolves into the cache on success and rolls back on failure. With a queue, the
 * effect resolves with the queue's outcome: `queued` when the write did not reach the server (and is
 * durable anyway), `confirmed` when it did, and a `FlammeParkedError` failure when the queue parked
 * it. The last two sections prove the seam: the queue is what the layer was given, and it receives
 * the artifact, the variables and the optimistic payload untouched.
 */
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import { describe, expect, it } from 'vitest';

import { NetworkError, createClient } from '@flamme/runtime';

import { Flamme, clientLayer, mutate, query, toFlammeError } from '../src/index.js';
import { SpeciesFavourite, SetFavourite, favouritePayload } from './vue/fixture.js';
import { ToggleFavourite, favouritePayload as togglePayload } from './fakes/artifacts.js';
import { fakeQueue } from './fakes/queue.js';
import { recordingTransport } from './fakes/transport.js';
import { deferred, tagOf } from './vue/harness.js';

describe('mutate without a queue', () => {
  it('resolves confirmed with the server payload and writes it into the cache', async () => {
    const mock = recordingTransport(() => ({ data: togglePayload(true) }));
    const client = createClient({ fetch: mock.transport });
    const layer = clientLayer(client);

    const result = await Effect.runPromise(
      mutate(ToggleFavourite, { variables: { id: '1' } }).pipe(Effect.provide(layer)),
    );

    expect(result).toEqual({
      status: 'confirmed',
      data: { toggleFavourite: { id: '1', favourite: true } },
    });
    expect(mock.calls[0]?.request.operationName).toBe('ToggleFavourite');
    expect(mock.calls[0]?.request.variables).toEqual({ id: '1' });
    client.dispose();
  });

  it('applies the optimistic payload before the server answers, and resolves it on success', async () => {
    const gate = deferred();
    const mock = recordingTransport(async (attempt) => {
      if (attempt === 1) {
        return { data: { species: { __typename: 'Species', id: 1, favourite: false } } };
      }
      await gate.promise;
      return { data: favouritePayload(1, true) };
    });
    const client = createClient({ fetch: mock.transport });
    const layer = clientLayer(client);

    // the read that puts `Species:1` and the `species(id: 1)` link in the cache
    await Effect.runPromise(
      query(SpeciesFavourite, { variables: { id: 1 } }).pipe(Effect.provide(layer)),
    );

    const fiber = Effect.runFork(
      mutate(SetFavourite, {
        variables: { id: 1, favourite: true },
        optimistic: { setFavourite: { __typename: 'Species', id: 1, favourite: true } },
      }).pipe(Effect.provide(layer)),
    );
    await mock.entered;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });

    // the optimistic layer is readable through the cache while the request is open
    expect(client.readQuery(SpeciesFavourite, { id: 1 }).data).toEqual({
      species: { id: 1, favourite: true },
    });

    gate.resolve();
    const result = await Effect.runPromise(Fiber.join(fiber));

    expect(result.status).toBe('confirmed');
    expect(client.readQuery(SpeciesFavourite, { id: 1 }).data).toEqual({
      species: { id: 1, favourite: true },
    });
    client.dispose();
  });

  it('fails with the typed transport error and rolls the optimistic layer back', async () => {
    const mock = recordingTransport((attempt) => {
      if (attempt === 1) {
        return { data: { species: { __typename: 'Species', id: 1, favourite: false } } };
      }
      return Promise.reject(new NetworkError('offline'));
    });
    const client = createClient({ fetch: mock.transport });
    const layer = clientLayer(client);
    await Effect.runPromise(
      query(SpeciesFavourite, { variables: { id: 1 } }).pipe(Effect.provide(layer)),
    );

    const program = mutate(SetFavourite, {
      variables: { id: 1, favourite: true },
      optimistic: { setFavourite: { __typename: 'Species', id: 1, favourite: true } },
    }).pipe(
      Effect.provide(layer),
      Effect.catchTag('FlammeTransportError', () => Effect.succeed('offline' as const)),
    );

    await expect(Effect.runPromise(program)).resolves.toBe('offline');
    // the rollback leaves the value the cache had before the optimistic layer went on
    expect(client.readQuery(SpeciesFavourite, { id: 1 }).data).toEqual({
      species: { id: 1, favourite: false },
    });
    client.dispose();
  });
});

describe('mutate through the local-first queue', () => {
  it('resolves queued when the queue owns the write, and never touches the transport', async () => {
    const mock = recordingTransport(() => ({ data: togglePayload(true) }));
    const client = createClient({ fetch: mock.transport });
    const queue = fakeQueue({ mode: 'queued' });
    const layer = clientLayer(client, { local: queue });

    const result = await Effect.runPromise(
      mutate(ToggleFavourite, {
        variables: { id: '1' },
        optimistic: { toggleFavourite: { __typename: 'Species', id: '1', favourite: true } },
      }).pipe(Effect.provide(layer)),
    );

    expect(result).toEqual({ status: 'queued', id: 'entry-1' });
    expect(mock.calls).toHaveLength(0);
    expect(queue.calls).toEqual([
      {
        artifact: ToggleFavourite,
        variables: { id: '1' },
        optimistic: { toggleFavourite: { __typename: 'Species', id: '1', favourite: true } },
      },
    ]);
    client.dispose();
  });

  it('resolves confirmed with the queue payload when the server took it', async () => {
    const client = createClient({ fetch: () => Promise.resolve({ data: togglePayload(true) }) });
    const queue = fakeQueue({ mode: 'confirmed' });
    queue.data = { toggleFavourite: { id: '1', favourite: true } };

    const result = await Effect.runPromise(
      mutate(ToggleFavourite, { variables: { id: '1' } }).pipe(
        Effect.provide(clientLayer(client, { local: queue })),
      ),
    );

    expect(result).toEqual({
      status: 'confirmed',
      data: { toggleFavourite: { id: '1', favourite: true } },
    });
    client.dispose();
  });

  it('fails with FlammeParkedError, carrying the entry id, when the queue parked it', async () => {
    const client = createClient({ fetch: () => Promise.resolve({}) });
    const queue = fakeQueue({ mode: 'parked' });

    const result = await Effect.runPromise(
      mutate(ToggleFavourite, { variables: { id: '1' } }).pipe(
        Effect.provide(clientLayer(client, { local: queue })),
        Effect.catchTag('FlammeParkedError', (error) =>
          Effect.succeed([error.id, error.message] as const),
        ),
      ),
    );

    expect(result).toEqual([
      'entry-1',
      '"ToggleFavourite" is parked in the local-first queue: the server rejected it',
    ]);
    client.dispose();
  });

  it('maps a queue that throws to FlammeUnknownError', async () => {
    const client = createClient({ fetch: () => Promise.resolve({}) });
    const queue = fakeQueue();
    queue.failure = new Error('storage is full');

    const mapped = await Effect.runPromise(
      mutate(ToggleFavourite, { variables: { id: '1' } }).pipe(
        Effect.provide(clientLayer(client, { local: queue })),
        Effect.catch((error) =>
          Effect.succeed(tagOf(toFlammeError(error, { operation: 'x', variables: {} }))),
        ),
      ),
    );

    expect(mapped).toBe('FlammeUnknownError');
    client.dispose();
  });

  it('is the queue the Flamme service carries', async () => {
    const client = createClient({ fetch: () => Promise.resolve({}) });
    const queue = fakeQueue();

    const seen = await Effect.runPromise(
      Effect.gen(function* () {
        const flamme = yield* Flamme;
        return flamme.queue;
      }).pipe(Effect.provide(clientLayer(client, { local: queue }))),
    );

    expect(seen).toBe(queue);
    client.dispose();
  });

  it('interrupts without losing the write the queue already owns', async () => {
    const client = createClient({ fetch: () => Promise.resolve({}) });
    const queue = fakeQueue();
    const slow = deferred();
    const original = queue.mutate.bind(queue);
    queue.mutate = (artifact, options) => {
      void original(artifact, options);
      return slow.promise.then(() => ({ status: 'queued' as const, id: 'entry-1' }));
    };

    const fiber = Effect.runFork(
      mutate(ToggleFavourite, { variables: { id: '1' } }).pipe(
        Effect.provide(clientLayer(client, { local: queue })),
      ),
    );
    await queue.entered;
    await Effect.runPromise(Fiber.interrupt(fiber));

    expect(queue.calls).toHaveLength(1);
    slow.resolve();
    client.dispose();
  });
});

describe('the mutation effect and the query effect agree on the cache', () => {
  it('a confirmed mutation is what a later query reads from the cache', async () => {
    const mock = recordingTransport((attempt) =>
      attempt === 1
        ? { data: { species: { __typename: 'Species', id: 1, favourite: false } } }
        : { data: favouritePayload(1, true) },
    );
    const client = createClient({ fetch: mock.transport });
    const layer = clientLayer(client);

    const program = Effect.gen(function* () {
      yield* query(SpeciesFavourite, { variables: { id: 1 } });
      yield* mutate(SetFavourite, { variables: { id: 1, favourite: true } });
      return yield* query(SpeciesFavourite, { variables: { id: 1 } });
    });

    const result = await Effect.runPromise(program.pipe(Effect.provide(layer)));

    expect(result.source).toBe('cache');
    expect(result.data).toEqual({ species: { id: 1, favourite: true } });
    expect(mock.calls.map((call) => call.request.operationName)).toEqual([
      'SpeciesFavourite',
      'SetFavourite',
    ]);
    client.dispose();
  });
});
