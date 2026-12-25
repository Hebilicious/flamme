/**
 * Builds the item and Pokémon Champions data from PokeAPI's own CSV tables and item sprites, at the
 * pinned commits below, and packs every icon into one sheet:
 *
 * - `data/pokedex-items.json`, `public/items.webp`: the items a trainer uses, holds or collects;
 * - `data/pokedex-champions.json`: the Champions Pokédex and each species' trainable moves.
 *
 * PokeAPI does not record which items Champions allows, so {@link CHAMPIONS_ITEMS} lists them.
 * Downloads are cached in `data/.cache/items`. Needs ImageMagick (`magick`) for the sheet.
 *
 * ```sh
 * moon run pokedex:generate-items
 * ```
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ITEM_GROUPS, type CompactItem, type ItemGroup } from './items.ts';

const TABLES_COMMIT = 'acf7a9d3a061c6865648e8dc6ce970ae664962fc';
const SPRITES_COMMIT = 'd7b009d97244ac1454f6ef44ed808ad5b9f8edab';
const TABLES = `https://raw.githubusercontent.com/PokeAPI/pokeapi/${TABLES_COMMIT}/data/v2/csv`;
const SPRITES = `https://raw.githubusercontent.com/PokeAPI/sprites/${SPRITES_COMMIT}/sprites/items`;

const DATA_DIR = dirname(fileURLToPath(import.meta.url));
const CACHE = join(DATA_DIR, '.cache/items');
const SHEET = join(DATA_DIR, '../public/items.webp');
const CELL = 48;
const COLUMNS = 32;
const ENGLISH = '9';
const CHAMPIONS_VERSION_GROUP = '32';
const CHAMPIONS_POKEDEX = '36';
const LAST_SPECIES = 1025;

/** Where each PokeAPI item category is filed; a category that is missing here is left out. */
const GROUP_OF: Readonly<Record<string, ItemGroup>> = {
  'held-items': 'held',
  choice: 'held',
  'bad-held-items': 'held',
  'type-enhancement': 'held',
  'species-specific': 'held',
  plates: 'held',
  jewels: 'held',
  memories: 'held',
  scarves: 'held',
  'effort-training': 'held',
  training: 'held',
  'z-crystals': 'held',
  'mega-stones': 'mega-stones',
  medicine: 'berries',
  other: 'berries',
  'in-a-pinch': 'berries',
  'picky-healing': 'berries',
  'type-protection': 'berries',
  'effort-drop': 'berries',
  'baking-only': 'berries',
  'catching-bonus': 'berries',
  evolution: 'evolution',
  healing: 'medicine',
  'pp-recovery': 'medicine',
  revival: 'medicine',
  'status-cures': 'medicine',
  vitamins: 'medicine',
  'nature-mints': 'medicine',
  flutes: 'medicine',
  'special-balls': 'poke-balls',
  'standard-balls': 'poke-balls',
  'apricorn-balls': 'poke-balls',
  'stat-boosts': 'battle',
  'miracle-shooter': 'battle',
  'tera-shard': 'battle',
  spelunking: 'treasures',
  collectibles: 'treasures',
  loot: 'treasures',
  'dex-completion': 'treasures',
  mulch: 'treasures',
  'apricorn-box': 'treasures',
  'curry-ingredients': 'treasures',
  'sandwich-ingredients': 'treasures',
  'all-mail': 'treasures',
  gameplay: 'key-items',
  'event-items': 'key-items',
  'plot-advancement': 'key-items',
};

/**
 * What a Pokémon can hold in Pokémon Champions under Regulation Set M-D (2 December 2026 to
 * 3 March 2027), by English name: Serebii's item list, plus the four Mega Stones M-D added.
 */
const CHAMPIONS_ITEMS = [
  "Air Balloon, Assault Vest, Big Root, Binding Band, Black Belt, Black Glasses, Bright Powder, Charcoal, Choice Band, Choice Scarf, Choice Specs, Damp Rock, Dragon Fang, Eject Button, Electric Seed, Expert Belt, Fairy Feather, Flame Orb, Focus Band, Focus Sash, Grassy Seed, Hard Stone, Heat Rock, Icy Rock, Iron Ball, King's Rock, Leek, Leftovers, Life Orb, Light Ball, Light Clay, Magnet, Mental Herb, Metal Coat, Metronome, Miracle Seed, Mirror Herb, Misty Seed, Muscle Band, Mystic Water, Never-Melt Ice, Normal Gem, Poison Barb, Psychic Seed, Quick Claw, Red Card, Rocky Helmet, Scope Lens, Sharp Beak, Shed Shell, Shell Bell, Silk Scarf, Silver Powder, Smooth Rock, Soft Sand, Spell Tag, Terrain Extender, Toxic Orb, Twisted Spoon, Weakness Policy, White Herb, Wide Lens, Wise Glasses, Zoom Lens, Adrenaline Orb",
  'Abomasite, Absolite, Absolite Z, Aerodactylite, Aggronite, Alakazite, Altarianite, Ampharosite, Audinite, Banettite, Barbaracite, Baxcalibrite, Beedrillite, Blastoisinite, Blazikenite, Cameruptite, Chandelurite, Charizardite X, Charizardite Y, Chesnaughtite, Chimechite, Clefablite, Crabominite, Delphoxite, Dragalgite, Dragoninite, Drampanite, Eelektrossite, Emboarite, Excadrite, Falinksite, Feraligite, Floettite, Froslassite, Galladite, Garchompite, Garchompite Z, Gardevoirite, Gengarite, Glalitite, Glimmoranite, Golisopite, Golurkite, Greninjite, Gyaradosite, Hawluchanite, Heracronite, Houndoominite, Kangaskhanite, Lopunnite, Lucarionite, Lucarionite Z, Malamarite, Manectite, Mawilite, Medichamite, Meganiumite, Meowsticite, Metagrossite, Pidgeotite, Pinsirite, Pyroarite, Raichunite X, Raichunite Y, Sablenite, Salamencite, Sceptilite, Scizorite, Scolipite, Scovillainite, Scraftinite, Sharpedonite, Skarmorite, Slowbronite, Staraptite, Starminite, Steelixite, Swampertite, Tyranitarite, Venusaurite, Victreebelite, Heatranite, Tatsugirinite, Latiasite, Latiosite',
  'Aspear Berry, Babiri Berry, Charti Berry, Cheri Berry, Chesto Berry, Chilan Berry, Chople Berry, Coba Berry, Colbur Berry, Haban Berry, Kasib Berry, Kebia Berry, Leppa Berry, Lum Berry, Occa Berry, Oran Berry, Passho Berry, Payapa Berry, Pecha Berry, Persim Berry, Rawst Berry, Rindo Berry, Roseli Berry, Shuca Berry, Sitrus Berry, Tanga Berry, Wacan Berry, Yache Berry',
].flatMap((names) => names.split(', '));

/** Items PokeAPI files under the wrong category at the pinned commit. */
const CATEGORY_FIXES: Readonly<Record<string, string>> = { 'auspicious-armor': 'evolution' };

/** Items whose sprite is corrupt at the pinned commit; they get the app's missing-sprite tile. */
const BROKEN_SPRITES = new Set([
  'courage-candy',
  'health-candy',
  'mighty-candy',
  'pewter-crunchies',
  'quick-candy',
  'smart-candy',
  'tough-candy',
]);

type Row = Readonly<Record<string, string>>;

/** Downloads one URL into the cache once, and returns the cached path. */
async function cached(url: string, name: string): Promise<string> {
  const path = join(CACHE, name);
  if (!existsSync(path)) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url} answered ${String(response.status)}`);
    writeFileSync(path, Buffer.from(await response.arrayBuffer()));
  }
  return path;
}

/** Splits CSV text into cells, honouring quoted cells with commas, quotes and line breaks. */
function parseCsv(text: string): string[][] {
  const lines: string[][] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text.charAt(i);
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text.charAt(i + 1) === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      cells.push(cell);
      cell = '';
    } else if (char === '\n') {
      cells.push(cell);
      lines.push(cells);
      cells = [];
      cell = '';
    } else if (char !== '\r') cell += char;
  }
  return lines;
}

/** One PokeAPI table, as records keyed by its header. */
async function table(name: string): Promise<readonly Row[]> {
  const path = await cached(`${TABLES}/${name}.csv`, `${TABLES_COMMIT.slice(0, 8)}-${name}.csv`);
  const [header = [], ...lines] = parseCsv(readFileSync(path, 'utf8'));
  return lines.map((cells) => Object.fromEntries(header.map((key, i) => [key, cells[i] ?? ''])));
}

/** The English rows of a localized table, by `key`; the last row wins, which is the newest game. */
function english(rows: readonly Row[], language: string, key: string): ReadonlyMap<string, Row> {
  return new Map(
    rows.filter((row) => row[language] === ENGLISH).map((row) => [row[key] ?? '', row]),
  );
}

/** PokeAPI prose without its link markup, on one line. */
function plain(text: string | undefined): string {
  return (text ?? '')
    .replaceAll(/\[([^\]]*)\]\{[a-z-]+:([^}]+)\}/gu, (_, label: string, slug: string) =>
      label === '' ? slug.replaceAll('-', ' ') : label,
    )
    .replaceAll(/\s+/gu, ' ')
    .replaceAll('’', "'")
    .trim();
}

/** Runs `work` over `entries`, `size` at a time. */
async function inBatches<T>(
  entries: readonly T[],
  size: number,
  work: (entry: T) => Promise<unknown>,
): Promise<void> {
  if (entries.length === 0) return;
  await Promise.all(entries.slice(0, size).map(work));
  await inBatches(entries.slice(size), size, work);
}

async function buildItems(): Promise<void> {
  const [items, categories, names, prose, flavor, species] = await Promise.all([
    table('items'),
    table('item_categories'),
    table('item_names'),
    table('item_prose'),
    table('item_flavor_text'),
    table('pokemon_species_names'),
  ]);
  const categoryOf = new Map(categories.map((row) => [row['id'], row['identifier'] ?? '']));
  const nameOf = english(names, 'local_language_id', 'item_id');
  const effectOf = english(prose, 'local_language_id', 'item_id');
  const flavorOf = english(flavor, 'language_id', 'item_id');
  const speciesIds = new Map(
    [...english(species, 'local_language_id', 'pokemon_species_id')].map(([id, row]) => [
      plain(row['name']),
      Number(id),
    ]),
  );
  const legal = new Set(CHAMPIONS_ITEMS);
  const megaSpecies = (text: string): number =>
    (text.match(/[A-Z][a-z]+/gu) ?? []).flatMap((word) => speciesIds.get(word) ?? [])[0] ?? 0;

  const built = items.flatMap((row): CompactItem[] => {
    const id = row['id'] ?? '';
    const category = CATEGORY_FIXES[row['identifier'] ?? ''] ?? categoryOf.get(row['category_id']);
    const group = GROUP_OF[category ?? ''];
    const name = plain(nameOf.get(id)?.['name']);
    if (group === undefined || name === '') return [];
    const effect = plain(effectOf.get(id)?.['short_effect']);
    const description = plain(flavorOf.get(id)?.['flavor_text']);
    return [
      [
        row['identifier'] ?? '',
        name,
        ITEM_GROUPS.indexOf(group),
        Number(row['cost']),
        Number(row['fling_power']),
        effect === description ? '' : effect,
        description,
        legal.has(name) ? 1 : 0,
        group === 'mega-stones' ? megaSpecies(`${effect} ${description}`) : 0,
      ],
    ];
  });
  const found = new Set(built.filter((item) => item[7] === 1).map((item) => item[1]));
  const missing = CHAMPIONS_ITEMS.filter((name) => !found.has(name));
  if (missing.length > 0) throw new Error(`Champions items without data: ${missing.join(', ')}`);
  const orphans = built.filter((item) => ITEM_GROUPS[item[2]] === 'mega-stones' && item[8] === 0);
  if (orphans.length > 0) {
    throw new Error(`Mega Stones without a species: ${orphans.map((item) => item[0]).join(', ')}`);
  }
  built.sort((a, b) => a[2] - b[2] || a[1].localeCompare(b[1], 'en'));

  const icon = async (slug: string) =>
    BROKEN_SPRITES.has(slug)
      ? join(DATA_DIR, '../public/sprites/missing.png')
      : cached(`${SPRITES}/${slug}.png`, `${slug}.png`);
  await inBatches(built, 24, ([slug]) => icon(slug));
  const paths = await Promise.all(built.map(([slug]) => icon(slug)));
  const cell = `${String(CELL)}x${String(CELL)}>+0+0`;
  const layout = ['-background', 'none', '-geometry', cell, '-tile', `${String(COLUMNS)}x`];
  execFileSync('magick', ['montage', ...paths, ...layout, '-quality', '82', SHEET]);
  writeFileSync(
    join(DATA_DIR, 'pokedex-items.json'),
    `${JSON.stringify({ source: TABLES_COMMIT, columns: COLUMNS, items: built })}\n`,
  );
  console.log(`${String(built.length)} items, ${String(found.size)} allowed in Champions`);
}

async function buildChampions(): Promise<void> {
  const [learnsets, dexNumbers, moveRows] = await Promise.all([
    table('pokemon_moves'),
    table('pokemon_dex_numbers'),
    table('moves'),
  ]);
  const slugOf = new Map(moveRows.map((row) => [row['id'], row['identifier'] ?? '']));
  const dex = dexNumbers
    .filter((row) => row['pokedex_id'] === CHAMPIONS_POKEDEX)
    .map((row) => Number(row['species_id']))
    .toSorted((a, b) => a - b);
  const slugs: string[] = [];
  const bySpecies = new Map<number, number[]>();
  for (const row of learnsets) {
    const species = Number(row['pokemon_id']);
    if (row['version_group_id'] !== CHAMPIONS_VERSION_GROUP || species > LAST_SPECIES) continue;
    const slug = slugOf.get(row['move_id']);
    if (slug === undefined) throw new Error(`Unknown move ${row['move_id'] ?? ''}`);
    if (!slugs.includes(slug)) slugs.push(slug);
    bySpecies.set(species, [...(bySpecies.get(species) ?? []), slugs.indexOf(slug)]);
  }
  writeFileSync(
    join(DATA_DIR, 'pokedex-champions.json'),
    `${JSON.stringify({
      source: TABLES_COMMIT,
      dex,
      moves: slugs,
      learnsets: [...bySpecies].toSorted(([a], [b]) => a - b),
    })}\n`,
  );
  console.log(`${String(dex.length)} Champions species, ${String(bySpecies.size)} with move lists`);
}

mkdirSync(CACHE, { recursive: true });
await buildItems();
await buildChampions();
