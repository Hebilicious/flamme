/**
 * Durability: the snapshot codec, `persist()`/`hydrate()` and the failure modes of the adapter.
 *
 * The invariant under test is the one the whole package rests on: the persisted cache is the
 * confirmed state, the persisted queue is the local intent, and nothing is ever applied twice.
 */
import { describe, expect, it } from 'vitest';

import { DEFAULT_KEY, decodeSnapshot, encodeSnapshot } from '../src/index.js';
import type { SerializedCache, StoredMutation } from '../src/index.js';
import { infoArtifact, toggleFavoriteArtifact } from './fixture/documents.js';
import { createHarness, flushQueue, togglePayload } from './fixture/harness.js';
import { brokenAdapter, decodedSnapshot, recordingAdapter } from './helpers.js';

/** A stored entry the demo's `ToggleFavorite` produces, for the codec tests. */
function storedEntry(): StoredMutation {
  return {
    id: '1-0-ToggleFavorite',
    artifact: toggleFavoriteArtifact(),
    variables: { id: 1 },
    optimistic: togglePayload(true),
    createdAt: 1,
    attempts: 0,
  };
}

/** The smallest cache payload `Cache.hydrate` accepts. */
function cachePayload(): SerializedCache {
  return {
    v: 1,
    compiler: '0.0.0',
    records: { 'Species:1': { id: 1, name: 'Bulbasaur', favorite: false } },
    links: {},
    lists: {},
    pages: {},
    fetchedAt: 1,
  };
}

describe('the snapshot codec', () => {
  it('round-trips an envelope', () => {
    const encoded = encodeSnapshot({
      v: 1,
      cache: cachePayload(),
      queue: [storedEntry()],
      lastSyncedAt: 42,
    });
    const decoded = decodeSnapshot(encoded);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }
    expect(decoded.snapshot.lastSyncedAt).toBe(42);
    expect(decoded.snapshot.queue).toHaveLength(1);
    expect(decoded.snapshot.queue[0]?.artifact.name).toBe('ToggleFavorite');
    expect(decoded.snapshot.queue[0]?.optimistic).toEqual(togglePayload(true));
    expect(decoded.dropped).toBe(0);
  });

  it('refuses a payload that is not JSON', () => {
    expect(decodeSnapshot('{not json')).toEqual({
      ok: false,
      problem: 'the stored snapshot is not valid JSON',
    });
  });

  it('refuses a payload that is not an object', () => {
    expect(decodeSnapshot('[]')).toEqual({
      ok: false,
      problem: 'the stored snapshot is not an object',
    });
  });

  it('refuses another envelope version', () => {
    expect(decodeSnapshot(JSON.stringify({ v: 2, cache: cachePayload(), queue: [] }))).toEqual({
      ok: false,
      problem: 'the stored snapshot has version 2, expected 1',
    });
  });

  it('refuses an envelope with no readable cache', () => {
    expect(decodeSnapshot(JSON.stringify({ v: 1, queue: [] }))).toEqual({
      ok: false,
      problem: 'the stored snapshot has no readable cache payload',
    });
  });

  it('drops an unreadable queue entry and keeps the rest', () => {
    const decoded = decodeSnapshot(
      JSON.stringify({
        v: 1,
        cache: cachePayload(),
        queue: [
          { id: 'broken', artifact: { kind: 'query' }, variables: {} },
          storedEntry(),
          { id: 'no-variables', artifact: toggleFavoriteArtifact() },
        ],
        lastSyncedAt: 'yesterday',
      }),
    );
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }
    expect(decoded.dropped).toBe(2);
    expect(decoded.snapshot.queue).toHaveLength(1);
    // a non-numeric timestamp is not a timestamp
    expect(decoded.snapshot.lastSyncedAt).toBeNull();
  });

  it('keeps an entry with no optimistic payload', () => {
    const entry: Record<string, unknown> = { ...storedEntry() };
    delete entry['optimistic'];
    const decoded = decodeSnapshot(
      JSON.stringify({ v: 1, cache: cachePayload(), queue: [entry], lastSyncedAt: null }),
    );
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }
    expect(decoded.snapshot.queue[0]?.optimistic).toBeUndefined();
    expect(decoded.snapshot.queue[0]?.attempts).toBe(0);
  });
});

describe('persist and hydrate', () => {
  it('writes the confirmed cache and the queue under one key', async () => {
    const harness = createHarness();
    harness.transport.online = false;
    await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 }, optimistic: togglePayload(true) });
    await flushQueue();

    // the cache half is the confirmed state: the optimistic write is not in it
    const snapshot = decodedSnapshot(harness.adapter.read(DEFAULT_KEY) ?? '');
    expect(snapshot.cache.records['Species:1']).toBeUndefined();
    expect(snapshot.queue).toHaveLength(1);
    harness.dispose();
  });

  it('restores the cache and re-derives the queued local write', async () => {
    const adapter = recordingAdapter();
    const first = createHarness({ adapter });
    await first.local.hydrate();
    // seed a confirmed record through the normal pipeline, then go offline and queue a toggle
    await first.client.query(infoArtifact(), { variables: { id: 1 } });
    first.transport.online = false;
    await first.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 }, optimistic: togglePayload(true) });
    await flushQueue();
    expect(first.readSpecies()?.favorite).toBe(true);
    first.dispose();

    const second = createHarness({ adapter });
    second.transport.online = false;
    await second.local.hydrate();
    expect(second.local.status.pending).toBe(1);
    // the confirmed fields come from the snapshot, the local write from the queue
    expect(second.readSpecies()?.name).toBe('Bulbasaur');
    expect(second.readSpecies()?.favorite).toBe(true);
    expect(second.operations()).toEqual([]);
    second.dispose();
  });

  it('reports an unreadable snapshot and starts empty', async () => {
    const adapter = recordingAdapter({ [DEFAULT_KEY]: '{"v":9}' });
    const harness = createHarness({ adapter });
    const errors: string[] = [];
    harness.local.subscribe((event) => {
      if (event.type === 'error') {
        errors.push(event.payload.message);
      }
    });
    await harness.local.hydrate();
    expect(errors[0]).toMatch(/expected 1/);
    expect(harness.local.status.pending).toBe(0);
    harness.dispose();
  });

  it('reports a cache payload the runtime refuses, and leaves the queue alone', async () => {
    const adapter = recordingAdapter({
      [DEFAULT_KEY]: JSON.stringify({
        v: 1,
        cache: { ...cachePayload(), records: { 'Species:1': 'not a record' } },
        queue: [],
      }),
    });
    const harness = createHarness({ adapter });
    const errors: string[] = [];
    harness.local.subscribe((event) => {
      if (event.type === 'error') {
        errors.push(event.payload.message);
      }
    });
    await harness.local.hydrate();
    expect(errors[0]).toMatch(/the stored cache was refused/);
    harness.dispose();
  });

  it('reports a failed adapter read without throwing', async () => {
    const harness = createHarness({ adapter: brokenAdapter('get') });
    const errors: string[] = [];
    harness.local.subscribe((event) => {
      if (event.type === 'error') {
        errors.push(event.payload.message);
      }
    });
    await harness.local.hydrate();
    expect(errors[0]).toMatch(/the disk is gone/);
    // the store still works in memory: the queue accepts and holds the entry
    harness.transport.online = false;
    await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 }, optimistic: togglePayload(true) });
    await flushQueue();
    expect(harness.local.status.pending).toBe(1);
    harness.dispose();
  });

  it('reports a failed adapter write and keeps the queue', async () => {
    const harness = createHarness({ adapter: brokenAdapter('set') });
    harness.transport.online = false;
    const errors: string[] = [];
    harness.local.subscribe((event) => {
      if (event.type === 'error') {
        errors.push(event.payload.message);
      }
    });
    await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 }, optimistic: togglePayload(true) });
    await flushQueue();
    expect(errors.at(-1)).toMatch(/QuotaExceededError/);
    expect(harness.local.status.pending).toBe(1);
    // a storage failure does not park the queue: the entry is still deliverable
    harness.transport.online = true;
    await harness.local.flush();
    await flushQueue();
    expect(harness.local.status.pending).toBe(0);
    harness.dispose();
  });

  it('drops unreadable queue entries and reports the count', async () => {
    const adapter = recordingAdapter({
      [DEFAULT_KEY]: JSON.stringify({
        v: 1,
        cache: cachePayload(),
        queue: [{ id: 'broken' }],
        lastSyncedAt: null,
      }),
    });
    const harness = createHarness({ adapter });
    const errors: string[] = [];
    harness.local.subscribe((event) => {
      if (event.type === 'error') {
        errors.push(event.payload.message);
      }
    });
    await harness.local.hydrate();
    expect(errors[0]).toMatch(/1 queued mutation could not be replayed/);
    expect(harness.local.queue).toEqual([]);
    harness.dispose();
  });

  it('is a no-op on a host with no snapshot', async () => {
    const harness = createHarness({ adapter: recordingAdapter() });
    await harness.local.hydrate();
    expect(harness.local.status.pending).toBe(0);
    expect(harness.local.status.lastSyncedAt).toBeNull();
    harness.dispose();
  });
});
