import { describe, expect, it } from 'vitest';

import { createClient, type TransportFn } from '@flamme-graphql/runtime';
import { SnapshotEncoder } from '../src/encode.js';
import {
  DEFAULT_KEY,
  createLocalFirst,
  decodeSnapshot,
  encodeSnapshot,
  memoryAdapter,
  type LocalAdapter,
  type LocalLockManager,
  type LocalSnapshot,
} from '../src/index.js';
import { namespaceOf } from '../src/store.js';
import { infoArtifact, toggleFavoriteArtifact } from './fixture/documents.js';
import { togglePayload } from './fixture/harness.js';
import { fakeLocks } from './helpers.js';

function speciesPayload(name: string, favorite = false): Record<string, unknown> {
  return {
    species: { __typename: 'Species', id: 1, pokedexNumber: 1, name, favorite },
  };
}

function createScopedStore(options: {
  readonly adapter: LocalAdapter;
  readonly scope: string;
  readonly fetch: TransportFn;
  readonly keys?: Readonly<Record<string, readonly string[]>>;
  readonly schemaHash?: string;
  readonly user?: string;
  readonly online?: () => boolean;
  readonly locks?: LocalLockManager | null;
}) {
  const client = createClient({
    fetch: options.fetch,
    keys: options.keys ?? { Species: ['id'] },
    defaultKeys: ['id'],
    ...(options.schemaHash === undefined ? {} : { schemaHash: options.schemaHash }),
  });
  const local = createLocalFirst({
    client,
    adapter: options.adapter,
    scope: options.scope,
    ...(options.user === undefined ? {} : { user: options.user }),
    online: options.online ?? (() => false),
    events: null,
    locks: options.locks ?? null,
    channel: null,
  });
  return { client, local };
}

describe('local-first build scope rotation (FLM-15)', () => {
  it('discards stale cached build data on scope rotation while preserving and replaying the pending queue', async () => {
    const adapter = memoryAdapter();

    const build1 = createScopedStore({
      adapter,
      scope: 'build-1',
      fetch: async () => ({ data: speciesPayload('Build 1 Title') }),
    });
    await build1.client.query(infoArtifact(), { variables: { id: 1 } });
    await build1.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await build1.local.persist();
    expect(build1.local.queue).toHaveLength(1);
    build1.local.dispose();

    let build2InfoFetches = 0;
    let build2MutationsDelivered = 0;
    let online = false;

    const build2 = createScopedStore({
      adapter,
      scope: 'build-2',
      online: () => online,
      fetch: async (request) => {
        if (request.operationName === 'ToggleFavorite') {
          build2MutationsDelivered += 1;
          return { data: togglePayload(true) };
        }
        build2InfoFetches += 1;
        return { data: speciesPayload('Build 2 Title') };
      },
    });

    await build2.local.restore();

    expect(
      build2.client.cache.storage.get('Species:1', 'name', build2.client.cache.storage.baseLayer()),
    ).toBeUndefined();
    expect(build2.local.queue).toHaveLength(1);
    expect(build2.local.status.pending).toBe(1);
    expect(build2.local.status.error).toBeNull();

    const info = await build2.client.query(infoArtifact(), { variables: { id: 1 } });
    expect(build2InfoFetches).toBe(1);
    expect(info.data?.species?.name).toBe('Build 2 Title');
    expect(info.data?.species?.favorite).toBe(true);

    online = true;
    await build2.local.flush();
    expect(build2MutationsDelivered).toBe(1);
    expect(build2.local.queue).toHaveLength(0);
    await build2.local.persist();
    build2.local.dispose();

    let warmInfoFetches = 0;
    const warm = createScopedStore({
      adapter,
      scope: 'build-2',
      online: () => true,
      fetch: async () => {
        warmInfoFetches += 1;
        return { data: speciesPayload('Should Not Fetch', true) };
      },
    });
    await warm.local.restore();

    const warmInfo = await warm.client.query(infoArtifact(), { variables: { id: 1 } });
    expect(warmInfoFetches).toBe(0);
    expect(warmInfo.data?.species?.name).toBe('Build 2 Title');
    warm.local.dispose();
  });

  it('parks the queue if both local scope and cache key scope changed', async () => {
    const adapter = memoryAdapter();

    const old = createScopedStore({
      adapter,
      scope: 'build-1',
      fetch: async () => ({ data: speciesPayload('Build 1 Title') }),
    });
    await old.client.query(infoArtifact(), { variables: { id: 1 } });
    await old.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await old.local.persist();
    old.local.dispose();

    let delivered = 0;
    const next = createScopedStore({
      adapter,
      scope: 'build-2',
      keys: { Species: ['slug'] },
      online: () => true,
      fetch: async () => {
        delivered += 1;
        return { data: togglePayload(true) };
      },
    });
    await next.local.restore();

    expect(next.client.cache.storage.hasRecord('Species:1')).toBe(false);
    expect(next.local.queue).toHaveLength(1);
    expect(next.local.status.error?.kind).toBe('storage');
    expect(delivered).toBe(0);
    next.local.dispose();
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

    const old = createScopedStore({
      adapter,
      user: 'misty',
      scope: 'build-1',
      fetch: async () => ({ data: speciesPayload('StaleMistyBuild1') }),
    });
    await old.client.query(infoArtifact(), { variables: { id: 1 } });
    await old.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await old.local.persist();
    old.local.dispose();

    const next = createScopedStore({
      adapter,
      user: 'ash',
      scope: 'build-2',
      fetch: async () => ({ data: togglePayload(true) }),
    });
    await next.local.restore();

    await next.local.setUser('misty');

    expect(next.local.queue).toHaveLength(1);
    expect(next.client.cache.storage.get('Species:1', 'name')).toBeUndefined();
    const rawMisty = await adapter.get(namespaceOf(DEFAULT_KEY, 'misty'));
    const decodedMisty = decodeSnapshot(rawMisty ?? '');
    expect(decodedMisty.ok).toBe(true);
    expect(decodedMisty.ok ? decodedMisty.snapshot.scope : null).toBe('build-2');
    expect(decodedMisty.ok ? decodedMisty.snapshot.queue.length : 0).toBe(1);
    expect(
      decodedMisty.ok ? decodedMisty.snapshot.cache.records['Species:1'] : 'unexpected',
    ).toBeUndefined();
    next.local.dispose();
  });

  it('handles cross-tab coordinated adoption across rotated local scope and incompatible cache scope', async () => {
    const adapter = memoryAdapter();
    const locks = fakeLocks();

    const tab1 = createScopedStore({
      adapter,
      scope: 'build-1',
      schemaHash: 'schema-v1',
      locks,
      fetch: async () => ({ data: speciesPayload('OldTabBuild1') }),
    });
    await tab1.local.restore();
    await tab1.client.query(infoArtifact(), { variables: { id: 1 } });

    const tab2 = createScopedStore({
      adapter,
      scope: 'build-2',
      schemaHash: 'schema-v1',
      locks,
      fetch: async () => ({ data: togglePayload(true) }),
    });
    await tab2.local.restore();
    tab2.client.cache.storage.set(
      'Species:1',
      'name',
      'NewTabBuild2',
      tab2.client.cache.storage.baseLayer(),
    );

    await tab1.local.mutate(toggleFavoriteArtifact(), {
      variables: { id: 1 },
      optimistic: togglePayload(true),
    });
    await tab1.local.persist();

    await tab2.local.persist();
    expect(
      tab2.client.cache.storage.get('Species:1', 'name', tab2.client.cache.storage.baseLayer()),
    ).toBe('NewTabBuild2');
    expect(tab2.local.queue).toHaveLength(1);
    expect(tab2.local.queue[0]?.parked).toBeUndefined();
    const afterRotate = decodeSnapshot((await adapter.get(DEFAULT_KEY)) ?? '');
    expect(afterRotate.ok).toBe(true);
    expect(afterRotate.ok ? afterRotate.snapshot.scope : null).toBe('build-2');
    expect(afterRotate.ok ? afterRotate.snapshot.queue.length : 0).toBe(1);

    let tab3Sent = 0;
    const tab3 = createScopedStore({
      adapter,
      scope: 'build-3',
      schemaHash: 'schema-v2',
      online: () => true,
      locks,
      fetch: async () => {
        tab3Sent += 1;
        return { data: togglePayload(true) };
      },
    });
    await tab3.local.persist();
    await tab3.local.flush();

    expect(tab3.local.queue).toHaveLength(1);
    expect(tab3.local.queue[0]?.parked?.kind).toBe('storage');
    expect(tab3Sent).toBe(0);

    tab1.local.dispose();
    tab2.local.dispose();
    tab3.local.dispose();
  });
});
