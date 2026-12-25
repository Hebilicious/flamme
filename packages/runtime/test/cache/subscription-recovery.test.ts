/**
 * C1 (adversarial review §1.1): a key whose record is momentarily missing must not go deaf.
 *
 * `flush` used to replace a key's index with the refs of the *last read*, and a read of an absent
 * record returned before pushing any ref, so `delete → re-add`, a GC eviction followed by a refetch,
 * and a nested record that appears later all left the key unindexed forever. These tests pin the
 * reverse index surviving a missing record, and the key recovering on the next write.
 */
import { describe, expect, it } from 'vitest';

import { Cache, type CacheMessage, type FragmentKey, type Variables } from '../../src/index.js';
import { asArray, asRecord } from './assert.js';
import {
  CONFIG,
  infoSelection,
  speciesPayload,
  speciesSelection,
  spriteInfoSelection,
} from './fixture.js';

const VARIABLES: Variables = { id: 1 };
const SPECIES = 'Species:1';
const KEY: FragmentKey = `${SPECIES}::sprite-hash`;
const INFO_KEY: FragmentKey = `${SPECIES}::info-hash`;

/** A collector that keeps only the data of `update` messages, in arrival order. */
function collector(sink: unknown[]): (message: CacheMessage) => void {
  return (message) => {
    if (message.kind === 'update') {
      sink.push(message.data);
    }
  };
}

/** A cache holding the `Info` payload, with the two fragments the fixture registers. */
function seeded(): Cache {
  const cache = new Cache(CONFIG);
  cache.registerFragment('SpriteInfo', spriteInfoSelection);
  cache.write({
    selection: infoSelection,
    data: { species: speciesPayload() },
    variables: VARIABLES,
  });
  return cache;
}

describe('C1 — a deleted record leaves the key indexed (§6.6, §6.12)', () => {
  it('delete → re-add notifies the key again', () => {
    const cache = seeded();
    const hits: unknown[] = [];
    cache.subscribe({
      key: KEY,
      rootType: 'Species',
      selection: spriteInfoSelection,
      parentID: SPECIES,
      variables: () => VARIABLES,
      onMessage: collector(hits),
    });
    cache.flush();
    expect(hits).toEqual([]);

    cache.delete(SPECIES);
    cache.flush();
    expect(hits).toEqual([null]);

    const written = cache.write({
      selection: spriteInfoSelection,
      parent: SPECIES,
      variables: VARIABLES,
      data: {
        __typename: 'Species',
        id: 1,
        name: 'Revived',
        sprites: { __typename: 'SpeciesSprites', front: 'front-1.png' },
      },
    });
    expect(written.dirty).toEqual([KEY]);

    cache.flush();
    expect(hits).toHaveLength(2);
    expect(asRecord(hits[1])['name']).toBe('Revived');
  });

  it('keeps the missing record in the index and pinned for the GC', () => {
    const cache = seeded();
    cache.subscribe({
      key: KEY,
      rootType: 'Species',
      selection: spriteInfoSelection,
      parentID: SPECIES,
      variables: () => VARIABLES,
      onMessage: () => {},
    });
    cache.delete(SPECIES);
    cache.flush();

    expect(cache.subscriptions.pinnedRecords().has(SPECIES)).toBe(true);
    expect(
      cache.write({
        selection: spriteInfoSelection,
        parent: SPECIES,
        variables: VARIABLES,
        data: { __typename: 'Species', id: 1, name: 'Revived' },
      }).dirty,
    ).toEqual([KEY]);
  });

  it('a momentarily missing nested record does not drop the key’s remaining refs', () => {
    const cache = seeded();
    const hits: unknown[] = [];
    cache.subscribe({
      key: INFO_KEY,
      rootType: 'Species',
      selection: speciesSelection,
      parentID: SPECIES,
      variables: () => VARIABLES,
      onMessage: collector(hits),
    });
    cache.flush();

    cache.delete('Species:2');
    cache.flush();
    expect(hits).toHaveLength(1);
    expect(asArray(asRecord(hits[0])['evolution_chain'])[1]).toBeNull();

    cache.write({
      selection: speciesSelection,
      parent: SPECIES,
      variables: VARIABLES,
      data: { __typename: 'Species', id: 1, name: 'Bulbasaur II' },
    });
    cache.flush();
    expect(hits).toHaveLength(2);
    expect(asRecord(hits[1])['name']).toBe('Bulbasaur II');

    cache.write({
      selection: speciesSelection,
      parent: 'Species:2',
      variables: VARIABLES,
      data: {
        __typename: 'Species',
        id: 2,
        name: 'Ivysaur',
        pokedexNumber: 2,
        flavor_text: 'Dex 2.',
        favorite: false,
        sprites: { __typename: 'SpeciesSprites', front: 'front-2.png', back: 'back-2.png' },
        evolution_chain: [],
      },
    });
    cache.flush();
    expect(hits).toHaveLength(3);
    const chain = asArray(asRecord(hits[2])['evolution_chain']);
    expect(asRecord(chain[1])['name']).toBe('Ivysaur');
  });

  it('recovers after a GC eviction and refetch', () => {
    const cache = new Cache({ ...CONFIG, gc: { maxRecords: 2 } });
    cache.registerFragment('SpriteInfo', spriteInfoSelection);
    cache.write({
      selection: spriteInfoSelection,
      parent: SPECIES,
      data: {
        __typename: 'Species',
        id: 1,
        name: 'Bulbasaur',
        sprites: { __typename: 'SpeciesSprites', front: 'front-1.png' },
      },
      variables: VARIABLES,
    });
    const hits: unknown[] = [];
    cache.subscribe({
      key: KEY,
      rootType: 'Species',
      selection: spriteInfoSelection,
      parentID: SPECIES,
      variables: () => VARIABLES,
      onMessage: collector(hits),
    });
    cache.flush();

    cache.delete(SPECIES);
    cache.flush();
    expect(hits).toEqual([null]);

    for (let index = 0; index < 6; index += 1) {
      cache.write({
        selection: spriteInfoSelection,
        parent: `Species:${100 + index}`,
        variables: VARIABLES,
        data: { __typename: 'Species', id: 100 + index, name: `Filler ${index}` },
      });
    }
    cache.flush();

    cache.write({
      selection: spriteInfoSelection,
      parent: SPECIES,
      variables: VARIABLES,
      data: { __typename: 'Species', id: 1, name: 'Refetched' },
    });
    cache.flush();
    expect(hits).toHaveLength(2);
    expect(asRecord(hits[1])['name']).toBe('Refetched');
  });
});
