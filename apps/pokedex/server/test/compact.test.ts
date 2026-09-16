/**
 * The committed fixture's encoding (`data/compact.ts`): that it holds the whole dex (every generation
 * of every learnset), that it decodes back to the readable snapshot, that it round-trips byte for
 * byte, and what it is allowed to cost.
 *
 * The frozen species records in `dataset.test.ts` are what keeps the encoding lossless; this file is
 * what keeps it canonical (the same information always produces the same bytes) and small.
 */
import { readFileSync, statSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  MOVE_METHODS,
  TYPE_NAMES,
  decodeSnapshot,
  encodeSnapshot,
  type CompactLearnRef,
  type CompactSnapshot,
  type CompactSpecies,
} from '../../data/compact.js';
import { SNAPSHOT_PATH, loadSnapshot } from '../../data/pokeapi.js';

/**
 * The fixture's budget: **1,500,000 bytes**, the whole fixture in one file.
 *
 * That is the owner's ceiling, not a round number near the measurement: the encoding is 1,447,938
 * bytes, and the file it replaced was 4,900,453 (the expansion) plus 4,830,222 (the extraction it was
 * derived from), 9.73 MB for the same information plus a generation per learnset entry. The budget
 * leaves 3.5% of room, so the next fetch's new moves fit and a change that quietly un-groups the
 * references (276,365 four-tuples is 3.33 MB of references alone) does not.
 */
const FIXTURE_BUDGET_BYTES = 1_500_000;

/** The floor: a truncated or half-written fixture must not pass by being small. */
const FIXTURE_FLOOR_BYTES = 1_300_000;

/** The committed file, as text. */
function fixtureText(): string {
  return readFileSync(SNAPSHOT_PATH, 'utf8');
}

/** The committed file, parsed: the wire shape, not the decoded one. */
function fixtureWire(): CompactSnapshot {
  const wire: CompactSnapshot = JSON.parse(fixtureText());
  return wire;
}

/** One valid species record, so a malformed fixture is one field away from a valid one. */
function species(
  learnset: readonly CompactLearnRef[] = [[0, 0, 0]],
  base_stats: readonly number[] = [45, 49, 49, 65, 65, 45],
): CompactSpecies {
  return [
    1,
    'bulbasaur',
    'Bulbasaur',
    1,
    [0, 1],
    [1, 2, 3],
    7,
    69,
    'A seed.',
    base_stats,
    learnset,
  ];
}

/** A minimal valid fixture: one species, one move, one generation. */
function fixture(overrides: Partial<CompactSnapshot> = {}): CompactSnapshot {
  return {
    source: 'https://example.test/api/v2',
    captured: '2026-01-01T00:00:00.000Z',
    count: 1,
    // `[method id, level]`: MOVE_METHODS[0] is `level-up`.
    details: [[0, 1]],
    // A generation bitmask: bit 0 is generation 1.
    gen_masks: [1],
    move_names: ['tackle'],
    // Type id 6 is `normal` in the table (`TYPE_NAMES[0]` is `grass`).
    moves: [['Tackle', 6, 40, 100, 35]],
    species: [species()],
    ...overrides,
  };
}

describe('the committed fixture encoding', () => {
  it('decodes one record back into the readable snapshot shape', () => {
    expect(decodeSnapshot(fixture())).toEqual({
      source: 'https://example.test/api/v2',
      captured: '2026-01-01T00:00:00.000Z',
      count: 1,
      species: [
        {
          id: 1,
          name: 'bulbasaur',
          display_name: 'Bulbasaur',
          types: ['grass', 'poison'],
          base_stats: {
            hp: 45,
            attack: 49,
            defense: 49,
            'special-attack': 65,
            'special-defense': 65,
            speed: 45,
          },
          height: 7,
          weight: 69,
          generation: 1,
          flavor_text: 'A seed.',
          evo_chain: [1, 2, 3],
          moves: [{ name: 'tackle', method: 'level-up', learned_at: 1, generation: 1 }],
        },
      ],
      moves: { tackle: { name: 'Tackle', type: 'normal', power: 40, accuracy: 100, pp: 35 } },
    });
  });

  it('expands one entry into one reference per generation its mask names', () => {
    // 0b101: generations 1 and 3, and nothing in between.
    const decoded = decodeSnapshot(fixture({ gen_masks: [0b101] }));

    expect(decoded.species[0]?.moves).toEqual([
      { name: 'tackle', method: 'level-up', learned_at: 1, generation: 1 },
      { name: 'tackle', method: 'level-up', learned_at: 1, generation: 3 },
    ]);
  });

  it('expands one entry per method and level its details name', () => {
    // `machine` (id 1) at level 0 in generation 1, and level-up at level 20 in generation 2. The
    // decoded list is in generation order, which is how the extraction writes it.
    const decoded = decodeSnapshot(
      fixture({
        details: [
          [1, 0],
          [0, 20],
        ],
        gen_masks: [1, 2],
        species: [species([[0, 0, 0], [0, 1, 1]])],
      }),
    );

    expect(decoded.species[0]?.moves).toEqual([
      { name: 'tackle', method: 'machine', learned_at: 0, generation: 1 },
      { name: 'tackle', method: 'level-up', learned_at: 20, generation: 2 },
    ]);
  });

  it('round-trips the committed fixture', () => {
    const snapshot = loadSnapshot();

    expect(decodeSnapshot(encodeSnapshot(snapshot))).toEqual(snapshot);
    // Canonical: the committed bytes are exactly what re-encoding the decoded file produces, so a
    // fetch that returns the same information cannot produce a different file.
    expect(`${JSON.stringify(encodeSnapshot(snapshot))}\n`).toBe(fixtureText());
  });

  it('holds every generation of the whole dex in the one committed file', () => {
    const wire = fixtureWire();
    let entries = 0;
    let references = 0;

    expect(wire.count).toBe(1025);
    expect(wire.species).toHaveLength(1025);
    expect(wire.move_names).toHaveLength(797);
    expect(wire.moves).toHaveLength(wire.move_names.length);

    for (const record of wire.species) {
      // Slot 10 is the learnset: `[move index, detail index, mask index]`.
      for (const entry of record[10]) {
        expect(wire.move_names[entry[0]]).toBeDefined();
        expect(wire.moves[entry[0]]).toBeDefined();
        expect(wire.details[entry[1]]).toBeDefined();
        const mask = wire.gen_masks[entry[2]];
        expect(mask).toBeDefined();
        expect(mask).not.toBe(0);
        references += (mask ?? 0).toString(2).replaceAll('0', '').length;
        entries += 1;
      }
    }

    // The compression, as two numbers: 276,365 (species, generation, move) facts live in 111,877
    // entries, each naming the generations it covers instead of repeating itself once per generation.
    expect(entries).toBe(111877);
    expect(references).toBe(276365);
  });

  it('keeps its type table equal to the SDL enum', () => {
    const sdl = readFileSync(new URL('../../server/schema.graphql', import.meta.url), 'utf8');
    const block = /enum Type \{([^}]*)\}/.exec(sdl)?.[1] ?? '';
    const values = block
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#'));

    expect(values.map((value) => value.toLowerCase())).toEqual([...TYPE_NAMES]);
    expect(new Set(TYPE_NAMES).size).toBe(TYPE_NAMES.length);
    expect(new Set(MOVE_METHODS).size).toBe(MOVE_METHODS.length);
  });

  it('stays inside its size budget', () => {
    const bytes = statSync(SNAPSHOT_PATH).size;

    expect(bytes).toBeGreaterThan(FIXTURE_FLOOR_BYTES);
    expect(bytes).toBeLessThan(FIXTURE_BUDGET_BYTES);
  });

  it('is the only committed data file', () => {
    // The expansion is derived at import (`server/dataset.ts`). `generate --dump` writes it locally,
    // and this is what keeps that artifact out of the repository.
    const gitignore = readFileSync(new URL('../../.gitignore', import.meta.url), 'utf8');

    expect(gitignore).toMatch(/^data\/dataset\.json$/m);
  });

  it('refuses a reference the name table does not hold', () => {
    expect(() => decodeSnapshot(fixture({ species: [species([[99, 0, 0]])] }))).toThrow(
      /has no definition/,
    );
  });

  it('refuses a table with fewer definitions than names', () => {
    expect(() => decodeSnapshot(fixture({ moves: [] }))).toThrow(/defines 0/);
  });

  it('refuses a detail outside its table', () => {
    expect(() => decodeSnapshot(fixture({ species: [species([[0, 9, 0]])] }))).toThrow(
      /No learn detail/,
    );
  });

  it('refuses a generation mask outside its table', () => {
    expect(() => decodeSnapshot(fixture({ species: [species([[0, 0, 9]])] }))).toThrow(
      /No generation mask/,
    );
  });

  it('refuses a generation mask that names no generation', () => {
    expect(() => decodeSnapshot(fixture({ gen_masks: [0] }))).toThrow(/No generation mask/);
  });

  it('refuses a learn method outside the table', () => {
    expect(() => decodeSnapshot(fixture({ details: [[9, 1]] }))).toThrow(/learn method/);
  });

  it('refuses a type outside the table', () => {
    expect(() => decodeSnapshot(fixture({ moves: [['Tackle', 99, 40, 100, 35]] }))).toThrow(
      /Type/,
    );
  });

  it('refuses a stat record of the wrong length', () => {
    expect(() => decodeSnapshot(fixture({ species: [species(undefined, [45, 49])] }))).toThrow(
      /base stats/,
    );
  });

  it('refuses to encode a reference the dictionary does not hold', () => {
    const snapshot = loadSnapshot();
    const moves = { ...snapshot.moves };
    delete moves['tackle'];

    expect(() => encodeSnapshot({ ...snapshot, moves })).toThrow(/has no definition to reference/);
  });
});
