/**
 * Deterministic generator for the Pokédex fixture dataset.
 *
 * Provenance: this is an independent reimplementation written for
 * interoperability testing of Houdini's Pokédex documents. It contains no data
 * copied from Houdini's `intro` example, from PokéAPI, or from the games.
 * Species names and National Pokédex numbers are factual identifiers (they are
 * the interface the documents display); every other value below is produced by
 * the seeded PRNG from the hand-authored tables in this file.
 *
 * `sprites.front` / `sprites.back` are URLs pointing at the public PokéAPI
 * sprite mirror (https://github.com/PokeAPI/sprites); no image bytes are
 * vendored. The images themselves are copyright The Pokémon Company.
 *
 * Regenerate the committed file with:
 *   pnpm --filter ./apps/pokedex generate
 * It is written as compact JSON (one line, ~116 KB) to keep the committed
 * fixture small; the generator is the readable source of truth.
 * `server/test/dataset.test.ts` fails when `dataset.json` drifts.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export interface MoveRecord {
  accuracy: number | null;
  pp: number;
  power: number | null;
  name: string;
  type: string;
}

export interface SpeciesMoveRecord {
  learned_at: number;
  method: string;
  name: string;
}

export interface SpeciesRecord {
  name: string;
  id: number;
  evo_chain: number[];
  flavor_text: string;
  types: string[];
  sprites: {
    front: string;
    back: string;
  };
  moves: SpeciesMoveRecord[];
  base_stats: Record<string, number>;
}

export interface PokedexDataset {
  species: SpeciesRecord[];
  moves: Record<string, MoveRecord>;
}

const DATASET_PATH = fileURLToPath(new URL('./dataset.json', import.meta.url));

/** Fixed seed: the same dataset comes out on every machine and every run. */
const SEED = 0x5eed_1a7e;

const SPRITE_BASE = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon';

/** National Pokédex numbers 1..151 with their factual English names. */
const SPECIES_NAMES: readonly string[] = [
  'bulbasaur',
  'ivysaur',
  'venusaur',
  'charmander',
  'charmeleon',
  'charizard',
  'squirtle',
  'wartortle',
  'blastoise',
  'caterpie',
  'metapod',
  'butterfree',
  'weedle',
  'kakuna',
  'beedrill',
  'pidgey',
  'pidgeotto',
  'pidgeot',
  'rattata',
  'raticate',
  'spearow',
  'fearow',
  'ekans',
  'arbok',
  'pikachu',
  'raichu',
  'sandshrew',
  'sandslash',
  'nidoran-f',
  'nidorina',
  'nidoqueen',
  'nidoran-m',
  'nidorino',
  'nidoking',
  'clefairy',
  'clefable',
  'vulpix',
  'ninetales',
  'jigglypuff',
  'wigglytuff',
  'zubat',
  'golbat',
  'oddish',
  'gloom',
  'vileplume',
  'paras',
  'parasect',
  'venonat',
  'venomoth',
  'diglett',
  'dugtrio',
  'meowth',
  'persian',
  'psyduck',
  'golduck',
  'mankey',
  'primeape',
  'growlithe',
  'arcanine',
  'poliwag',
  'poliwhirl',
  'poliwrath',
  'abra',
  'kadabra',
  'alakazam',
  'machop',
  'machoke',
  'machamp',
  'bellsprout',
  'weepinbell',
  'victreebel',
  'tentacool',
  'tentacruel',
  'geodude',
  'graveler',
  'golem',
  'ponyta',
  'rapidash',
  'slowpoke',
  'slowbro',
  'magnemite',
  'magneton',
  'farfetchd',
  'doduo',
  'dodrio',
  'seel',
  'dewgong',
  'grimer',
  'muk',
  'shellder',
  'cloyster',
  'gastly',
  'haunter',
  'gengar',
  'onix',
  'drowzee',
  'hypno',
  'krabby',
  'kingler',
  'voltorb',
  'electrode',
  'exeggcute',
  'exeggutor',
  'cubone',
  'marowak',
  'hitmonlee',
  'hitmonchan',
  'lickitung',
  'koffing',
  'weezing',
  'rhyhorn',
  'rhydon',
  'chansey',
  'tangela',
  'kangaskhan',
  'horsea',
  'seadra',
  'goldeen',
  'seaking',
  'staryu',
  'starmie',
  'mr-mime',
  'scyther',
  'jynx',
  'electabuzz',
  'magmar',
  'pinsir',
  'tauros',
  'magikarp',
  'gyarados',
  'lapras',
  'ditto',
  'eevee',
  'vaporeon',
  'jolteon',
  'flareon',
  'porygon',
  'omanyte',
  'omastar',
  'kabuto',
  'kabutops',
  'aerodactyl',
  'snorlax',
  'articuno',
  'zapdos',
  'moltres',
  'dratini',
  'dragonair',
  'dragonite',
  'mewtwo',
  'mew',
];

/** One type theme per evolution family, cycled in family order. */
const TYPE_THEMES: readonly (readonly string[])[] = [
  ['grass', 'poison'],
  ['fire'],
  ['water'],
  ['bug'],
  ['bug', 'flying'],
  ['normal', 'flying'],
  ['poison'],
  ['electric'],
  ['ground'],
  ['fairy'],
  ['fighting'],
  ['psychic'],
  ['rock', 'ground'],
  ['steel', 'electric'],
  ['ice'],
  ['ghost', 'poison'],
  ['dragon', 'flying'],
  ['dark'],
  ['water', 'ice'],
  ['normal'],
];

/** Evolution family sizes, applied in order and then repeated. */
const EVOLUTION_RULE: readonly number[] = [3, 3, 3, 2, 1, 3, 2, 2, 1, 3, 1, 2];

/** Hand-authored move pool; keys are the slugs stored on species records. */
const MOVE_POOL: readonly MoveSeed[] = [
  { key: 'leaf-flick', name: 'Leaf Flick', type: 'grass', power: 40, accuracy: 100, pp: 25 },
  { key: 'bloom-wave', name: 'Bloom Wave', type: 'grass', power: 75, accuracy: 90, pp: 15 },
  { key: 'ember-nip', name: 'Ember Nip', type: 'fire', power: 40, accuracy: 100, pp: 25 },
  { key: 'flare-crown', name: 'Flare Crown', type: 'fire', power: 85, accuracy: 85, pp: 10 },
  { key: 'droplet-tap', name: 'Droplet Tap', type: 'water', power: 40, accuracy: 100, pp: 25 },
  { key: 'deep-current', name: 'Deep Current', type: 'water', power: 85, accuracy: 85, pp: 10 },
  { key: 'spark-buzz', name: 'Spark Buzz', type: 'electric', power: 45, accuracy: 100, pp: 20 },
  { key: 'coil-discharge', name: 'Coil Discharge', type: 'electric', power: 80, accuracy: 90, pp: 10 },
  { key: 'gust-slice', name: 'Gust Slice', type: 'flying', power: 45, accuracy: 100, pp: 25 },
  { key: 'vane-dive', name: 'Vane Dive', type: 'flying', power: 75, accuracy: 95, pp: 15 },
  { key: 'nibble-rush', name: 'Nibble Rush', type: 'bug', power: 35, accuracy: 100, pp: 30 },
  { key: 'silk-snare', name: 'Silk Snare', type: 'bug', power: 55, accuracy: 95, pp: 20 },
  { key: 'toxin-drip', name: 'Toxin Drip', type: 'poison', power: 40, accuracy: 100, pp: 25 },
  { key: 'venom-cloud', name: 'Venom Cloud', type: 'poison', power: 70, accuracy: 90, pp: 15 },
  { key: 'clay-slap', name: 'Clay Slap', type: 'ground', power: 45, accuracy: 100, pp: 25 },
  { key: 'fault-line', name: 'Fault Line', type: 'ground', power: 80, accuracy: 90, pp: 10 },
  { key: 'pixie-dust', name: 'Pixie Dust', type: 'fairy', power: 40, accuracy: 100, pp: 25 },
  { key: 'moon-kiss', name: 'Moon Kiss', type: 'fairy', power: 70, accuracy: 95, pp: 15 },
  { key: 'knuckle-rush', name: 'Knuckle Rush', type: 'fighting', power: 50, accuracy: 100, pp: 25 },
  { key: 'stance-break', name: 'Stance Break', type: 'fighting', power: 80, accuracy: 90, pp: 10 },
  { key: 'psy-pulse', name: 'Psy Pulse', type: 'psychic', power: 45, accuracy: 100, pp: 25 },
  { key: 'mind-drift', name: 'Mind Drift', type: 'psychic', power: 75, accuracy: 95, pp: 15 },
  { key: 'stone-toss', name: 'Stone Toss', type: 'rock', power: 45, accuracy: 100, pp: 25 },
  { key: 'quarry-crash', name: 'Quarry Crash', type: 'rock', power: 85, accuracy: 85, pp: 10 },
  { key: 'iron-tap', name: 'Iron Tap', type: 'steel', power: 45, accuracy: 100, pp: 25 },
  { key: 'anvil-drop', name: 'Anvil Drop', type: 'steel', power: 85, accuracy: 90, pp: 10 },
  { key: 'chill-puff', name: 'Chill Puff', type: 'ice', power: 40, accuracy: 100, pp: 25 },
  { key: 'frost-lance', name: 'Frost Lance', type: 'ice', power: 80, accuracy: 90, pp: 10 },
  { key: 'shadow-nudge', name: 'Shadow Nudge', type: 'ghost', power: 40, accuracy: 100, pp: 25 },
  { key: 'hollow-wail', name: 'Hollow Wail', type: 'ghost', power: 70, accuracy: 95, pp: 15 },
  { key: 'scale-rush', name: 'Scale Rush', type: 'dragon', power: 60, accuracy: 100, pp: 20 },
  { key: 'sky-coil', name: 'Sky Coil', type: 'dragon', power: 90, accuracy: 85, pp: 10 },
  { key: 'night-pounce', name: 'Night Pounce', type: 'dark', power: 50, accuracy: 100, pp: 25 },
  { key: 'gloom-feint', name: 'Gloom Feint', type: 'dark', power: 75, accuracy: 95, pp: 15 },
  { key: 'plain-tackle', name: 'Plain Tackle', type: 'normal', power: 40, accuracy: 100, pp: 35 },
  { key: 'quick-nudge', name: 'Quick Nudge', type: 'normal', power: 30, accuracy: 100, pp: 35 },
  { key: 'rest-curl', name: 'Rest Curl', type: 'normal', power: null, accuracy: null, pp: 10 },
  { key: 'keen-gaze', name: 'Keen Gaze', type: 'normal', power: null, accuracy: null, pp: 20 },
];

const TYPE_ADJECTIVES: Record<string, string> = {
  grass: 'leafy',
  poison: 'venomous',
  fire: 'ember-lit',
  flying: 'wind-riding',
  water: 'tidal',
  bug: 'chitinous',
  normal: 'adaptable',
  electric: 'storm-charged',
  ground: 'earth-worn',
  fairy: 'moon-touched',
  fighting: 'iron-willed',
  psychic: 'dream-reading',
  rock: 'stone-backed',
  steel: 'alloy-plated',
  ice: 'frost-rimed',
  ghost: 'shadow-bound',
  dragon: 'sky-soaring',
  dark: 'dusk-dwelling',
};

/** One-line descriptions are composed from these tables, not copied from anywhere. */
const FLAVOR_TEMPLATES: readonly string[] = [
  'A {adj} {type} Pokémon that {verb}.',
  'Its {adj} {type} nature shows in how it {verb}.',
  'Field notes mention that it {verb}, especially near {habitat}.',
];

const FLAVOR_VERBS: readonly string[] = [
  'hums before a storm',
  'stores warmth in its hide',
  'guards its territory at dusk',
  'coils around sunlit stones',
  'skims the shallows for hours',
  'burrows beneath loose sand',
  'mimics distant calls',
  'sheds a faint glow at night',
  'naps through the hottest hours',
  'cracks pebbles with a single tap',
  'drifts on cold updrafts',
  'collects shiny objects',
  'hides in tall grass',
  'sings to mark the seasons',
  'tracks scents across long distances',
  'sleeps standing up',
  'shares food with smaller Pokémon',
  'circles its nest before resting',
];

const FLAVOR_HABITATS: readonly string[] = [
  'quiet shorelines',
  'deep cave mouths',
  'mossy clearings',
  'windy ridges',
  'shallow tide pools',
  'old-growth groves',
];

interface MoveSeed {
  key: string;
  name: string;
  type: string;
  power: number | null;
  accuracy: number | null;
  pp: number;
}

/** mulberry32: small, fast, deterministic PRNG (public-domain algorithm). */
function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<TValue>(random: () => number, values: readonly TValue[]): TValue {
  const value = values[Math.floor(random() * values.length)];
  if (value === undefined) {
    throw new Error('Cannot pick from an empty table');
  }
  return value;
}

function pickInt(random: () => number, min: number, max: number): number {
  return min + Math.floor(random() * (max - min + 1));
}

function shuffled<TValue>(random: () => number, values: readonly TValue[]): TValue[] {
  const copy = [...values];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    const left = copy[index];
    const right = copy[swap];
    if (left !== undefined && right !== undefined) {
      copy[index] = right;
      copy[swap] = left;
    }
  }
  return copy;
}

/** Splits 1..count into sequential evolution families following EVOLUTION_RULE. */
function buildFamilies(count: number): number[][] {
  const families: number[][] = [];
  let nextId = 1;
  let ruleIndex = 0;

  while (nextId <= count) {
    const rule = EVOLUTION_RULE[ruleIndex % EVOLUTION_RULE.length] ?? 1;
    const size = Math.min(rule, count - nextId + 1);
    families.push(Array.from({ length: size }, (_unused, offset) => nextId + offset));
    nextId += size;
    ruleIndex += 1;
  }

  return families;
}

function spriteUrl(id: number, back: boolean): string {
  return back ? `${SPRITE_BASE}/back/${id}.png` : `${SPRITE_BASE}/${id}.png`;
}

function createFlavorText(random: () => number, primaryType: string): string {
  const template = pick(random, FLAVOR_TEMPLATES);
  return template
    .replace('{adj}', TYPE_ADJECTIVES[primaryType] ?? 'curious')
    .replace('{type}', primaryType)
    .replace('{verb}', pick(random, FLAVOR_VERBS))
    .replace('{habitat}', pick(random, FLAVOR_HABITATS));
}

function createBaseStats(random: () => number, stageIndex: number): Record<string, number> {
  const lift = stageIndex * 18;
  return {
    hp: 32 + lift + pickInt(random, 0, 40),
    attack: 28 + lift + pickInt(random, 0, 45),
    defense: 28 + lift + pickInt(random, 0, 45),
    'special-attack': 30 + lift + pickInt(random, 0, 45),
    'special-defense': 30 + lift + pickInt(random, 0, 45),
    speed: 26 + lift + pickInt(random, 0, 50),
  };
}

/** 2..8 distinct moves, themed to the species types first, then neutral picks. */
function createMoves(random: () => number, types: readonly string[]): SpeciesMoveRecord[] {
  const themed = shuffled(
    random,
    MOVE_POOL.filter((move) => types.includes(move.type)),
  );
  const neutral = MOVE_POOL.filter((move) => move.type === 'normal');
  const rest = shuffled(
    random,
    MOVE_POOL.filter((move) => move.type !== 'normal' && !types.includes(move.type)),
  );

  const count = pickInt(random, 2, 8);
  const seen = new Set<string>();
  const moves = [...themed, ...neutral, ...rest]
    .filter((move) => {
      // A themed move can also be a neutral (normal) move; never repeat a key.
      if (seen.has(move.key)) {
        return false;
      }
      seen.add(move.key);
      return true;
    })
    .slice(0, count);
  const levelUpCount = Math.max(1, Math.round(count * 0.6));

  return moves.map((move, index) =>
    index < levelUpCount
      ? { learned_at: 1 + index * 6 + pickInt(random, 0, 4), method: 'level-up', name: move.key }
      : { learned_at: 0, method: index % 2 === 0 ? 'machine' : 'egg', name: move.key },
  );
}

/** Builds the whole dataset. Pure: no clock, no Math.random, no I/O. */
export function generateDataset(): PokedexDataset {
  const random = createRandom(SEED);
  const families = buildFamilies(SPECIES_NAMES.length);

  const moves: Record<string, MoveRecord> = {};
  for (const move of MOVE_POOL) {
    moves[move.key] = {
      accuracy: move.accuracy,
      pp: move.pp,
      power: move.power,
      name: move.name,
      type: move.type,
    };
  }

  const species: SpeciesRecord[] = [];
  families.forEach((family, familyIndex) => {
    const theme = TYPE_THEMES[familyIndex % TYPE_THEMES.length] ?? ['normal'];
    const primaryType = theme[0] ?? 'normal';

    family.forEach((id, stageIndex) => {
      const name = SPECIES_NAMES[id - 1];
      if (name === undefined) {
        throw new Error(`No name is defined for species ${id}`);
      }
      species.push({
        name,
        id,
        evo_chain: [...family],
        flavor_text: createFlavorText(random, primaryType),
        types: [...theme],
        sprites: { front: spriteUrl(id, false), back: spriteUrl(id, true) },
        moves: createMoves(random, theme),
        base_stats: createBaseStats(random, stageIndex),
      });
    });
  });

  return { species, moves };
}

function writeDataset(): void {
  const dataset = generateDataset();
  writeFileSync(DATASET_PATH, `${JSON.stringify(dataset)}\n`, 'utf8');
  console.log(
    `Wrote ${DATASET_PATH} (${dataset.species.length} species, ${Object.keys(dataset.moves).length} moves)`,
  );
}

const entryPoint = process.argv[1];
if (entryPoint !== undefined && import.meta.url === pathToFileURL(entryPoint).href) {
  writeDataset();
}
