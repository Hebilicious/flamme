/**
 * Resolvers for the Pokédex Edge GraphQL API.
 *
 * Preserves full interoperability with the Houdini Pokédex fixture shape while
 * serving complete PokemonDB-grade data (abilities, move metadata & learners,
 * 18x18 type defenses & chart, branching evolution edges, verified 3D forms,
 * battle party, and trainer field notes) from the precompiled dataset.
 */
import { GraphQLError } from 'graphql';

import { filterDex, normalizeSearchText } from '../shared/dex-search.js';
import { EVERY_GENERATION, newestGeneration } from '../shared/learnset.js';
import {
  buildFullTypeChart,
  catchProbabilityPercent,
  computeTypeDefenses,
  eggCycleSteps,
  parseGenderRate,
  type EffectivenessBucket,
} from '../shared/type-chart.js';
import type { MoveRecord, SpeciesMoveRecord, SpeciesRecord } from '../data/dataset.js';
import {
  decodeMoveGames,
  shinySpriteUrl,
  type AbilityRecord,
  type DamageClass,
  type EvolutionEdgeRecord,
  type FlavorEntryRecord,
  type Model3DVariant,
  type SpeciesExtendedRecord,
} from '../data/extended.js';

import { ITEM_GROUPS, type ItemGroup, type ItemRecord } from '../data/items.js';

import { connectionFromArray, type Connection, type ConnectionArgs } from './connections.js';
import { dataset } from './dataset.js';
import { extendedIndex } from './extended-dataset.js';
import { champions, items, itemsBySlug } from './item-dataset.js';
import type { PokedexContext, SpeciesFavoriteToggledEvent } from './context.js';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

const TYPE_VALUES: readonly string[] = [
  'Grass',
  'Poison',
  'Fire',
  'Flying',
  'Water',
  'Bug',
  'Normal',
  'Electric',
  'Ground',
  'Fairy',
  'Fighting',
  'Psychic',
  'Rock',
  'Steel',
  'Ice',
  'Ghost',
  'Dragon',
  'Dark',
];

const BUCKET_ENUM: Readonly<Record<EffectivenessBucket, string>> = {
  immune: 'Immune',
  'quad-resist': 'QuadResist',
  resist: 'Resist',
  neutral: 'Neutral',
  weak: 'Weak',
  'quad-weak': 'QuadWeak',
};

const DAMAGE_CLASS_ENUM: Readonly<Record<DamageClass, string>> = {
  physical: 'Physical',
  special: 'Special',
  status: 'Status',
};

const MAX_PARTY_SIZE = 6;
const MAX_NOTE_LENGTH = 1000;

export interface SpeciesConnectionPayload extends Connection<SpeciesRecord> {
  totalCount: number;
}

export interface MoveWithSlug extends MoveRecord {
  readonly slug: string;
}

export interface SpeciesMoveNode {
  learned_at: number;
  method: string;
  generation: number;
  games: readonly string[];
  gameCodes: readonly string[];
  move: MoveWithSlug | undefined;
}

export interface ResolvedSpeciesSprites {
  readonly front: string;
  readonly back: string;
  readonly frontShiny: string;
  readonly backShiny: string;
}

export interface SpeciesMoveConnectionPayload extends Connection<SpeciesMoveNode> {
  totalCount: number;
}

export interface SpeciesMoveQueryArgs extends ConnectionArgs {
  generation?: number | null;
}

export interface SpeciesQueryArgs {
  id: number;
  delay?: number | null;
}

export type NameFormat = 'Display' | 'Slug';

export interface SpeciesListQueryArgs {
  search?: string | null;
  type?: string | null;
  generation?: number | null;
  limit?: number | null;
  offset?: number | null;
}

export interface MovesQueryArgs {
  search?: string | null;
  type?: string | null;
  damageClass?: string | null;
  limit?: number | null;
  offset?: number | null;
}

export interface ItemsQueryArgs {
  search?: string | null;
  group?: string | null;
  champions?: boolean | null;
}

/** What Pokémon Champions knows about one species. */
export interface ResolvedSpeciesChampions {
  readonly status: 'Ready' | 'MovesPending' | 'Absent';
  readonly moves: readonly MoveWithSlug[];
  readonly megaStones: readonly ItemRecord[];
}

export interface SpeciesFavoriteToggledPayload {
  species: SpeciesRecord | undefined;
}

export interface SetFavoritePayload {
  species: SpeciesRecord | undefined;
}

export interface SetPartyPayload {
  party: SpeciesRecord[];
}

export interface SetNotePayload {
  species: SpeciesRecord | undefined;
  note: string;
}

export interface ResolvedTypeDefense {
  readonly type: string;
  readonly multiplier: number;
  readonly bucket: string;
}

export interface ResolvedTypeMatchup {
  readonly attack: string;
  readonly defense: string;
  readonly multiplier: number;
}

export interface ResolvedSpeciesAbility {
  readonly ability: AbilityRecord;
  readonly isHidden: boolean;
  readonly slot: number;
}

export interface ResolvedEvolutionEdge {
  readonly from: SpeciesRecord;
  readonly to: SpeciesRecord;
  readonly trigger: string;
  readonly minLevel: number | null;
  readonly item: ItemRecord | null;
  readonly heldItem: ItemRecord | null;
  readonly minHappiness: number | null;
  readonly timeOfDay: string | null;
  readonly conditionText: string;
}

export interface ResolvedSpeciesClassification {
  readonly genus: string;
  readonly japaneseName: string;
  readonly isLegendary: boolean;
  readonly isMythical: boolean;
  readonly isBaby: boolean;
  readonly isStarter: boolean;
  readonly isUltraBeast: boolean;
  readonly isParadox: boolean;
  readonly habitat: string | null;
  readonly color: string;
  readonly shape: string;
}

export interface ResolvedSpeciesTraining {
  readonly evYield: Readonly<Record<string, number>>;
  readonly captureRate: number;
  readonly catchProbability: number;
  readonly baseHappiness: number;
  readonly baseExperience: number;
  readonly growthRate: string;
}

export interface ResolvedSpeciesBreeding {
  readonly eggGroups: readonly string[];
  readonly genderRate: number;
  readonly malePercent: number;
  readonly femalePercent: number;
  readonly genderless: boolean;
  readonly hatchCounter: number;
  readonly eggSteps: number;
}

export interface ResolvedSpeciesMedia {
  readonly artwork: string;
  readonly artworkShiny: string;
  readonly cryLatest: string;
  readonly cryLegacy: string | null;
  readonly has3d: boolean;
  readonly models3d: readonly Model3DVariant[];
}

export interface PokedexResolvers {
  Query: {
    species: (
      source: unknown,
      args: SpeciesQueryArgs,
      context: PokedexContext | undefined,
    ) => Promise<SpeciesRecord>;
    speciesList: (source: unknown, args: SpeciesListQueryArgs) => SpeciesRecord[];
    speciesListCount: (source: unknown, args: SpeciesListQueryArgs) => number;
    types: (source: unknown, args: Record<string, never>) => readonly string[];
    speciesCount: (source: unknown, args: Record<string, never>) => number;
    pokemon: (source: unknown, args: ConnectionArgs) => SpeciesConnectionPayload;
    favorites: (
      source: unknown,
      args: Record<string, never>,
      context: PokedexContext | undefined,
    ) => (SpeciesRecord | undefined)[];
    ability: (source: unknown, args: { slug: string }) => AbilityRecord | null;
    abilities: (source: unknown, args: { search?: string | null }) => AbilityRecord[];
    move: (source: unknown, args: { slug: string }) => MoveWithSlug | null;
    moves: (source: unknown, args: MovesQueryArgs) => MoveWithSlug[];
    items: (source: unknown, args: ItemsQueryArgs) => readonly ItemRecord[];
    item: (source: unknown, args: { slug: string }) => ItemRecord | null;
    typeChart: (source: unknown, args: Record<string, never>) => ResolvedTypeMatchup[];
    party: (
      source: unknown,
      args: Record<string, never>,
      context: PokedexContext | undefined,
    ) => SpeciesRecord[];
    compareSpecies: (source: unknown, args: { ids: readonly number[] }) => SpeciesRecord[];
  };
  Mutation: {
    toggleFavorite: (
      source: unknown,
      args: { id: number },
      context: PokedexContext | undefined,
    ) => SpeciesFavoriteToggledPayload;
    setFavorite: (
      source: unknown,
      args: { id: number; favorite: boolean },
      context: PokedexContext | undefined,
    ) => SetFavoritePayload;
    setParty: (
      source: unknown,
      args: { ids: readonly number[] },
      context: PokedexContext | undefined,
    ) => SetPartyPayload;
    setNote: (
      source: unknown,
      args: { id: number; note: string },
      context: PokedexContext | undefined,
    ) => SetNotePayload;
  };
  Subscription: {
    speciesFavoriteToggled: {
      subscribe: (
        source: unknown,
        args: Record<string, never>,
        context: PokedexContext | undefined,
      ) => AsyncIterable<SpeciesFavoriteToggledEvent>;
      resolve: (payload: SpeciesFavoriteToggledEvent) => SpeciesFavoriteToggledEvent;
    };
  };
  Species: {
    pokedexNumber: (source: SpeciesRecord) => number;
    name: (source: SpeciesRecord, args: { readonly format?: NameFormat | null }) => string;
    types: (source: SpeciesRecord) => string[];
    sprites: (source: SpeciesRecord) => ResolvedSpeciesSprites;
    favorite: (
      source: SpeciesRecord,
      args: Record<string, never>,
      context: PokedexContext | undefined,
    ) => boolean;
    evolution_chain: (source: SpeciesRecord) => (SpeciesRecord | undefined)[];
    moves: (source: SpeciesRecord, args: SpeciesMoveQueryArgs) => SpeciesMoveConnectionPayload;
    baseStatTotal: (source: SpeciesRecord) => number;
    statRank: (source: SpeciesRecord) => number;
    statPercentile: (source: SpeciesRecord) => number;
    classification: (source: SpeciesRecord) => ResolvedSpeciesClassification;
    abilities: (source: SpeciesRecord) => ResolvedSpeciesAbility[];
    training: (source: SpeciesRecord) => ResolvedSpeciesTraining;
    breeding: (source: SpeciesRecord) => ResolvedSpeciesBreeding;
    typeDefenses: (source: SpeciesRecord) => ResolvedTypeDefense[];
    flavorEntries: (source: SpeciesRecord) => readonly FlavorEntryRecord[];
    evolutionEdges: (source: SpeciesRecord) => ResolvedEvolutionEdge[];
    media: (source: SpeciesRecord) => ResolvedSpeciesMedia;
    inParty: (
      source: SpeciesRecord,
      args: Record<string, never>,
      context: PokedexContext | undefined,
    ) => boolean;
    note: (
      source: SpeciesRecord,
      args: Record<string, never>,
      context: PokedexContext | undefined,
    ) => string;
    champions: (source: SpeciesRecord) => ResolvedSpeciesChampions;
  };
  Move: {
    slug: (source: MoveWithSlug) => string;
    type: (source: MoveWithSlug) => string;
    damageClass: (source: MoveWithSlug) => string;
    priority: (source: MoveWithSlug) => number;
    effectChance: (source: MoveWithSlug) => number | null;
    shortEffect: (source: MoveWithSlug) => string;
    target: (source: MoveWithSlug) => string;
    learnerCount: (source: MoveWithSlug) => number;
    learners: (
      source: MoveWithSlug,
      args: { limit?: number | null; offset?: number | null },
    ) => SpeciesRecord[];
  };
  Ability: {
    speciesCount: (source: AbilityRecord) => number;
    species: (source: AbilityRecord) => readonly SpeciesRecord[];
  };
  Item: {
    group: (source: ItemRecord) => string;
    megaSpecies: (source: ItemRecord) => SpeciesRecord | null;
    evolves: (source: ItemRecord) => ResolvedEvolutionEdge[];
  };
}

const capitalize = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

const itemGroupEnum = (group: ItemGroup): string => group.split('-').map(capitalize).join('');

const ITEM_GROUP_BY_ENUM: ReadonlyMap<string, ItemGroup> = new Map(
  ITEM_GROUPS.map((group) => [itemGroupEnum(group), group]),
);

const speciesAt = (id: number): SpeciesRecord | undefined => dataset.species[id - 1];

const ALL_MOVES: readonly MoveWithSlug[] = Object.entries(dataset.moves)
  .map(([slug, move]): MoveWithSlug => ({
    slug,
    name: move.name,
    type: move.type,
    power: move.power,
    accuracy: move.accuracy,
    pp: move.pp,
  }))
  .toSorted((a, b) => a.name.localeCompare(b.name));

const FULL_TYPE_CHART: readonly ResolvedTypeMatchup[] = buildFullTypeChart().map((entry) => ({
  attack: capitalize(entry.attack),
  defense: capitalize(entry.defense),
  multiplier: entry.multiplier,
}));

function extendedOf(source: SpeciesRecord): SpeciesExtendedRecord {
  const record = extendedIndex.speciesExtendedById.get(source.id);
  if (record !== undefined) {
    return record;
  }
  return {
    id: source.id,
    genus: 'Pokémon',
    japaneseName: '',
    abilities: [],
    evYield: { hp: 0, attack: 0, defense: 0, 'special-attack': 0, 'special-defense': 0, speed: 0 },
    captureRate: 45,
    baseHappiness: 50,
    baseExperience: 0,
    growthRate: 'medium',
    eggGroups: [],
    genderRate: -1,
    hatchCounter: 20,
    isLegendary: false,
    isMythical: false,
    isBaby: false,
    isStarter: false,
    isUltraBeast: false,
    isParadox: false,
    habitat: null,
    color: 'unknown',
    shape: 'upright',
    flavorEntries: [{ version: 'Pokédex', text: source.flavor_text }],
    models3d: [],
    artwork: source.sprites.front,
    artworkShiny: source.sprites.front,
    spriteFrontShiny: shinySpriteUrl(source.id, false),
    spriteBackShiny: shinySpriteUrl(source.id, true),
    cryLatest: '',
    cryLegacy: null,
    moveGameMasks: '',
  };
}

function moveSlugOf(source: MoveWithSlug | MoveRecord): string {
  if ('slug' in source && typeof source.slug === 'string') {
    return source.slug;
  }
  return extendedIndex.moveSlugByName.get(source.name) ?? source.name.toLowerCase();
}

function matchesFor(args: SpeciesListQueryArgs): SpeciesRecord[] {
  return filterDex(dataset.species, {
    search: args.search ?? '',
    type: args.type === undefined || args.type === null ? null : args.type.toLowerCase(),
    generation: args.generation ?? null,
  });
}

function servedMoves(
  source: SpeciesRecord,
  generation: number | null,
): readonly { readonly entry: SpeciesMoveRecord; readonly index: number }[] {
  if (generation === EVERY_GENERATION) {
    return source.moves.map((entry, index) => ({ entry, index }));
  }
  const wanted = generation ?? newestGeneration(source.moves);
  const result: { readonly entry: SpeciesMoveRecord; readonly index: number }[] = [];
  for (let index = 0; index < source.moves.length; index += 1) {
    const entry = source.moves[index];
    if (entry !== undefined && entry.generation === wanted) {
      result.push({ entry, index });
    }
  }
  return result;
}

const itemOf = (slug: string | null) => (slug === null ? null : (itemsBySlug.get(slug) ?? null));

/** Evolution edges with both of their species and the items they take. */
function resolveEdges(edges: readonly EvolutionEdgeRecord[]): ResolvedEvolutionEdge[] {
  return edges.flatMap(({ fromId, toId, item, heldItem, ...edge }) => {
    const from = speciesAt(fromId);
    const to = speciesAt(toId);
    return from === undefined || to === undefined
      ? []
      : [{ ...edge, from, to, item: itemOf(item), heldItem: itemOf(heldItem) }];
  });
}

/** The moves behind a list of slugs, once each. */
function movesOf(slugs: readonly string[]): MoveWithSlug[] {
  return [...new Set(slugs)].flatMap((slug) => {
    const move = dataset.moves[slug];
    return move === undefined ? [] : [{ ...move, slug }];
  });
}

export function createResolvers(context: PokedexContext): PokedexResolvers {
  const pickContext = (executionContext: PokedexContext | undefined): PokedexContext =>
    executionContext ?? context;

  return {
    Query: {
      async species(_source, { id, delay }) {
        if (delay) {
          await sleep(delay);
        }
        const species = speciesAt(id);
        if (species === undefined) {
          throw new GraphQLError(`No Pokémon found with id ${id}`);
        }
        return species;
      },

      pokemon(_source, args) {
        const connection = connectionFromArray(dataset.species, args);
        return { ...connection, totalCount: dataset.species.length };
      },

      speciesList(_source, args) {
        const matches = matchesFor(args);
        const limit = args.limit ?? matches.length;
        if (limit < 0) {
          throw new GraphQLError('Argument "limit" must be a non-negative integer');
        }
        const offset = Math.max(0, args.offset ?? 0);
        return matches.slice(offset, offset + limit);
      },

      speciesListCount(_source, args) {
        return matchesFor(args).length;
      },

      types() {
        return TYPE_VALUES;
      },

      speciesCount() {
        return dataset.species.length;
      },

      favorites(_source, _args, executionContext) {
        return [...pickContext(executionContext).favorites].map((id) => speciesAt(id));
      },

      ability(_source, { slug }) {
        return extendedIndex.abilitiesBySlug[slug.toLowerCase()] ?? null;
      },

      abilities(_source, { search }) {
        const needle = normalizeSearchText(search ?? '');
        if (needle.length === 0) {
          return [...extendedIndex.data.abilityList];
        }
        return extendedIndex.data.abilityList.filter((entry) => {
          const haystack = normalizeSearchText(`${entry.name} ${entry.slug} ${entry.shortEffect}`);
          return needle.split(' ').every((word) => haystack.includes(word));
        });
      },

      move(_source, { slug }) {
        const normalized = slug.toLowerCase();
        const found = dataset.moves[normalized];
        return found === undefined ? null : { ...found, slug: normalized };
      },

      moves(_source, args) {
        const needle = normalizeSearchText(args.search ?? '');
        const wantedType =
          args.type === undefined || args.type === null ? null : args.type.toLowerCase();
        const wantedClass =
          args.damageClass === undefined || args.damageClass === null
            ? null
            : args.damageClass.toLowerCase();

        const filtered = ALL_MOVES.filter((entry) => {
          if (wantedType !== null && entry.type.toLowerCase() !== wantedType) {
            return false;
          }
          const meta = extendedIndex.moveMetaBySlug[entry.slug];
          if (wantedClass !== null && (meta?.damageClass ?? 'status') !== wantedClass) {
            return false;
          }
          if (needle.length > 0) {
            const haystack = normalizeSearchText(
              `${entry.name} ${entry.slug} ${meta?.shortEffect ?? ''}`,
            );
            if (!needle.split(' ').every((word) => haystack.includes(word))) {
              return false;
            }
          }
          return true;
        });

        const offset = Math.max(0, args.offset ?? 0);
        const limit = args.limit ?? filtered.length;
        if (limit < 0) {
          throw new GraphQLError('Argument "limit" must be a non-negative integer');
        }
        return filtered.slice(offset, offset + limit);
      },

      items(_source, args) {
        const words = normalizeSearchText(args.search ?? '').split(' ');
        const group = ITEM_GROUP_BY_ENUM.get(args.group ?? '');
        return items.filter((item) => {
          if (group !== undefined && item.group !== group) return false;
          if (typeof args.champions === 'boolean' && item.inChampions !== args.champions) {
            return false;
          }
          const text = normalizeSearchText(
            `${item.name} ${item.slug} ${item.effect} ${item.description}`,
          );
          return words.every((word) => text.includes(word));
        });
      },

      item(_source, { slug }) {
        return itemsBySlug.get(slug.toLowerCase()) ?? null;
      },

      typeChart() {
        return [...FULL_TYPE_CHART];
      },

      party(_source, _args, executionContext) {
        return pickContext(executionContext)
          .party.map((id) => speciesAt(id))
          .filter((entry): entry is SpeciesRecord => entry !== undefined);
      },

      compareSpecies(_source, { ids }) {
        const unique = [...new Set(ids)].slice(0, MAX_PARTY_SIZE);
        return unique
          .map((id) => speciesAt(id))
          .filter((entry): entry is SpeciesRecord => entry !== undefined);
      },
    },

    Mutation: {
      toggleFavorite(_source, { id }, executionContext) {
        const mutationContext = pickContext(executionContext);
        mutationContext.writes += 1;
        if (mutationContext.favorites.has(id)) {
          mutationContext.favorites.delete(id);
        } else {
          mutationContext.favorites.add(id);
        }
        const species = speciesAt(id);
        mutationContext.events.publish({ species });
        return { species };
      },

      setFavorite(_source, { id, favorite }, executionContext) {
        const mutationContext = pickContext(executionContext);
        mutationContext.writes += 1;
        const changed = favorite
          ? !mutationContext.favorites.has(id)
          : mutationContext.favorites.has(id);
        if (favorite) {
          mutationContext.favorites.add(id);
        } else {
          mutationContext.favorites.delete(id);
        }
        const species = speciesAt(id);
        if (changed) {
          mutationContext.events.publish({ species });
        }
        return { species };
      },

      setParty(_source, { ids }, executionContext) {
        const mutationContext = pickContext(executionContext);
        mutationContext.writes += 1;
        const valid: number[] = [];
        for (const id of ids) {
          if (valid.length >= MAX_PARTY_SIZE) {
            break;
          }
          if (!valid.includes(id) && speciesAt(id) !== undefined) {
            valid.push(id);
          }
        }
        mutationContext.party = valid;
        return {
          party: valid
            .map((id) => speciesAt(id))
            .filter((entry): entry is SpeciesRecord => entry !== undefined),
        };
      },

      setNote(_source, { id, note }, executionContext) {
        const mutationContext = pickContext(executionContext);
        mutationContext.writes += 1;
        const species = speciesAt(id);
        if (species === undefined) {
          return { species: undefined, note: '' };
        }
        const trimmed = note.slice(0, MAX_NOTE_LENGTH);
        if (trimmed.trim().length === 0) {
          mutationContext.notes.delete(id);
        } else {
          mutationContext.notes.set(id, trimmed);
        }
        return { species, note: trimmed };
      },
    },

    Subscription: {
      speciesFavoriteToggled: {
        subscribe: (_source, _args, executionContext) =>
          pickContext(executionContext).events.subscribe(),
        resolve: (payload) => payload,
      },
    },

    Species: {
      pokedexNumber(source) {
        return source.id;
      },

      name(source, args) {
        return args.format === 'Slug' ? source.name : source.display_name;
      },

      types(source) {
        return source.types.map(capitalize);
      },

      sprites(source) {
        const ext = extendedOf(source);
        return {
          front: source.sprites.front,
          back: source.sprites.back,
          frontShiny: ext.spriteFrontShiny,
          backShiny: ext.spriteBackShiny,
        };
      },

      favorite(source, _args, executionContext) {
        return pickContext(executionContext).favorites.has(source.id);
      },

      evolution_chain(source) {
        return source.evo_chain.map((id) => speciesAt(id));
      },

      moves(source, args) {
        const masks = extendedOf(source).moveGameMasks;
        const nodes: SpeciesMoveNode[] = servedMoves(source, args.generation ?? null).map(
          ({ entry: move, index }) => {
            const def = dataset.moves[move.name];
            const { games, gameCodes } = decodeMoveGames(move.generation, masks[index]);
            return {
              learned_at: move.learned_at,
              method: move.method,
              generation: move.generation,
              games,
              gameCodes,
              move: def === undefined ? undefined : { ...def, slug: move.name },
            };
          },
        );
        const connection = connectionFromArray(nodes, args);
        return { ...connection, totalCount: nodes.length };
      },

      baseStatTotal(source) {
        return extendedIndex.statsById.get(source.id)?.baseStatTotal ?? 0;
      },

      statRank(source) {
        return extendedIndex.statsById.get(source.id)?.statRank ?? source.id;
      },

      statPercentile(source) {
        return extendedIndex.statsById.get(source.id)?.statPercentile ?? 0;
      },

      classification(source) {
        const ext = extendedOf(source);
        return {
          genus: ext.genus,
          japaneseName: ext.japaneseName,
          isLegendary: ext.isLegendary,
          isMythical: ext.isMythical,
          isBaby: ext.isBaby,
          isStarter: ext.isStarter,
          isUltraBeast: ext.isUltraBeast,
          isParadox: ext.isParadox,
          habitat: ext.habitat,
          color: ext.color,
          shape: ext.shape,
        };
      },

      abilities(source) {
        const ext = extendedOf(source);
        const resolved: ResolvedSpeciesAbility[] = [];
        for (const ref of ext.abilities) {
          const ability = extendedIndex.abilitiesBySlug[ref.slug];
          if (ability !== undefined) {
            resolved.push({ ability, isHidden: ref.isHidden, slot: ref.slot });
          }
        }
        return resolved;
      },

      training(source) {
        const ext = extendedOf(source);
        return {
          evYield: ext.evYield,
          captureRate: ext.captureRate,
          catchProbability: catchProbabilityPercent(ext.captureRate),
          baseHappiness: ext.baseHappiness,
          baseExperience: ext.baseExperience,
          growthRate: ext.growthRate,
        };
      },

      breeding(source) {
        const ext = extendedOf(source);
        const gender = parseGenderRate(ext.genderRate);
        return {
          eggGroups: ext.eggGroups,
          genderRate: ext.genderRate,
          malePercent: gender.malePercent,
          femalePercent: gender.femalePercent,
          genderless: gender.genderless,
          hatchCounter: ext.hatchCounter,
          eggSteps: eggCycleSteps(ext.hatchCounter),
        };
      },

      typeDefenses(source) {
        return computeTypeDefenses(source.types).map((entry) => ({
          type: capitalize(entry.type),
          multiplier: entry.multiplier,
          bucket: BUCKET_ENUM[entry.bucket],
        }));
      },

      flavorEntries(source) {
        const ext = extendedOf(source);
        return ext.flavorEntries.length > 0
          ? ext.flavorEntries
          : [{ version: 'Pokédex', text: source.flavor_text }];
      },

      evolutionEdges(source) {
        const key = source.evo_chain.join(',');
        return resolveEdges(extendedIndex.evolutionEdgesByChainKey.get(key) ?? []);
      },

      media(source) {
        const ext = extendedOf(source);
        return {
          artwork: ext.artwork,
          artworkShiny: ext.artworkShiny,
          cryLatest: ext.cryLatest,
          cryLegacy: ext.cryLegacy,
          has3d: ext.models3d.length > 0,
          models3d: ext.models3d,
        };
      },

      inParty(source, _args, executionContext) {
        return pickContext(executionContext).party.includes(source.id);
      },

      note(source, _args, executionContext) {
        return pickContext(executionContext).notes.get(source.id) ?? '';
      },

      champions(source) {
        const learnset = champions.learnsets.get(source.id);
        return {
          status:
            learnset !== undefined
              ? 'Ready'
              : champions.dex.has(source.id)
                ? 'MovesPending'
                : 'Absent',
          moves: movesOf(learnset ?? servedMoves(source, null).map(({ entry }) => entry.name)),
          megaStones: items.filter((item) => item.inChampions && item.megaSpeciesId === source.id),
        };
      },
    },

    Move: {
      slug(source) {
        return moveSlugOf(source);
      },

      type(source) {
        return capitalize(source.type);
      },

      damageClass(source) {
        const meta = extendedIndex.moveMetaBySlug[moveSlugOf(source)];
        return DAMAGE_CLASS_ENUM[meta?.damageClass ?? 'status'];
      },

      priority(source) {
        return extendedIndex.moveMetaBySlug[moveSlugOf(source)]?.priority ?? 0;
      },

      effectChance(source) {
        return extendedIndex.moveMetaBySlug[moveSlugOf(source)]?.effectChance ?? null;
      },

      shortEffect(source) {
        return (
          extendedIndex.moveMetaBySlug[moveSlugOf(source)]?.shortEffect ??
          'Inflicts regular damage with no additional effect.'
        );
      },

      target(source) {
        return extendedIndex.moveMetaBySlug[moveSlugOf(source)]?.target ?? 'selected-pokemon';
      },

      learnerCount(source) {
        return extendedIndex.speciesByMove.get(moveSlugOf(source))?.length ?? 0;
      },

      learners(source, args) {
        const all = extendedIndex.speciesByMove.get(moveSlugOf(source)) ?? [];
        const offset = Math.max(0, args.offset ?? 0);
        const limit = args.limit ?? all.length;
        if (limit < 0) {
          throw new GraphQLError('Argument "limit" must be a non-negative integer');
        }
        return all.slice(offset, offset + limit);
      },
    },

    Item: {
      group(source) {
        return itemGroupEnum(source.group);
      },

      megaSpecies(source) {
        return source.megaSpeciesId === null ? null : (speciesAt(source.megaSpeciesId) ?? null);
      },

      evolves(source) {
        return resolveEdges(
          extendedIndex.data.evolutionEdges.filter(
            (edge) => edge.item === source.slug || edge.heldItem === source.slug,
          ),
        );
      },
    },

    Ability: {
      speciesCount(source) {
        return extendedIndex.speciesByAbility.get(source.slug)?.length ?? 0;
      },

      species(source) {
        return extendedIndex.speciesByAbility.get(source.slug) ?? [];
      },
    },
  };
}
