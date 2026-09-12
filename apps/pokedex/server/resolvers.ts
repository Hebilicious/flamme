/**
 * Resolvers for the fixture API.
 *
 * Independent reimplementation, written for interoperability testing against the
 * schema shape documented in `research/pokedex-example-spec.md` (section D). No
 * resolver source was copied from Houdini's `intro` example. Observable
 * behaviour keeps the documents working: names/types are capitalised for the
 * `Type` enum, `pokedexNumber` mirrors `id`, `favorite` reads the in-memory
 * favourites, and both connections page through `connectionFromArray`.
 */
import { GraphQLError } from 'graphql';
import { setTimeout as sleep } from 'node:timers/promises';

import type { MoveRecord, SpeciesRecord } from '../data/generate.js';

import {
  connectionFromArray,
  type Connection,
  type ConnectionArgs,
} from './connections.js';
import { dataset } from './dataset.js';
import type { PokedexContext, SpeciesFavoriteToggledEvent } from './context.js';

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
        return capitalize(source.name);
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
