/**
 * Regression proofs for FLM-15: rotating `local: { scope }` discards stale build-time cached data
 * while preserving and replaying the pending mutation queue.
 */
import { describe, expect, it } from 'vitest';

import { createClient } from '@flamme/runtime';
import { SnapshotEncoder } from '../src/encode.js';
import {
  DEFAULT_KEY,
  createLocalFirst,
  decodeSnapshot,
  encodeSnapshot,
  memoryAdapter,
  type LocalLockManager,
  type LocalSnapshot,
} from '../src/index.js';
import { namespaceOf } from '../src/store.js';
import { infoArtifact, toggleFavoriteArtifact } from './fixture/documents.js';
import { togglePayload } from './fixture/harness.js';

function serialLocks(): LocalLockManager {
  const queues = new Map<string, Promise<void>>();
  return {
    async request(name: string, run: () => Promise<void>): Promise<void> {
      const prior = queues.get(name) ?? Promise.resolve();
      let release: (() => void) | undefined;
      const current = new Promise<void>((resolve) => {
        release = resolve;
      });
      queues.set(name, current);
      await prior;
      try {
        await run();
      } finally {
        release?.();
      }
    },
  };
}

describe('local-first build scope rotation (FLM-15)', () => {
  it('discards stale cached build data on scope rotation while preserving and replaying the pending queue', async () => {
    const adapter = memoryAdapter();

    const build1Client = createClient({
      fetch: async () => ({
        data: {
          species: {
            __typename: 'Species',
            id: 1,
            pokedexNumber: 1,
            name: 'Build 1 Title',
            favorite: false,
          },
        },
      }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    const build1Local = createLocalFirst({
      client: build1Client,
      adapter,
      scope: 'build-1',
      online: () => false,
      events: null,
      locks: null,
      channel: null,
    });
    await build1Client.query(infoArtifact(), { variables: { id: 1 } });
    await build1Local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await build1Local.persist();
    expect(build1Local.queue).toHaveLength(1);
    build1Local.dispose();

    let build2InfoFetches = 0;
    let build2MutationsDelivered = 0;
    let online = false;

    const build2Client = createClient({
      fetch: async (request) => {
        if (request.operationName === 'ToggleFavorite') {
          build2MutationsDelivered += 1;
          return { data: togglePayload(true) };
        }
        build2InfoFetches += 1;
        return {
          data: {
            species: {
              __typename: 'Species',
              id: 1,
              pokedexNumber: 1,
              name: 'Build 2 Title',
              favorite: false,
            },
          },
        };
      },
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    const build2Local = createLocalFirst({
      client: build2Client,
      adapter,
      scope: 'build-2',
      online: () => online,
      events: null,
      locks: null,
      channel: null,
    });

    await build2Local.restore();

    expect(
      build2Client.cache.storage.get('Species:1', 'name', build2Client.cache.storage.baseLayer()),
    ).toBeUndefined();
    expect(build2Local.queue).toHaveLength(1);
    expect(build2Local.status.pending).toBe(1);
    expect(build2Local.status.error).toBeNull();

    const info = await build2Client.query(infoArtifact(), { variables: { id: 1 } });
    expect(build2InfoFetches).toBe(1);
    expect(info.data?.species?.name).toBe('Build 2 Title');
    expect(info.data?.species?.favorite).toBe(true);

    online = true;
    await build2Local.flush();
    expect(build2MutationsDelivered).toBe(1);
    expect(build2Local.queue).toHaveLength(0);
    await build2Local.persist();
    build2Local.dispose();

    let warmInfoFetches = 0;
    const warmClient = createClient({
      fetch: async () => {
        warmInfoFetches += 1;
        return {
          data: {
            species: {
              __typename: 'Species',
              id: 1,
              pokedexNumber: 1,
              name: 'Should Not Fetch',
              favorite: true,
            },
          },
        };
      },
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    const warmLocal = createLocalFirst({
      client: warmClient,
      adapter,
      scope: 'build-2',
      online: () => true,
      events: null,
      locks: null,
      channel: null,
    });
    await warmLocal.restore();

    const warmInfo = await warmClient.query(infoArtifact(), { variables: { id: 1 } });
    expect(warmInfoFetches).toBe(0);
    expect(warmInfo.data?.species?.name).toBe('Build 2 Title');
    warmLocal.dispose();
  });

  it('parks the queue if both local scope and cache key scope changed', async () => {
    const adapter = memoryAdapter();

    const oldClient = createClient({
      fetch: async () => ({
        data: {
          species: {
            __typename: 'Species',
            id: 1,
            pokedexNumber: 1,
            name: 'Build 1 Title',
            favorite: false,
          },
        },
      }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    const oldLocal = createLocalFirst({
      client: oldClient,
      adapter,
      scope: 'build-1',
      online: () => false,
      events: null,
      locks: null,
      channel: null,
    });
    await oldClient.query(infoArtifact(), { variables: { id: 1 } });
    await oldLocal.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await oldLocal.persist();
    oldLocal.dispose();

    let delivered = 0;
    const nextClient = createClient({
      fetch: async () => {
        delivered += 1;
        return { data: togglePayload(true) };
      },
      keys: { Species: ['slug'] },
      defaultKeys: ['id'],
    });
    const nextLocal = createLocalFirst({
      client: nextClient,
      adapter,
      scope: 'build-2',
      online: () => true,
      events: null,
      locks: null,
      channel: null,
    });
    await nextLocal.restore();

    expect(nextClient.cache.storage.hasRecord('Species:1')).toBe(false);
    expect(nextLocal.queue).toHaveLength(1);
    expect(nextLocal.status.error?.kind).toBe('storage');
    expect(delivered).toBe(0);
    nextLocal.dispose();
  });

  it('encodes and decodes local snapshot scope identically across codec and incremental encoder', () => {
    const snapshot: LocalSnapshot = {
      v: 2,
      scope: 'content-sha-abc',
      cache: {
        v: 2,
        compiler: '0.0.0',
        scope: 's2:0000000000000000',
        records: { 'Species:1': { id: 1, name: 'Bulbasaur' } },
        links: {},
        lists: {},
        pages: {},
        fetchedAt: 10,
      },
      queue: [],
      lastSyncedAt: null,
    };

    const encoded = encodeSnapshot(snapshot);
    const encoder = new SnapshotEncoder('content-sha-abc');
    encoder.reset(snapshot.cache, snapshot.queue, snapshot.lastSyncedAt);
    expect(encoder.encode()).toBe(encoded);

    const decoded = decodeSnapshot(encoded);
    if (!decoded.ok) {
      throw new Error(`expected decoded snapshot, got: ${decoded.problem}`);
    }
    expect(decoded.snapshot.scope).toBe('content-sha-abc');
  });

  it('persists a rotated scope after offline setUser() once switching finishes', async () => {
    const adapter = memoryAdapter();

    const oldClient = createClient({
      fetch: async () => ({
        data: {
          species: { __typename: 'Species', id: 1, name: 'StaleMistyBuild1', favorite: false },
        },
      }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    const oldLocal = createLocalFirst({
      client: oldClient,
      adapter,
      user: 'misty',
      scope: 'build-1',
      online: () => false,
      events: null,
      locks: null,
      channel: null,
    });
    await oldClient.query(infoArtifact(), { variables: { id: 1 } });
    await oldLocal.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await oldLocal.persist();
    oldLocal.dispose();

    const newClient = createClient({
      fetch: async () => ({ data: togglePayload(true) }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
    });
    const newLocal = createLocalFirst({
      client: newClient,
      adapter,
      user: 'ash',
      scope: 'build-2',
      online: () => false,
      events: null,
      locks: null,
      channel: null,
    });
    await newLocal.restore();

    await newLocal.setUser('misty');

    expect(newLocal.queue).toHaveLength(1);
    expect(newClient.cache.storage.get('Species:1', 'name')).toBeUndefined();
    const rawMisty = await adapter.get(namespaceOf(DEFAULT_KEY, 'misty'));
    const decodedMisty = decodeSnapshot(rawMisty ?? '');
    expect(decodedMisty.ok).toBe(true);
    expect(decodedMisty.ok ? decodedMisty.snapshot.scope : null).toBe('build-2');
    expect(decodedMisty.ok ? decodedMisty.snapshot.queue.length : 0).toBe(1);
    expect(decodedMisty.ok ? decodedMisty.snapshot.cache.records['Species:1'] : 'unexpected').toBeUndefined();
    newLocal.dispose();
  });

  it('handles cross-tab coordinated adoption across rotated local scope and incompatible cache scope', async () => {
    const adapter = memoryAdapter();
    const locks = serialLocks();

    const tab1Client = createClient({
      fetch: async () => ({
        data: {
          species: { __typename: 'Species', id: 1, name: 'OldTabBuild1', favorite: false },
        },
      }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
      schemaHash: 'schema-v1',
    });
    const tab1 = createLocalFirst({
      client: tab1Client,
      adapter,
      scope: 'build-1',
      online: () => false,
      events: null,
      locks,
      channel: null,
    });
    await tab1.restore();
    await tab1Client.query(infoArtifact(), { variables: { id: 1 } });

    const tab2Client = createClient({
      fetch: async () => ({ data: togglePayload(true) }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
      schemaHash: 'schema-v1',
    });
    const tab2 = createLocalFirst({
      client: tab2Client,
      adapter,
      scope: 'build-2',
      online: () => false,
      events: null,
      locks,
      channel: null,
    });
    await tab2.restore();
    tab2Client.cache.storage.set('Species:1', 'name', 'NewTabBuild2', tab2Client.cache.storage.baseLayer());

    await tab1.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await tab1.persist();

    await tab2.persist();
    expect(tab2Client.cache.storage.get('Species:1', 'name', tab2Client.cache.storage.baseLayer())).toBe(
      'NewTabBuild2',
    );
    expect(tab2.queue).toHaveLength(1);
    expect(tab2.queue[0]?.parked).toBeUndefined();
    const afterRotate = decodeSnapshot((await adapter.get(DEFAULT_KEY)) ?? '');
    expect(afterRotate.ok).toBe(true);
    expect(afterRotate.ok ? afterRotate.snapshot.scope : null).toBe('build-2');
    expect(afterRotate.ok ? afterRotate.snapshot.queue.length : 0).toBe(1);

    let tab3Sent = 0;
    const tab3Client = createClient({
      fetch: async () => {
        tab3Sent += 1;
        return { data: togglePayload(true) };
      },
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
      schemaHash: 'schema-v2',
    });
    const tab3 = createLocalFirst({
      client: tab3Client,
      adapter,
      scope: 'build-3',
      online: () => true,
      events: null,
      locks,
      channel: null,
    });
    await tab3.persist();
    await tab3.flush();

    expect(tab3.queue).toHaveLength(1);
    expect(tab3.queue[0]?.parked?.kind).toBe('storage');
    expect(tab3Sent).toBe(0);

    tab1.dispose();
    tab2.dispose();
    tab3.dispose();
  });
});
