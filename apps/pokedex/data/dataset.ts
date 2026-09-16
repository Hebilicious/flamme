/**
 * The dataset the fixture API serves: its readable types and the one pure derivation that builds it.
 *
 * This module is deliberately free of Node and of the network: `data/pokeapi.ts` (the fetch step) and
 * `data/generate.ts` (the CLI) import it, and so does `server/dataset.ts`, which runs it at import in
 * a browser-shaped test environment where a `file://` URL does not exist.
 *
 * The dataset is the app's own shape of the extraction: sprite URLs become the local paths under
 * `public/sprites/`, and the stat record is written in the fixed order the panels render.
 */
import { BASE_STAT_KEYS } from './compact.ts';

import type { PokeapiSnapshot } from './pokeapi.ts';

export interface MoveRecord {
  accuracy: number | null;
  pp: number;
  power: number | null;
  /** The display name (e.g. `Vine Whip`). */
  name: string;
  type: string;
}

export interface SpeciesMoveRecord {
  learned_at: number;
  method: string;
  /** The move's slug, a key into {@link PokedexDataset.moves}. */
  name: string;
  /**
   * The generation whose games list this entry, 1..9. A species' learnset is partitioned by it: the
   * API's `moves(generation:)` serves one generation at a time, and the app's generation chips choose
   * between them.
   */
  generation: number;
}

export interface SpeciesRecord {
  /** The API slug, the factual identifier (`mr-mime`). */
  name: string;
  /** The English display name the API client renders (`Mr. Mime`). */
  display_name: string;
  id: number;
  /** The generation the species was introduced in, 1..9. */
  generation: number;
  evo_chain: number[];
  flavor_text: string;
  types: string[];
  /** Decimetres. */
  height: number;
  /** Hectograms. */
  weight: number;
  sprites: {
    /** A local path under `public/`: the app must render with the network gone. */
    front: string;
    back: string;
  };
  moves: SpeciesMoveRecord[];
  base_stats: Record<string, number>;
}

export interface PokedexDataset {
  species: SpeciesRecord[];
  moves: Record<string, MoveRecord>;
}

/** The app-facing path of one sprite, as the derived dataset stores it. */
export function spritePath(id: number, back = false): string {
  return back ? `/sprites/back/${String(id)}.png` : `/sprites/${String(id)}.png`;
}

/**
 * Builds the dataset from one PokeAPI extraction. Pure: no clock, no network, no I/O, and the same
 * snapshot always produces the same dataset (species in dex order, moves keyed by slug).
 */
export function deriveDataset(snapshot: PokeapiSnapshot): PokedexDataset {
  const moves: Record<string, MoveRecord> = {};
  for (const [key, move] of Object.entries(snapshot.moves)) {
    moves[key] = {
      accuracy: move.accuracy,
      pp: move.pp,
      power: move.power,
      name: move.name,
      type: move.type,
    };
  }

  const species = [...snapshot.species]
    .toSorted((left, right) => left.id - right.id)
    .map((record): SpeciesRecord => {
      const base_stats: Record<string, number> = {};
      for (const key of BASE_STAT_KEYS) {
        base_stats[key] = record.base_stats[key] ?? 0;
      }
      return {
        name: record.name,
        display_name: record.display_name,
        id: record.id,
        generation: record.generation,
        evo_chain: [...record.evo_chain],
        flavor_text: record.flavor_text,
        types: [...record.types],
        height: record.height,
        weight: record.weight,
        sprites: { front: spritePath(record.id), back: spritePath(record.id, true) },
        moves: record.moves.map((move) => ({
          learned_at: move.learned_at,
          method: move.method,
          name: move.name,
          generation: move.generation,
        })),
        base_stats,
      };
    });

  return { species, moves };
}
