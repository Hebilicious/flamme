/**
 * The committed fixture's encoding (`data/pokeapi.json`), and the codec that reads and writes it.
 *
 * The fixture is factual data that the GraphQL responses must reproduce exactly, and the readable
 * shape `data/pokeapi.ts` extracts is a poor container for it: the app-shaped JSON spells every move
 * reference out as `{"learned_at":1,"method":"level-up","name":"tackle","generation":9}`, 276,365
 * times, which is 25 MB of a 30 MB expansion. The information is the references, not the encoding, so
 * the committed file stores the same records in a compact wire format:
 *
 * ```jsonc
 * {
 *   "source": "https://pokeapi.co/api/v2",
 *   "captured": "2026-09-16T13:57:26.179Z",
 *   "count": 1025,
 *   // index -> [learn method id, level]: the details a reference points at
 *   "details": [[0, 1], [1, 0], ...],
 *   // index -> a generation bitmask: bit 0 is generation 1, bit 8 is generation 9
 *   "gen_masks": [256, 511, 384, ...],
 *   // index -> move slug: the key the decoded `moves` dictionary uses, and the id a reference stores
 *   "move_names": ["absorb", "accelerock", ...],
 *   // aligned with `move_names`: [display name, type id, power, accuracy, pp]
 *   "moves": [["Absorb", 0, 20, 100, 25], ...],
 *   // [id, name, display_name, generation, type ids, evolution family, height, weight, flavour,
 *   //  base stats, learnset]
 *   "species": [[1, "bulbasaur", "Bulbasaur", 1, [0, 1], [1, 2, 3], 7, 69, "While ...",
 *               [45, 49, 49, 65, 65, 45], [[0, 4, 9], [1, 4, 9], ...]], ...]
 * }
 * ```
 *
 * A learnset entry is `[move index, detail index, mask index]`: three integers instead of four keys
 * and a slug, and the *generation* is a bitmask rather than a fourth integer because a move is
 * usually learned in several generations with the same method and level. Grouping the references that
 * way is what keeps the fixture small: the 276,365 (species, generation, move) facts are 111,877
 * entries, and each one names a set of generations instead of repeating itself once per generation.
 * The tables the three ids resolve against are `details` and `gen_masks` (interned, in the file
 * because they are data) and the two constants below; `decodeSnapshot()` is the only place they are
 * read back, and it throws rather than silently resolving an id to `undefined`.
 *
 * The other four wins, all of them lossless:
 *
 * - the move **name table**: 797 slugs once, instead of the slug inside every reference;
 * - **learn methods** as ids into {@link MOVE_METHODS} (the five the extraction keeps);
 * - **types** as ids into {@link TYPE_NAMES} (the `Type` enum's values, in the SDL's order);
 * - **base stats** as the six integers in the order the dataset renders them, instead of six keys.
 *
 * What is deliberately *not* here: sprite paths (a pure function of the id, added by
 * `deriveDataset()`), and anything derivable from another field. Both files that used to be committed
 * (`data/dataset.json` and `data/pokeapi.json`) held this same information twice; the dataset is now
 * derived at import (`server/dataset.ts`), so the fixture is one file.
 *
 * This module is pure: no filesystem, no URLs. `data/pokeapi.ts` reads and writes the file, and
 * `server/dataset.ts` calls {@link decodeSnapshot} on the imported JSON, including in the jsdom test
 * environment, where no `file://` URL exists.
 */
import type {
  PokeapiSnapshot,
  SnapshotMove,
  SnapshotMoveRef,
  SnapshotSpecies,
} from './pokeapi.ts';

/**
 * The stat names the app renders, in the order the file stores them: six integers per species, which
 * is also the order the dataset's `base_stats` record is written in.
 */
export const BASE_STAT_KEYS = [
  'hp',
  'attack',
  'defense',
  'special-attack',
  'special-defense',
  'speed',
] as const;

/**
 * The learn methods the extraction keeps, in the order a species' move list is sorted by: level-up
 * moves first, then the machines, then the tutors, the egg moves and everything else.
 *
 * The index is the method id the fixture stores, and the order is the one `data/pokeapi.ts` sorts by,
 * so the file's ids read in the order the move list is rendered.
 */
export const MOVE_METHODS = ['level-up', 'machine', 'tutor', 'egg', 'special'] as const;

/** The `Type` enum's values, lower-case, in the SDL's order. */
export const TYPE_NAMES = [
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
] as const;

/** One move definition: `[display name, type id, power, accuracy, pp]`, aligned with `move_names`. */
export type CompactMove = readonly [
  name: string,
  type: number,
  power: number | null,
  accuracy: number | null,
  pp: number,
];

/** One learn method and level, interned in `details`: `[learn method id, level]`. */
export type CompactDetail = readonly [method: number, level: number];

/**
 * One learnset entry: `[move index, detail index, generation mask index]`.
 *
 * The entry covers every generation whose bit is set in the mask it names, with one method and one
 * level. A move learned differently in two generations is two entries with disjoint masks.
 */
export type CompactLearnRef = readonly [move: number, detail: number, mask: number];

/** One species record, in the field order the decoder destructures. */
export type CompactSpecies = readonly [
  id: number,
  name: string,
  display_name: string,
  generation: number,
  types: readonly number[],
  evo_chain: readonly number[],
  height: number,
  weight: number,
  flavor_text: string,
  base_stats: readonly number[],
  learnset: readonly CompactLearnRef[],
];

/** The wire shape of `data/pokeapi.json`. */
export interface CompactSnapshot {
  readonly source: string;
  readonly captured: string;
  readonly count: number;
  readonly details: readonly CompactDetail[];
  readonly gen_masks: readonly number[];
  readonly move_names: readonly string[];
  readonly moves: readonly CompactMove[];
  readonly species: readonly CompactSpecies[];
}

const TYPE_IDS: ReadonlyMap<string, number> = new Map(TYPE_NAMES.map((name, id) => [name, id]));
const METHOD_IDS: ReadonlyMap<string, number> = new Map(MOVE_METHODS.map((name, id) => [name, id]));
const METHOD_RANKS: ReadonlyMap<string, number> = new Map(
  MOVE_METHODS.map((name, rank) => [name, rank]),
);

/** The highest generation a mask can name: the fixture serves Gen 1..9, and a bit is one generation. */
const MAX_GENERATION = 31;

/** One type's id, or a thrown error: a value outside the table would decode to the wrong type. */
function typeId(name: string): number {
  const id = TYPE_IDS.get(name);
  if (id === undefined) {
    throw new Error(`"${name}" is not a Type the fixture knows.`);
  }
  return id;
}

/** One type's name, or a thrown error: an id outside the table would resolve to `undefined`. */
function typeName(id: number): string {
  const name = TYPE_NAMES[id];
  if (name === undefined) {
    throw new Error(`No Type at id ${String(id)}.`);
  }
  return name;
}

/** One learn method's id, or a thrown error. */
function methodId(name: string): number {
  const id = METHOD_IDS.get(name);
  if (id === undefined) {
    throw new Error(`"${name}" is not a learn method the fixture knows.`);
  }
  return id;
}

/** One learn method's name, or a thrown error. */
function methodName(id: number): string {
  const name = MOVE_METHODS[id];
  if (name === undefined) {
    throw new Error(`No learn method at id ${String(id)}.`);
  }
  return name;
}

/** One generation's bit in a mask. */
function generationBit(generation: number): number {
  if (!Number.isInteger(generation) || generation < 1 || generation > MAX_GENERATION) {
    throw new Error(`Generation ${String(generation)} cannot be named by a mask.`);
  }
  return 1 << (generation - 1);
}

/** One species' learnset, as the grouped entries the file stores. */
function encodeLearnset(
  record: SnapshotSpecies,
  moveIds: ReadonlyMap<string, number>,
  detailIds: Map<string, number>,
  details: CompactDetail[],
  maskIds: Map<number, number>,
  masks: number[],
): CompactLearnRef[] {
  // One entry per (move, method, level): the generations it appears in become a mask. The entry is
  // keyed by what it holds, so two generations that agree collapse into one bit each.
  const grouped = new Map<string, { move: number; method: number; level: number; mask: number }>();
  for (const ref of record.moves) {
    const move = moveIds.get(ref.name);
    if (move === undefined) {
      throw new Error(`"${ref.name}" has no definition to reference.`);
    }
    const method = methodId(ref.method);
    const key = `${String(move)}:${String(method)}:${String(ref.learned_at)}`;
    const current = grouped.get(key);
    const bit = generationBit(ref.generation);
    if (current === undefined) {
      grouped.set(key, { move, method, level: ref.learned_at, mask: bit });
    } else {
      current.mask |= bit;
    }
  }

  return [...grouped.values()]
    .toSorted(
      (left, right) =>
        left.move - right.move || left.method - right.method || left.level - right.level,
    )
    .map(({ move, method, level, mask }): CompactLearnRef => {
      const detailKey = `${String(method)}:${String(level)}`;
      let detail = detailIds.get(detailKey);
      if (detail === undefined) {
        detail = details.length;
        detailIds.set(detailKey, detail);
        details.push([method, level]);
      }
      let maskId = maskIds.get(mask);
      if (maskId === undefined) {
        maskId = masks.length;
        maskIds.set(mask, maskId);
        masks.push(mask);
      }
      return [move, detail, maskId];
    });
}

/** The compact record of one species. */
function encodeSpecies(
  record: SnapshotSpecies,
  moveIds: ReadonlyMap<string, number>,
  detailIds: Map<string, number>,
  details: CompactDetail[],
  maskIds: Map<number, number>,
  masks: number[],
): CompactSpecies {
  return [
    record.id,
    record.name,
    record.display_name,
    record.generation,
    record.types.map(typeId),
    [...record.evo_chain],
    record.height,
    record.weight,
    record.flavor_text,
    BASE_STAT_KEYS.map((key) => record.base_stats[key] ?? 0),
    encodeLearnset(record, moveIds, detailIds, details, maskIds, masks),
  ];
}

/**
 * The fixture for one snapshot. Deterministic: species are written in dex order, moves by slug, and a
 * learnset by move, method and level, so the same information always produces the same bytes,
 * whatever order the fetch returned it in. The interned tables are filled in that same pass, so their
 * indices are a function of the data too.
 */
export function encodeSnapshot(snapshot: PokeapiSnapshot): CompactSnapshot {
  const moveNames = Object.keys(snapshot.moves).toSorted();
  const moveIds = new Map(moveNames.map((name, index) => [name, index]));
  const details: CompactDetail[] = [];
  const detailIds = new Map<string, number>();
  const masks: number[] = [];
  const maskIds = new Map<number, number>();
  return {
    source: snapshot.source,
    captured: snapshot.captured,
    count: snapshot.count,
    details,
    gen_masks: masks,
    move_names: moveNames,
    moves: moveNames.map((name): CompactMove => {
      const move = snapshot.moves[name];
      if (move === undefined) {
        throw new Error(`"${name}" is listed but has no definition.`);
      }
      return [move.name, typeId(move.type), move.power, move.accuracy, move.pp];
    }),
    species: [...snapshot.species]
      .toSorted((left, right) => left.id - right.id)
      .map((record) =>
        encodeSpecies(record, moveIds, detailIds, details, maskIds, masks),
      ),
  };
}

/** The move slug one learnset entry names, or a thrown error. */
function decodeMoveName(wire: CompactSnapshot, move: number): string {
  const name = wire.move_names[move];
  if (name === undefined || wire.moves[move] === undefined) {
    throw new Error(`Move reference ${String(move)} has no definition.`);
  }
  return name;
}

/**
 * One learnset entry, expanded to one reference per generation it covers, newest first.
 *
 * A mask that names no generation is not a learnset entry: it would silently drop a move.
 */
function decodeLearnRef(wire: CompactSnapshot, ref: CompactLearnRef): SnapshotMoveRef[] {
  const [move, detail, mask] = ref;
  const name = decodeMoveName(wire, move);
  const pair = wire.details[detail];
  if (pair === undefined) {
    throw new Error(`No learn detail at id ${String(detail)}.`);
  }
  const bits = wire.gen_masks[mask];
  if (bits === undefined || bits === 0) {
    throw new Error(`No generation mask at id ${String(mask)}.`);
  }
  const [method, level] = pair;
  const learnedBy = methodName(method);
  const refs: SnapshotMoveRef[] = [];
  // One bit is one generation, and the loop stops at the mask's highest set bit: `shift` is this
  // generation's bit, which is cheaper than recomputing it (and validating it) per reference.
  let shift = 1;
  for (let generation = 1; bits >>> (generation - 1) !== 0; generation += 1, shift <<= 1) {
    if ((bits & shift) !== 0) {
      refs.push({ name, method: learnedBy, learned_at: level, generation });
    }
  }
  return refs;
}

/** One species record, resolved. */
function decodeSpecies(wire: CompactSnapshot, record: CompactSpecies): SnapshotSpecies {
  const [
    id,
    name,
    display_name,
    generation,
    types,
    evo_chain,
    height,
    weight,
    flavor_text,
    base_stats,
    learnset,
  ] = record;
  if (base_stats.length !== BASE_STAT_KEYS.length) {
    throw new Error(
      `Species ${String(id)} has ${String(base_stats.length)} base stats, expected ${String(BASE_STAT_KEYS.length)}.`,
    );
  }
  const stats: Record<string, number> = {};
  BASE_STAT_KEYS.forEach((key, index) => {
    stats[key] = base_stats[index] ?? 0;
  });
  return {
    id,
    name,
    display_name,
    types: types.map(typeName),
    base_stats: stats,
    height,
    weight,
    generation,
    flavor_text,
    evo_chain: [...evo_chain],
    // The file groups a move's generations into one entry; the readable shape is one reference per
    // generation, in the order `data/pokeapi.ts` extracts them: generation, then method rank, then
    // level. The rank is precomputed because the comparator runs a few million times over the dex,
    // and ties are left to the sort's stability: the file's entries are in move-slug order, which is
    // the tie order the extraction writes.
    moves: learnset
      .flatMap((entry) => decodeLearnRef(wire, entry))
      .map((move) => ({ move, rank: METHOD_RANKS.get(move.method) ?? MOVE_METHODS.length }))
      .toSorted(
        (left, right) =>
          left.move.generation - right.move.generation ||
          left.rank - right.rank ||
          left.move.learned_at - right.move.learned_at,
      )
      .map((entry) => entry.move),
  };
}

/**
 * The snapshot one commit of the fixture holds.
 *
 * `compact` is `unknown` because this is the boundary where a JSON document becomes a typed value: the
 * one assertion below is the whole shape check, and every id is resolved as it is read, so a fixture
 * that names a move it does not define, or a detail, mask, method or type outside its table, throws
 * here instead of at the first resolver call.
 */
export function decodeSnapshot(compact: unknown): PokeapiSnapshot {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the JSON boundary: every field is read through a resolving accessor
  const wire = compact as CompactSnapshot;
  if (wire.moves.length !== wire.move_names.length) {
    throw new Error(
      `The fixture lists ${String(wire.move_names.length)} moves and defines ${String(wire.moves.length)}.`,
    );
  }
  const moves: Record<string, SnapshotMove> = {};
  wire.move_names.forEach((name, index) => {
    const move = wire.moves[index];
    if (move === undefined) {
      throw new Error(`"${name}" is listed but has no definition.`);
    }
    const [display_name, type, power, accuracy, pp] = move;
    moves[name] = { name: display_name, type: typeName(type), power, accuracy, pp };
  });
  return {
    source: wire.source,
    captured: wire.captured,
    count: wire.count,
    species: wire.species.map((record) => decodeSpecies(wire, record)),
    moves,
  };
}
