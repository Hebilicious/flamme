/**
 * The persist window and the incremental write.
 *
 * Four properties, each one a way the previous microtask coalescing was wrong:
 *
 * - a burst of cache writes produces **one** adapter write (it produced one per task before);
 * - a write is durable when the window closes, and a reload still restores the cache *and* the
 *   queue, so a queued mutation replays exactly once;
 * - a read that writes an identical payload schedules nothing at all;
 * - a persist after a small change does not walk or encode the whole cache.
 */
import { describe, expect, it, vi } from 'vitest';

import { createLocalFirst } from '@flamme/local';
import type { LocalScheduler } from '@flamme/local';

import { isRecord } from '../src/internal.js';
import { recordingAdapter, type RecordingAdapter } from './helpers.js';
import {
  closePersistWindows,
  createHarness,
  flushQueue,
  persistDelays,
  togglePayload,
} from './fixture/harness.js';
import { favoritesArtifact, infoArtifact, toggleFavoriteArtifact } from './fixture/documents.js';
import { createDemoTransport } from './fixture/transport.js';
import { DEFAULT_KEY } from '../src/index.js';

/** A parsed JSON value as a record, failing the test rather than the assertion when it is not one. */
function asRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`expected an object, got ${typeof value}`);
  }
  return value;
}

/** The written snapshot, decoded, or `null` when nothing was written. */
function stored(adapter: RecordingAdapter): unknown {
  const raw = adapter.read(DEFAULT_KEY);
  return raw === null ? null : JSON.parse(raw);
}

/** A member of a nested record, or `undefined`. */
function member(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined;
}

/** The `cache.records` table of a written snapshot. */
function records(adapter: RecordingAdapter): Record<string, unknown> {
  return asRecord(member(member(stored(adapter), 'cache'), 'records'));
}

/** One field of one record in the written snapshot, or `undefined`. */
function field(adapter: RecordingAdapter, recordId: string, name: string): unknown {
  return member(records(adapter)[recordId], name);
}

/** The written queue. */
function queue(adapter: RecordingAdapter): readonly unknown[] {
  const value = member(stored(adapter), 'queue');
  return Array.isArray(value) ? value : [];
}

describe('the persist window', () => {
  it('coalesces a burst of writes into one adapter write', async () => {
    const adapter = recordingAdapter();
    const harness = createHarness({ adapter, withPlugin: true });
    // three documents, three cache writes, each in its own task: one navigation's worth
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    await harness.client.query(favoritesArtifact(), { variables: {} });
    await harness.client.query(infoArtifact(), { variables: { id: 2 } });
    expect(adapter.writes()).toBe(0);
    await flushQueue();
    expect(adapter.writes()).toBe(1);
    expect(field(adapter, 'Species:1', 'name')).toBe('Bulbasaur');
    expect(records(adapter)['Species:2']).toBeDefined();
    harness.dispose();
  });

  it('writes nothing when no window is open, and lands when it closes', async () => {
    const adapter = recordingAdapter();
    const harness = createHarness({ adapter, withPlugin: true });
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    // the window is open: the store owes a write, and it has not paid it yet
    expect(adapter.read(DEFAULT_KEY)).toBeNull();
    await closePersistWindows();
    expect(adapter.writes()).toBe(1);
    expect(field(adapter, 'Species:1', 'name')).toBe('Bulbasaur');
    // the default window is the one the package documents
    expect(persistDelays.at(-1)).toBe(250);
    harness.dispose();
  });

  it('re-arms the window on every change, but not past the ceiling', async () => {
    const adapter = recordingAdapter();
    let now = 0;
    const harness = createHarness({ adapter, withPlugin: true, now: () => now });
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    const opened = persistDelays.length;
    // inside the ceiling: another change re-arms the same window rather than opening a second one
    now = 200;
    await harness.client.query(favoritesArtifact(), { variables: {} });
    expect(persistDelays.length).toBe(opened + 1);
    // past the ceiling: the open window is left to fire, and the new change rides on it
    now = 1400;
    await harness.client.query(infoArtifact(), { variables: { id: 2 } });
    expect(persistDelays.length).toBe(opened + 1);
    await closePersistWindows();
    expect(adapter.writes()).toBe(1);
    expect(records(adapter)['Species:2']).toBeDefined();
    harness.dispose();
  });

  it('schedules nothing for a read that writes an identical payload', async () => {
    const adapter = recordingAdapter();
    const harness = createHarness({ adapter, withPlugin: true });
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    await flushQueue();
    expect(adapter.writes()).toBe(1);
    const windows = persistDelays.length;
    // a refetch that writes the same values back into the cache
    await harness.client.query(
      { ...infoArtifact(), policy: 'CacheAndNetwork' },
      { variables: { id: 1 } },
    );
    await flushQueue();
    expect(persistDelays.length).toBe(windows);
    expect(adapter.writes()).toBe(1);
    harness.dispose();
  });

  it('does not delay a queued mutation past the window', async () => {
    const adapter = recordingAdapter();
    const harness = createHarness({ adapter, withPlugin: true });
    harness.transport.online = false;
    await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    // no window was closed: the queue's own durability does not wait for it
    expect(queue(adapter)).toHaveLength(1);
    harness.dispose();
  });

  it('does not walk or re-encode the cache for a change to one record', async () => {
    const adapter = recordingAdapter();
    const harness = createHarness({ adapter, withPlugin: true });
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    await flushQueue();
    // the first persist had nothing to compare against, so it built the fragments from scratch
    const serialize = vi.spyOn(harness.client.cache, 'serialize');
    const base = harness.client.cache.storage.baseLayer();
    harness.client.cache.storage.set('Species:1', 'name', 'Ivysaur', base);
    harness.local.schedulePersist();
    await flushQueue();
    expect(serialize).not.toHaveBeenCalled();
    expect(adapter.writes()).toBe(2);
    const before = records(adapter);
    expect(field(adapter, 'Species:1', 'name')).toBe('Ivysaur');

    // and the payload only moves where the cache moved
    harness.client.cache.storage.set('Species:1', 'name', 'Chlorophyll', base);
    harness.local.schedulePersist();
    await flushQueue();
    const after = records(adapter);
    expect(field(adapter, 'Species:1', 'name')).toBe('Chlorophyll');
    expect(Object.keys(after)).toEqual(Object.keys(before));
    harness.dispose();
  });
});

/** Waits past a short window so its timer has fired. */
async function settle(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 30);
  });
}

/** The `setTimeout` half of the default scheduler, for the fallback case. */
const timeoutSchedule: LocalScheduler = (run, delayMs) => {
  const timer = setTimeout(run, delayMs);
  return () => {
    clearTimeout(timer);
  };
};

describe('the default persist scheduler', () => {
  it('prefers requestIdleCallback, with the window as its timeout', async () => {
    const idle = globalThis as {
      requestIdleCallback?: (run: () => void, options: { timeout: number }) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    const originalRequest = idle.requestIdleCallback;
    const originalCancel = idle.cancelIdleCallback;
    const restore = (key: 'requestIdleCallback' | 'cancelIdleCallback', value: unknown): void => {
      if (value === undefined) {
        Reflect.deleteProperty(idle, key);
      } else {
        Reflect.set(idle, key, value);
      }
    };
    const options: { timeout: number }[] = [];
    const callbacks: (() => void)[] = [];
    let cancelled = 0;
    idle.requestIdleCallback = (run, settings) => {
      options.push(settings);
      callbacks.push(run);
      return 7;
    };
    idle.cancelIdleCallback = () => {
      cancelled += 1;
    };
    try {
      const adapter = recordingAdapter();
      const harness = createHarness({ adapter });
      const local = createLocalFirst({
        adapter,
        client: harness.client,
        events: null,
        persist: { delayMs: 5 },
      });
      await harness.client.query(infoArtifact(), { variables: { id: 1 } });
      local.schedulePersist();
      // the window comes first: asking for idle time immediately made every burst element its own
      // persist, because the thread goes idle between two network answers
      expect(options).toEqual([]);
      await settle();
      expect(options).toEqual([{ timeout: 5 }]);
      expect(callbacks).toHaveLength(1);
      callbacks[0]?.();
      await flushQueue();
      expect(field(adapter, 'Species:1', 'name')).toBe('Bulbasaur');
      // a direct persist closes the window: a pending idle callback is cancelled, not left behind
      harness.client.cache.storage.set(
        'Species:1',
        'name',
        'Ivysaur',
        harness.client.cache.storage.baseLayer(),
      );
      local.schedulePersist();
      await settle();
      await local.persist();
      expect(cancelled).toBe(1);
      local.dispose();
      harness.dispose();
    } finally {
      restore('requestIdleCallback', originalRequest);
      restore('cancelIdleCallback', originalCancel);
    }
  });

  it('falls back to setTimeout, and the write lands inside the window', async () => {
    const adapter = recordingAdapter();
    const harness = createHarness({ adapter });
    const local = createLocalFirst({
      adapter,
      client: harness.client,
      events: null,
      persist: { delayMs: 5, schedule: timeoutSchedule },
    });
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    local.schedulePersist();
    expect(adapter.read(DEFAULT_KEY)).toBeNull();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 30);
    });
    expect(records(adapter)['Species:1']).toBeDefined();
    local.dispose();
    harness.dispose();
  });
});

describe('durability across a reload', () => {
  it('restores the confirmed cache and the queue, and replays the queue exactly once', async () => {
    const adapter = recordingAdapter();
    const first = createHarness({ adapter, withPlugin: true });
    await first.client.query(infoArtifact(), { variables: { id: 1 } });
    first.transport.online = false;
    await first.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await flushQueue();
    // the snapshot is the confirmed cache (no optimistic payload) plus the queue
    expect(field(adapter, 'Species:1', 'favorite')).toBe(false);
    expect(queue(adapter)).toHaveLength(1);
    first.dispose();

    // a second page load over the same adapter: the cache and the queue come back
    const transport = createDemoTransport();
    transport.online = false;
    const second = createHarness({ adapter, transport, withPlugin: true });
    await second.local.restore();
    expect(second.readSpecies(1)?.favorite).toBe(true);
    expect(second.local.queue).toHaveLength(1);
    expect(second.local.status.pending).toBe(1);

    // reconnecting replays it once and drains the queue
    transport.online = true;
    await second.local.retry();
    await flushQueue();
    expect(second.operations().filter((name) => name === 'ToggleFavorite')).toHaveLength(1);
    expect(second.local.queue).toHaveLength(0);
    expect(queue(adapter)).toEqual([]);
    expect(field(adapter, 'Species:1', 'favorite')).toBe(true);
    second.dispose();
  });

  it('does not write the same payload twice', async () => {
    const adapter = recordingAdapter();
    const harness = createHarness({ adapter, withPlugin: true });
    await harness.client.query(infoArtifact(), { variables: { id: 1 } });
    await flushQueue();
    expect(adapter.writes()).toBe(1);
    // nothing moved since that write, so a persist has nothing to hand the adapter
    await harness.local.persist();
    expect(adapter.writes()).toBe(1);
    harness.dispose();
  });
});
