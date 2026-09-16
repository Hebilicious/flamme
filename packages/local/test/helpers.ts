/**
 * Test helpers shared by the local-first suites.
 *
 * `tick()` is the one that matters: a cache write notifies subscribers on a microtask and Vue
 * re-renders on the next one, so an assertion about what a component rendered has to let both run.
 */
import { nextTick } from 'vue';
import { decodeSnapshot } from '@flamme/local';
import type { LocalAdapter, LocalEventTarget, LocalSnapshot } from '@flamme/local';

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
