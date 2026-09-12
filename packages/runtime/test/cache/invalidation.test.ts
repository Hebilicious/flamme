import { beforeEach, describe, expect, it } from 'vitest';

import { Cache, type CacheMessage, type FragmentKey, type Variables } from '../../src/index.js';
import { asRecord } from './assert.js';
import {
  CONFIG,
  favoritesSelection,
  infoSelection,
  speciesPayload,
  speciesPreviewSelection,
  speciesSelection,
  spriteInfoSelection,
} from './fixture.js';

const VARIABLES: Variables = { id: 1 };
const SPECIES = 'Species:1';
const INFO_KEY: FragmentKey = `${SPECIES}::info-hash`;
const SPRITE_KEY: FragmentKey = `${SPECIES}::sprite-hash`;
const PREVIEW_KEY: FragmentKey = `${SPECIES}::preview-hash`;
const LIST_KEY: FragmentKey = 'List:FavoriteSpecies::favorites-hash';

/** The masked document subscription, at Species:1. */
function subscribe(
  cache: Cache,
  key: FragmentKey,
  selection = speciesSelection,
  onMessage: (message: CacheMessage) => void = () => {},
  parentID = SPECIES,
): () => void {
  return cache.subscribe({ key, rootType: 'Species', selection, parentID, variables: () => VARIABLES, onMessage });
}

describe('property 2 — field-granular invalidation (REQ-2.4, REQ-3.2, §6.12)', () => {
  let cache: Cache;

  beforeEach(() => {
    cache = new Cache(CONFIG);
    cache.registerFragment('SpriteInfo', spriteInfoSelection);
    cache.registerFragment('SpeciesPreview', speciesPreviewSelection);
    cache.write({ selection: infoSelection, data: { species: speciesPayload() }, variables: VARIABLES });
  });

  it('a write to `favorite` dirties the document key but not the sibling fragment key', () => {
    subscribe(cache, INFO_KEY);
    subscribe(cache, SPRITE_KEY, spriteInfoSelection);
    subscribe(cache, PREVIEW_KEY, speciesPreviewSelection);

    // the payload re-states `id` and `__typename` (as a real mutation payload does); only the
    // field whose value actually changed counts as written (§6.12 rule 1 and its worked example)
    const result = cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, favorite: false },
      parent: SPECIES,
      variables: VARIABLES,
    });

    expect(result.dirty).toEqual([INFO_KEY]);
    expect(result.records).toContain(SPECIES);
  });

  it('a write to `name` dirties every key whose selection reads it', () => {
    subscribe(cache, INFO_KEY);
    subscribe(cache, SPRITE_KEY, spriteInfoSelection);
    subscribe(cache, PREVIEW_KEY, speciesPreviewSelection);

    const { dirty } = cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, name: 'Bulbasaur II' },
      parent: SPECIES,
      variables: VARIABLES,
    });

    expect([...dirty].toSorted()).toEqual([INFO_KEY, PREVIEW_KEY, SPRITE_KEY]);
  });

  it('a change to an unrelated record does not wake a subscription', () => {
    let messages = 0;
    subscribe(cache, SPRITE_KEY, spriteInfoSelection, () => {
      messages += 1;
    });

    const { dirty } = cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 2, name: 'Ivysaur' },
      parent: 'Species:2',
      variables: VARIABLES,
    });
    cache.flush();
    expect(dirty).toEqual([]);
    expect(messages).toBe(0);
  });

  it('keys without a live listener are never dirty (the registry is not a GC barrier)', () => {
    const { dirty } = cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, favorite: false },
      parent: SPECIES,
      variables: VARIABLES,
    });
    expect(dirty).toEqual([]);
  });

  it('only the keys whose fields changed are notified, and the message carries the new data', () => {
    const seen: CacheMessage[] = [];
    subscribe(cache, INFO_KEY, speciesSelection, (message) => seen.push(message));
    subscribe(cache, SPRITE_KEY, spriteInfoSelection, (message) => seen.push(message));

    cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, favorite: false },
      parent: SPECIES,
      variables: VARIABLES,
    });
    cache.flush();

    expect(seen).toHaveLength(1);
    expect(seen[0]?.kind).toBe('update');
    const data = seen[0]?.kind === 'update' ? asRecord(seen[0].data) : {};
    expect(data['favorite']).toBe(false);
    expect(data['name']).toBe('Bulbasaur');
  });

  it('deleting a record dirties every key touching it, bypassing the field test (rule 3)', () => {
    let calls = 0;
    subscribe(cache, INFO_KEY, speciesSelection, () => {
      calls += 1;
    });

    cache.delete(SPECIES);
    cache.flush();

    expect(calls).toBe(1);
    const { partial, data } = cache.read<Record<string, unknown>>({
      selection: speciesSelection,
      parent: SPECIES,
      variables: VARIABLES,
    });
    expect(partial).toBe(true);
    expect(data).toBeNull();
  });
});

describe('§6.12 rules 5–9', () => {
  it('a @list write dirties the list key and the query key that reads the list field (rule 5)', () => {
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
    const seen: FragmentKey[] = [];
    cache.subscribe({
      key: LIST_KEY,
      rootType: 'Species',
      selection: favoritesSelection,
      parentID: 'List:FavoriteSpecies',
      variables: () => ({}),
      onMessage: () => seen.push(LIST_KEY),
    });

    cache.list('FavoriteSpecies').insert('Species:3', 'last');
    cache.flush();
    expect(seen).toEqual([LIST_KEY]);
    expect(cache.list('FavoriteSpecies').ids()).toEqual(['Species:1', 'Species:2', 'Species:3']);
  });

  it('refresh(ids) ignores the field test and dirties masked parents (rule 7)', () => {
    const cache = new Cache(CONFIG);
    cache.registerFragment('SpriteInfo', spriteInfoSelection);
    cache.write({ selection: infoSelection, data: { species: speciesPayload() }, variables: VARIABLES });
    const seen: FragmentKey[] = [];
    subscribe(cache, SPRITE_KEY, spriteInfoSelection, () => seen.push(SPRITE_KEY));

    cache.refresh(SPECIES);
    cache.flush();
    expect(seen).toEqual([SPRITE_KEY]);
  });

  it('markTypeStale(T) dirties the keys that read records of T (rule 8)', () => {
    const cache = new Cache(CONFIG);
    cache.registerFragment('SpriteInfo', spriteInfoSelection);
    cache.write({ selection: infoSelection, data: { species: speciesPayload() }, variables: VARIABLES });
    const seen: FragmentKey[] = [];
    subscribe(cache, SPRITE_KEY, spriteInfoSelection, () => seen.push(SPRITE_KEY));

    cache.markTypeStale('Species');
    cache.flush();
    expect(seen).toEqual([SPRITE_KEY]);
    expect(cache.read({ selection: spriteInfoSelection, parent: SPECIES, variables: {} }).stale).toBe(true);
    // an unrelated type does not touch it
    seen.length = 0;
    cache.markTypeStale('Move');
    cache.flush();
    expect(seen).toEqual([]);
  });

  it('a write that only changes `__typename` dirties keys that read it (rule 4)', () => {
    const cache = new Cache(CONFIG);
    const selection = {
      fields: {
        __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename', visible: true },
        id: { type: 'ID', modifiers: 'Int!', keyRaw: 'id', visible: true },
      },
    };
    cache.write({ selection, data: { __typename: 'Species', id: 1 }, parent: SPECIES, variables: {} });
    subscribe(cache, SPRITE_KEY, selection);
    const { dirty } = cache.write({
      selection,
      data: { __typename: 'SpeciesVariant', id: 1 },
      parent: SPECIES,
      variables: {},
    });
    expect(dirty).toEqual([SPRITE_KEY]);
  });

  it('an injected invisible `__typename` never dirties a masked key', () => {
    const cache = new Cache(CONFIG);
    const invisible = {
      fields: {
        __typename: { type: 'String', modifiers: 'String!', keyRaw: '__typename' },
        id: { type: 'ID', modifiers: 'Int!', keyRaw: 'id' },
      },
    };
    cache.write({ selection: invisible, data: { __typename: 'Species', id: 1 }, parent: SPECIES, variables: {} });
    subscribe(cache, SPRITE_KEY, invisible);
    // flush once so the key is re-indexed from the masked read, not only from the initial walk:
    // that is the path this test names
    cache.flush();
    // the value must actually CHANGE for the guard to be exercised: an identical
    // write is a no-op and would leave `dirty` empty for the wrong reason
    // (correctness review C10)
    const { dirty } = cache.write({
      selection: invisible,
      data: { __typename: 'SpeciesVariant', id: 1 },
      parent: SPECIES,
      variables: {},
    });
    expect(dirty).toEqual([]);
  });

  it('an identical snapshot suppresses the listener call (rule 9)', () => {
    const cache = new Cache(CONFIG);
    cache.registerFragment('SpriteInfo', spriteInfoSelection);
    cache.write({ selection: infoSelection, data: { species: speciesPayload() }, variables: VARIABLES });
    let calls = 0;
    subscribe(cache, SPRITE_KEY, spriteInfoSelection, () => {
      calls += 1;
    });
    const payload = {
      __typename: 'Species',
      id: 1,
      name: 'Bulbasaur',
      sprites: { __typename: 'SpeciesSprites', front: 'front-1.png' },
    };

    cache.write({ selection: spriteInfoSelection, data: payload, parent: SPECIES, variables: {} });
    cache.flush();
    expect(calls).toBe(1);

    // a record-level refresh dirties the key without changing a value: the rebuilt snapshot is
    // Object.is-equal to the previous one, so the listener is not called…
    const epochBefore = cache.epoch;
    cache.refresh(SPECIES);
    cache.flush();
    expect(calls).toBe(1);
    // …while the version counter still advances (rule 9).
    expect(cache.epoch).toBeGreaterThan(epochBefore);
  });

  it('N writes in one tick produce one notification per key (rule 10)', async () => {
    const cache = new Cache(CONFIG);
    cache.registerFragment('SpriteInfo', spriteInfoSelection);
    cache.write({ selection: infoSelection, data: { species: speciesPayload() }, variables: VARIABLES });
    let calls = 0;
    subscribe(cache, SPRITE_KEY, spriteInfoSelection, () => {
      calls += 1;
    });

    for (const name of ['a', 'b', 'c']) {
      cache.write({
        selection: spriteInfoSelection,
        data: { __typename: 'Species', id: 1, name },
        parent: SPECIES,
        variables: {},
      });
    }
    expect(calls).toBe(0);
    await Promise.resolve();
    expect(calls).toBe(1);
  });
});

describe('§6.12 — the dirty set is a set of keys, not records', () => {
  it('the writer reports the touched records and field keys as well', () => {
    const cache = new Cache(CONFIG);
    subscribe(cache, INFO_KEY);
    const result = cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, name: 'x' },
      parent: SPECIES,
      variables: VARIABLES,
    });
    expect(result.records).toEqual([SPECIES]);
    expect(result.fields).toContain('name');
    expect(result.fields).toContain('__typename');
  });
});

describe('cache epoch', () => {
  it('is monotonic and advances once per notification flush', () => {
    const cache = new Cache(CONFIG);
    subscribe(cache, INFO_KEY);
    const start = cache.epoch;
    cache.write({
      selection: speciesSelection,
      data: { __typename: 'Species', id: 1, favorite: false },
      parent: SPECIES,
      variables: VARIABLES,
    });
    cache.flush();
    cache.flush();
    expect(cache.epoch).toBeGreaterThan(start);
  });
});
