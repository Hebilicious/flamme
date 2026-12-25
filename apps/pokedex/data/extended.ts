/**
 * Compact wire format and pure decoder for `data/pokedex-extended.json`.
 *
 * Holds PokemonDB-grade metadata for all 1,025 species, all 797+ moves, all abilities, true
 * branching evolution edges with exact trigger conditions, and the verified 3D GLB form manifest
 * from `Pokemon-3D-api/assets`. Kept pure (no filesystem, no network) so both Cloudflare Workers
 * and jsdom tests can import and decode it at startup.
 */

/** Canonical move damage classes in wire index order. */
export const DAMAGE_CLASSES = ['physical', 'special', 'status'] as const;

/** Move damage class slug. */
export type DamageClass = (typeof DAMAGE_CLASSES)[number];

/** Canonical 3D model form buckets hosted by `Pokemon-3D-api/assets`. */
export const MODEL_3D_FORMS = [
  'regular',
  'shiny',
  'mega',
  'megaShiny',
  'gmax',
  'alolan',
  'galar',
  'hisuian',
  'origin',
  'primal',
  'x',
  'y',
  'shadow',
  'fusion',
  'fusionShiny',
  'multiform',
  'multiShinyForm',
  'unique',
] as const;

/** Form identifier inside `Pokemon-3D-api/assets/models/opt/{form}/{id}.glb`. */
export type Model3DForm = (typeof MODEL_3D_FORMS)[number];

/** Human-readable display labels for each 3D model form. */
export const MODEL_3D_FORM_LABELS: Readonly<Record<Model3DForm, string>> = {
  regular: 'Regular',
  shiny: 'Shiny',
  mega: 'Mega',
  megaShiny: 'Mega Shiny',
  gmax: 'Gigantamax',
  alolan: 'Alolan',
  galar: 'Galarian',
  hisuian: 'Hisuian',
  origin: 'Origin',
  primal: 'Primal',
  x: 'Mega X',
  y: 'Mega Y',
  shadow: 'Shadow',
  fusion: 'Fusion',
  fusionShiny: 'Fusion Shiny',
  multiform: 'Alt Form',
  multiShinyForm: 'Alt Shiny',
  unique: 'Special',
};

/** Species classification bit flags packed into a single integer. */
export const SPECIES_FLAGS = {
  legendary: 1 << 0,
  mythical: 1 << 1,
  baby: 1 << 2,
  starter: 1 << 3,
  ultraBeast: 1 << 4,
  paradox: 1 << 5,
} as const;

/** Base URL for Draco-optimized GLB models in `Pokemon-3D-api/assets`. */
export const MODEL_3D_BASE_URL =
  'https://raw.githubusercontent.com/Pokemon-3D-api/assets/refs/heads/main/models/opt';

/** Base URL for PokeAPI official high-resolution artwork PNGs. */
export const ARTWORK_BASE_URL =
  'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork';

/** Base URL for PokeAPI official pixel sprites (used for shiny front/back sprites). */
export const SPRITE_BASE_URL =
  'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon';

/** Base URL for official Pokémon audio cries (`.ogg`). */
export const CRY_BASE_URL = 'https://raw.githubusercontent.com/PokeAPI/cries/main/cries/pokemon';

/** One mainline Pokémon game pair / version group within a generation. */
export interface GenerationGame {
  readonly bit: number;
  readonly slug: string;
  readonly label: string;
  readonly short: string;
}

/** Mainline version-group bit definitions per generation (`1..9`), packed as 4-bit hex digits. */
export const GENERATION_GAMES: Readonly<Record<number, readonly GenerationGame[]>> = {
  1: [
    { bit: 1, slug: 'red-blue', label: 'Red / Blue', short: 'RB' },
    { bit: 2, slug: 'yellow', label: 'Yellow', short: 'Y' },
  ],
  2: [
    { bit: 1, slug: 'gold-silver', label: 'Gold / Silver', short: 'GS' },
    { bit: 2, slug: 'crystal', label: 'Crystal', short: 'C' },
  ],
  3: [
    { bit: 1, slug: 'ruby-sapphire', label: 'Ruby / Sapphire', short: 'RS' },
    { bit: 2, slug: 'emerald', label: 'Emerald', short: 'E' },
    { bit: 4, slug: 'firered-leafgreen', label: 'FireRed / LeafGreen', short: 'FRLG' },
  ],
  4: [
    { bit: 1, slug: 'diamond-pearl', label: 'Diamond / Pearl', short: 'DP' },
    { bit: 2, slug: 'platinum', label: 'Platinum', short: 'Pt' },
    { bit: 4, slug: 'heartgold-soulsilver', label: 'HeartGold / SoulSilver', short: 'HGSS' },
  ],
  5: [
    { bit: 1, slug: 'black-white', label: 'Black / White', short: 'BW' },
    { bit: 2, slug: 'black-2-white-2', label: 'Black 2 / White 2', short: 'B2W2' },
  ],
  6: [
    { bit: 1, slug: 'x-y', label: 'X / Y', short: 'XY' },
    {
      bit: 2,
      slug: 'omega-ruby-alpha-sapphire',
      label: 'Omega Ruby / Alpha Sapphire',
      short: 'ORAS',
    },
  ],
  7: [
    { bit: 1, slug: 'sun-moon', label: 'Sun / Moon', short: 'SM' },
    { bit: 2, slug: 'ultra-sun-ultra-moon', label: 'Ultra Sun / Ultra Moon', short: 'USUM' },
    { bit: 4, slug: 'lets-go-pikachu-lets-go-eevee', label: "Let's Go", short: 'LGPE' },
  ],
  8: [
    { bit: 1, slug: 'sword-shield', label: 'Sword / Shield', short: 'SwSh' },
    { bit: 2, slug: 'brilliant-diamond-shining-pearl', label: 'BD / SP', short: 'BDSP' },
    { bit: 4, slug: 'legends-arceus', label: 'Legends: Arceus', short: 'LA' },
  ],
  9: [
    { bit: 1, slug: 'scarlet-violet', label: 'Scarlet / Violet', short: 'SV' },
    { bit: 2, slug: 'legends-za', label: 'Legends: Z-A', short: 'LZA' },
  ],
};

/** Decodes one 4-bit hex game mask into full game labels and short codes for `generation`. */
export function decodeMoveGames(
  generation: number,
  hexDigit: string | undefined,
): { readonly games: readonly string[]; readonly gameCodes: readonly string[] } {
  const defs = GENERATION_GAMES[generation];
  if (defs === undefined || defs.length === 0) {
    return { games: [], gameCodes: [] };
  }
  const first = defs[0];
  if (first === undefined) {
    return { games: [], gameCodes: [] };
  }
  const mask = hexDigit === undefined ? 0 : Number.parseInt(hexDigit, 16);
  const effective = Number.isFinite(mask) && mask > 0 ? mask : first.bit;
  const games: string[] = [];
  const gameCodes: string[] = [];
  for (const def of defs) {
    if ((effective & def.bit) !== 0) {
      games.push(def.label);
      gameCodes.push(def.short);
    }
  }
  if (games.length === 0) {
    return { games: [first.label], gameCodes: [first.short] };
  }
  return { games, gameCodes };
}

/** Decoded ability definition. */
export interface AbilityRecord {
  readonly slug: string;
  readonly name: string;
  readonly shortEffect: string;
  readonly generation: number;
}

/** Ability assignment on a specific species. */
export interface SpeciesAbilityRef {
  readonly slug: string;
  readonly isHidden: boolean;
  readonly slot: number;
}

/** Version-tagged English Pokédex entry. */
export interface FlavorEntryRecord {
  readonly version: string;
  readonly text: string;
}

/** Directed evolution edge with exact trigger details. */
export interface EvolutionEdgeRecord {
  readonly fromId: number;
  readonly toId: number;
  readonly trigger: string;
  readonly minLevel: number | null;
  readonly item: string | null;
  readonly heldItem: string | null;
  readonly minHappiness: number | null;
  readonly timeOfDay: string | null;
  readonly conditionText: string;
}

/** One verified 3D model variant available for a species. */
export interface Model3DVariant {
  readonly form: Model3DForm;
  readonly label: string;
  readonly url: string;
}

/** Extended move metadata aligned to `pokeapi.json` move slugs. */
export interface MoveExtendedRecord {
  readonly slug: string;
  readonly damageClass: DamageClass;
  readonly priority: number;
  readonly effectChance: number | null;
  readonly shortEffect: string;
  readonly target: string;
}

/** Extended PokemonDB-grade record for one species. */
export interface SpeciesExtendedRecord {
  readonly id: number;
  readonly genus: string;
  readonly japaneseName: string;
  readonly abilities: readonly SpeciesAbilityRef[];
  readonly evYield: Readonly<Record<string, number>>;
  readonly captureRate: number;
  readonly baseHappiness: number;
  readonly baseExperience: number;
  readonly growthRate: string;
  readonly eggGroups: readonly string[];
  readonly genderRate: number;
  readonly hatchCounter: number;
  readonly isLegendary: boolean;
  readonly isMythical: boolean;
  readonly isBaby: boolean;
  readonly isStarter: boolean;
  readonly isUltraBeast: boolean;
  readonly isParadox: boolean;
  readonly habitat: string | null;
  readonly color: string;
  readonly shape: string;
  readonly flavorEntries: readonly FlavorEntryRecord[];
  readonly models3d: readonly Model3DVariant[];
  readonly artwork: string;
  readonly artworkShiny: string;
  readonly spriteFrontShiny: string;
  readonly spriteBackShiny: string;
  readonly cryLatest: string;
  readonly cryLegacy: string | null;
  readonly moveGameMasks: string;
}

/** Full decoded extended dataset. */
export interface ExtendedPokedexData {
  readonly abilities: Readonly<Record<string, AbilityRecord>>;
  readonly abilityList: readonly AbilityRecord[];
  readonly moves: Readonly<Record<string, MoveExtendedRecord>>;
  readonly species: ReadonlyMap<number, SpeciesExtendedRecord>;
  readonly evolutionEdges: readonly EvolutionEdgeRecord[];
}

/** Compact wire tuple for one ability: `[slug, name, shortEffect, generation]`. */
export type CompactAbility = readonly [
  slug: string,
  name: string,
  shortEffect: string,
  generation: number,
];

/** Compact wire tuple for one move's metadata: `[slug, damageClassId, priority, effectChance, targetId, shortEffect]`. */
export type CompactMoveMeta = readonly [
  slug: string,
  damageClassId: number,
  priority: number,
  effectChance: number | null,
  targetId: number,
  shortEffect: string,
];

/** Compact wire tuple for one evolution edge. */
export type CompactEvolutionEdge = readonly [
  fromId: number,
  toId: number,
  trigger: string,
  minLevel: number | null,
  item: string | null,
  heldItem: string | null,
  minHappiness: number | null,
  timeOfDay: string | null,
  conditionText: string,
];

/** Compact wire tuple for one species' extended metadata. */
export type CompactExtendedSpecies = readonly [
  id: number,
  genus: string,
  japaneseName: string,
  abilities: readonly (readonly [abilityIndex: number, isHidden: 0 | 1, slot: number])[],
  evYield: readonly [number, number, number, number, number, number],
  captureRate: number,
  baseHappiness: number,
  baseExperience: number,
  growthRateId: number,
  eggGroupIds: readonly number[],
  genderRate: number,
  hatchCounter: number,
  flags: number,
  habitatId: number,
  colorId: number,
  shapeId: number,
  flavorEntries: readonly (readonly [versionId: number, text: string])[],
  model3dFormIds: readonly number[],
  moveGameMasks?: string,
];

/** Compact wire format of `data/pokedex-extended.json`. */
export interface CompactExtendedSnapshot {
  readonly source: string;
  readonly captured: string;
  readonly count: number;
  readonly growthRates: readonly string[];
  readonly eggGroups: readonly string[];
  readonly habitats: readonly string[];
  readonly colors: readonly string[];
  readonly shapes: readonly string[];
  readonly versions: readonly string[];
  readonly moveTargets: readonly string[];
  readonly abilities: readonly CompactAbility[];
  readonly moves: readonly CompactMoveMeta[];
  readonly evolutionEdges: readonly CompactEvolutionEdge[];
  readonly species: readonly CompactExtendedSpecies[];
}

/** Builds the verified `Pokemon-3D-api/assets` GLB URL for one species and form. */
export function model3dUrl(id: number, form: Model3DForm): string {
  return `${MODEL_3D_BASE_URL}/${form}/${String(id)}.glb`;
}

/** Builds the official high-resolution artwork URL for one species. */
export function artworkUrl(id: number, shiny = false): string {
  return shiny
    ? `${ARTWORK_BASE_URL}/shiny/${String(id)}.png`
    : `${ARTWORK_BASE_URL}/${String(id)}.png`;
}

/** Builds the official shiny pixel sprite URL for one species. */
export function shinySpriteUrl(id: number, back = false): string {
  return back
    ? `${SPRITE_BASE_URL}/back/shiny/${String(id)}.png`
    : `${SPRITE_BASE_URL}/shiny/${String(id)}.png`;
}

/** Builds the official audio cry URL for one species. */
export function cryUrl(id: number, legacy = false): string {
  return legacy
    ? `${CRY_BASE_URL}/legacy/${String(id)}.ogg`
    : `${CRY_BASE_URL}/latest/${String(id)}.ogg`;
}

/** Decodes `data/pokedex-extended.json` into indexed lookup maps. */
export function decodeExtendedSnapshot(raw: unknown): ExtendedPokedexData {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- JSON boundary validated by indexed lookups below
  const wire = raw as CompactExtendedSnapshot;

  const abilities: Record<string, AbilityRecord> = {};
  const abilityList: AbilityRecord[] = [];
  for (const tuple of wire.abilities) {
    const [slug, name, shortEffect, generation] = tuple;
    const record: AbilityRecord = { slug, name, shortEffect, generation };
    abilities[slug] = record;
    abilityList.push(record);
  }

  const moves: Record<string, MoveExtendedRecord> = {};
  for (const tuple of wire.moves) {
    const [slug, damageClassId, priority, effectChance, targetId, shortEffect] = tuple;
    const damageClass = DAMAGE_CLASSES[damageClassId];
    if (damageClass === undefined) {
      throw new Error(`Invalid damage class id ${String(damageClassId)} for move "${slug}".`);
    }
    const target = wire.moveTargets[targetId] ?? 'selected-pokemon';
    moves[slug] = { slug, damageClass, priority, effectChance, shortEffect, target };
  }

  const evolutionEdges: EvolutionEdgeRecord[] = wire.evolutionEdges.map((tuple) => {
    const [
      fromId,
      toId,
      trigger,
      minLevel,
      item,
      heldItem,
      minHappiness,
      timeOfDay,
      conditionText,
    ] = tuple;
    return {
      fromId,
      toId,
      trigger,
      minLevel,
      item,
      heldItem,
      minHappiness,
      timeOfDay,
      conditionText,
    };
  });

  const species = new Map<number, SpeciesExtendedRecord>();
  for (const tuple of wire.species) {
    const [
      id,
      genus,
      japaneseName,
      abilityRefs,
      evYieldTuple,
      captureRate,
      baseHappiness,
      baseExperience,
      growthRateId,
      eggGroupIds,
      genderRate,
      hatchCounter,
      flags,
      habitatId,
      colorId,
      shapeId,
      flavorTuples,
      modelFormIds,
      moveGameMasks = '',
    ] = tuple;

    const resolvedAbilities: SpeciesAbilityRef[] = abilityRefs.map(
      ([abilityIndex, isHidden, slot]) => {
        const entry = abilityList[abilityIndex];
        if (entry === undefined) {
          throw new Error(
            `Missing ability at index ${String(abilityIndex)} for species ${String(id)}.`,
          );
        }
        return { slug: entry.slug, isHidden: isHidden === 1, slot };
      },
    );

    const models3d: Model3DVariant[] = [];
    for (const formId of modelFormIds) {
      const form = MODEL_3D_FORMS[formId];
      if (form !== undefined) {
        models3d.push({
          form,
          label: MODEL_3D_FORM_LABELS[form],
          url: model3dUrl(id, form),
        });
      }
    }

    const record: SpeciesExtendedRecord = {
      id,
      genus,
      japaneseName,
      abilities: resolvedAbilities,
      evYield: {
        hp: evYieldTuple[0],
        attack: evYieldTuple[1],
        defense: evYieldTuple[2],
        'special-attack': evYieldTuple[3],
        'special-defense': evYieldTuple[4],
        speed: evYieldTuple[5],
      },
      captureRate,
      baseHappiness,
      baseExperience,
      growthRate: wire.growthRates[growthRateId] ?? 'medium',
      eggGroups: eggGroupIds
        .map((groupId) => wire.eggGroups[groupId])
        .filter((value): value is string => value !== undefined),
      genderRate,
      hatchCounter,
      isLegendary: (flags & SPECIES_FLAGS.legendary) !== 0,
      isMythical: (flags & SPECIES_FLAGS.mythical) !== 0,
      isBaby: (flags & SPECIES_FLAGS.baby) !== 0,
      isStarter: (flags & SPECIES_FLAGS.starter) !== 0,
      isUltraBeast: (flags & SPECIES_FLAGS.ultraBeast) !== 0,
      isParadox: (flags & SPECIES_FLAGS.paradox) !== 0,
      habitat: habitatId >= 0 ? (wire.habitats[habitatId] ?? null) : null,
      color: wire.colors[colorId] ?? 'unknown',
      shape: wire.shapes[shapeId] ?? 'upright',
      flavorEntries: flavorTuples.map(([versionId, text]) => ({
        version: wire.versions[versionId] ?? 'unknown',
        text,
      })),
      models3d,
      artwork: artworkUrl(id, false),
      artworkShiny: artworkUrl(id, true),
      spriteFrontShiny: shinySpriteUrl(id, false),
      spriteBackShiny: shinySpriteUrl(id, true),
      cryLatest: cryUrl(id, false),
      cryLegacy: id <= 649 ? cryUrl(id, true) : null,
      moveGameMasks,
    };
    species.set(id, record);
  }

  return { abilities, abilityList, moves, species, evolutionEdges };
}
