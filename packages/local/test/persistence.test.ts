/**
 * Durability: the snapshot codec, `persist()`/`restore()` and the failure modes of the adapter.
 *
 * The invariant under test is the one the whole package rests on: the persisted cache is the
 * confirmed state, the persisted queue is the local intent, and nothing is ever applied twice.
 */
import { describe, expect, it } from 'vitest';

import { DEFAULT_KEY, decodeSnapshot, encodeSnapshot } from '../src/index.js';
import type { SerializedCache, StoredMutation } from '../src/index.js';
import type { Artifact } from '@flamme-graphql/runtime';

import { infoArtifact, setNameArtifact, toggleFavoriteArtifact } from './fixture/documents.js';
import { createHarness, flushQueue, togglePayload } from './fixture/harness.js';
import { brokenAdapter, decodedSnapshot, recordingAdapter, refusingAdapter } from './helpers.js';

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

/** An artifact with one text replaced in its JSON form, to spell a key the way an older compiler did. */
function respelled<T>(artifact: T, from: string, to: string): T {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the same artifact with one key re-spelled
  return JSON.parse(JSON.stringify(artifact).replaceAll(from, to)) as T;
}

/** The smallest cache payload `Cache.hydrate` accepts. */
function cachePayload(): SerializedCache {
  return {
    v: 2,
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
      v: 2,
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
    expect(decodeSnapshot(JSON.stringify({ v: 3, cache: cachePayload(), queue: [] }))).toEqual({
      ok: false,
      problem: 'the stored snapshot has version 3, expected 2',
    });
  });

  it('reads a version-1 envelope with its cache discarded and its queue kept', () => {
    const decoded = decodeSnapshot(
      JSON.stringify({
        v: 1,
        cache: {
          ...cachePayload(),
          v: 1,
          records: { 'Species:1': { id: 1, 'name(format: Slug)': 'x' } },
        },
        queue: [storedEntry()],
        lastSyncedAt: 4,
        confirmed: [{ id: 'done', data: { ok: true }, at: 3 }],
      }),
    );
    expect(decoded).toEqual({
      ok: true,
      snapshot: {
        v: 2,
        cache: { ...cachePayload(), records: {} },
        queue: [storedEntry()],
        lastSyncedAt: 4,
        confirmed: [{ id: 'done', data: { ok: true }, at: 3 }],
      },
      dropped: 0,
      discarded:
        'the stored snapshot has version 1, expected 2: its cache was discarded and its queued writes were kept',
    });
  });

  it('re-spells the enum literals in a version-1 queued artifact’s keys and nothing else', () => {
    const keys = [
      ['name(format: Slug)', 'name(format: "Slug")'],
      [
        'moves(sort: Desc, first: 2, after: $after)::paginated',
        'moves(sort: "Desc", first: 2, after: $after)::paginated',
      ],
      [
        'items(filter: {kind: Fire, tags: [A, B], on: true, off: null, n: -1.5e3}, q: "a, b: C")',
        'items(filter: {kind: "Fire", tags: ["A", "B"], on: true, off: null, n: -1.5e3}, q: "a, b: C")',
      ],
      ['label(text: "say \\"Hi\\": Ok")', 'label(text: "say \\"Hi\\": Ok")'],
      ['species', 'species'],
    ];
    const artifact = toggleFavoriteArtifact();
    const v1 = {
      ...artifact,
      selection: {
        fields: Object.fromEntries(
          keys.map(([before], index) => [
            `f${String(index)}`,
            {
              type: 'String',
              keyRaw: before,
              selection: { fields: { inner: { keyRaw: before } } },
            },
          ]),
        ),
      },
    };
    const decoded = decodeSnapshot(
      JSON.stringify({
        v: 1,
        cache: { ...cachePayload(), v: 1 },
        queue: [{ ...storedEntry(), artifact: v1 }],
      }),
    );
    if (!decoded.ok) {
      throw new Error(decoded.problem);
    }
    const fields = decoded.snapshot.queue[0]?.artifact.selection.fields ?? {};
    expect(
      Object.values(fields).map((field) => [
        field.keyRaw,
        field.selection?.fields?.['inner']?.keyRaw,
      ]),
    ).toEqual(keys.map(([, after]) => [after, after]));
    const current = decodeSnapshot(
      JSON.stringify({ v: 2, cache: cachePayload(), queue: [{ ...storedEntry(), artifact: v1 }] }),
    );
    expect(current.ok && current.snapshot.queue[0]?.artifact).toEqual(v1);
  });

  it('refuses an envelope with no readable cache', () => {
    expect(decodeSnapshot(JSON.stringify({ v: 2, queue: [] }))).toEqual({
      ok: false,
      problem: 'the stored snapshot has no readable cache payload',
    });
  });

  it('drops an unreadable queue entry and keeps the rest', () => {
    const decoded = decodeSnapshot(
      JSON.stringify({
        v: 2,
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
    expect(decoded.snapshot.lastSyncedAt).toBeNull();
  });

  it('keeps an entry with no optimistic payload', () => {
    const entry: Record<string, unknown> = { ...storedEntry() };
    delete entry['optimistic'];
    const decoded = decodeSnapshot(
      JSON.stringify({ v: 2, cache: cachePayload(), queue: [entry], lastSyncedAt: null }),
    );
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }
    expect(decoded.snapshot.queue[0]?.optimistic).toBeUndefined();
    expect(decoded.snapshot.queue[0]?.attempts).toBe(0);
  });
});

describe('persist and restore', () => {
  it('writes the confirmed cache and the queue under one key', async () => {
    const harness = createHarness();
    harness.transport.online = false;
    await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await flushQueue();

    const snapshot = decodedSnapshot(harness.adapter.read(DEFAULT_KEY) ?? '');
    expect(snapshot.cache.records['Species:1']).toBeUndefined();
    expect(snapshot.queue).toHaveLength(1);
    harness.dispose();
  });

  it('restores the cache and re-derives the queued local write', async () => {
    const adapter = recordingAdapter();
    const first = createHarness({ adapter });
    await first.local.restore();
    await first.client.query(infoArtifact(), { variables: { id: 1 } });
    first.transport.online = false;
    await first.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await flushQueue();
    expect(first.readSpecies()?.favorite).toBe(true);
    first.dispose();

    const second = createHarness({ adapter });
    second.transport.online = false;
    await second.local.restore();
    expect(second.local.status.pending).toBe(1);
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
    await harness.local.restore();
    expect(errors[0]).toMatch(/expected 2/);
    expect(harness.local.status.pending).toBe(0);
    harness.dispose();
  });

  it('reports a snapshot written before the enum key spelling changed, drops its cache and keeps its queue', async () => {
    const adapter = recordingAdapter({
      [DEFAULT_KEY]: JSON.stringify({
        v: 1,
        cache: {
          ...cachePayload(),
          v: 1,
          records: { 'Species:1': { id: 1, 'name(format: Slug)': 'x' } },
        },
        queue: [storedEntry()],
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
    harness.transport.online = false;
    await harness.local.restore();
    expect(errors[0]).toMatch(
      /version 1, expected 2: its cache was discarded and its queued writes were kept/,
    );
    expect(harness.local.status.pending).toBe(1);
    await harness.local.persist();
    const stored = decodeSnapshot(adapter.read(DEFAULT_KEY) ?? '');
    expect(stored.ok && stored.snapshot.v).toBe(2);
    expect(stored.ok && stored.snapshot.queue.map((entry) => entry.id)).toEqual([
      '1-0-ToggleFavorite',
    ]);
    expect(stored.ok && stored.discarded).toBeUndefined();
    harness.dispose();
  });

  it('replays a version-1 queued write under the keys today’s readers resolve', async () => {
    const nameKey = '"keyRaw":"name"';
    const v1SetName = respelled(setNameArtifact(), nameKey, '"keyRaw":"name(format: Slug)"');
    const slugInfo: Artifact<'query'> = respelled(
      infoArtifact(),
      nameKey,
      String.raw`"keyRaw":"name(format: \"Slug\")"`,
    );
    const adapter = recordingAdapter({
      [DEFAULT_KEY]: JSON.stringify({
        v: 1,
        cache: { ...cachePayload(), v: 1, records: {} },
        queue: [
          {
            ...storedEntry(),
            id: '1-0-SetName',
            artifact: v1SetName,
            variables: { id: 1, name: 'Ivysaur' },
            optimistic: undefined,
          },
        ],
        lastSyncedAt: null,
      }),
    });
    const harness = createHarness({ adapter });
    await harness.client.query(slugInfo, { variables: { id: 1 } });
    await harness.local.restore();
    await harness.local.flush();
    await flushQueue();

    expect(harness.local.status.pending).toBe(0);
    expect(harness.client.readQuery(slugInfo, { id: 1 }).data).toMatchObject({
      species: { name: 'Ivysaur' },
    });
    harness.dispose();
  });

  it('reports a cache payload the runtime refuses, and leaves the queue alone', async () => {
    const adapter = recordingAdapter({
      [DEFAULT_KEY]: JSON.stringify({
        v: 2,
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
    await harness.local.restore();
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
    await harness.local.restore();
    expect(errors[0]).toMatch(/the disk is gone/);
    harness.transport.online = false;
    await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await flushQueue();
    expect(harness.local.status.pending).toBe(1);
    harness.dispose();
  });

  it('delivers a write the adapter refused, once, and reports that it is not durable', async () => {
    const disk = refusingAdapter();
    const harness = createHarness({
      adapter: disk.adapter,
      retry: { initialDelayMs: 10, factor: 2 },
    });
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await flushQueue();

    expect(outcome.status).toBe('confirmed');
    expect(harness.operations()).toEqual(['ToggleFavorite']);
    expect(harness.transport.executions).toBe(1);
    expect(harness.local.status.pending).toBe(0);
    expect(harness.local.status.durable).toBe(false);
    expect(harness.local.status.error?.kind).toBe('storage');
    expect(
      harness.scheduled.filter((entry) => !entry.cancelled).map((entry) => entry.delayMs),
    ).toEqual([10]);

    disk.heal();
    await harness.fireRetry();
    expect(harness.local.status.durable).toBe(true);
    expect(harness.local.status.error).toBeNull();
    expect(harness.operations()).toEqual(['ToggleFavorite']);
    harness.dispose();
  });

  it('keeps a refused write queued in memory while offline, and delivers it once back online', async () => {
    const disk = refusingAdapter();
    const harness = createHarness({
      adapter: disk.adapter,
      retry: { initialDelayMs: 10, factor: 2 },
    });
    harness.transport.online = false;
    const outcome = await harness.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await flushQueue();

    expect(outcome.status).toBe('queued');
    expect(harness.local.status).toMatchObject({ pending: 1, durable: false });
    expect(harness.operations()).toEqual([]);

    harness.transport.online = true;
    await harness.local.flush();
    await flushQueue();

    expect(harness.operations()).toEqual(['ToggleFavorite']);
    expect(harness.transport.executions).toBe(1);
    expect(harness.local.status.pending).toBe(0);
    harness.dispose();
  });

  it('retries a refused write on the backoff until storage takes it again', async () => {
    const disk = refusingAdapter();
    const harness = createHarness({
      adapter: disk.adapter,
      retry: { initialDelayMs: 10, factor: 2 },
    });
    harness.transport.online = false;
    await harness.local.mutate(toggleFavoriteArtifact(), { variables: { id: 1 } });
    expect(harness.scheduled.map((entry) => entry.delayMs)).toEqual([10]);

    await harness.fireRetry();
    expect(harness.scheduled.map((entry) => entry.delayMs)).toEqual([10, 20]);
    expect(harness.local.status.durable).toBe(false);

    disk.heal();
    await harness.fireRetry();
    expect(harness.local.status).toMatchObject({ durable: true, error: null, pending: 1 });
    expect(decodedSnapshot(disk.adapter.read(DEFAULT_KEY) ?? '').queue).toHaveLength(1);
    harness.dispose();
  });

  it('drops unreadable queue entries and reports the count', async () => {
    const adapter = recordingAdapter({
      [DEFAULT_KEY]: JSON.stringify({
        v: 2,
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
    await harness.local.restore();
    expect(errors[0]).toMatch(/1 queued mutation could not be replayed/);
    expect(harness.local.queue).toEqual([]);
    harness.dispose();
  });

  it('is a no-op on a host with no snapshot', async () => {
    const harness = createHarness({ adapter: recordingAdapter() });
    await harness.local.restore();
    expect(harness.local.status.pending).toBe(0);
    expect(harness.local.status.lastSyncedAt).toBeNull();
    harness.dispose();
  });
});
