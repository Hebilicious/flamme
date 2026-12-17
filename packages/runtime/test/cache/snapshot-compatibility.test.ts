/**
 * Regression and contract proofs for FLM-13: snapshot scope, size limits, and merge modes.
 */
import { describe, expect, it } from 'vitest';

import {
  Cache,
  DEFAULT_SNAPSHOT_LIMITS,
  SnapshotLimitExceededError,
  SnapshotScopeMismatchError,
  computeSnapshotScope,
  createClient,
  type SerializedCache,
} from '../../src/index.js';
import { thrownBy } from './assert.js';
import { CONFIG, infoPayload, infoSelection } from './fixture.js';

function seeded(config = CONFIG): Cache {
  const cache = new Cache(config);
  cache.write({ selection: infoSelection, data: infoPayload(), variables: { id: 1 } });
  return cache;
}

function stateOf(cache: Cache): Omit<SerializedCache, 'fetchedAt'> {
  const snapshot = cache.serialize();
  return {
    v: snapshot.v,
    compiler: snapshot.compiler,
    ...(snapshot.scope === undefined ? {} : { scope: snapshot.scope }),
    records: snapshot.records,
    links: snapshot.links,
    lists: snapshot.lists,
    pages: snapshot.pages,
  };
}

describe('snapshot scope compatibility (FLM-13)', () => {
  it('derives a deterministic scope from keys and rejects a snapshot when key config changes', () => {
    const first = seeded({ keys: { Species: ['id'] }, defaultKeys: ['id'] });
    const snapshot = first.serialize();
    expect(typeof snapshot.scope).toBe('string');
    expect(snapshot.scope).toBe(
      computeSnapshotScope({ keys: { Species: ['id'] }, defaultKeys: ['id'] }),
    );

    const changed = new Cache({ keys: { Species: ['slug'] }, defaultKeys: ['id'] });
    changed.storage.set('Species:ivysaur', 'slug', 'ivysaur', changed.storage.baseLayer());
    const before = stateOf(changed);

    const error = thrownBy(() => changed.hydrate(snapshot), SnapshotScopeMismatchError);
    expect(error.code).toBe('FLM4022');
    expect(error.found).toBe(snapshot.scope);
    expect(error.expected).toBe(changed.scope);
    expect(stateOf(changed)).toEqual(before);
  });

  it('honors an explicit scope override on CacheConfig and ClientConfig', () => {
    const clientA = createClient({
      fetch: async () => ({ data: null }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
      scope: 'build-1',
    });
    clientA.cache.write({ selection: infoSelection, data: infoPayload(), variables: { id: 1 } });
    const snapshot = clientA.serialize();
    expect(snapshot.scope).toBe('build-1');

    const clientB = createClient({
      fetch: async () => ({ data: null }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
      scope: 'build-2',
    });

    const error = thrownBy(() => clientB.hydrate(snapshot), SnapshotScopeMismatchError);
    expect(error.code).toBe('FLM4022');
    expect(error.found).toBe('build-1');
    expect(error.expected).toBe('build-2');

    const legacyUnscoped: SerializedCache = {
      v: 2,
      compiler: '0.0.0',
      records: {},
      links: {},
      lists: {},
      pages: {},
      fetchedAt: 1,
    };
    const missingScope = thrownBy(
      () => clientB.hydrate(legacyUnscoped),
      SnapshotScopeMismatchError,
    );
    expect(missingScope.code).toBe('FLM4022');
    expect(missingScope.found).toBeNull();
    expect(missingScope.expected).toBe('build-2');
  });

  it('enforces scope on hydrateJSON as well', () => {
    const first = new Cache({ keys: { Species: ['id'] }, defaultKeys: ['id'] });
    first.storage.set('Species:1', 'id', 1, first.storage.baseLayer());
    first.storage.set('Species:1', 'name', 'Bulbasaur', first.storage.baseLayer());
    first.storage.set('Species:2', 'id', 2, first.storage.baseLayer());
    first.storage.set('Species:2', 'name', 'Ivysaur', first.storage.baseLayer());
    const encoded = first.serializeJSON();

    const changed = new Cache({ keys: { Species: ['slug'] }, defaultKeys: ['id'] });
    const error = thrownBy(() => changed.hydrateJSON(encoded), SnapshotScopeMismatchError);
    expect(error.code).toBe('FLM4022');
  });
});

describe('snapshot hydration limits (FLM-13)', () => {
  it('rejects oversized record counts, collections, nesting depth, and strings without mutating the cache', () => {
    const target = seeded();
    const before = stateOf(target);
    const baseSnapshot = seeded().serialize();

    const tooManyRecords = thrownBy(
      () => target.hydrate(baseSnapshot, { limits: { maxRecords: 1 } }),
      SnapshotLimitExceededError,
    );
    expect(tooManyRecords.code).toBe('FLM4023');
    expect(tooManyRecords.limit).toBe('maxRecords');
    expect(tooManyRecords.max).toBe(1);
    expect(stateOf(target)).toEqual(before);

    const longStringSnapshot: SerializedCache = {
      ...baseSnapshot,
      records: {
        'Species:9': {
          __typename: 'Species',
          id: 9,
          bio: 'x'.repeat(DEFAULT_SNAPSHOT_LIMITS.maxStringLength + 1),
        },
      },
    };
    const tooLong = thrownBy(() => target.hydrate(longStringSnapshot), SnapshotLimitExceededError);
    expect(tooLong.code).toBe('FLM4023');
    expect(tooLong.limit).toBe('maxStringLength');
    expect(tooLong.max).toBe(DEFAULT_SNAPSHOT_LIMITS.maxStringLength);
    expect(stateOf(target)).toEqual(before);

    const hugeCollectionSnapshot: SerializedCache = {
      ...baseSnapshot,
      links: {
        _ROOT_: {
          favorites: Array.from({ length: 12 }, (_, index) => `Species:${index}`),
        },
      },
    };
    const tooManyItems = thrownBy(
      () => target.hydrate(hugeCollectionSnapshot, { limits: { maxCollectionLength: 10 } }),
      SnapshotLimitExceededError,
    );
    expect(tooManyItems.code).toBe('FLM4023');
    expect(tooManyItems.limit).toBe('maxCollectionLength');
    expect(tooManyItems.actual).toBe(12);
    expect(tooManyItems.max).toBe(10);

    const deepValue = { a: { b: { c: { d: { e: 'leaf' } } } } };
    const deepSnapshot: SerializedCache = {
      ...baseSnapshot,
      records: { 'Species:9': { __typename: 'Species', id: 9, nested: deepValue } },
    };
    const tooDeep = thrownBy(
      () => target.hydrate(deepSnapshot, { limits: { maxDepth: 3 } }),
      SnapshotLimitExceededError,
    );
    expect(tooDeep.code).toBe('FLM4023');
    expect(tooDeep.limit).toBe('maxDepth');
  });
});

describe('snapshot hydration merge modes (FLM-13)', () => {
  it('defaults to preserve: keeps existing base records, adds missing ones, and never touches optimistic layers', () => {
    const cache = new Cache(CONFIG);
    cache.storage.set('Species:1', 'name', 'FreshServer', cache.storage.baseLayer());
    const optimistic = cache.createLayer(true);
    cache.storage.set('Species:1', 'favorite', true, optimistic);

    const incoming: SerializedCache = {
      v: 2,
      compiler: '0.0.0',
      scope: cache.scope,
      records: {
        'Species:1': { name: 'OlderSnapshot' },
        'Species:2': { name: 'AddedFromSnapshot' },
      },
      links: {},
      lists: {},
      pages: {},
      fetchedAt: 10,
    };

    cache.hydrate(incoming);

    expect(cache.storage.get('Species:1', 'name', cache.storage.baseLayer())).toBe('FreshServer');
    expect(cache.storage.get('Species:2', 'name', cache.storage.baseLayer())).toBe(
      'AddedFromSnapshot',
    );
    expect(cache.storage.get('Species:1', 'favorite')).toBe(true);
    expect(cache.storage.layers).toHaveLength(2);
  });

  it('replace resets the base layer to the snapshot while leaving optimistic layers untouched', () => {
    const cache = new Cache(CONFIG);
    cache.storage.set('Species:1', 'name', 'FreshServer', cache.storage.baseLayer());
    cache.storage.set('Species:99', 'name', 'OnlyInMemory', cache.storage.baseLayer());
    const optimistic = cache.createLayer(true);
    cache.storage.set('Species:1', 'favorite', true, optimistic);

    const incoming: SerializedCache = {
      v: 2,
      compiler: '0.0.0',
      scope: cache.scope,
      records: {
        'Species:1': { name: 'ReplacedFromSnapshot' },
        'Species:2': { name: 'AddedFromSnapshot' },
      },
      links: {},
      lists: {},
      pages: {},
      fetchedAt: 10,
    };

    cache.hydrate(incoming, { merge: 'replace' });

    expect(cache.storage.get('Species:1', 'name', cache.storage.baseLayer())).toBe(
      'ReplacedFromSnapshot',
    );
    expect(cache.storage.get('Species:2', 'name', cache.storage.baseLayer())).toBe(
      'AddedFromSnapshot',
    );
    expect(cache.storage.hasRecord('Species:99', cache.storage.baseLayer())).toBe(false);
    expect(cache.storage.get('Species:1', 'favorite')).toBe(true);
    expect(cache.storage.layers).toHaveLength(2);
  });
});
