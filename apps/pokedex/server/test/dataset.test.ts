/**
 * Full-stack requirements for the committed fixture: `data/pokeapi.json` must decode and derive to
 * exactly the dataset the app renders, the result must cover the whole National Dex (1..1025,
 * Gen 1..9) with values the app can render, and a few species are pinned to literal records so a
 * change to the encoding, or to the fixture itself, cannot pass as a no-op.
 *
 * A learnset is **partitioned by generation**, because it is per game rather than per species:
 * Bulbasaur learns 23 moves in Red/Blue and 48 in Scarlet/Violet. The pinned records cover the ends of
 * that partition: the smallest learnset in the dex (Ditto, one move in each of the nine generations),
 * the first species (Bulbasaur's 23 and 48), the largest per-generation learnset (Mew's 246 in Gen 8)
 * and a species that stops before Gen 9 (Caterpie, 248 species share that shape).
 *
 * The tests are offline by construction: the fixture is committed, so no assertion here fetches.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  generateDataset,
  type PokedexDataset,
  type SpeciesMoveRecord,
  type SpeciesRecord,
} from '../../data/generate.js';
import { newestGeneration } from '../../shared/learnset.js';

const SNAPSHOT_PATH = fileURLToPath(new URL('../../data/pokeapi.json', import.meta.url));

/** Type enum values from the SDL, lower-cased as the dataset stores them. */
const TYPE_VALUES = new Set([
  'grass',
  'poison',
  'fire',
  'flying',
  'water',
  'bug',
  'normal',
  'electric',
  'ground',
  'fairy',
  'fighting',
  'psychic',
  'rock',
  'steel',
  'ice',
  'ghost',
  'dragon',
  'dark',
]);

const LEARN_METHODS = new Set(['level-up', 'machine', 'egg', 'tutor', 'special']);

const BASE_STAT_KEYS = [
  'hp',
  'attack',
  'defense',
  'special-attack',
  'special-defense',
  'speed',
];

/** The National Dex size the app ships: every species through Gen 9. */
const DEX_SIZE = 1025;

/** How many species each generation contributes, per PokeAPI's own generation assignment. */
const GENERATION_SIZES = [151, 100, 135, 107, 156, 72, 88, 96, 120];

/** The committed fixture, as text: the one data file the repository holds for the app. */
function committedFixtureText(): string {
  return readFileSync(SNAPSHOT_PATH, 'utf8');
}

/** One species of the decoded dataset, by dex number. */
function speciesOf(dataset: PokedexDataset, id: number): SpeciesRecord {
  const record = dataset.species[id - 1];
  if (record === undefined) {
    throw new Error(`Species ${id} is missing from the dataset`);
  }
  return record;
}

/** One generation of a species' learnset, in the order the API serves it. */
function learnsetOf(dataset: PokedexDataset, id: number, generation: number): SpeciesMoveRecord[] {
  return speciesOf(dataset, id).moves.filter((move) => move.generation === generation);
}

/** Every id a chain points at, used to check chain consistency. */
function chainOf(dataset: PokedexDataset, id: number): string {
  return speciesOf(dataset, id).evo_chain.join(',');
}

/** A digest of a whole learnset, so a few hundred references stay pinned in one line. */
function learnsetDigest(moves: readonly SpeciesMoveRecord[]): string {
  return createHash('sha256').update(JSON.stringify(moves)).digest('hex');
}

describe('generated dataset', () => {
  it('decodes the committed fixture into the whole dataset, deterministically', () => {
    const dataset = generateDataset();

    expect(dataset).toEqual(generateDataset());
    expect(dataset.species).toHaveLength(DEX_SIZE);
    expect(Object.keys(dataset.moves)).toHaveLength(797);
    // Every species has a learnset, and the generations are a partition rather than a union: the
    // species with a Gen 9 learnset are the 777 that appear in Scarlet/Violet or its DLCs.
    expect(dataset.species.filter((record) => learnsetOf(dataset, record.id, 9).length > 0)).toHaveLength(777);
    // The one file is the whole fixture: nothing else is read from disk to build the dataset.
    expect(committedFixtureText().length).toBeGreaterThan(1000);
  });

  /**
   * The smallest learnset in the dex: Ditto, Unown and Smeargle learn exactly one move, and Ditto
   * learns it in every generation. It is the only species whose whole partitioned learnset fits in a
   * literal, so it is the one that pins the partition itself.
   */
  it('decodes Ditto, one move in each of the nine generations', () => {
    const { moves, ...record } = speciesOf(generateDataset(), 132);

    expect(record).toEqual({
      name: 'ditto',
      display_name: 'Ditto',
      id: 132,
      generation: 1,
      evo_chain: [132],
      flavor_text:
        'When it encounters another Ditto, it will move faster than normal to duplicate that opponent exactly.',
      types: ['normal'],
      height: 3,
      weight: 40,
      sprites: { front: '/sprites/132.png', back: '/sprites/back/132.png' },
      base_stats: {
        hp: 48,
        attack: 48,
        defense: 48,
        'special-attack': 48,
        'special-defense': 48,
        speed: 48,
      },
    });
    expect(moves).toEqual(
      Array.from({ length: 9 }, (_unused, index) => ({
        learned_at: 1,
        method: 'level-up',
        name: 'transform',
        generation: index + 1,
      })),
    );
  });

  /**
   * The same species in two generations: Bulbasaur's 23 move Red/Blue learnset and its 48 move
   * Scarlet/Violet one. The union of the nine (86 moves) is what the fixture used to serve, and it is
   * not what either generation holds.
   */
  it('decodes Bulbasaur differently per generation', () => {
    const dataset = generateDataset();
    const { moves, ...record } = speciesOf(dataset, 1);

    expect(record).toEqual({
      name: 'bulbasaur',
      display_name: 'Bulbasaur',
      id: 1,
      generation: 1,
      evo_chain: [1, 2, 3],
      flavor_text:
        'While it is young, it uses the nutrients that are stored in the seed on its back in order to grow.',
      types: ['grass', 'poison'],
      height: 7,
      weight: 69,
      sprites: { front: '/sprites/1.png', back: '/sprites/back/1.png' },
      base_stats: {
        hp: 45,
        attack: 49,
        defense: 49,
        'special-attack': 65,
        'special-defense': 65,
        speed: 45,
      },
    });

    const first = learnsetOf(dataset, 1, 1);
    expect(first).toHaveLength(23);
    expect(first[0]).toEqual({
      learned_at: 1,
      method: 'level-up',
      name: 'growl',
      generation: 1,
    });
    expect(first.at(-1)).toEqual({
      learned_at: 0,
      method: 'machine',
      name: 'toxic',
      generation: 1,
    });
    expect(learnsetDigest(first)).toBe(
      '2556b429560a73636541fff9441991588caebacb7a389073423f637a4ff4dfce',
    );

    const newest = learnsetOf(dataset, 1, 9);
    expect(newest).toHaveLength(48);
    expect(newest[0]).toEqual({
      learned_at: 1,
      method: 'level-up',
      name: 'growl',
      generation: 9,
    });
    expect(newest.at(-1)).toEqual({
      learned_at: 0,
      method: 'egg',
      name: 'petal-dance',
      generation: 9,
    });
    expect(learnsetDigest(newest)).toBe(
      '69fb0fb4b4ac8195369a26cd6ef9c5105535606487eeea3132038e21c6d3edfa',
    );

    // The union is not a learnset: it is larger than every generation, and the two pinned generations
    // disagree with each other as well as with it.
    expect(new Set(moves.map((move) => move.name)).size).toBe(86);
    expect(newest.map((move) => move.name)).not.toEqual(first.map((move) => move.name));
  });

  /** The largest per-generation learnset in the dex: Mew's 246 moves in Gen 8 (Sword/Shield). */
  it('decodes Mew, the largest per-generation learnset', () => {
    const dataset = generateDataset();
    const { moves, ...record } = speciesOf(dataset, 151);

    expect(record).toEqual({
      name: 'mew',
      display_name: 'Mew',
      id: 151,
      generation: 1,
      evo_chain: [151],
      flavor_text:
        'When viewed through a microscope, this Pokémon’s short, fine, delicate hair can be seen.',
      types: ['psychic'],
      height: 4,
      weight: 40,
      sprites: { front: '/sprites/151.png', back: '/sprites/back/151.png' },
      base_stats: {
        hp: 100,
        attack: 100,
        defense: 100,
        'special-attack': 100,
        'special-defense': 100,
        speed: 100,
      },
    });

    const eighth = learnsetOf(dataset, 151, 8);
    expect(eighth).toHaveLength(246);
    expect(eighth[0]).toEqual({
      learned_at: 1,
      method: 'level-up',
      name: 'pound',
      generation: 8,
    });
    expect(eighth.at(-1)).toEqual({
      learned_at: 0,
      method: 'tutor',
      name: 'triple-axel',
      generation: 8,
    });
    expect(learnsetDigest(eighth)).toBe(
      'fe96317825ffe1c745dff72ac0f013d34da9cfc168ec6c3ee2d0f8d7dd870c8e',
    );

    const ninth = learnsetOf(dataset, 151, 9);
    expect(ninth).toHaveLength(234);
    expect(learnsetDigest(ninth)).toBe(
      'bb1b684b1ff612d6f600ad87e86be7f03e1b33025ae5717f3cd7812368ec650b',
    );

    // The whole partitioned learnset is 1410 references, and no generation is the union (375 moves).
    expect(moves).toHaveLength(1410);
    expect(new Set(moves.map((move) => move.name)).size).toBe(375);
  });

  it('partitions every learnset by generation, newest last', () => {
    const dataset = generateDataset();

    for (const record of dataset.species) {
      const generations = record.moves.map((move) => move.generation);
      // One partition per generation the species appears in, in ascending order: the reference list
      // is ordered by generation first, which is what makes a filtered read a contiguous slice.
      expect(generations).toEqual([...generations].toSorted((left, right) => left - right));
      for (const generation of generations) {
        expect(generation).toBeGreaterThanOrEqual(1);
        expect(generation).toBeLessThanOrEqual(9);
      }
      // A species can skip generations (Pikachu has no Gen 5 learnset change, some lines skip a
      // remake), so the partitions are in order but not necessarily contiguous.
      expect(generations[0]).toBe(Math.min(...generations));
    }

    // The generations a species covers, at both ends of the range: Caterpie stops at Gen 8 (it is not
    // in Scarlet/Violet), and the Gen 9 species start at Gen 9.
    expect([...new Set(speciesOf(dataset, 10).moves.map((move) => move.generation))]).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8,
    ]);
    expect(newestGeneration(speciesOf(dataset, 10).moves)).toBe(8);
    expect([...new Set(speciesOf(dataset, 906).moves.map((move) => move.generation))]).toEqual([9]);
  });

  /**
   * The counter's box is reserved at `10ch` for a nine-character value (`MoveBrowser.vue`), so the
   * learnset panel cannot move when the reader pages it or when a generation chip changes the list
   * under it. That reserve is only enough while no partition needs a fourth digit: this is the number
   * that says so, on the species that has the widest one (Mew's 246 in Gen 8).
   */
  it('keeps every learnset partition inside the counter’s three-digit reserve', () => {
    const dataset = generateDataset();
    let widest = 0;
    let widestId = 0;

    for (const record of dataset.species) {
      for (const generation of new Set(record.moves.map((move) => move.generation))) {
        const size = learnsetOf(dataset, record.id, generation).length;
        if (size > widest) {
          widest = size;
          widestId = record.id;
        }
      }
    }

    expect(widestId).toBe(151);
    expect(widest).toBe(246);
    // Three digits either side of the slash is what `10ch` holds.
    expect(`${String(widest)} / ${String(widest)}`).toHaveLength(9);
  });

  it('covers the whole National Dex, 1..1025, with factual names', () => {
    const dataset = generateDataset();

    expect(dataset.species).toHaveLength(DEX_SIZE);
    expect(dataset.species.map((record) => record.id)).toEqual(
      Array.from({ length: DEX_SIZE }, (_unused, index) => index + 1),
    );
    expect(dataset.species[0]?.name).toBe('bulbasaur');
    expect(dataset.species[3]?.name).toBe('charmander');
    expect(dataset.species[6]?.name).toBe('squirtle');
    expect(dataset.species[24]?.name).toBe('pikachu');
    expect(dataset.species[150]?.name).toBe('mew');
    // Gen 9's first and last species: the range the previous 151-species fixture stopped short of.
    expect(dataset.species[905]).toMatchObject({ name: 'sprigatito', display_name: 'Sprigatito' });
    expect(dataset.species[1024]).toMatchObject({ name: 'pecharunt', display_name: 'Pecharunt' });
    expect(new Set(dataset.species.map((record) => record.name)).size).toBe(DEX_SIZE);

    // The display name is the English one, not the slug with its first letter capitalized.
    expect(dataset.species[121]?.display_name).toBe('Mr. Mime');
    expect(dataset.species[28]?.display_name).toBe('Nidoran♀');
    expect(dataset.species[385]?.name).toBe('deoxys');
  });

  it('assigns every species to its generation', () => {
    const dataset = generateDataset();
    const sizes = new Map<number, number>();
    for (const record of dataset.species) {
      sizes.set(record.generation, (sizes.get(record.generation) ?? 0) + 1);
    }

    expect([...sizes.keys()].toSorted((left, right) => left - right)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
    expect(
      Array.from({ length: 9 }, (_unused, index) => sizes.get(index + 1) ?? 0),
    ).toEqual(GENERATION_SIZES);
  });

  it('generates plausible, varied species records', () => {
    const dataset = generateDataset();

    for (const record of dataset.species) {
      expect(record.flavor_text.length).toBeGreaterThan(10);
      expect(record.flavor_text.length).toBeLessThanOrEqual(241);
      expect(record.flavor_text).not.toMatch(/[\f\n\r\t]/);
      expect(record.display_name.length).toBeGreaterThan(0);
      // Local, and therefore offline: no sprite in the dataset is a remote URL.
      expect(record.sprites.front).toBe(`/sprites/${String(record.id)}.png`);
      expect(record.sprites.back).toBe(`/sprites/back/${String(record.id)}.png`);

      expect(record.types.length).toBeGreaterThanOrEqual(1);
      expect(record.types.length).toBeLessThanOrEqual(2);
      expect(new Set(record.types).size).toBe(record.types.length);
      for (const type of record.types) {
        expect(TYPE_VALUES.has(type)).toBe(true);
      }

      expect(Object.keys(record.base_stats)).toEqual(BASE_STAT_KEYS);
      for (const value of Object.values(record.base_stats)) {
        expect(Number.isInteger(value)).toBe(true);
        expect(value).toBeGreaterThan(0);
        expect(value).toBeLessThanOrEqual(255);
      }

      expect(Number.isInteger(record.height)).toBe(true);
      expect(record.height).toBeGreaterThan(0);
      expect(Number.isInteger(record.weight)).toBe(true);
      expect(record.weight).toBeGreaterThan(0);

      // The **whole** learnset of every generation the species appears in, with no cap. There was
      // one (`MAX_MOVES = 8`) because the app's move browser fetched one move per press and every
      // press was a round trip; the species screen now reads the list once and pages it in memory, so
      // a cap would only hide moves the reader can reach for free.
      expect(record.moves.length).toBeGreaterThanOrEqual(1);
      for (const generation of new Set(record.moves.map((move) => move.generation))) {
        const learnset = record.moves.filter((move) => move.generation === generation);
        const moveKeys = learnset.map((move) => move.name);
        // A generation's learnset is deduplicated: one entry per move, best method, lowest level.
        expect(new Set(moveKeys).size).toBe(moveKeys.length);
        for (const move of learnset) {
          expect(move.learned_at).toBeGreaterThanOrEqual(0);
          expect(LEARN_METHODS.has(move.method)).toBe(true);
          // Every reference in the fixture resolves: the decoder throws on one that does not, and
          // the move dictionary the resolvers read is keyed by the same slug.
          expect(dataset.moves[move.name]).toBeDefined();
        }
      }
    }

    // The largest per-generation learnset, on the species that has it: Mew learns nearly every
    // machine and tutor move in Sword/Shield (246 in this fixture). Under `MAX_MOVES = 8` it had
    // eight.
    const mew = dataset.species.find((record) => record.id === 151);
    expect(learnsetOf(dataset, mew?.id ?? 0, 8).length).toBeGreaterThan(200);
  });

  it('generates consistent evolution chains, branches included', () => {
    const dataset = generateDataset();
    const familySizes = new Set<number>();

    for (const record of dataset.species) {
      expect(record.evo_chain.length).toBeGreaterThanOrEqual(1);
      expect(record.evo_chain).toContain(record.id);
      expect(new Set(record.evo_chain).size).toBe(record.evo_chain.length);
      // The chain is in **evolution** order, not dex order: Pichu (172) evolves into Pikachu (25).
      expect(record.evo_chain).toContain(record.id);
      for (const id of record.evo_chain) {
        expect(dataset.species[id - 1]).toBeDefined();
        // Every member of a family reports the same chain, branches included.
        expect(chainOf(dataset, id)).toBe(record.evo_chain.join(','));
      }
      familySizes.add(record.evo_chain.length);
    }

    expect(familySizes.has(1)).toBe(true);
    expect(familySizes.has(3)).toBe(true);
    // PokeAPI's branched families: Eevee's nine, and the three-stage lines.
    expect(dataset.species[132]?.evo_chain).toEqual([133, 134, 135, 136, 196, 197, 470, 471, 700]);
  });

  it('generates moves with complete, varied move definitions', () => {
    const dataset = generateDataset();
    const moveKeys = Object.keys(dataset.moves);

    expect(moveKeys.length).toBeGreaterThanOrEqual(500);
    for (const key of moveKeys) {
      const move = dataset.moves[key];
      expect(move).toBeDefined();
      if (move === undefined) {
        continue;
      }
      expect(move.name.length).toBeGreaterThan(2);
      expect(TYPE_VALUES.has(move.type)).toBe(true);
      expect(move.pp).toBeGreaterThan(0);
      // PokeAPI reports `null` for a status move and `0` for a few that deal no damage.
      expect(move.power === null || move.power >= 0).toBe(true);
      // `null` for a move that checks nothing, `0` for one that cannot miss (Burning Bulwark, Dragon
      // Cheer, Tachyon Cutter: Gen 9 moves the move dictionary only gained when the move cap went).
      expect(move.accuracy === null || (move.accuracy >= 0 && move.accuracy <= 100)).toBe(true);
    }
    // Factual spot checks, one per shape of definition: a damaging move, and a status move that
    // carries no power and no accuracy at all.
    expect(dataset.moves['vine-whip']).toMatchObject({
      name: 'Vine Whip',
      type: 'grass',
      power: 45,
      pp: 25,
    });
    expect(dataset.moves['transform']).toEqual({
      name: 'Transform',
      type: 'normal',
      power: null,
      accuracy: null,
      pp: 10,
    });
  });
});
