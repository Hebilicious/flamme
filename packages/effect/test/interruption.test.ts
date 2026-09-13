/**
 * Interruption: what Effect's structured cancellation does to the transport.
 *
 * A request is wrapped in `Effect.tryPromise`, whose thunk receives the `AbortSignal` Effect aborts
 * on interruption, and a stream is an `Effect.acquireRelease` whose release closes the transport.
 * Both are proved here against transports that record what they saw.
 */
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Option from 'effect/Option';
import * as Stream from 'effect/Stream';
import { describe, expect, it } from 'vitest';

import { createClient, isClientDisposed } from '@flamme/runtime';

import { clientLayer, incremental, mutate, query, subscribe } from '../src/index.js';
import {
  DeferredSpecies,
  Species,
  SpeciesToggled,
  ToggleFavourite,
  speciesPayload,
  toggledPayload,
} from './fakes/artifacts.js';
import { hangingTransport, mockSubscription, recordingTransport } from './fakes/transport.js';

describe('interruption', () => {
  it('aborts the underlying request through the client AbortSignal', async () => {
    const mock = hangingTransport();
    const client = createClient({ fetch: mock.transport });
    const fiber = Effect.runFork(
      query(Species, { variables: { id: '1' } }).pipe(Effect.provide(clientLayer(client))),
    );

    await mock.entered;
    await Effect.runPromise(Fiber.interrupt(fiber));

    expect(mock.aborts).toHaveLength(1);
    expect(mock.aborts[0]).toBeInstanceOf(Error);
    client.dispose();
  });

  it('interrupts without turning the abort into a failure of the surrounding program', async () => {
    const mock = hangingTransport();
    const client = createClient({ fetch: mock.transport });
    const program = Effect.gen(function* () {
      const fiber = yield* query(Species, { variables: { id: '1' } }).pipe(Effect.forkChild);
      yield* Effect.promise(() => mock.entered);
      yield* Fiber.interrupt(fiber);
      return 'interrupted';
    });

    await expect(
      Effect.runPromise(program.pipe(Effect.provide(clientLayer(client)))),
    ).resolves.toBe('interrupted');
    expect(mock.aborts).toHaveLength(1);
    client.dispose();
  });

  it('unsubscribes the transport when the stream scope closes', async () => {
    const subscription = mockSubscription();
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = createClient({ fetch: mock.transport, subscribe: subscription.subscribe });
    const program = Effect.gen(function* () {
      const fiber = yield* subscribe(SpeciesToggled).pipe(
        Stream.take(1),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* Effect.promise(() => subscription.opened);
      subscription.push({ data: toggledPayload(true) });
      return yield* Fiber.join(fiber);
    });

    const frames = await Effect.runPromise(program.pipe(Effect.provide(clientLayer(client))));

    expect(frames).toHaveLength(1);
    expect(frames[0]?.data).toEqual({ speciesToggled: { id: '1', favourite: true } });
    expect(subscription.closes).toBe(1);
    client.dispose();
  });

  it('closes the subscription when the consuming fiber is interrupted', async () => {
    const subscription = mockSubscription();
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = createClient({ fetch: mock.transport, subscribe: subscription.subscribe });
    const fiber = Effect.runFork(
      subscribe(SpeciesToggled).pipe(Stream.runDrain, Effect.provide(clientLayer(client))),
    );

    await subscription.opened;
    await Effect.runPromise(Fiber.interrupt(fiber));
    await subscription.closed;

    expect(subscription.closes).toBe(1);
    client.dispose();
  });

  it('aborts an in-flight incremental request when the stream is interrupted', async () => {
    const mock = hangingTransport();
    const client = createClient({ fetch: mock.transport });
    const fiber = Effect.runFork(
      incremental(DeferredSpecies, { variables: { id: '1' } }).pipe(
        Stream.runDrain,
        Effect.provide(clientLayer(client)),
      ),
    );

    await mock.entered;
    await Effect.runPromise(Fiber.interrupt(fiber));

    expect(mock.aborts).toHaveLength(1);
    // the store the stream owned was cleaned up, not the client
    expect(isClientDisposed(client)).toBe(false);
    client.dispose();
  });

  it('aborts a query that ran out of time, through the same signal', async () => {
    const mock = hangingTransport();
    const client = createClient({ fetch: mock.transport });
    const program = query(Species, { variables: { id: '1' } }).pipe(
      Effect.timeoutOption('10 millis'),
      Effect.provide(clientLayer(client)),
    );

    const result = await Effect.runPromise(program);

    expect(Option.isNone(result)).toBe(true);
    expect(mock.aborts).toHaveLength(1);
    client.dispose();
  });

  it('aborts an in-flight mutation, so interrupting a fiber cancels the request too', async () => {
    const mock = hangingTransport();
    const client = createClient({ fetch: mock.transport });
    const fiber = Effect.runFork(
      mutate(ToggleFavourite, { variables: { id: '1' } }).pipe(Effect.provide(clientLayer(client))),
    );

    await mock.entered;
    await Effect.runPromise(Fiber.interrupt(fiber));

    expect(mock.aborts).toHaveLength(1);
    client.dispose();
  });

  it('does not abort a request that already resolved', async () => {
    const mock = recordingTransport(() => ({ data: speciesPayload() }));
    const client = createClient({ fetch: mock.transport });
    let settled: (() => void) | null = null;
    const resolved = new Promise<void>((resolve) => {
      settled = resolve;
    });
    const program = Effect.gen(function* () {
      yield* query(Species, { variables: { id: '1' } });
      settled?.();
      // keeps the fiber alive so the interrupt below lands after the request resolved
      yield* Effect.sleep('20 millis');
      return 'done';
    });
    const fiber = Effect.runFork(program.pipe(Effect.provide(clientLayer(client))));

    await resolved;
    await Effect.runPromise(Fiber.interrupt(fiber));

    expect(mock.aborts).toHaveLength(0);
    client.dispose();
  });
});
