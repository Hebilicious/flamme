/**
 * Full-stack requirements for the generated dataset: the committed `data/dataset.json` must be
 * exactly what `deriveDataset()` produces from the committed `data/pokeapi.json`, and the generated
 * data must cover the whole National Dex (1..1025, Gen 1..9) with values the app can render.
 *
 * The tests are offline by construction: both files are committed, so the assertions never fetch.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { generateDataset, type PokedexDataset } from '../../data/generate.js';

const DATASET_PATH = fileURLToPath(new URL('../../data/dataset.json', import.meta.url));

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

function committedDatasetText(): string {
  return readFileSync(DATASET_PATH, 'utf8');
}

/** Every id a chain points at, used to check chain consistency. */
function chainOf(dataset: PokedexDataset, id: number): string {
  const record = dataset.species[id - 1];
  if (record === undefined) {
    throw new Error(`Species ${id} is missing from the dataset`);
  }
  return record.evo_chain.join(',');
}

describe('generated dataset', () => {
  it('matches the committed dataset.json byte-for-byte', () => {
    const fresh = generateDataset();
    // Compact on purpose: the snapshot (`data/pokeapi.json`) is the readable source of truth.
    expect(committedDatasetText()).toBe(`${JSON.stringify(fresh)}\n`);
  });

  it('is deterministic', () => {
    expect(generateDataset()).toEqual(generateDataset());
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

      // The **whole** learnset, with no cap. Ditto, Unown and Smeargle factually know a single move;
      // Mew learns nearly every machine and tutor move in the games. The cap of eight that used to be
      // asserted here lived in `data/pokeapi.ts` (`MAX_MOVES`) because the species screen paged the
      // connection one move per request; it now reads the list once and pages it in memory, so a cap
      // would only hide moves the reader can reach for free.
      expect(record.moves.length).toBeGreaterThanOrEqual(1);
      const moveKeys = record.moves.map((move) => move.name);
      expect(new Set(moveKeys).size).toBe(moveKeys.length);
      for (const move of record.moves) {
        expect(move.learned_at).toBeGreaterThanOrEqual(0);
        expect(LEARN_METHODS.has(move.method)).toBe(true);
        expect(dataset.moves[move.name]).toBeDefined();
      }
    }

    // The cap is what this asserts is gone, on the species it hurt most: Mew learns nearly every
    // machine and tutor move in the games (375 in this snapshot). Under `MAX_MOVES = 8` it had eight.
    const mew = dataset.species.find((record) => record.id === 151);
    expect(mew?.moves.length).toBeGreaterThan(300);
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
    // A factual spot check: Vine Whip is a 45-power Grass move with 25 PP.
    expect(dataset.moves['vine-whip']).toMatchObject({
      name: 'Vine Whip',
      type: 'grass',
      power: 45,
      pp: 25,
    });
  });
});
