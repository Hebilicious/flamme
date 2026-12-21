/**
 * Generator for `data/pokedex-extended.json`.
 *
 * Queries PokeAPI's v1beta2 GraphQL endpoint and the `Pokemon-3D-api/assets` GitHub tree once to
 * produce a deterministic, compact PokemonDB-grade enrichment snapshot covering all 1,025 species,
 * all abilities, all move battle metadata, true branching evolution triggers, and verified 3D GLB
 * forms.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  DAMAGE_CLASSES,
  GENERATION_GAMES,
  MODEL_3D_FORMS,
  SPECIES_FLAGS,
  type CompactAbility,
  type CompactEvolutionEdge,
  type CompactExtendedSnapshot,
  type CompactExtendedSpecies,
  type CompactMoveMeta,
  type Model3DForm,
} from './extended.ts';
import { NATIONAL_DEX_SIZE, loadSnapshot } from './pokeapi.ts';

const VERSION_GROUP_BIT: Readonly<Record<string, { readonly gen: number; readonly bit: number }>> =
  {
    'red-blue': { gen: 1, bit: 1 },
    'red-green-japan': { gen: 1, bit: 1 },
    'blue-japan': { gen: 1, bit: 1 },
    yellow: { gen: 1, bit: 2 },
    'gold-silver': { gen: 2, bit: 1 },
    crystal: { gen: 2, bit: 2 },
    'ruby-sapphire': { gen: 3, bit: 1 },
    colosseum: { gen: 3, bit: 1 },
    xd: { gen: 3, bit: 1 },
    emerald: { gen: 3, bit: 2 },
    'firered-leafgreen': { gen: 3, bit: 4 },
    'diamond-pearl': { gen: 4, bit: 1 },
    platinum: { gen: 4, bit: 2 },
    'heartgold-soulsilver': { gen: 4, bit: 4 },
    'black-white': { gen: 5, bit: 1 },
    'black-2-white-2': { gen: 5, bit: 2 },
    'x-y': { gen: 6, bit: 1 },
    'omega-ruby-alpha-sapphire': { gen: 6, bit: 2 },
    'sun-moon': { gen: 7, bit: 1 },
    'ultra-sun-ultra-moon': { gen: 7, bit: 2 },
    'lets-go-pikachu-lets-go-eevee': { gen: 7, bit: 4 },
    'sword-shield': { gen: 8, bit: 1 },
    'the-isle-of-armor': { gen: 8, bit: 1 },
    'the-crown-tundra': { gen: 8, bit: 1 },
    'brilliant-diamond-shining-pearl': { gen: 8, bit: 2 },
    'legends-arceus': { gen: 8, bit: 4 },
    'scarlet-violet': { gen: 9, bit: 1 },
    'the-teal-mask': { gen: 9, bit: 1 },
    'the-indigo-disk': { gen: 9, bit: 1 },
    'legends-za': { gen: 9, bit: 2 },
    'mega-dimension': { gen: 9, bit: 2 },
  };

function normalizeLearnMethod(name: string): string {
  if (name === 'level-up' || name === 'machine' || name === 'egg' || name === 'tutor') {
    return name;
  }
  return 'special';
}

interface RawMoveVersionsChunk {
  readonly pokemon: readonly {
    readonly id: number;
    readonly pokemonmoves: readonly {
      readonly move: { readonly name: string };
      readonly movelearnmethod: { readonly name: string };
      readonly versiongroup: { readonly name: string };
    }[];
  }[];
}

async function fetchMoveGameMasks(
  base: ReturnType<typeof loadSnapshot>,
): Promise<Map<number, string>> {
  const chunkSize = 80;
  const ranges: { readonly from: number; readonly to: number }[] = [];
  for (let from = 1; from <= NATIONAL_DEX_SIZE; from += chunkSize) {
    ranges.push({ from, to: Math.min(NATIONAL_DEX_SIZE, from + chunkSize - 1) });
  }
  const bySpecies = new Map<number, Map<string, number>>();
  const chunks = await Promise.all(
    ranges.map(({ from, to }) =>
      queryPokeApi<RawMoveVersionsChunk>(`{
          pokemon(where: {id: {_gte: ${String(from)}, _lte: ${String(to)}}}, order_by: {id: asc}) {
            id
            pokemonmoves {
              move { name }
              movelearnmethod { name }
              versiongroup { name }
            }
          }
        }`),
    ),
  );
  for (const chunk of chunks) {
    for (const mon of chunk.pokemon) {
      const map = new Map<string, number>();
      for (const row of mon.pokemonmoves) {
        const vg = VERSION_GROUP_BIT[row.versiongroup.name];
        if (vg === undefined) {
          continue;
        }
        const key = `${row.move.name}|${normalizeLearnMethod(row.movelearnmethod.name)}|${String(vg.gen)}`;
        map.set(key, (map.get(key) ?? 0) | vg.bit);
      }
      bySpecies.set(mon.id, map);
    }
  }

  const masksById = new Map<number, string>();
  for (const mon of base.species) {
    const lookup = bySpecies.get(mon.id);
    const chars: string[] = [];
    for (const entry of mon.moves) {
      const key = `${entry.name}|${entry.method}|${String(entry.generation)}`;
      const rawMask = lookup?.get(key) ?? 0;
      const fallbackBit = GENERATION_GAMES[entry.generation]?.[0]?.bit ?? 1;
      const mask = rawMask > 0 ? rawMask : fallbackBit;
      chars.push(mask.toString(16));
    }
    masksById.set(mon.id, chars.join(''));
  }
  return masksById;
}

/** Output path for the committed extended snapshot. */
export const EXTENDED_SNAPSHOT_PATH = fileURLToPath(
  new URL('./pokedex-extended.json', import.meta.url),
);

const POKEAPI_GQL = 'https://graphql.pokeapi.co/v1beta2';
const MODEL_3D_TREE_URL =
  'https://api.github.com/repos/Pokemon-3D-api/assets/git/trees/main?recursive=1';

const STARTER_IDS = new Set([
  1, 2, 3, 4, 5, 6, 7, 8, 9, 152, 153, 154, 155, 156, 157, 158, 159, 160, 252, 253, 254, 255, 256,
  257, 258, 259, 260, 387, 388, 389, 390, 391, 392, 393, 394, 395, 495, 496, 497, 498, 499, 500,
  501, 502, 503, 650, 651, 652, 653, 654, 655, 656, 657, 658, 722, 723, 724, 725, 726, 727, 728,
  729, 730, 810, 811, 812, 813, 814, 815, 816, 817, 818, 906, 907, 908, 909, 910, 911, 912, 913,
  914,
]);

const ULTRA_BEAST_IDS = new Set([793, 794, 795, 796, 797, 798, 799, 803, 804, 805, 806]);

const PARADOX_IDS = new Set([
  984, 985, 986, 987, 988, 989, 990, 991, 992, 993, 994, 995, 1005, 1006, 1007, 1008, 1009, 1010,
  1020, 1021, 1022, 1023,
]);

const DAMAGE_CLASS_IDS = new Map<string, number>(
  DAMAGE_CLASSES.map((name, index) => [name, index]),
);
const MODEL_FORM_IDS = new Map<string, number>(MODEL_3D_FORMS.map((name, index) => [name, index]));

function cleanText(text: string): string {
  return text
    .replace(/[\f\n\r\t\u00ad]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function titleCaseSlug(slug: string): string {
  return slug
    .split('-')
    .map((part) => (part.length > 0 ? part.charAt(0).toUpperCase() + part.slice(1) : part))
    .join(' ');
}

function intern(table: string[], map: Map<string, number>, value: string): number {
  const existing = map.get(value);
  if (existing !== undefined) {
    return existing;
  }
  const next = table.length;
  table.push(value);
  map.set(value, next);
  return next;
}

async function queryPokeApi<TData>(query: string): Promise<TData> {
  const response = await fetch(POKEAPI_GQL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ query }),
  });
  if (!response.ok) {
    throw new Error(`PokeAPI GraphQL returned ${String(response.status)}`);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- GraphQL JSON response envelope
  const json = (await response.json()) as { data?: TData; errors?: { message: string }[] };
  if (json.errors !== undefined && json.errors.length > 0) {
    throw new Error(`PokeAPI GraphQL errors: ${json.errors.map((e) => e.message).join('; ')}`);
  }
  if (json.data === undefined) {
    throw new Error('PokeAPI GraphQL returned no data');
  }
  return json.data;
}

interface RawEvolutionRow {
  readonly min_level: number | null;
  readonly min_happiness: number | null;
  readonly min_affection: number | null;
  readonly min_beauty: number | null;
  readonly time_of_day: string | null;
  readonly gender_id: number | null;
  readonly needs_overworld_rain: boolean | null;
  readonly turn_upside_down: boolean | null;
  readonly relative_physical_stats: number | null;
  readonly evolutiontrigger: { readonly name: string } | null;
  readonly item: { readonly name: string } | null;
  readonly ItemByHeldItemId: { readonly name: string } | null;
  readonly move: { readonly name: string } | null;
  readonly location: { readonly name: string } | null;
}

function formatEvolutionCondition(row: RawEvolutionRow | undefined): string {
  if (row === undefined) {
    return 'Special';
  }
  const trigger = row.evolutiontrigger?.name ?? 'level-up';
  const parts: string[] = [];

  if (trigger === 'use-item' && row.item !== null) {
    parts.push(`Use ${titleCaseSlug(row.item.name)}`);
  } else if (trigger === 'trade') {
    parts.push(
      row.ItemByHeldItemId !== null
        ? `Trade holding ${titleCaseSlug(row.ItemByHeldItemId.name)}`
        : 'Trade',
    );
  } else if (trigger === 'shed') {
    parts.push('Lv. 20 (Empty party slot + Poké Ball)');
  } else if (row.min_level !== null) {
    parts.push(`Lv. ${String(row.min_level)}`);
  } else if (row.min_happiness !== null) {
    parts.push('High Friendship');
  } else if (row.min_affection !== null) {
    parts.push('High Affection');
  } else if (row.min_beauty !== null) {
    parts.push('High Beauty');
  } else if (row.move !== null) {
    parts.push(`Know ${titleCaseSlug(row.move.name)}`);
  } else if (row.location !== null) {
    parts.push(`At ${titleCaseSlug(row.location.name)}`);
  } else {
    parts.push(titleCaseSlug(trigger));
  }

  if (row.ItemByHeldItemId !== null && trigger !== 'trade') {
    parts.push(`holding ${titleCaseSlug(row.ItemByHeldItemId.name)}`);
  }
  if (row.move !== null && !parts[0]?.startsWith('Know ')) {
    parts.push(`knowing ${titleCaseSlug(row.move.name)}`);
  }
  if (row.time_of_day !== null && row.time_of_day.length > 0) {
    parts.push(`(${titleCaseSlug(row.time_of_day)})`);
  }
  if (row.gender_id === 1) {
    parts.push('(♀)');
  } else if (row.gender_id === 2) {
    parts.push('(♂)');
  }
  if (row.needs_overworld_rain === true) {
    parts.push('(Rain)');
  }
  if (row.turn_upside_down === true) {
    parts.push('(Upside-down)');
  }
  if (row.relative_physical_stats === 1) {
    parts.push('(Atk > Def)');
  } else if (row.relative_physical_stats === -1) {
    parts.push('(Def > Atk)');
  } else if (row.relative_physical_stats === 0) {
    parts.push('(Atk = Def)');
  }
  return parts.join(' ');
}

async function fetchModel3DManifest(): Promise<Map<number, Model3DForm[]>> {
  const response = await fetch(MODEL_3D_TREE_URL, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'flamme-pokedex-generator' },
  });
  if (!response.ok) {
    throw new Error(`GitHub tree API returned ${String(response.status)}`);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- GitHub git tree response
  const data = (await response.json()) as { tree?: { path: string }[] };
  const byId = new Map<number, Set<Model3DForm>>();

  for (const entry of data.tree ?? []) {
    const match = /^models\/opt\/([^/]+)\/(\d+)\.glb$/.exec(entry.path);
    if (match === null) {
      continue;
    }
    const form = MODEL_3D_FORMS.find((candidate) => candidate === match[1]);
    const id = Number(match[2]);
    if (form === undefined || !Number.isInteger(id) || id < 1 || id > NATIONAL_DEX_SIZE) {
      continue;
    }
    let set = byId.get(id);
    if (set === undefined) {
      set = new Set<Model3DForm>();
      byId.set(id, set);
    }
    set.add(form);
  }

  const ordered = new Map<number, Model3DForm[]>();
  for (const [id, forms] of byId.entries()) {
    const sorted = MODEL_3D_FORMS.filter((form) => forms.has(form));
    ordered.set(id, sorted);
  }
  return ordered;
}

interface RawSpeciesQuery {
  readonly pokemonspecies: readonly {
    readonly id: number;
    readonly evolves_from_species_id: number | null;
    readonly capture_rate: number | null;
    readonly base_happiness: number | null;
    readonly gender_rate: number | null;
    readonly hatch_counter: number | null;
    readonly is_legendary: boolean;
    readonly is_mythical: boolean;
    readonly is_baby: boolean;
    readonly growthrate: { readonly name: string } | null;
    readonly pokemoncolor: { readonly name: string } | null;
    readonly pokemonhabitat: { readonly name: string } | null;
    readonly pokemonshape: { readonly name: string } | null;
    readonly pokemonspeciesnames: readonly {
      readonly language_id: number;
      readonly name: string;
      readonly genus: string;
    }[];
    readonly pokemonegggroups: readonly { readonly egggroup: { readonly name: string } }[];
    readonly pokemonspeciesflavortexts: readonly {
      readonly flavor_text: string;
      readonly version: { readonly name: string };
    }[];
    readonly pokemonevolutions: readonly RawEvolutionRow[];
  }[];
  readonly pokemon: readonly {
    readonly id: number;
    readonly base_experience: number | null;
    readonly pokemonabilities: readonly {
      readonly is_hidden: boolean;
      readonly slot: number;
      readonly ability: { readonly name: string };
    }[];
    readonly pokemonstats: readonly {
      readonly effort: number;
      readonly stat: { readonly name: string };
    }[];
  }[];
}

interface RawAbilitiesAndMovesQuery {
  readonly ability: readonly {
    readonly name: string;
    readonly generation_id: number | null;
    readonly abilitynames: readonly { readonly name: string }[];
    readonly abilityeffecttexts: readonly { readonly short_effect: string }[];
    readonly abilityflavortexts: readonly { readonly flavor_text: string }[];
  }[];
  readonly move: readonly {
    readonly name: string;
    readonly priority: number | null;
    readonly move_effect_chance: number | null;
    readonly movedamageclass: { readonly name: string } | null;
    readonly movetarget: { readonly name: string } | null;
    readonly moveeffect: {
      readonly moveeffecteffecttexts: readonly { readonly short_effect: string }[];
    } | null;
    readonly moveflavortexts: readonly { readonly flavor_text: string }[];
  }[];
}

/** Fetches and builds the compact extended snapshot. */
export async function buildExtendedSnapshot(): Promise<CompactExtendedSnapshot> {
  const base = loadSnapshot();
  const baseMoveSlugs = new Set(Object.keys(base.moves));

  console.log(
    'Fetching species, abilities, moves, evolutions, version-group learnsets, and 3D model manifest...',
  );
  const [speciesData, metaData, models3dMap, moveGameMasksMap] = await Promise.all([
    queryPokeApi<RawSpeciesQuery>(`{
      pokemonspecies(where: {id: {_lte: ${String(NATIONAL_DEX_SIZE)}}}, order_by: {id: asc}) {
        id
        evolves_from_species_id
        capture_rate
        base_happiness
        gender_rate
        hatch_counter
        is_legendary
        is_mythical
        is_baby
        growthrate { name }
        pokemoncolor { name }
        pokemonhabitat { name }
        pokemonshape { name }
        pokemonspeciesnames(where: {language_id: {_in: [1, 9]}}) {
          language_id
          name
          genus
        }
        pokemonegggroups(order_by: {egg_group_id: asc}) {
          egggroup { name }
        }
        pokemonspeciesflavortexts(where: {language_id: {_eq: 9}}, order_by: {version_id: desc}) {
          flavor_text
          version { name }
        }
        pokemonevolutions(order_by: {id: asc}) {
          min_level
          min_happiness
          min_affection
          min_beauty
          time_of_day
          gender_id
          needs_overworld_rain
          turn_upside_down
          relative_physical_stats
          evolutiontrigger { name }
          item { name }
          ItemByHeldItemId { name }
          move { name }
          location { name }
        }
      }
      pokemon(where: {id: {_lte: ${String(NATIONAL_DEX_SIZE)}}}, order_by: {id: asc}) {
        id
        base_experience
        pokemonabilities(order_by: {slot: asc}) {
          is_hidden
          slot
          ability { name }
        }
        pokemonstats(order_by: {stat_id: asc}) {
          effort
          stat { name }
        }
      }
    }`),
    queryPokeApi<RawAbilitiesAndMovesQuery>(`{
      ability(order_by: {name: asc}) {
        name
        generation_id
        abilitynames(where: {language_id: {_eq: 9}}) { name }
        abilityeffecttexts(where: {language_id: {_eq: 9}}) { short_effect }
        abilityflavortexts(where: {language_id: {_eq: 9}}, order_by: {version_group_id: desc}, limit: 1) {
          flavor_text
        }
      }
      move(order_by: {name: asc}) {
        name
        priority
        move_effect_chance
        movedamageclass { name }
        movetarget { name }
        moveeffect {
          moveeffecteffecttexts(where: {language_id: {_eq: 9}}) { short_effect }
        }
        moveflavortexts(where: {language_id: {_eq: 9}}, order_by: {version_group_id: desc}, limit: 1) {
          flavor_text
        }
      }
    }`),
    fetchModel3DManifest(),
    fetchMoveGameMasks(base),
  ]);

  const pokemonById = new Map(speciesData.pokemon.map((entry) => [entry.id, entry]));

  const usedAbilities = new Set<string>();
  for (const pokemon of speciesData.pokemon) {
    for (const ref of pokemon.pokemonabilities) {
      usedAbilities.add(ref.ability.name);
    }
  }

  const abilities: CompactAbility[] = [];
  const abilityIndexBySlug = new Map<string, number>();
  for (const row of metaData.ability) {
    if (!usedAbilities.has(row.name)) {
      continue;
    }
    const displayName = row.abilitynames[0]?.name ?? titleCaseSlug(row.name);
    const rawEffect =
      row.abilityeffecttexts[0]?.short_effect ??
      row.abilityflavortexts[0]?.flavor_text ??
      'No battle effect recorded.';
    abilityIndexBySlug.set(row.name, abilities.length);
    abilities.push([row.name, displayName, cleanText(rawEffect), row.generation_id ?? 3]);
  }

  const moveTargets: string[] = [];
  const moveTargetMap = new Map<string, number>();
  const moves: CompactMoveMeta[] = [];
  for (const row of metaData.move) {
    if (!baseMoveSlugs.has(row.name)) {
      continue;
    }
    const rawClass = row.movedamageclass?.name ?? 'status';
    const classId = DAMAGE_CLASS_IDS.get(rawClass) ?? 2;
    const rawTarget = row.movetarget?.name ?? 'selected-pokemon';
    const targetId = intern(moveTargets, moveTargetMap, rawTarget);
    const rawEffect =
      row.moveeffect?.moveeffecteffecttexts[0]?.short_effect ??
      row.moveflavortexts[0]?.flavor_text ??
      'Inflicts regular damage with no additional effect.';
    const effect = cleanText(
      row.move_effect_chance !== null
        ? rawEffect.replaceAll('$effect_chance', String(row.move_effect_chance))
        : rawEffect,
    );
    moves.push([row.name, classId, row.priority ?? 0, row.move_effect_chance, targetId, effect]);
  }

  const growthRates: string[] = [];
  const growthRateMap = new Map<string, number>();
  const eggGroups: string[] = [];
  const eggGroupMap = new Map<string, number>();
  const habitats: string[] = [];
  const habitatMap = new Map<string, number>();
  const colors: string[] = [];
  const colorMap = new Map<string, number>();
  const shapes: string[] = [];
  const shapeMap = new Map<string, number>();
  const versions: string[] = [];
  const versionMap = new Map<string, number>();

  const evolutionEdges: CompactEvolutionEdge[] = [];
  const species: CompactExtendedSpecies[] = [];

  for (const row of speciesData.pokemonspecies) {
    const pokemon = pokemonById.get(row.id);
    if (pokemon === undefined) {
      throw new Error(`Missing pokemon record for species ${String(row.id)}`);
    }

    const english = row.pokemonspeciesnames.find((entry) => entry.language_id === 9);
    const japanese = row.pokemonspeciesnames.find((entry) => entry.language_id === 1);

    const abilityRefs = pokemon.pokemonabilities.map((entry) => {
      const idx = abilityIndexBySlug.get(entry.ability.name);
      if (idx === undefined) {
        throw new Error(`Ability "${entry.ability.name}" missing from index`);
      }
      return [idx, entry.is_hidden ? 1 : 0, entry.slot] as const;
    });

    const evMap = new Map(pokemon.pokemonstats.map((entry) => [entry.stat.name, entry.effort]));
    const evYield = [
      evMap.get('hp') ?? 0,
      evMap.get('attack') ?? 0,
      evMap.get('defense') ?? 0,
      evMap.get('special-attack') ?? 0,
      evMap.get('special-defense') ?? 0,
      evMap.get('speed') ?? 0,
    ] as const;

    let flags = 0;
    if (row.is_legendary) {
      flags |= SPECIES_FLAGS.legendary;
    }
    if (row.is_mythical) {
      flags |= SPECIES_FLAGS.mythical;
    }
    if (row.is_baby) {
      flags |= SPECIES_FLAGS.baby;
    }
    if (STARTER_IDS.has(row.id)) {
      flags |= SPECIES_FLAGS.starter;
    }
    if (ULTRA_BEAST_IDS.has(row.id)) {
      flags |= SPECIES_FLAGS.ultraBeast;
    }
    if (PARADOX_IDS.has(row.id)) {
      flags |= SPECIES_FLAGS.paradox;
    }

    const groupedFlavors = new Map<string, string[]>();
    for (const entry of row.pokemonspeciesflavortexts) {
      const cleaned = cleanText(entry.flavor_text);
      if (cleaned.length === 0) {
        continue;
      }
      const versionLabel = titleCaseSlug(entry.version.name);
      const list = groupedFlavors.get(cleaned);
      if (list === undefined) {
        groupedFlavors.set(cleaned, [versionLabel]);
      } else if (!list.includes(versionLabel)) {
        list.push(versionLabel);
      }
    }
    const flavorEntries: (readonly [number, string])[] = [];
    for (const [text, group] of groupedFlavors.entries()) {
      const label =
        group.length <= 2
          ? group.join(' / ')
          : `${group[0]} / ${group[1]} +${String(group.length - 2)}`;
      const versionId = intern(versions, versionMap, label);
      flavorEntries.push([versionId, text]);
    }

    if (
      row.evolves_from_species_id !== null &&
      row.evolves_from_species_id >= 1 &&
      row.evolves_from_species_id <= NATIONAL_DEX_SIZE
    ) {
      const primary = row.pokemonevolutions[0];
      evolutionEdges.push([
        row.evolves_from_species_id,
        row.id,
        primary?.evolutiontrigger?.name ?? 'level-up',
        primary?.min_level ?? null,
        primary?.item?.name ?? null,
        primary?.ItemByHeldItemId?.name ?? null,
        primary?.min_happiness ?? null,
        primary?.time_of_day !== null &&
        primary?.time_of_day !== undefined &&
        primary.time_of_day.length > 0
          ? primary.time_of_day
          : null,
        formatEvolutionCondition(primary),
      ]);
    }

    const modelFormIds = (models3dMap.get(row.id) ?? []).flatMap((form) => {
      const formId = MODEL_FORM_IDS.get(form);
      return formId === undefined ? [] : [formId];
    });

    species.push([
      row.id,
      english?.genus ?? 'Pokémon',
      japanese?.name ?? '',
      abilityRefs,
      evYield,
      row.capture_rate ?? 45,
      row.base_happiness ?? 50,
      pokemon.base_experience ?? 0,
      intern(growthRates, growthRateMap, row.growthrate?.name ?? 'medium'),
      row.pokemonegggroups.map((entry) => intern(eggGroups, eggGroupMap, entry.egggroup.name)),
      row.gender_rate ?? -1,
      row.hatch_counter ?? 20,
      flags,
      row.pokemonhabitat !== null ? intern(habitats, habitatMap, row.pokemonhabitat.name) : -1,
      intern(colors, colorMap, row.pokemoncolor?.name ?? 'unknown'),
      intern(shapes, shapeMap, row.pokemonshape?.name ?? 'upright'),
      flavorEntries,
      modelFormIds,
      moveGameMasksMap.get(row.id) ?? '',
    ]);
  }

  return {
    source: `${POKEAPI_GQL} + Pokemon-3D-api/assets`,
    captured: new Date().toISOString(),
    count: species.length,
    growthRates,
    eggGroups,
    habitats,
    colors,
    shapes,
    versions,
    moveTargets,
    abilities,
    moves,
    evolutionEdges,
    species,
  };
}

async function main(): Promise<void> {
  const snapshot = await buildExtendedSnapshot();
  const payload = `${JSON.stringify(snapshot)}\n`;
  writeFileSync(EXTENDED_SNAPSHOT_PATH, payload, 'utf8');
  const kb = (Buffer.byteLength(payload) / 1024).toFixed(1);
  console.log(
    `Wrote ${EXTENDED_SNAPSHOT_PATH} (${kb} KB: ${String(snapshot.species.length)} species, ${String(snapshot.abilities.length)} abilities, ${String(snapshot.moves.length)} moves, ${String(snapshot.evolutionEdges.length)} evolution edges)`,
  );
}

const entryPoint = process.argv[1];
if (entryPoint !== undefined && import.meta.url === pathToFileURL(entryPoint).href) {
  await main();
}
