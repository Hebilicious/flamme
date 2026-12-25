/**
 * Decoded extended Pokédex dataset and derived reverse indices loaded once at startup.
 *
 * Combines `data/pokedex-extended.json` with `server/dataset.ts` to expose O(1) lookups for
 * species metadata, BST rankings, branching evolution trees, ability-to-species mappings, and
 * move-to-species learner lists. Pure (no filesystem or network) for Cloudflare Workers & jsdom.
 */
import rawExtended from '../data/pokedex-extended.json' with { type: 'json' };

import { BASE_STAT_KEYS } from '../data/compact.js';
import type { SpeciesRecord } from '../data/dataset.js';
import {
  decodeExtendedSnapshot,
  type AbilityRecord,
  type EvolutionEdgeRecord,
  type ExtendedPokedexData,
  type MoveExtendedRecord,
  type SpeciesExtendedRecord,
} from '../data/extended.js';
import { dataset } from './dataset.js';

/** Computed stat ranking metadata for one species. */
export interface SpeciesStatSummary {
  readonly baseStatTotal: number;
  readonly statRank: number;
  readonly statPercentile: number;
}

/** Indexed extended dataset served by the Pokédex GraphQL resolvers. */
export interface ExtendedDatasetIndex {
  readonly data: ExtendedPokedexData;
  readonly statsById: ReadonlyMap<number, SpeciesStatSummary>;
  readonly speciesByAbility: ReadonlyMap<string, readonly SpeciesRecord[]>;
  readonly speciesByMove: ReadonlyMap<string, readonly SpeciesRecord[]>;
  readonly moveSlugByName: ReadonlyMap<string, string>;
  readonly moveMetaBySlug: Readonly<Record<string, MoveExtendedRecord>>;
  readonly abilitiesBySlug: Readonly<Record<string, AbilityRecord>>;
  readonly evolutionEdgesByChainKey: ReadonlyMap<string, readonly EvolutionEdgeRecord[]>;
  readonly speciesExtendedById: ReadonlyMap<number, SpeciesExtendedRecord>;
}

function buildIndex(): ExtendedDatasetIndex {
  const data = decodeExtendedSnapshot(rawExtended);

  const totals = dataset.species.map((species) => {
    let total = 0;
    for (const key of BASE_STAT_KEYS) {
      total += species.base_stats[key] ?? 0;
    }
    return { id: species.id, total };
  });

  const sortedTotals = [...totals].toSorted((a, b) => b.total - a.total || a.id - b.id);
  const statsById = new Map<number, SpeciesStatSummary>();
  const count = sortedTotals.length;
  let currentRank = 1;
  for (let index = 0; index < sortedTotals.length; index += 1) {
    const entry = sortedTotals[index];
    if (entry === undefined) {
      continue;
    }
    const previous = sortedTotals[index - 1];
    if (previous !== undefined && entry.total < previous.total) {
      currentRank = index + 1;
    }
    const percentile =
      count <= 1 ? 100 : Math.round(((count - currentRank) / (count - 1)) * 1000) / 10;
    statsById.set(entry.id, {
      baseStatTotal: entry.total,
      statRank: currentRank,
      statPercentile: percentile,
    });
  }

  const speciesByAbilityMut = new Map<string, SpeciesRecord[]>();
  for (const species of dataset.species) {
    const extended = data.species.get(species.id);
    if (extended === undefined) {
      continue;
    }
    const seen = new Set<string>();
    for (const ref of extended.abilities) {
      if (seen.has(ref.slug)) {
        continue;
      }
      seen.add(ref.slug);
      let list = speciesByAbilityMut.get(ref.slug);
      if (list === undefined) {
        list = [];
        speciesByAbilityMut.set(ref.slug, list);
      }
      list.push(species);
    }
  }

  const speciesByMoveMut = new Map<string, SpeciesRecord[]>();
  for (const species of dataset.species) {
    const seenMoves = new Set<string>();
    for (const ref of species.moves) {
      if (seenMoves.has(ref.name)) {
        continue;
      }
      seenMoves.add(ref.name);
      let list = speciesByMoveMut.get(ref.name);
      if (list === undefined) {
        list = [];
        speciesByMoveMut.set(ref.name, list);
      }
      list.push(species);
    }
  }

  const moveSlugByName = new Map<string, string>();
  for (const [slug, move] of Object.entries(dataset.moves)) {
    moveSlugByName.set(move.name, slug);
  }

  const chainKeyOf = new Map<number, string>();
  for (const species of dataset.species) {
    chainKeyOf.set(species.id, species.evo_chain.join(','));
  }

  const evolutionEdgesByChainKeyMut = new Map<string, EvolutionEdgeRecord[]>();
  for (const edge of data.evolutionEdges) {
    const key = chainKeyOf.get(edge.fromId) ?? chainKeyOf.get(edge.toId);
    if (key === undefined) {
      continue;
    }
    let list = evolutionEdgesByChainKeyMut.get(key);
    if (list === undefined) {
      list = [];
      evolutionEdgesByChainKeyMut.set(key, list);
    }
    list.push(edge);
  }

  return {
    data,
    statsById,
    speciesByAbility: speciesByAbilityMut,
    speciesByMove: speciesByMoveMut,
    moveSlugByName,
    moveMetaBySlug: data.moves,
    abilitiesBySlug: data.abilities,
    evolutionEdgesByChainKey: evolutionEdgesByChainKeyMut,
    speciesExtendedById: data.species,
  };
}

export const extendedIndex: ExtendedDatasetIndex = buildIndex();
