/**
 * Full-stack requirements for the generated dataset: the committed
 * `data/dataset.json` must be exactly what `generateDataset()` produces, and the
 * generated data must stay plausible and varied for the documents to exercise.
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

const SPRITE_PATTERN =
  /^https:\/\/raw\.githubusercontent\.com\/PokeAPI\/sprites\/master\/sprites\/pokemon\/(?:back\/)?\d+\.png$/;

const BASE_STAT_KEYS = [
  'hp',
  'attack',
  'defense',
  'special-attack',
  'special-defense',
  'speed',
];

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
    // Compact on purpose: the committed fixture stays small, the generator is
    // the readable source of truth.
    expect(committedDatasetText()).toBe(`${JSON.stringify(fresh)}\n`);
  });

  it('is deterministic', () => {
    expect(generateDataset()).toEqual(generateDataset());
  });

  it('generates all 151 species with factual dex numbers and names', () => {
    const dataset = generateDataset();

    expect(dataset.species).toHaveLength(151);
    expect(dataset.species.map((record) => record.id)).toEqual(
      Array.from({ length: 151 }, (_unused, index) => index + 1),
    );
    expect(dataset.species[0]?.name).toBe('bulbasaur');
    expect(dataset.species[3]?.name).toBe('charmander');
    expect(dataset.species[6]?.name).toBe('squirtle');
    expect(dataset.species[24]?.name).toBe('pikachu');
    expect(dataset.species[150]?.name).toBe('mew');
    expect(new Set(dataset.species.map((record) => record.name)).size).toBe(151);
  });

  it('generates plausible, varied species records', () => {
    const dataset = generateDataset();

    for (const record of dataset.species) {
      expect(record.flavor_text.length).toBeGreaterThan(30);
      expect(record.flavor_text.length).toBeLessThan(180);
      expect(record.flavor_text).not.toContain('\n');
      expect(record.sprites.front).toMatch(SPRITE_PATTERN);
      expect(record.sprites.back).toMatch(SPRITE_PATTERN);
      expect(record.sprites.front).toContain(`/${record.id}.png`);
      expect(record.sprites.back).toContain(`/back/${record.id}.png`);

      expect(record.types.length).toBeGreaterThanOrEqual(1);
      expect(record.types.length).toBeLessThanOrEqual(2);
      expect(new Set(record.types).size).toBe(record.types.length);
      for (const type of record.types) {
        expect(TYPE_VALUES.has(type)).toBe(true);
      }

      expect(Object.keys(record.base_stats)).toEqual(BASE_STAT_KEYS);
      for (const value of Object.values(record.base_stats)) {
        expect(Number.isInteger(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(20);
        expect(value).toBeLessThanOrEqual(220);
      }

      expect(record.moves.length).toBeGreaterThanOrEqual(2);
      expect(record.moves.length).toBeLessThanOrEqual(8);
      const moveKeys = record.moves.map((move) => move.name);
      expect(new Set(moveKeys).size).toBe(moveKeys.length);
      for (const move of record.moves) {
        expect(move.learned_at).toBeGreaterThanOrEqual(0);
        expect(['level-up', 'machine', 'egg']).toContain(move.method);
        expect(dataset.moves[move.name]).toBeDefined();
      }
    }
  });

  it('generates consistent evolution chains that mix 1, 2 and 3 stage families', () => {
    const dataset = generateDataset();
    const familySizes = new Set<number>();

    for (const record of dataset.species) {
      expect(record.evo_chain.length).toBeGreaterThanOrEqual(1);
      expect(record.evo_chain).toContain(record.id);
      expect(record.evo_chain).toEqual(record.evo_chain.toSorted((left, right) => left - right));
      for (const id of record.evo_chain) {
        expect(dataset.species[id - 1]).toBeDefined();
        // Every member of a family reports the same chain.
        expect(chainOf(dataset, id)).toBe(record.evo_chain.join(','));
      }
      familySizes.add(record.evo_chain.length);
    }

    expect(familySizes.has(1)).toBe(true);
    expect(familySizes.has(3)).toBe(true);
  });

  it('generates moves with complete, varied move definitions', () => {
    const dataset = generateDataset();
    const moveKeys = Object.keys(dataset.moves);

    expect(moveKeys.length).toBeGreaterThanOrEqual(30);
    for (const key of moveKeys) {
      const move = dataset.moves[key];
      expect(move).toBeDefined();
      if (move === undefined) {
        continue;
      }
      expect(move.name.length).toBeGreaterThan(3);
      expect(TYPE_VALUES.has(move.type)).toBe(true);
      expect(move.pp).toBeGreaterThan(0);
      expect(move.power === null || move.power > 0).toBe(true);
      expect(move.accuracy === null || (move.accuracy > 0 && move.accuracy <= 100)).toBe(true);
    }
  });
});
