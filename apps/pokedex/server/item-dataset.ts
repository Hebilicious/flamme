/** The decoded item and Pokémon Champions data, indexed once at startup. */
import rawChampions from '../data/pokedex-champions.json' with { type: 'json' };
import rawItems from '../data/pokedex-items.json' with { type: 'json' };
import { decodeChampions, decodeItems, type ItemRecord } from '../data/items.js';

/** Every item, in the order the item section lists them. */
export const items: readonly ItemRecord[] = decodeItems(rawItems);

/** The same items by slug. */
export const itemsBySlug: ReadonlyMap<string, ItemRecord> = new Map(
  items.map((item) => [item.slug, item]),
);

/** The Pokémon Champions Pokédex and its published move lists. */
export const champions = decodeChampions(rawChampions);
