/**
 * Test helpers shared by the local-first suites.
 *
 * `tick()` is the one that matters: a cache write notifies subscribers on a microtask and Vue
 * re-renders on the next one, so an assertion about what a component rendered has to let both run.
 */
import { nextTick } from 'vue';
import { decodeSnapshot } from '@flamme-graphql/local';
import type {
  LocalAdapter,
  LocalChannel,
  LocalChannelFactory,
  LocalEventTarget,
  LocalLockManager,
  LocalSnapshot,
} from '@flamme-graphql/local';

/** A {@link LocalEventTarget} a test can dispatch on, for the browser wiring. */
export interface FakeEventTarget extends LocalEventTarget {
  /** Delivers `type` to every listener registered for it. */
  dispatch(type: string): void;
  /** How many listeners are registered for `type`. */
  listeners(type: string): number;
}

/** Builds a {@link FakeEventTarget}. */
export function fakeEventTarget(): FakeEventTarget {
  const registered = new Map<string, (() => void)[]>();
  return {
    addEventListener(type: string, listener: () => void): void {
      const bucket = registered.get(type) ?? [];
      bucket.push(listener);
      registered.set(type, bucket);
    },
    removeEventListener(type: string, listener: () => void): void {
      const bucket = registered.get(type) ?? [];
      registered.set(
        type,
        bucket.filter((entry) => entry !== listener),
      );
    },
    dispatch(type: string): void {
      for (const listener of registered.get(type) ?? []) {
        listener();
      }
    },
    listeners(type: string): number {
      return (registered.get(type) ?? []).length;
    },
  };
}

/** A memory adapter that can dump what it holds, for the assertions about durability. */
export interface RecordingAdapter extends LocalAdapter {
  /** The raw snapshot under `key`, or `null`. */
  read(key: string): string | null;
  /** Every key the adapter holds. */
  keys(): string[];
  /** How many `set` calls the adapter has taken, for the assertions about coalescing. */
  writes(): number;
}

/** Builds a {@link RecordingAdapter}, optionally seeded. */
export function recordingAdapter(initial: Readonly<Record<string, string>> = {}): RecordingAdapter {
  const records = new Map<string, string>(Object.entries(initial));
  let writes = 0;
  return {
    get: async (key: string): Promise<string | null> => records.get(key) ?? null,
    set: async (key: string, value: string): Promise<void> => {
      writes += 1;
      records.set(key, value);
    },
    remove: async (key: string): Promise<void> => {
      records.delete(key);
    },
    read: (key: string): string | null => records.get(key) ?? null,
    keys: (): string[] => [...records.keys()],
    writes: (): number => writes,
  };
}

/** Lets the cache's coalesced flush, Vue's scheduler and the queue's promises settle. */
export async function tick(): Promise<void> {
  await nextTick();
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
  await nextTick();
}

/** Polls a condition across macrotasks; throws rather than hanging when it never holds. */
export async function waitFor(predicate: () => boolean, turns = 64): Promise<void> {
  const attempt = async (remaining: number): Promise<void> => {
    if (predicate()) {
      return;
    }
    if (remaining <= 0) {
      throw new Error('waitFor: the condition never became true');
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    return attempt(remaining - 1);
  };
  return attempt(turns);
}

/** Decodes a stored snapshot, failing the test rather than the assertion when it is unreadable. */
export function decodedSnapshot(raw: string): LocalSnapshot {
  const result = decodeSnapshot(raw);
  if (!result.ok) {
    throw new Error(`the snapshot could not be decoded: ${result.problem}`);
  }
  return result.snapshot;
}

/** A recording adapter whose read or write fails, for the storage-failure paths. */
export function brokenAdapter(member: 'get' | 'set'): RecordingAdapter {
  const adapter = recordingAdapter();
  if (member === 'get') {
    adapter.get = async (): Promise<string | null> => {
      throw new Error('the disk is gone');
    };
  } else {
    adapter.set = async (): Promise<void> => {
      throw new Error('QuotaExceededError');
    };
  }
  return adapter;
}

/** An in-process Web Locks fake: one exclusive lock per name, granted in request order. */
export interface FakeLocks extends LocalLockManager {
  /** How many callbacks each lock name has run, for the assertions that a lock was taken. */
  granted(name: string): number;
}

/** Builds a {@link FakeLocks} that two stores share to simulate two tabs of one browser profile. */
export function fakeLocks(): FakeLocks {
  const tails = new Map<string, Promise<void>>();
  const grants = new Map<string, number>();
  return {
    request(name: string, callback: () => Promise<void>): Promise<void> {
      const previous = tails.get(name) ?? Promise.resolve();
      const run = (async (): Promise<void> => {
        await previous;
        grants.set(name, (grants.get(name) ?? 0) + 1);
        await callback();
      })();
      tails.set(
        name,
        run.catch(() => undefined),
      );
      return run;
    },
    granted(name: string): number {
      return grants.get(name) ?? 0;
    },
  };
}

/** A channel of the {@link channelHub}, with the delivery the hub calls. */
interface HubChannel extends LocalChannel {
  deliver(data: unknown): void;
}

/**
 * An in-process `BroadcastChannel` fake: a message reaches every other open channel of the same
 * name, structured-cloned and in a later task, exactly as the browser delivers it.
 */
export function channelHub(): LocalChannelFactory {
  const members = new Map<string, Set<HubChannel>>();
  return (name: string): LocalChannel => {
    const listeners: ((event: { readonly data: unknown }) => void)[] = [];
    const peers = members.get(name) ?? new Set<HubChannel>();
    members.set(name, peers);
    const channel: HubChannel = {
      postMessage(message: unknown): void {
        const data: unknown = structuredClone(message);
        for (const peer of peers) {
          if (peer !== channel) {
            setTimeout(() => {
              peer.deliver(data);
            }, 0);
          }
        }
      },
      addEventListener(
        _type: 'message',
        listener: (event: { readonly data: unknown }) => void,
      ): void {
        listeners.push(listener);
      },
      close(): void {
        peers.delete(channel);
      },
      deliver(data: unknown): void {
        if (!peers.has(channel)) {
          return;
        }
        for (const listener of listeners) {
          listener({ data });
        }
      },
    };
    peers.add(channel);
    return channel;
  };
}

/** A recording adapter whose writes fail until {@link RefusingAdapter.heal} is called. */
export interface RefusingAdapter {
  readonly adapter: RecordingAdapter;
  /** Lets every later write through. */
  heal(): void;
}

/** Builds a {@link RefusingAdapter}: a full disk that frees up when the test says so. */
export function refusingAdapter(): RefusingAdapter {
  const adapter = recordingAdapter();
  const accept = adapter.set.bind(adapter);
  let full = true;
  adapter.set = async (key: string, value: string): Promise<void> => {
    if (full) {
      throw new Error('QuotaExceededError');
    }
    return accept(key, value);
  };
  return {
    adapter,
    heal(): void {
      full = false;
    },
  };
}

/** A promise a test settles by hand, to hold a response until the moment it wants. */
export interface Gate {
  readonly opened: Promise<void>;
  open(): void;
}

/** Builds a closed {@link Gate}. */
export function gate(): Gate {
  const opener: { open: () => void } = { open: () => undefined };
  const opened = new Promise<void>((resolve) => {
    opener.open = resolve;
  });
  return {
    opened,
    open(): void {
      opener.open();
    },
  };
}
