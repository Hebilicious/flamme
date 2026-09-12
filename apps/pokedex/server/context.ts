import type { SpeciesRecord } from '../data/generate.js';

import { createPubSub, type PubSub } from './pubsub.js';

/** Payload published by `Mutation.toggleFavorite` (mirrors the example's pubSub). */
export interface SpeciesFavoriteToggledEvent {
  species: SpeciesRecord | undefined;
}

/**
 * Everything the fixture API keeps in memory. One context exists per schema
 * instance, so favourites are per server instance and never shared between
 * tests or dev servers.
 */
export interface PokedexContext {
  favorites: Set<number>;
  events: PubSub<SpeciesFavoriteToggledEvent>;
}

export function createContext(): PokedexContext {
  return {
    favorites: new Set<number>(),
    events: createPubSub<SpeciesFavoriteToggledEvent>(),
  };
}
