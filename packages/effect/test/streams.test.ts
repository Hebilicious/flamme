/**
 * `subscribe` and `incremental`: the two push channels as `Stream`s.
 *
 * Both emit the document's data, read through the cache and masked exactly as the Vue layer's
 * handles read it, so a Node program and a component see the same values. The subscription transport
 * is the mock the test drives by hand, so every frame, failure and completion is deterministic; the
 * incremental transport answers with `hasNext` and an async iterable of patches, which is the shape
 * the runtime's own HTTP transport produces for a multipart response.
 */
import * as Context from 'effect/Context';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Queue from 'effect/Queue';
import * as Stream from 'effect/Stream';
import { describe, expect, it } from 'vitest';

import { HttpError, createClient, createSubscriptionRouter } from '@flamme-graphql/runtime';
import type { Artifact, IncrementalPatch, TransportResponse } from '@flamme-graphql/runtime';

import {
  clientLayer,
  flammeLayer,
  incremental,
  query,
  streamSubscriptionTransport,
  subscribe,
} from '../src/index.js';
import {
  DeferredSpecies,
  Species,
  SpeciesToggled,
  speciesPayload,
  toggledPayload,
} from './fakes/artifacts.js';
import { mockSubscription, recordingTransport } from './fakes/transport.js';

/** Runs a stream to completion, pushing payloads once the subscription is open. */
async function collectSubscription(
  pushes: readonly ((subscription: ReturnType<typeof mockSubscription>) => void)[],
  count: number,
): Promise<readonly unknown[]> {
  const subscription = mockSubscription();
  const mock = recordingTransport(() => ({ data: speciesPayload() }));
  const client = createClient({ fetch: mock.transport, subscribe: subscription.subscribe });
  const program = Effect.gen(function* () {
    const fiber = yield* subscribe(SpeciesToggled).pipe(
      Stream.take(count),
      Stream.runCollect,
      Effect.forkChild,
    );
    yield* Effect.promise(() => subscription.opened);
    for (const push of pushes) {
      push(subscription);
    }
    return yield* Fiber.join(fiber);
  });

  const frames = await Effect.runPromise(program.pipe(Effect.provide(clientLayer(client))));
  expect(subscription.closes).toBeGreaterThanOrEqual(1);
  client.dispose();
  return frames;
}

describe('subscribe', () => {
  it('emits one element per payload, masked exactly like the Vue layer', async () => {
    const frames = await collectSubscription(
      [
        (subscription) => subscription.push({ data: toggledPayload(true) }),
        (subscription) => subscription.push({ data: toggledPayload(false) }),
      ],
      2,
    );

    expect(frames).toEqual([
      { speciesToggled: { id: '1', favourite: true } },
      { speciesToggled: { id: '1', favourite: false } },
    ]);
  });

  it('keeps the last payload and ends when the transport completes', async () => {
    const subscription = mockSubscription();
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = createClient({ fetch: mock.transport, subscribe: subscription.subscribe });
    const program = Effect.gen(function* () {
      const fiber = yield* subscribe(SpeciesToggled).pipe(Stream.runCollect, Effect.forkChild);
      yield* Effect.promise(() => subscription.opened);
      subscription.push({ data: toggledPayload(true) });
      subscription.complete();
      return yield* Fiber.join(fiber);
    });

    const frames = await Effect.runPromise(program.pipe(Effect.provide(clientLayer(client))));

    expect(frames).toHaveLength(1);
    expect(frames[0]).toEqual({ speciesToggled: { id: '1', favourite: true } });
    expect(subscription.closes).toBe(1);
    client.dispose();
  });

  it('fails with FlammeSubscriptionError when the transport errors', async () => {
    const subscription = mockSubscription();
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = createClient({ fetch: mock.transport, subscribe: subscription.subscribe });
    const program = Effect.gen(function* () {
      const fiber = yield* subscribe(SpeciesToggled).pipe(Stream.runCollect, Effect.forkChild);
      yield* Effect.promise(() => subscription.opened);
      subscription.fail(new Error('socket closed'));
      return yield* Fiber.join(fiber);
    }).pipe(
      Effect.provide(clientLayer(client)),
      Effect.catchTag('FlammeSubscriptionError', () => Effect.succeed('FlammeSubscriptionError')),
    );

    await expect(Effect.runPromise(program)).resolves.toBe('FlammeSubscriptionError');
    client.dispose();
  });

  it('fails with the GraphQL errors of a payload that carries no data', async () => {
    const subscription = mockSubscription();
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = createClient({ fetch: mock.transport, subscribe: subscription.subscribe });
    const program = Effect.gen(function* () {
      const fiber = yield* subscribe(SpeciesToggled).pipe(Stream.runCollect, Effect.forkChild);
      yield* Effect.promise(() => subscription.opened);
      subscription.push({ data: null, errors: [{ message: 'subscription exploded' }] });
      return yield* Fiber.join(fiber);
    }).pipe(
      Effect.provide(clientLayer(client)),
      Effect.catchTag('FlammeGraphQLError', (error) => Effect.succeed(error.errors.length)),
    );

    await expect(Effect.runPromise(program)).resolves.toBe(1);
    client.dispose();
  });

  it('fails with FlammeSubscriptionError when the client has no subscribe transport', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = createClient({ fetch: mock.transport });
    const program = subscribe(SpeciesToggled).pipe(
      Stream.runCollect,
      Effect.provide(clientLayer(client)),
      Effect.catchTag('FlammeSubscriptionError', (error) => Effect.succeed(error.message)),
    );

    await expect(Effect.runPromise(program)).resolves.toContain('No subscription transport');
    client.dispose();
  });
});

/** The single patch the incremental transport below delivers. */
async function* onePatch(): AsyncGenerator<IncrementalPatch> {
  yield { path: ['species'], data: { name: 'Bulbasaur' }, label: 'Details', hasNext: false };
}

describe('incremental', () => {
  it('emits the initial payload and one element per patch, ending on hasNext: false', async () => {
    const mock = recordingTransport(() => ({
      data: { species: { __typename: 'Species', id: '1' } },
      hasNext: true,
      patches: onePatch(),
    }));
    const client = createClient({ fetch: mock.transport });

    const frames = await Effect.runPromise(
      incremental(DeferredSpecies, { variables: { id: '1' } }).pipe(
        Stream.runCollect,
        Effect.provide(clientLayer(client)),
      ),
    );

    expect(frames).toHaveLength(2);
    expect(frames[0]).toEqual({ species: { id: '1' } });
    expect(frames[1]).toEqual({ species: { id: '1', name: 'Bulbasaur' } });
    client.dispose();
  });

  it('emits one element for a response without incremental directives', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = createClient({ fetch: mock.transport });

    const frames = await Effect.runPromise(
      incremental(Species, { variables: { id: '1' } }).pipe(
        Stream.runCollect,
        Effect.provide(clientLayer(client)),
      ),
    );

    expect(frames).toHaveLength(1);
    expect(frames[0]).toEqual({ species: { id: '1', name: 'Bulbasaur' } });
    expect(mock.calls).toHaveLength(1);
    client.dispose();
  });

  it('always asks the network, so the frames are the frames of one response', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = createClient({ fetch: mock.transport });
    const program = incremental(Species, { variables: { id: '1' } }).pipe(
      Stream.runCollect,
      Effect.provide(clientLayer(client)),
    );

    await Effect.runPromise(program);
    await Effect.runPromise(program);
    const frames = await Effect.runPromise(program);

    expect(mock.calls).toHaveLength(3);
    expect(frames[0]).toEqual({ species: { id: '1', name: 'Bulbasaur' } });
    client.dispose();
  });

  it('fails with the transport taxonomy when the request fails', async () => {
    const mock = recordingTransport(() => {
      throw new HttpError('The endpoint answered 503.', 503, 'unavailable');
    });
    const client = createClient({ fetch: mock.transport });
    const program = incremental(Species, { variables: { id: '1' } }).pipe(
      Stream.runCollect,
      Effect.provide(clientLayer(client)),
      Effect.catchTag('FlammeHttpError', (error) => Effect.succeed(error.status)),
    );

    await expect(Effect.runPromise(program)).resolves.toBe(503);
    client.dispose();
  });
});

class FeedPrefix extends Context.Service<FeedPrefix, string>()('test/FeedPrefix') {}

interface SpeciesStatusData {
  readonly species: {
    readonly id: string;
    readonly name: string;
    readonly favourite: boolean;
  } | null;
}

const SpeciesStatus: Artifact<'query', SpeciesStatusData, { id: string }> = {
  name: 'SpeciesStatus',
  kind: 'query',
  hash: 'hash-species-status',
  raw: 'query SpeciesStatus($id: ID!) { species(id: $id) { id name favourite } }',
  rootType: 'Query',
  stripVariables: [],
  pluginData: {},
  selection: {
    fields: {
      species: {
        ...Species.selection.fields!.species!,
        selection: {
          fields: {
            ...Species.selection.fields!.species!.selection!.fields!,
            favourite: {
              type: 'Boolean',
              modifiers: 'Boolean!',
              keyRaw: 'favourite',
              visible: true,
            },
          },
        },
      },
    },
  },
};

describe('streamSubscriptionTransport', () => {
  it('pushes Effect Stream updates into the normalized cache with zero query refetches and interrupts on close', async () => {
    let openedCount = 0;
    let interruptedCount = 0;
    const queue = Effect.runSync(Queue.unbounded<TransportResponse>());
    const opened = Effect.runSync(Deferred.make<void>());
    const finalized = Effect.runSync(Deferred.make<void>());

    const transport = streamSubscriptionTransport((request) =>
      Stream.unwrap(
        Effect.sync(() => {
          openedCount += 1;
          Deferred.doneUnsafe(opened, Effect.runSyncExit(Effect.void));
          return Stream.fromQueue(queue).pipe(
            Stream.ensuring(
              Effect.sync(() => {
                interruptedCount += 1;
                Deferred.doneUnsafe(finalized, Effect.runSyncExit(Effect.void));
              }),
            ),
          );
        }),
      ).pipe(
        Stream.map((frame) => {
          expect(request.operationName).toBe('SpeciesToggled');
          return frame;
        }),
      ),
    );

    const mock = recordingTransport(() => ({
      data: {
        species: { __typename: 'Species', id: '1', name: 'Bulbasaur', favourite: false },
      },
    }));
    const router = createSubscriptionRouter({
      routes: { SpeciesToggled: transport },
    });
    const layer = flammeLayer({ transport: mock.transport, subscribe: router });

    const program = Effect.gen(function* () {
      const initial = yield* query(SpeciesStatus, { variables: { id: '1' } });
      expect(initial.data?.species).toEqual({ id: '1', name: 'Bulbasaur', favourite: false });
      expect(mock.calls).toHaveLength(1);

      const subFiber = yield* subscribe(SpeciesToggled).pipe(
        Stream.take(1),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* Deferred.await(opened);
      expect(transport.active).toBe(1);
      expect(transport.connected).toBe(true);

      Queue.offerUnsafe(queue, { data: toggledPayload(true) });
      const frames = yield* Fiber.join(subFiber);
      expect(frames).toEqual([{ speciesToggled: { id: '1', favourite: true } }]);

      const cached = yield* query(SpeciesStatus, { variables: { id: '1' }, policy: 'CacheOnly' });
      expect(cached.data?.species).toEqual({ id: '1', name: 'Bulbasaur', favourite: true });

      yield* Deferred.await(finalized);
      expect(openedCount).toBe(1);
      expect(interruptedCount).toBe(1);
      expect(transport.active).toBe(0);
      expect(mock.calls).toHaveLength(1);
    });

    await Effect.runPromise(program.pipe(Effect.provide(layer)));
    router.dispose();
    expect(transport.disposed).toBe(true);
  });

  it('restarts on clearData() and interrupts the previous Effect fiber so stale emissions are dropped', async () => {
    const queues: Queue.Queue<TransportResponse>[] = [];
    const opened = [Effect.runSync(Deferred.make<void>()), Effect.runSync(Deferred.make<void>())];
    const bothReleased = Effect.runSync(Deferred.make<void>());
    const receivedFresh = Effect.runSync(Deferred.make<void>());
    let released = 0;

    const transport = streamSubscriptionTransport(() =>
      Stream.unwrap(
        Effect.sync(() => {
          const q = Effect.runSync(Queue.unbounded<TransportResponse>());
          const index = queues.length;
          queues.push(q);
          const ready = opened[index];
          if (ready !== undefined) {
            Deferred.doneUnsafe(ready, Effect.runSyncExit(Effect.void));
          }
          return Stream.fromQueue(q).pipe(
            Stream.ensuring(
              Effect.sync(() => {
                released += 1;
                if (released === 2) {
                  Deferred.doneUnsafe(bothReleased, Effect.runSyncExit(Effect.void));
                }
              }),
            ),
          );
        }),
      ),
    );

    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = createClient({ fetch: mock.transport, subscribe: transport });
    const received: unknown[] = [];

    const fiber = Effect.runFork(
      subscribe(SpeciesToggled).pipe(
        Stream.runForEach((frame) =>
          Effect.sync(() => {
            received.push(frame);
            Deferred.doneUnsafe(receivedFresh, Effect.runSyncExit(Effect.void));
          }),
        ),
        Effect.provide(clientLayer(client)),
      ),
    );

    await Effect.runPromise(Deferred.await(opened[0]!));
    expect(queues).toHaveLength(1);

    client.cache.clearData();
    await Effect.runPromise(Deferred.await(opened[1]!));
    expect(queues).toHaveLength(2);

    Queue.offerUnsafe(queues[0]!, { data: toggledPayload(true) });
    Queue.offerUnsafe(queues[1]!, { data: toggledPayload(false) });

    await Effect.runPromise(Deferred.await(receivedFresh));
    expect(received).toEqual([{ speciesToggled: { id: '1', favourite: false } }]);

    await Effect.runPromise(Fiber.interrupt(fiber));
    await Effect.runPromise(Deferred.await(bothReleased));
    expect(released).toBe(2);
    client.dispose();
  });

  it('surfaces stream failures as FlammeSubscriptionError and supports Effect service context', async () => {
    const failing = streamSubscriptionTransport(() => Stream.fail(new Error('stream dropped')));
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const failingClient = createClient({ fetch: mock.transport, subscribe: failing });

    const failureTag = await Effect.runPromise(
      subscribe(SpeciesToggled).pipe(
        Stream.runCollect,
        Effect.provide(clientLayer(failingClient)),
        Effect.catchTag('FlammeSubscriptionError', () => Effect.succeed('FlammeSubscriptionError')),
      ),
    );
    expect(failureTag).toBe('FlammeSubscriptionError');
    failingClient.dispose();

    const withService = await Effect.runPromise(
      Effect.gen(function* () {
        const ctx = yield* Effect.context<FeedPrefix>();
        const transport = streamSubscriptionTransport(
          () =>
            Stream.unwrap(
              Effect.gen(function* () {
                const prefix = yield* FeedPrefix;
                return Stream.succeed<TransportResponse>({
                  data: {
                    speciesToggled: {
                      __typename: 'Species',
                      id: `${prefix}-1`,
                      favourite: true,
                    },
                  },
                });
              }),
            ),
          { context: ctx },
        );
        const client = createClient({ fetch: mock.transport, subscribe: transport });
        const frames = yield* subscribe(SpeciesToggled).pipe(
          Stream.runCollect,
          Effect.provide(clientLayer(client)),
        );
        transport.dispose();
        client.dispose();
        return frames;
      }).pipe(Effect.provideService(FeedPrefix, 'svc')),
    );

    expect(withService).toEqual([{ speciesToggled: { id: 'svc-1', favourite: true } }]);
  });

  it('does not fork a stream when open() calls dispose() re-entrantly', async () => {
    let forked = false;
    const transport = streamSubscriptionTransport(() => {
      transport.dispose();
      return Stream.fromEffect(
        Effect.sync(() => {
          forked = true;
          return { data: toggledPayload(true) };
        }),
      );
    });
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = createClient({ fetch: mock.transport, subscribe: transport });

    const tag = await Effect.runPromise(
      subscribe(SpeciesToggled).pipe(
        Stream.runCollect,
        Effect.provide(clientLayer(client)),
        Effect.catchTag('FlammeSubscriptionError', () => Effect.succeed('FlammeSubscriptionError')),
      ),
    );

    expect(tag).toBe('FlammeSubscriptionError');
    expect(transport.disposed).toBe(true);
    expect(transport.active).toBe(0);
    expect(forked).toBe(false);
    client.dispose();
  });
});
