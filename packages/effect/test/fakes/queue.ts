/**
 * A local-first queue stand-in: it records what the seam handed it and answers with the outcome the
 * test chose.
 *
 * The real store is `@flamme/local`'s `LocalFirst` (see `local-first.test.ts`, which drives the real
 * one); this fake is for the seam's own rules: the artifact and options that reach `mutate`, the
 * outcome and failure mapping, and the disposal the layer performs.
 */
import type { Artifact, Variables } from '@flamme/runtime';

import type { FlammeQueue, FlammeQueueOutcome } from '../../src/queue.js';

/** One recorded queue call. */
export interface QueueCall {
  readonly artifact: Artifact<'mutation'>;
  readonly variables: Variables;
  readonly optimistic?: Variables;
}

/** A queue whose outcome the test decides. */
export interface FakeQueue extends FlammeQueue {
  readonly calls: QueueCall[];
  /** How many times the layer disposed the queue. */
  readonly disposals: number;
  /** Which outcome `mutate` answers with. */
  mode: 'confirmed' | 'queued' | 'parked';
  /** The payload of a `confirmed` outcome. */
  data: unknown;
  /** When set, every call rejects with this value instead of answering. */
  failure: unknown;
  /** Resolves when `mutate` has been called once. */
  readonly entered: Promise<void>;
}

/** A promise and the one-shot resolver that settles it. */
function once(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  const box: { settle?: () => void } = {};
  const promise = new Promise<void>((resolve) => {
    box.settle = resolve;
  });
  return { promise, resolve: () => box.settle?.() };
}

/** Builds the fake; the default outcome is `queued`, which is the offline case. */
export function fakeQueue(options: { mode?: 'confirmed' | 'queued' | 'parked' } = {}): FakeQueue {
  const calls: QueueCall[] = [];
  let disposals = 0;
  const entered = once();
  const queue: FakeQueue = {
    calls,
    mode: options.mode ?? 'queued',
    data: undefined,
    failure: undefined,
    get disposals() {
      return disposals;
    },
    entered: entered.promise,
    mutate<TData>(
      artifact: Artifact<'mutation', TData>,
      mutateOptions: { variables: Variables; optimistic?: Variables },
    ): Promise<FlammeQueueOutcome<TData>> {
      calls.push({
        artifact,
        variables: mutateOptions.variables,
        ...(mutateOptions.optimistic === undefined ? {} : { optimistic: mutateOptions.optimistic }),
      });
      entered.resolve();
      if (queue.failure !== undefined) {
        return Promise.reject(queue.failure);
      }
      const id = `entry-${String(calls.length)}`;
      if (queue.mode === 'queued') {
        return Promise.resolve({ status: 'queued', id });
      }
      if (queue.mode === 'parked') {
        return Promise.resolve({
          status: 'parked',
          id,
          error: { message: 'the server rejected it' },
        });
      }
      // the settled payload is stored untyped (any artifact can be queued); `TData` is the caller's
      // own artifact type, the same boundary `Client.mutate<TData>` names its result with
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the fake answers with the payload the test chose for the caller's artifact
      return Promise.resolve({ status: 'confirmed', id, data: queue.data as TData });
    },
    dispose() {
      disposals += 1;
    },
  };
  return queue;
}
