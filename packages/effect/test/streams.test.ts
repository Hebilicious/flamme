/**
 * `subscribe` and `incremental`: the two push channels as `Stream`s.
 *
 * Both emit the document's data, read through the cache and masked exactly as the Vue layer's
 * handles read it, so a Node program and a component see the same values. The subscription transport
 * is the mock the test drives by hand, so every frame, failure and completion is deterministic; the
 * incremental transport answers with `hasNext` and an async iterable of patches, which is the shape
 * the runtime's own HTTP transport produces for a multipart response.
 */
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Stream from 'effect/Stream';
import { describe, expect, it } from 'vitest';

import { HttpError, createClient } from '@flamme-graphql/runtime';
import type { IncrementalPatch } from '@flamme-graphql/runtime';

import { clientLayer, incremental, subscribe } from '../src/index.js';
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
