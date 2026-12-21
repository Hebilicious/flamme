import type { SpeciesRecord } from '../data/dataset.js';

import { createPubSub, type PubSub } from './pubsub.js';

/** Payload published by `Mutation.toggleFavorite` (mirrors the example's pubSub). */
export interface SpeciesFavoriteToggledEvent {
  species: SpeciesRecord | undefined;
}

/**
 * Everything the fixture API keeps in memory. One context exists per schema
 * instance, so favourites, battle party, and trainer notes are per server
 * instance and never shared between tests or dev servers.
 */
export interface PokedexContext {
  favorites: Set<number>;
  party: number[];
  notes: Map<number, string>;
  events: PubSub<SpeciesFavoriteToggledEvent>;
  /**
   * How many times a mutation resolver ran. A receipt answered for a repeated idempotency key does
   * not run one, which is what the delivery tests count.
   */
  writes: number;
}

export function createContext(): PokedexContext {
  return {
    favorites: new Set<number>(),
    party: [],
    notes: new Map<number, string>(),
    events: createPubSub<SpeciesFavoriteToggledEvent>(),
    writes: 0,
  };
}
