import { describe, expect, it } from 'vitest';

import {
  Cache,
  GarbageCollector,
  InMemoryStorage,
  type RecordId,
  type Variables,
} from '../../src/index.js';
import { CONFIG, infoArtifact, infoPayload, infoSelection, speciesPayload, spriteInfoSelection } from './fixture.js';

const VARIABLES: Variables = { id: 1 };
const SPECIES = 'Species:1';

describe('InMemoryStorage (§6.1)', () => {
  it('starts with exactly one base layer and a topLayer() pointing at it', () => {
    const storage = new InMemoryStorage();
    expect(storage.layers).toHaveLength(1);
    expect(storage.layers[0]?.id).toBe(0);
    expect(storage.layers[0]?.optimistic).toBe(false);
    expect(storage.topLayer()).toBe(storage.layers[0]);
  });

  it('creates layers with increasing ids and resolves only the topmost', () => {
    const storage = new InMemoryStorage();
    const base = storage.topLayer();
    const first = storage.createLayer(true);
    const second = storage.createLayer(true);
    expect(first.id).toBeGreaterThan(base.id);
    expect(second.id).toBeGreaterThan(first.id);
    storage.set('Species:1', 'name', 'layer', second);
    storage.set('Species:1', 'name', 'other', first);
    expect(storage.get('Species:1', 'name')).toBe('layer');

    // resolving merges the upper layer down: its value wins over the lower layer's
    storage.resolveLayer(second);
    expect(storage.get('Species:1', 'name')).toBe('layer');
    expect(storage.layers).toHaveLength(2);
    expect(() => storage.resolveLayer(base)).toThrow(/LIFO|topmost/);
  });

  it('a layer is a set of overrides: the base value is untouched until resolution', () => {
    const storage = new InMemoryStorage();
    const base = storage.topLayer();
    storage.set('Species:1', 'favorite', true, base);
    const layer = storage.createLayer(true);
    storage.set('Species:1', 'favorite', false, layer);
    expect(storage.get('Species:1', 'favorite')).toBe(false);
    expect(storage.get('Species:1', 'favorite', base)).toBe(true);

    storage.resolveLayer(layer);
    expect(storage.get('Species:1', 'favorite', base)).toBe(false);
  });

  it('a delete shadows lower layers and records() drops the record entirely', () => {
    const storage = new InMemoryStorage();
    const base = storage.topLayer();
    storage.set('Species:1', 'name', 'Bulbasaur', base);
    const layer = storage.createLayer(true);
    storage.deleteRecord('Species:1', layer);
    expect(storage.get('Species:1', 'name')).toBeUndefined();
    expect(storage.has('Species:1', 'name')).toBe(false);
    expect(storage.records().has('Species:1')).toBe(false);

    // a write in the same layer after the delete only exposes the written fields
    storage.set('Species:1', 'name', 'Only', layer);
    expect(storage.get('Species:1', 'name')).toBe('Only');
    expect(storage.has('Species:1', 'favorite')).toBe(false);

    storage.resolveLayer(layer);
    expect(storage.records().get('Species:1')).toEqual({ name: 'Only' });
  });

  it('resolving a layer merges its fields, links and deletions downward', () => {
    const storage = new InMemoryStorage();
    const base = storage.topLayer();
    storage.set('Species:1', 'name', 'Bulbasaur', base);
    storage.setLink('Species:1', 'evolution_chain', ['Species:1'], base);

    const layer = storage.createLayer(true);
    storage.set('Species:1', 'favorite', false, layer);
    storage.setLink('Species:1', 'evolution_chain', ['Species:1', 'Species:2'], layer);
    storage.resolveLayer(layer);

    expect(storage.records().get('Species:1')).toEqual({ name: 'Bulbasaur', favorite: false });
    expect(storage.getLink('Species:1', 'evolution_chain')).toEqual(['Species:1', 'Species:2']);
  });

  it('tracks the type index from the written `__typename` values', () => {
    const storage = new InMemoryStorage();
    const base = storage.topLayer();
    storage.set('Species:1', '__typename', 'Species', base);
    storage.set('Move:tackle', '__typename', 'Move', base);
    expect([...(storage.typeIndex.get('Species') ?? [])]).toEqual(['Species:1']);
    expect([...(storage.typeIndex.get('Move') ?? [])]).toEqual(['Move:tackle']);

    storage.deleteRecord('Move:tackle', base);
    expect(storage.typeIndex.get('Move')).toBeUndefined();
  });

  it('serialize()/hydrate()/reset() are total and independent of the layer stack', () => {
    const storage = new InMemoryStorage();
    const base = storage.topLayer();
    storage.set('Species:1', 'name', 'Bulbasaur', base);
    storage.setLink('Species:1', 'evolution_chain', ['Species:1'], base);
    const snapshot = storage.serialize();
    expect(snapshot).toEqual({
      records: { 'Species:1': { name: 'Bulbasaur' } },
      links: { 'Species:1': { evolution_chain: ['Species:1'] } },
    });

    const other = new InMemoryStorage();
    other.hydrate(snapshot);
    expect(other.serialize()).toEqual(snapshot);

    other.reset();
    expect(other.serialize()).toEqual({ records: {}, links: {} });
    expect(other.layers).toHaveLength(1);
  });

  it('getLink returns null for a missing link and the stored value otherwise', () => {
    const storage = new InMemoryStorage();
    expect(storage.getLink('Species:1', 'sprites')).toBeNull();
    storage.setLink('Species:1', 'sprites', null, storage.topLayer());
    expect(storage.getLink('Species:1', 'sprites')).toBeNull();
    expect(storage.has('Species:1', 'sprites')).toBe(true);
  });
});

/** A collector whose evictions are recorded into `evicted`, oldest first. */
const gc = (evicted: RecordId[][], options: { maxRecords?: number } = {}): GarbageCollector =>
  new GarbageCollector({
    maxRecords: options.maxRecords ?? 2,
    onEvict: (ids) => evicted.push([...ids]),
  });

describe('GarbageCollector (§6.11)', () => {
  it('evicts least-recently-touched first, deterministically', () => {
    const evicted: RecordId[][] = [];
    const collector = gc(evicted);
    // four touches over three records; the counter is an integer, never a clock
    for (const id of ['a', 'b', 'c', 'b']) {
      collector.touch(id);
      if (collector.recordCount > 2) {
        collector.collect();
      }
    }
    expect(evicted).toEqual([['a']]);
    expect(collector.recordCount).toBe(2);
  });

  it('ties are broken by record id, so the order never depends on insertion order', () => {
    const first: RecordId[][] = [];
    const second: RecordId[][] = [];
    // records nobody touched (a hydrated cache) all have counter 0: the order must still be total
    const a = new GarbageCollector({
      maxRecords: 1,
      records: () => ['m', 'z', 'a'],
      onEvict: (ids) => first.push([...ids]),
    });
    const b = new GarbageCollector({
      maxRecords: 1,
      records: () => ['a', 'z', 'm'],
      onEvict: (ids) => second.push([...ids]),
    });
    a.collect();
    b.collect();
    expect(first).toEqual([['a', 'm']]);
    expect(second).toEqual([['a', 'm']]);
  });

  it('pins protect a record until unpinned', () => {
    const evicted: RecordId[][] = [];
    const collector = gc(evicted);
    collector.pin('a');
    collector.touch('a');
    collector.touch('b');
    collector.touch('c');
    collector.collect();
    expect(evicted).toEqual([['b']]);

    collector.unpin('a');
    collector.touch('c');
    collector.touch('d');
    collector.collect();
    expect(evicted).toEqual([['b'], ['a']]);
  });

  it('does nothing while the record count is within the budget', () => {
    const evicted: RecordId[][] = [];
    const collector = gc(evicted, { maxRecords: 10 });
    collector.touch('a');
    collector.touch('b');
    collector.collect();
    expect(evicted).toEqual([]);
    expect(collector.recordCount).toBe(2);
  });

  it('the default budget is 10 000 records', () => {
    const collector = new GarbageCollector();
    collector.touch('a');
    expect(collector.recordCount).toBe(1);
    collector.collect();
    expect(collector.recordCount).toBe(1);
  });
});

describe('§6.11 — the cache wires GC to its pins', () => {
  it('a subscribed record is pinned; an unrelated one is evicted', () => {
    const cache = new Cache({ ...CONFIG, gc: { maxRecords: 3 } });
    cache.registerFragment('SpriteInfo', spriteInfoSelection);
    // the subscription is the pin, and it exists before the record does
    cache.subscribe({
      key: `${SPECIES}::sprite-hash`,
      rootType: 'Species',
      selection: spriteInfoSelection,
      parentID: SPECIES,
      variables: () => VARIABLES,
      onMessage: () => {},
    });
    cache.write({ selection: infoSelection, data: { species: speciesPayload({ id: 1 }) }, variables: VARIABLES });
    cache.write({ selection: infoSelection, data: { species: speciesPayload({ id: 5 }) }, variables: VARIABLES });
    cache.gc.collect();

    expect(cache.storage.records().has(SPECIES)).toBe(true);
    expect(cache.storage.records().has('Species:5')).toBe(false);
  });

  it('a record referenced by a page snapshot is pinned', () => {
    const cache = new Cache({ ...CONFIG, gc: { maxRecords: 6 } });
    cache.registerFragment('SpriteInfo', spriteInfoSelection);
    cache.write({ selection: infoSelection, data: infoPayload(), variables: VARIABLES });
    const page = cache.capturePage(infoArtifact(), VARIABLES);
    const pageId = page?.ids[0] ?? '';
    expect(pageId).not.toBe('');

    // push the cache over its budget with unrelated records
    const minimal = {
      fields: {
        __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
        name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
      },
    };
    for (const id of [10, 11, 12]) {
      cache.write({
        selection: minimal,
        data: { __typename: 'Species', name: `extra-${id}` },
        parent: `Species:${id}`,
        variables: {},
      });
    }
    cache.gc.collect();

    // the page's connection record survived; the oldest unpinned record did not
    expect(cache.storage.records().has(pageId)).toBe(true);
    expect(cache.storage.records().has('Species:1')).toBe(false);
  });
});
