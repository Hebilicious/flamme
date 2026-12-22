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
  const { fetchedAt: _fetchedAt, ...rest } = cache.serialize();
  return rest;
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

  it('folds schemaHash into the derived scope so a schema change with identical keys rejects old snapshots', () => {
    const schemaA = createClient({
      fetch: async () => ({ data: null }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
      schemaHash: 'schema-hash-v1',
    });
    schemaA.cache.write({ selection: infoSelection, data: infoPayload(), variables: { id: 1 } });
    const snapshot = schemaA.serialize();

    const schemaB = createClient({
      fetch: async () => ({ data: null }),
      keys: { Species: ['id'] },
      defaultKeys: ['id'],
      schemaHash: 'schema-hash-v2',
    });

    expect(schemaA.cache.scope).not.toBe(schemaB.cache.scope);
    const error = thrownBy(() => schemaB.hydrate(snapshot), SnapshotScopeMismatchError);
    expect(error.code).toBe('FLM4022');
    expect(error.found).toBe(schemaA.cache.scope);
    expect(error.expected).toBe(schemaB.cache.scope);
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

  it('enforces aggregate maxBytes before JSON.parse on hydrateJSON and cumulatively across object hydration', () => {
    const cache = new Cache(CONFIG);
    const before = stateOf(cache);

    const unparseableOversized = '{not valid json ' + 'x'.repeat(256);
    const jsonError = thrownBy(
      () => cache.hydrateJSON(unparseableOversized, { limits: { maxBytes: 64 } }),
      SnapshotLimitExceededError,
    );
    expect(jsonError.code).toBe('FLM4023');
    expect(jsonError.limit).toBe('maxBytes');
    expect(jsonError.max).toBe(64);
    expect(stateOf(cache)).toEqual(before);

    const manySmallRecords: Record<string, Record<string, unknown>> = {};
    for (let index = 0; index < 30; index += 1) {
      manySmallRecords[`Species:${index}`] = {
        __typename: 'Species',
        id: index,
        name: `Pokemon-${index}`,
      };
    }
    const bigObjectSnapshot: SerializedCache = {
      v: 2,
      compiler: '0.0.0',
      scope: cache.scope,
      records: manySmallRecords,
      links: {},
      lists: {},
      pages: {},
      fetchedAt: 10,
    };

    const objectError = thrownBy(
      () => cache.hydrate(bigObjectSnapshot, { limits: { maxBytes: 256 } }),
      SnapshotLimitExceededError,
    );
    expect(objectError.code).toBe('FLM4023');
    expect(objectError.limit).toBe('maxBytes');
    expect(objectError.max).toBe(256);
    expect(stateOf(cache)).toEqual(before);
  });
});

describe('snapshot hydration merge modes (FLM-13)', () => {
  it('defaults to preserve: fills missing fields and links on existing records without overwriting or touching optimistic layers', () => {
    const cache = new Cache(CONFIG);
    cache.storage.set('Species:1', 'name', 'FreshServer', cache.storage.baseLayer());
    cache.storage.setLink('Species:1', 'primary', 'Species:10', cache.storage.baseLayer());
    const optimistic = cache.createLayer(true);
    cache.storage.set('Species:1', 'favorite', true, optimistic);

    const incoming: SerializedCache = {
      v: 2,
      compiler: '0.0.0',
      scope: cache.scope,
      records: {
        'Species:1': { name: 'OlderSnapshot', summary: 'FilledFromSnapshot' },
        'Species:2': { name: 'AddedFromSnapshot' },
      },
      links: {
        'Species:1': { primary: 'Species:99', evolution: 'Species:2' },
      },
      lists: {},
      pages: {},
      fetchedAt: 10,
    };

    cache.hydrate(incoming);

    expect(cache.storage.get('Species:1', 'name', cache.storage.baseLayer())).toBe('FreshServer');
    expect(cache.storage.get('Species:1', 'summary', cache.storage.baseLayer())).toBe(
      'FilledFromSnapshot',
    );
    expect(cache.storage.getLink('Species:1', 'primary', cache.storage.baseLayer())).toBe(
      'Species:10',
    );
    expect(cache.storage.getLink('Species:1', 'evolution', cache.storage.baseLayer())).toBe(
      'Species:2',
    );
    expect(cache.storage.get('Species:2', 'name', cache.storage.baseLayer())).toBe(
      'AddedFromSnapshot',
    );
    expect(cache.storage.get('Species:1', 'favorite')).toBe(true);
    expect(cache.storage.layers).toHaveLength(2);
  });

  it('replace resets the base layer and obsolete base lists while leaving optimistic layers untouched', () => {
    const cache = new Cache(CONFIG);
    cache.storage.set('Species:1', 'name', 'FreshServer', cache.storage.baseLayer());
    cache.storage.set('Species:99', 'name', 'OnlyInMemory', cache.storage.baseLayer());
    cache.lists.register(
      'Obsolete_List',
      { name: 'Obsolete_List', type: 'Species', connection: false },
      { region: 'kanto' },
    );
    cache.lists.seed('Obsolete_List', ['Species:99'], cache.storage.baseLayer());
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
      lists: {
        Fresh_List: { type: 'Species', connection: false, ids: ['Species:2'] },
      },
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
    expect(cache.lists.has('Obsolete_List')).toBe(false);
    expect(Object.keys(cache.serialize().lists)).toEqual(['Fresh_List']);
    expect(cache.storage.get('Species:1', 'favorite')).toBe(true);
    expect(cache.storage.layers).toHaveLength(2);
  });

  it('hydrates null slots inside link arrays and rejects invalid link array entries', () => {
    const cache = new Cache(CONFIG);
    const valid: SerializedCache = {
      v: 2,
      compiler: '0.0.0',
      scope: cache.scope,
      records: {
        'Species:1': { name: 'Bulbasaur' },
        'Species:2': { name: 'Ivysaur' },
      },
      links: {
        _ROOT_: { team: ['Species:1', null, 'Species:2'] },
      },
      lists: {},
      pages: {},
      fetchedAt: 10,
    };
    cache.hydrate(valid);
    expect(cache.storage.getLink('_ROOT_', 'team', cache.storage.baseLayer())).toEqual([
      'Species:1',
      null,
      'Species:2',
    ]);

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional malformed snapshot for validation test
    const invalid = {
      ...valid,
      links: {
        _ROOT_: { team: ['Species:1', 42] },
      },
    } as unknown as SerializedCache;
    expect(() => cache.hydrate(invalid)).toThrow(/not a record id, an id array or null/);
  });
});
