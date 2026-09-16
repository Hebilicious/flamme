/**
 * The incremental snapshot contract (§6.10): `serializeChanges()` must describe exactly the
 * difference between the previous snapshot and `serialize()`.
 *
 * The property is what makes an incremental encoder safe: a consumer that keeps the previous
 * snapshot, replaces what the delta names, and adds nothing else must end up with the snapshot the
 * cache would have produced. Every case below mutates the cache in a different way (a write, a list
 * operation, a rename, a delete, an optimistic layer resolving, a page captured or invalidated, a
 * hydrate, a reset) and checks that property against the real `serialize()`.
 */
import { describe, expect, it } from 'vitest';

import {
  Cache,
  type SerializedCache,
  type SerializedChanges,
  type Variables,
} from '../../src/index.js';
import {
  CONFIG,
  connectionSnapshot,
  favoritesSelection,
  infoArtifact,
  infoPayload,
  infoSelection,
  movesField,
  movesPayload,
  speciesPayload,
  spriteInfoSelection,
} from './fixture.js';

const VARIABLES: Variables = { id: 1 };
const SPECIES = 'Species:1';
/** A frozen clock: `fetchedAt` falls back to it, and a mirror comparison must be deterministic. */
const clock = (): number => 1_000_000;
/** The page key the invalidation case uses. */
const PAGE = 'Info.species|{"id":1}';

/** A cache with the fixture's species, its favourites list and one captured page. */
function seededCache(): Cache {
  const cache = new Cache(CONFIG, clock);
  cache.registerFragment('SpriteInfo', spriteInfoSelection);
  cache.write({ selection: infoSelection, data: infoPayload(), variables: VARIABLES });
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
  cache.write({
    selection: {
      fields: {
        moves: { ...movesField(), keyRaw: 'moves(first: 1, after: "0", last: null, before: null)' },
      },
    },
    parent: SPECIES,
    data: { moves: movesPayload('1', { hasNextPage: false, hasPreviousPage: true }) },
    variables: {},
  });
  cache.capturePage(infoArtifact(), VARIABLES);
  return cache;
}

/** The delta half of a change report, failing the test rather than narrowing inside it. */
function delta(changes: SerializedChanges): Extract<SerializedChanges, { readonly full: false }> {
  if (changes.full) {
    throw new Error('expected a delta, got the whole snapshot');
  }
  return changes;
}

/** The whole-snapshot half of a change report. */
function whole(changes: SerializedChanges): Extract<SerializedChanges, { readonly full: true }> {
  if (!changes.full) {
    throw new Error('expected the whole snapshot, got a delta');
  }
  return changes;
}

/** The snapshot a consumer holds: the previous one, with the delta applied and nothing else. */
function applyChanges(mirror: SerializedCache, changes: SerializedChanges): SerializedCache {
  if (changes.full) {
    return changes.snapshot;
  }
  const records: Record<string, Record<string, unknown>> = { ...mirror.records };
  const links: Record<string, Record<string, string | readonly string[] | null>> = {
    ...mirror.links,
  };
  const lists: Record<string, { type: string; connection: boolean; ids: readonly string[] }> = {
    ...mirror.lists,
  };
  const pages: Record<string, SerializedCache['pages'][string]> = { ...mirror.pages };
  for (const [recordId, entry] of changes.records) {
    if (entry === null) {
      delete records[recordId];
    } else {
      records[recordId] = entry;
    }
  }
  for (const [recordId, entry] of changes.links) {
    if (entry === null) {
      delete links[recordId];
    } else {
      links[recordId] = entry;
    }
  }
  for (const [name, entry] of changes.lists) {
    if (entry === null) {
      delete lists[name];
    } else {
      lists[name] = entry;
    }
  }
  for (const [key, entry] of changes.pages) {
    if (entry === null) {
      delete pages[key];
    } else {
      pages[key] = entry;
    }
  }
  return {
    v: changes.v,
    compiler: changes.compiler,
    fetchedAt: changes.fetchedAt,
    records,
    links,
    lists,
    pages,
  };
}

/**
 * Drains the cache, applies the delta to the consumer's mirror, and asserts the two snapshots agree.
 *
 * `withoutChanges` names the members the delta must NOT carry: the point of the whole surface is
 * that an untouched record costs nothing, so a delta that re-states it is a regression even when the
 * bytes end up right.
 */
function expectConverged(
  cache: Cache,
  mirror: SerializedCache,
  withoutChanges: readonly string[] = [],
): SerializedCache {
  // every caller drains once before it starts, so a change report here is always a delta
  const changes = delta(cache.serializeChanges());
  for (const recordId of withoutChanges) {
    expect(changes.records.has(recordId)).toBe(false);
    expect(changes.links.has(recordId)).toBe(false);
  }
  const next = applyChanges(mirror, changes);
  expect(next).toEqual(cache.serialize());
  return next;
}

describe('serializeChanges — the delta always converges on serialize()', () => {
  it('reports nothing when nothing changed, and reports a write exactly once', () => {
    const cache = seededCache();
    // the first drain is the whole snapshot: the cache has no previous drain to be relative to
    expect(whole(cache.serializeChanges()).snapshot).toEqual(cache.serialize());
    expect(cache.hasSerializedChanges()).toBe(false);

    cache.write({
      selection: infoSelection,
      data: { species: speciesPayload({ name: 'Chlorophyll' }) },
      variables: VARIABLES,
    });
    expect(cache.hasSerializedChanges()).toBe(true);
    const second = cache.serializeChanges();
    expect(second.full).toBe(false);
    // a drain drains: the same change is not reported twice
    expect(cache.hasSerializedChanges()).toBe(false);
    expect(cache.serializeChanges()).toMatchObject({
      full: false,
      records: new Map(),
      links: new Map(),
    });
  });

  it('reports no change for a write of an identical payload', () => {
    const cache = seededCache();
    cache.serializeChanges();
    cache.write({ selection: infoSelection, data: infoPayload(), variables: VARIABLES });
    expect(cache.hasSerializedChanges()).toBe(false);
    expect(cache.serializeChanges()).toMatchObject({
      full: false,
      records: new Map(),
      links: new Map(),
    });
  });

  it('tracks a write, a list operation, a rename and a delete', () => {
    const cache = seededCache();
    cache.serializeChanges();
    let mirror = cache.serialize();

    cache.write({
      selection: infoSelection,
      data: { species: speciesPayload({ id: 3, name: 'Venusaur' }) },
      variables: { id: 3 },
    });
    mirror = expectConverged(cache, mirror, [SPECIES]);

    cache.list('FavoriteSpecies').insert('Species:3', 'last');
    mirror = expectConverged(cache, mirror);

    cache.remapOptimistic('Species:2', 'Species:9', cache.storage.baseLayer());
    mirror = expectConverged(cache, mirror);

    cache.delete('Species:3');
    mirror = expectConverged(cache, mirror);

    // a deletion that is already gone is not a change
    cache.delete('Species:3');
    expect(cache.hasSerializedChanges()).toBe(false);
  });

  it('reports a registration even when membership never moves', () => {
    const cache = new Cache(CONFIG, clock);
    cache.serializeChanges();
    cache.lists.register('Later', { name: 'Later', type: 'Species', connection: false });
    expect(cache.hasSerializedChanges()).toBe(true);
    expect(delta(cache.serializeChanges()).lists.get('Later')).toEqual({
      type: 'Species',
      connection: false,
      ids: [],
    });
    expect(cache.serialize().lists['Later']).toEqual({
      type: 'Species',
      connection: false,
      ids: [],
    });
  });

  it('tracks a page capture, a page invalidation by a record delete, and its return', () => {
    const cache = new Cache(CONFIG, clock);
    cache.write({ selection: infoSelection, data: infoPayload(), variables: VARIABLES });
    cache.serializeChanges();
    let mirror = cache.serialize();

    cache.setPage(PAGE, connectionSnapshot([SPECIES], '0'), 'SinglePage');
    mirror = expectConverged(cache, mirror);
    expect(cache.serialize().pages[PAGE]).toBeDefined();

    // the page points at Species:1, so deleting that record takes the page out of the snapshot
    cache.delete(SPECIES);
    expect(cache.serialize().pages[PAGE]).toBeUndefined();
    mirror = expectConverged(cache, mirror);

    // ...and writing it back puts the page back in, which is the case a dirty-set of pages misses
    cache.write({ selection: infoSelection, data: infoPayload(), variables: VARIABLES });
    expect(cache.serialize().pages[PAGE]).toBeDefined();
    mirror = expectConverged(cache, mirror);
  });

  it('tracks a layer resolving into the base layer and a page that only the layer could satisfy', () => {
    const cache = new Cache(CONFIG, clock);
    cache.serializeChanges();
    const layer = cache.createLayer(true);
    // written into the optimistic layer: the base layer holds nothing, so neither does a snapshot
    cache.write({
      selection: infoSelection,
      data: { species: speciesPayload({ name: 'Optimistic' }) },
      variables: VARIABLES,
      layer,
    });
    cache.capturePage(infoArtifact(), VARIABLES);
    expect(cache.serializeChanges()).toMatchObject({ full: false });
    expect(Object.keys(cache.serialize().records)).toEqual([]);
    expect(Object.keys(cache.serialize().pages)).toEqual([]);

    cache.clearLayer(layer, { resolve: true });
    const mirror = expectConverged(cache, cache.serialize());
    expect(Object.keys(cache.serialize().records)).toContain(SPECIES);
    expect(Object.keys(cache.serialize().pages)).toHaveLength(1);
    expect(mirror).toEqual(cache.serialize());
  });

  it('tracks a write made through the storage directly', () => {
    const cache = seededCache();
    const mirror = cache.serialize();
    cache.serializeChanges();
    cache.storage.set('Species:7', 'name', 'Mew', cache.storage.baseLayer());
    cache.storage.setLink('Species:7', 'evolution_chain', 'Species:8', cache.storage.baseLayer());
    expect(expectConverged(cache, mirror)).toEqual(cache.serialize());
    expect(cache.serialize().links['Species:7']).toEqual({ evolution_chain: 'Species:8' });
  });

  it('answers with the whole snapshot after a hydrate and after a reset', () => {
    const cache = seededCache();
    const snapshot = cache.serialize();
    cache.serializeChanges();

    const other = new Cache(CONFIG, clock);
    other.hydrate(snapshot);
    expect(whole(other.serializeChanges()).snapshot).toEqual(other.serialize());
    expect(other.hasSerializedChanges()).toBe(false);

    other.reset();
    const reset = whole(other.serializeChanges()).snapshot;
    expect(reset.records).toEqual({});
    expect(reset.pages).toEqual({});
    expect(reset.lists).toEqual({});
  });
});
