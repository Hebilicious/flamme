/**
 * Compact wire formats and pure decoders for `data/pokedex-items.json` and
 * `data/pokedex-champions.json`, written by `data/build-items.ts`.
 *
 * Kept free of the filesystem and the network, like `data/extended.ts`, so the Worker, the browser's
 * offline engine and the tests decode the same bytes.
 */

/** The groups the item section is filed under, in the order it lists them. */
export const ITEM_GROUPS = [
  'held',
  'mega-stones',
  'berries',
  'evolution',
  'medicine',
  'poke-balls',
  'battle',
  'treasures',
  'key-items',
] as const;

/** One item group's slug. */
export type ItemGroup = (typeof ITEM_GROUPS)[number];

/** `[slug, name, group, cost, flingPower, effect, description, inChampions, megaSpeciesId]`. */
export type CompactItem = readonly [
  slug: string,
  name: string,
  group: number,
  cost: number,
  flingPower: number,
  effect: string,
  description: string,
  inChampions: 0 | 1,
  megaSpeciesId: number,
];

/** Compact wire format of `data/pokedex-items.json`. */
export interface CompactItemSnapshot {
  readonly source: string;
  /** How many icons one row of `public/items.webp` holds. */
  readonly columns: number;
  readonly items: readonly CompactItem[];
}

/** One item, as the API serves it. */
export interface ItemRecord {
  readonly slug: string;
  readonly name: string;
  readonly group: ItemGroup;
  /** Shop price, or `null` for an item no shop sells. */
  readonly cost: number | null;
  readonly flingPower: number | null;
  readonly effect: string;
  readonly description: string;
  readonly inChampions: boolean;
  /** The species a Mega Stone belongs to. */
  readonly megaSpeciesId: number | null;
  /** The item's cell in `public/items.webp`, counted row by row. */
  readonly icon: number;
}

/** Decodes `data/pokedex-items.json`; an item's position is its icon's cell. */
export function decodeItems(raw: unknown): readonly ItemRecord[] {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the generated file's shape is pinned by `server/test/items.test.ts`
  const wire = raw as CompactItemSnapshot;
  return wire.items.map(
    ([slug, name, group, cost, fling, effect, description, champions, mega], icon) => ({
      slug,
      name,
      group: ITEM_GROUPS[group] ?? 'treasures',
      cost: cost > 0 ? cost : null,
      flingPower: fling > 0 ? fling : null,
      effect,
      description,
      inChampions: champions === 1,
      megaSpeciesId: mega > 0 ? mega : null,
      icon,
    }),
  );
}

/** Compact wire format of `data/pokedex-champions.json`. */
export interface CompactChampionsSnapshot {
  readonly source: string;
  /** National Dex numbers in the Pokémon Champions Pokédex. */
  readonly dex: readonly number[];
  readonly moves: readonly string[];
  /** `[species, indexes into moves]`, for each species whose list is published. */
  readonly learnsets: readonly (readonly [species: number, moves: readonly number[]])[];
}

/** Which species Pokémon Champions has, and the moves each can be trained in. */
export interface ChampionsData {
  readonly dex: ReadonlySet<number>;
  readonly learnsets: ReadonlyMap<number, readonly string[]>;
}

/** Decodes `data/pokedex-champions.json`. */
export function decodeChampions(raw: unknown): ChampionsData {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the generated file's shape is pinned by `server/test/items.test.ts`
  const wire = raw as CompactChampionsSnapshot;
  return {
    dex: new Set(wire.dex),
    learnsets: new Map(
      wire.learnsets.map(([species, moves]) => [
        species,
        moves.flatMap((index) => wire.moves[index] ?? []),
      ]),
    ),
  };
}
