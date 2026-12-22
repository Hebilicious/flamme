/**
 * Effect cache-patching seam (`patchRecord` and `patchStream`).
 */
import * as Data from 'effect/Data';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Queue from 'effect/Queue';
import * as Stream from 'effect/Stream';
import { describe, expect, it } from 'vitest';

import { createClient, type RecordPatch } from '@flamme-graphql/runtime';

import { Flamme, clientLayer, patchRecord, patchStream, query } from '../src/index.js';
import { Species, speciesPayload } from './fakes/artifacts.js';
import { recordingTransport } from './fakes/transport.js';

class FeedClosedError extends Data.TaggedError('FeedClosedError')<{ readonly reason: string }> {}

describe('patchRecord and patchStream', () => {
  it('merges single and batched Stream patches into the normalized cache with zero refetches', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload('Bulbasaur') }));
    const client = createClient({ fetch: mock.transport });

    const program = Effect.gen(function* () {
      const initial = yield* query(Species, { variables: { id: '1' } });
      expect(initial.data?.species?.name).toBe('Bulbasaur');

      const single = yield* patchRecord({
        typename: 'Species',
        id: '1',
        fields: { name: 'Ivysaur' },
      });
      expect(single.records).toEqual(['Species:1']);

      const updates: Stream.Stream<RecordPatch | readonly RecordPatch[]> = Stream.fromIterable([
        { typename: 'Species', id: '1', fields: { name: 'Venusaur' } },
        [
          { typename: 'Species', id: '2', fields: { name: 'Charmander' } },
          { typename: 'Species', id: '1', fields: { name: 'Mega Venusaur' } },
        ],
      ]);
      yield* patchStream(updates);

      const after = yield* query(Species, { variables: { id: '1' }, policy: 'CacheOnly' });
      return {
        after: after.data?.species?.name,
        created: client.cache.storage.get('Species:2', 'name'),
      };
    });

    const outcome = await Effect.runPromise(program.pipe(Effect.provide(clientLayer(client))));
    expect(outcome).toEqual({ after: 'Mega Venusaur', created: 'Charmander' });
    expect(mock.calls).toHaveLength(1);
    client.dispose();
  });

  it('releases the stream scope on fiber interruption and preserves stream errors', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = createClient({ fetch: mock.transport });
    let closed = 0;

    const liveStream = Stream.callback<RecordPatch>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          Queue.offerUnsafe(queue, {
            typename: 'Species',
            id: '1',
            fields: { name: 'Live Tick' },
          });
        }),
        () =>
          Effect.sync(() => {
            closed += 1;
          }),
      ),
    );

    const interrupted = Effect.gen(function* () {
      yield* query(Species, { variables: { id: '1' } });
      const applied = yield* Deferred.make<void>();
      const off = client.cache.subscribe({
        key: 'Species:1::live-tick',
        rootType: 'Species',
        parentID: 'Species:1',
        selection: {
          fields: { name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true } },
        },
        variables: () => ({}),
        onMessage: () => {
          Deferred.doneUnsafe(applied, Exit.void);
        },
      });
      try {
        const fiber = yield* Effect.forkChild(patchStream(liveStream));
        yield* Deferred.await(applied);
        yield* Fiber.interrupt(fiber);
      } finally {
        off();
      }
      const cached = yield* query(Species, { variables: { id: '1' }, policy: 'CacheOnly' });
      return cached.data?.species?.name;
    });

    const liveName = await Effect.runPromise(interrupted.pipe(Effect.provide(clientLayer(client))));
    expect(liveName).toBe('Live Tick');
    expect(closed).toBe(1);

    const failing = patchStream(
      Stream.fail(new FeedClosedError({ reason: 'durable-object-evicted' })),
    ).pipe(
      Effect.provide(clientLayer(client)),
      Effect.catchTag('FeedClosedError', (error) => Effect.succeed(error.reason)),
    );
    await expect(Effect.runPromise(failing)).resolves.toBe('durable-object-evicted');

    const badKey = patchRecord({ typename: '', id: '1', fields: { name: 'Bad' } }).pipe(
      Effect.provide(clientLayer(client)),
      Effect.catchTag('FlammeRuntimeFailure', (error) => Effect.succeed(error.code)),
    );
    await expect(Effect.runPromise(badKey)).resolves.toBe('FLM4001');

    client.dispose();
    const afterDispose = Effect.gen(function* () {
      const flamme = yield* Flamme;
      return yield* flamme.patchRecord({ typename: 'Species', id: '1', fields: { name: 'Late' } });
    }).pipe(
      Effect.provide(clientLayer(client)),
      Effect.catchTag('FlammeDisposedError', () => Effect.succeed('disposed')),
    );
    await expect(Effect.runPromise(afterDispose)).resolves.toBe('disposed');
  });

  it('stops on clearData by default so late patches cannot write into a new account cache, and supports stopOnClearData: false', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = createClient({ fetch: mock.transport });
    let accountStreamClosed = 0;

    await Effect.runPromise(
      Effect.gen(function* () {
        const accountPush = yield* Deferred.make<(patch: RecordPatch) => void>();
        const accountStream = Stream.callback<RecordPatch>((queue) =>
          Effect.acquireRelease(
            Effect.sync(() => {
              Deferred.doneUnsafe(
                accountPush,
                Exit.succeed((patch: RecordPatch) => {
                  Queue.offerUnsafe(queue, patch);
                }),
              );
            }),
            () =>
              Effect.sync(() => {
                accountStreamClosed += 1;
              }),
          ),
        );

        const fiber = yield* Effect.forkChild(patchStream(accountStream));
        const pushAccountPatch = yield* Deferred.await(accountPush);
        const started = yield* Deferred.make<void>();
        const off = client.cache.subscribe({
          key: 'Species:1::account-check',
          rootType: 'Species',
          parentID: 'Species:1',
          selection: {
            fields: {
              name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
            },
          },
          variables: () => ({}),
          onMessage: () => {
            Deferred.doneUnsafe(started, Exit.void);
          },
        });
        try {
          pushAccountPatch({ typename: 'Species', id: '1', fields: { name: 'Account A' } });
          yield* Deferred.await(started);
        } finally {
          off();
        }
        expect(client.cache.storage.get('Species:1', 'name')).toBe('Account A');

        client.cache.clearData();
        yield* Fiber.join(fiber);
        pushAccountPatch({ typename: 'Species', id: '1', fields: { name: 'Stale Account A' } });
      }).pipe(Effect.provide(clientLayer(client))),
    );

    expect(accountStreamClosed).toBe(1);
    expect(client.cache.storage.hasRecord('Species:1')).toBe(false);

    const raceStream = Stream.fromEffect(
      Effect.sync((): RecordPatch => {
        client.cache.clearData();
        return { typename: 'Species', id: '1', fields: { name: 'Stale Same-Tick' } };
      }),
    );
    await Effect.runPromise(patchStream(raceStream).pipe(Effect.provide(clientLayer(client))));
    expect(client.cache.storage.hasRecord('Species:1')).toBe(false);

    await Effect.runPromise(
      Effect.gen(function* () {
        const publicPush = yield* Deferred.make<(patch: RecordPatch) => void>();
        const publicStream = Stream.callback<RecordPatch>((queue) =>
          Effect.sync(() => {
            Deferred.doneUnsafe(
              publicPush,
              Exit.succeed((patch: RecordPatch) => {
                Queue.offerUnsafe(queue, patch);
              }),
            );
          }),
        );

        const received = yield* Deferred.make<void>();
        const fiber = yield* Effect.forkChild(
          patchStream(publicStream, { stopOnClearData: false }),
        );
        const pushPublicPatch = yield* Deferred.await(publicPush);
        client.cache.clearData();
        const off = client.cache.subscribe({
          key: 'Species:2::public-check',
          rootType: 'Species',
          parentID: 'Species:2',
          selection: {
            fields: {
              name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
            },
          },
          variables: () => ({}),
          onMessage: () => {
            Deferred.doneUnsafe(received, Exit.void);
          },
        });
        try {
          pushPublicPatch({ typename: 'Species', id: '2', fields: { name: 'Public Feed' } });
          yield* Deferred.await(received);
        } finally {
          off();
          yield* Fiber.interrupt(fiber);
        }
      }).pipe(Effect.provide(clientLayer(client))),
    );

    expect(client.cache.storage.get('Species:2', 'name')).toBe('Public Feed');
    client.dispose();
  });
});
