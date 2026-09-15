/**
 * Resolvers for the fixture API.
 *
 * Independent reimplementation, written for interoperability testing against the
 * schema shape documented in `research/pokedex-example-spec.md` (section D). No
 * resolver source was copied from Houdini's `intro` example. Observable
 * behaviour keeps the documents working: names/types are capitalised for the
 * `Type` enum, `pokedexNumber` mirrors `id`, `favorite` reads the in-memory
 * favourites, and both connections page through `connectionFromArray`.
 *
 * `Query.speciesList` is the list view's read: it filters the dataset with the rules both sides
 * share (`shared/dex-search.ts`) and windows the result with `limit`/`offset`, so a client that
 * wants a page of a filtered dex asks for one. `speciesListCount` is the match count before the
 * window, which is what a paging client shows as "N results".
 */
import { GraphQLError } from 'graphql';
import { setTimeout as sleep } from 'node:timers/promises';

import { filterDex } from '../shared/dex-search.js';
import type { MoveRecord, SpeciesRecord } from '../data/generate.js';

import {
  connectionFromArray,
  type Connection,
  type ConnectionArgs,
} from './connections.js';
import { dataset } from './dataset.js';
import type { PokedexContext, SpeciesFavoriteToggledEvent } from './context.js';

/**
 * The `Type` enum's values, in the SDL's order. `Query.types` answers with this list rather than
 * with the dataset's distinct types, because a client's filter bar should not change shape when a
 * type happens to have no member in the dataset.
 */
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

export interface SpeciesConnectionPayload extends Connection<SpeciesRecord> {
  totalCount: number;
}

export interface SpeciesMoveNode {
  learned_at: number;
  method: string;
  move: MoveRecord | undefined;
}

export interface SpeciesMoveConnectionPayload extends Connection<SpeciesMoveNode> {
  totalCount: number;
}

export interface SpeciesQueryArgs {
  id: number;
  delay?: number | null;
}

/** `Query.speciesList`'s arguments: the filter bar on the wire. */
export interface SpeciesListQueryArgs {
  search?: string | null;
  /** A `Type` enum value (`Grass`), matched against the species' types case-insensitively. */
  type?: string | null;
  generation?: number | null;
  limit?: number | null;
  offset?: number | null;
}

export interface SpeciesFavoriteToggledPayload {
  species: SpeciesRecord | undefined;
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
  };
  Mutation: {
    toggleFavorite: (
      source: unknown,
      args: { id: number },
      context: PokedexContext | undefined,
    ) => SpeciesFavoriteToggledPayload;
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
    name: (source: SpeciesRecord) => string;
    types: (source: SpeciesRecord) => string[];
    favorite: (
      source: SpeciesRecord,
      args: Record<string, never>,
      context: PokedexContext | undefined,
    ) => boolean;
    evolution_chain: (source: SpeciesRecord) => (SpeciesRecord | undefined)[];
    moves: (source: SpeciesRecord, args: ConnectionArgs) => SpeciesMoveConnectionPayload;
  };
  Move: {
    type: (source: MoveRecord) => string;
  };
}

const capitalize = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

const speciesAt = (id: number): SpeciesRecord | undefined => dataset.species[id - 1];

/**
 * The dataset entries one `speciesList` call matches, before `limit`/`offset`. The filter rules are
 * the app's own (`shared/dex-search.ts`), which is what keeps a local search and a server search
 * from disagreeing.
 */
function matchesFor(args: SpeciesListQueryArgs): SpeciesRecord[] {
  return filterDex(dataset.species, {
    search: args.search ?? '',
    type: args.type === undefined || args.type === null ? null : args.type.toLowerCase(),
    generation: args.generation ?? null,
  });
}

export function createResolvers(context: PokedexContext): PokedexResolvers {
  /** Per-execution context wins; the schema instance's context is the default. */
  const pickContext = (executionContext: PokedexContext | undefined): PokedexContext =>
    executionContext ?? context;

  return {
    Query: {
      async species(_source, { id, delay }) {
        // Artificial latency in milliseconds, so the client's delayed loading
        // states are observable (the example passes `delay: 500`).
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

      /**
       * The list view's read. The filters are the app's own rules (`shared/dex-search.ts`), so a
       * client that filters locally and a client that asks the server get the same rows; `limit`
       * and `offset` window the filtered array, which is all the paging a list view needs.
       */
      speciesList(_source, args) {
        const matches = matchesFor(args);
        const limit = args.limit ?? matches.length;
        if (limit < 0) {
          throw new GraphQLError('Argument "limit" must be a non-negative integer');
        }
        return matches.slice(Math.max(0, args.offset ?? 0), Math.max(0, args.offset ?? 0) + limit);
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
    },

    Mutation: {
      toggleFavorite(_source, { id }, executionContext) {
        const mutationContext = pickContext(executionContext);
        if (mutationContext.favorites.has(id)) {
          mutationContext.favorites.delete(id);
        } else {
          mutationContext.favorites.add(id);
        }
        const species = speciesAt(id);
        mutationContext.events.publish({ species });
        return { species };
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

      name(source) {
        // The English display name the dex renders (`Mr. Mime`); `source.name` stays the slug.
        return source.display_name;
      },

      types(source) {
        return source.types.map(capitalize);
      },

      favorite(source, _args, executionContext) {
        return pickContext(executionContext).favorites.has(source.id);
      },

      evolution_chain(source) {
        return source.evo_chain.map((id) => speciesAt(id));
      },

      moves(source, args) {
        const nodes: SpeciesMoveNode[] = source.moves.map(({ name, ...info }) => ({
          ...info,
          move: dataset.moves[name],
        }));
        const connection = connectionFromArray(nodes, args);
        return { ...connection, totalCount: source.moves.length };
      },
    },

    Move: {
      type(source) {
        return capitalize(source.type);
      },
    },
  };
}
