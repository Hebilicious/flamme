import { beforeEach, describe, expect, it } from 'vitest';

import { Cache, UnknownListError, type Variables } from '../../src/index.js';
import { thrownBy } from './assert.js';
import {
  CONFIG,
  favoritesSelection,
  infoPayload,
  infoSelection,
  speciesSelection,
  spriteInfoSelection,
} from './fixture.js';

const VARIABLES: Variables = { id: 1 };
const SPECIES = 'Species:1';

function seededCache(): Cache {
  const cache = new Cache(CONFIG);
  cache.registerFragment('SpriteInfo', spriteInfoSelection);
  cache.write({ selection: infoSelection, data: infoPayload(), variables: VARIABLES });
  return cache;
}

const snapshot = (cache: Cache): string => JSON.stringify(cache.serialize());

/** A cache whose `FavoriteSpecies` list holds two entries. */
function favoritesCache(): Cache {
  const cache = new Cache(CONFIG);
  cache.write({
    selection: favoritesSelection,
    data: {
      favorites: [
        { __typename: 'Species', id: 1, name: 'Bulbasaur' },
        { __typename: 'Species', id: 2, name: 'Ivysaur' },
      ],
    },
    variables: {},
  });
  return cache;
}

function readFavorite(cache: Cache): unknown {
  return cache.read<Record<string, unknown>>({
    selection: speciesSelection,
    parent: SPECIES,
    variables: VARIABLES,
    mask: false,
  }).data?.['favorite'];
}

describe('property 4 — optimistic layers (§6.2)', () => {
  let cache: Cache;

  beforeEach(() => {
    cache = seededCache();
  });

  it('writes inside a layer are visible to reads layered over the base', () => {
    const layer = cache.createLayer(true);
    cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, favorite: false },
      parent: SPECIES,
      variables: VARIABLES,
      layer,
    });

    expect(readFavorite(cache)).toBe(false);
    expect(cache.storage.records().get(SPECIES)?.['favorite']).toBe(false);
    expect(cache.storage.layers).toHaveLength(2);
  });

  it('resolving a layer merges it down and the optimistic values stay', () => {
    const layer = cache.createLayer(true);
    cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, favorite: false },
      parent: SPECIES,
      variables: VARIABLES,
      layer,
    });
    cache.clearLayer(layer, { resolve: true });

    expect(cache.storage.layers).toHaveLength(1);
    expect(readFavorite(cache)).toBe(false);
    expect(cache.storage.records().get(SPECIES)?.['favorite']).toBe(false);
  });

  it('rolling a layer back leaves the cache byte-identical to before (assert on a snapshot)', () => {
    const before = snapshot(cache);
    const layer = cache.createLayer(true);
    cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, favorite: false, name: 'Optimistic' },
      parent: SPECIES,
      variables: VARIABLES,
      layer,
    });
    expect(readFavorite(cache)).toBe(false);
    // serialization reads the base layer only, so an open optimistic layer never reaches the wire
    expect(snapshot(cache)).toBe(before);

    cache.clearLayer(layer, { resolve: false });
    expect(readFavorite(cache)).toBe(true);
    expect(snapshot(cache)).toBe(before);
    expect(cache.storage.layers).toHaveLength(1);
  });

  it('a rolled-back layer marks its records stale so the next read refetches', () => {
    const layer = cache.createLayer(true);
    cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, favorite: false },
      parent: SPECIES,
      variables: VARIABLES,
      layer,
    });
    cache.clearLayer(layer, { resolve: false });

    const { stale } = cache.read<Record<string, unknown>>({
      selection: speciesSelection,
      parent: SPECIES,
      variables: VARIABLES,
    });
    expect(stale).toBe(true);
  });

  it('two concurrent layers roll back LIFO, and out-of-order resolution refuses', () => {
    const outer = cache.createLayer(true);
    const inner = cache.createLayer(true);
    cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, favorite: false },
      parent: SPECIES,
      variables: VARIABLES,
      layer: outer,
    });
    cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, favorite: true, name: 'Inner' },
      parent: SPECIES,
      variables: VARIABLES,
      layer: inner,
    });

    expect(() => cache.clearLayer(outer, { resolve: false })).toThrow(/LIFO|topmost/);
    cache.clearLayer(inner, { resolve: false });
    // the outer layer's optimistic value is still the visible one
    expect(readFavorite(cache)).toBe(false);
    cache.clearLayer(outer, { resolve: false });
    expect(readFavorite(cache)).toBe(true);
    expect(cache.storage.layers).toHaveLength(1);
  });

  it('layers are dropped at serialize time (§6.10 rule 6)', () => {
    const before = snapshot(cache);
    const layer = cache.createLayer(true);
    cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, favorite: false },
      parent: SPECIES,
      variables: VARIABLES,
      layer,
    });
    expect(snapshot(cache)).toBe(before);
    cache.clearLayer(layer, { resolve: false });
  });

  it('a layer is a set of overrides, not a copy: deletes inside it shadow the base', () => {
    const layer = cache.createLayer(true);
    cache.delete(SPECIES, { layer });
    const read = cache.read<Record<string, unknown>>({
      selection: speciesSelection,
      parent: SPECIES,
      variables: VARIABLES,
    });
    expect(read.partial).toBe(true);
    expect(read.data).toBeNull();

    cache.clearLayer(layer, { resolve: false });
    expect(readFavorite(cache)).toBe(true);
  });

  it('C5: a dropped layer’s records leave the GC candidate set', () => {
    const layer = cache.createLayer(true);
    cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 9, name: 'Ghost' },
      parent: 'Species:9',
      variables: VARIABLES,
      layer,
    });
    expect(cache.storage.knownRecords().has('Species:9')).toBe(true);

    cache.clearLayer(layer, { resolve: false });

    expect(cache.storage.hasRecord('Species:9')).toBe(false);
    // `knownRecords` is the GC's candidate universe: a record no remaining layer holds must not
    // inflate `gc.recordCount` (correctness review C5)
    expect(cache.storage.knownRecords().has('Species:9')).toBe(false);
  });

  it('C6: reset() with a layer in flight keeps the late write and rollback is a no-op', () => {
    const layer = cache.createLayer(true);
    cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, name: 'Early' },
      parent: SPECIES,
      variables: VARIABLES,
      layer,
    });

    cache.reset();

    // the layer was detached by reset(), so the late write lands in the new base layer instead of
    // vanishing silently: the mutation's own response is not lost (C6)
    cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, name: 'Late' },
      parent: SPECIES,
      variables: VARIABLES,
      layer,
    });
    expect(cache.storage.records().get(SPECIES)?.['name']).toBe('Late');

    // the rollback the caller performs afterwards is a no-op, never a raw LIFO Error
    expect(() => cache.clearLayer(layer, { resolve: false })).not.toThrow();
    expect(cache.storage.records().get(SPECIES)?.['name']).toBe('Late');
  });
});

describe('property 5 — list operations are layer-scoped and snapshot-safe (§6.7)', () => {

  it('writing the list field seeds membership from the payload ids', () => {
    const cache = favoritesCache();
    expect(cache.list('FavoriteSpecies').ids()).toEqual(['Species:1', 'Species:2']);
    expect(cache.list('FavoriteSpecies').type).toBe('Species');
    expect(cache.list('FavoriteSpecies').connection).toBe(false);
    expect(cache.lists.names).toEqual(['FavoriteSpecies']);
  });

  it('insert/remove/toggle/upsert/delete/modify are all available and ordered', () => {
    const cache = favoritesCache();
    const list = cache.list('FavoriteSpecies');

    list.insert('Species:3', 'last');
    expect(list.ids()).toEqual(['Species:1', 'Species:2', 'Species:3']);
    list.insert('Species:0', 'first');
    expect(list.ids()).toEqual(['Species:0', 'Species:1', 'Species:2', 'Species:3']);
    list.remove('Species:0');
    expect(list.ids()).toEqual(['Species:1', 'Species:2', 'Species:3']);
    list.toggle('Species:3');
    expect(list.ids()).toEqual(['Species:1', 'Species:2']);
    list.toggle('Species:3');
    expect(list.ids()).toEqual(['Species:1', 'Species:2', 'Species:3']);
    list.upsert('Species:2', 'last');
    expect(list.ids()).toEqual(['Species:1', 'Species:2', 'Species:3']);
    list.delete('Species:3');
    expect(list.ids()).toEqual(['Species:1', 'Species:2']);

    list.modify('Species:1', { name: 'Bulbasaur II' });
    expect(cache.storage.get('Species:1', 'name')).toBe('Bulbasaur II');
  });

  it('an optimistic toggle rolls back with its layer', () => {
    const cache = favoritesCache();
    const before = snapshot(cache);
    const layer = cache.createLayer(true);

    cache.list('FavoriteSpecies').toggle('Species:3', { layer });
    expect(cache.list('FavoriteSpecies').ids()).toEqual(['Species:1', 'Species:2', 'Species:3']);

    cache.clearLayer(layer, { resolve: false });
    expect(cache.list('FavoriteSpecies').ids()).toEqual(['Species:1', 'Species:2']);
    expect(snapshot(cache)).toBe(before);
  });

  it('an optimistic toggle that resolves keeps the membership', () => {
    const cache = favoritesCache();
    const layer = cache.createLayer(true);
    cache.list('FavoriteSpecies').insert('Species:3', 'last', { layer });
    cache.clearLayer(layer, { resolve: true });
    expect(cache.list('FavoriteSpecies').ids()).toEqual(['Species:1', 'Species:2', 'Species:3']);
  });

  it('membership survives a serialize → hydrate round-trip', () => {
    const cache = favoritesCache();
    cache.list('FavoriteSpecies').insert('Species:3', 'last');
    cache.list('FavoriteSpecies').toggle('Species:1');

    const wire = cache.serialize();
    const restored = new Cache(CONFIG);
    restored.hydrate(wire);

    expect(restored.list('FavoriteSpecies').ids()).toEqual(cache.list('FavoriteSpecies').ids());
    expect(restored.list('FavoriteSpecies').ids()).toEqual(['Species:2', 'Species:3']);
    expect(restored.serialize().lists).toEqual(wire.lists);
  });

  it('an unknown list is a typed error (FLM4003)', () => {
    const cache = new Cache(CONFIG);
    expect(() => cache.list('Nope')).toThrowError(/Nope/);
    const error = thrownBy(() => cache.list('Nope'), UnknownListError);
    expect(error.code).toBe('FLM4003');
    expect(error.list).toBe('Nope');
  });

  it('remove(recordId) drops a record from every list that holds it', () => {
    const cache = favoritesCache();
    cache.lists.remove('Species:2', cache.storage.topLayer());
    expect(cache.list('FavoriteSpecies').ids()).toEqual(['Species:1']);
  });

  it('ListManager.apply records the mutation payload’s operations', () => {
    const cache = favoritesCache();
    const layer = cache.createLayer(true);
    cache.lists.apply({ action: 'toggle', list: 'FavoriteSpecies' }, 'Species:3', layer);
    expect(cache.list('FavoriteSpecies').ids()).toEqual(['Species:1', 'Species:2', 'Species:3']);
    cache.clearLayer(layer, { resolve: false });
    expect(cache.list('FavoriteSpecies').ids()).toEqual(['Species:1', 'Species:2']);
  });

  it('the list snapshot carries the name, type, connection flag and ids', () => {
    const cache = favoritesCache();
    expect(cache.lists.snapshot('FavoriteSpecies')).toEqual({
      name: 'FavoriteSpecies',
      type: 'Species',
      connection: false,
      ids: ['Species:1', 'Species:2'],
    });
    expect(cache.lists.snapshot('Missing')).toBeNull();
    expect(cache.lists.snapshot('FavoriteSpecies', true)?.ids).toEqual(['Species:1', 'Species:2']);
  });
});

describe('§6.2 — reads inside a specific layer', () => {
  it('ReadOptions.layer stops the resolution stack at that layer', () => {
    const cache = seededCache();
    const layer = cache.createLayer(true);
    cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, favorite: false },
      parent: SPECIES,
      variables: VARIABLES,
      layer,
    });

    const base = cache.storage.layers[0];
    if (!base) {
      throw new Error('the storage has no base layer');
    }
    const baseOnly = cache.read<Record<string, unknown>>({
      selection: speciesSelection,
      parent: SPECIES,
      variables: VARIABLES,
      mask: false,
      layer: base,
    });
    expect(baseOnly.data?.['favorite']).toBe(true);

    const withLayer = cache.read<Record<string, unknown>>({
      selection: speciesSelection,
      parent: SPECIES,
      variables: VARIABLES,
      mask: false,
      layer,
    });
    expect(withLayer.data?.['favorite']).toBe(false);
  });
});
