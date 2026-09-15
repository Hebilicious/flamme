/**
 * Generator for the Pokédex fixture dataset: the full National Dex (1..1025, every species through
 * Gen 9) with the fields the app renders, plus the local sprite assets it renders offline.
 *
 * Two steps, and only the first one needs a network:
 *
 * 1. **Fetch / cache** (`data/pokeapi.ts`, `--fetch`): walks PokeAPI and writes the extraction to
 *    `data/pokeapi.json` (committed) and every raw response to `data/.cache/` (gitignored). Once the
 *    snapshot exists the generator is re-runnable offline, byte for byte, and `--fetch` itself
 *    replays the cache unless `--refresh` is passed.
 * 2. **Derive** (this file, the default): `deriveDataset(snapshot)` is pure, so `data/dataset.json`
 *    is exactly reproducible from the committed snapshot, and `server/test/dataset.test.ts` fails
 *    when the committed file drifts.
 *
 * Sprites are **local**: `--sprites` downloads the front and back sprites into
 * `apps/pokedex/public/sprites/` (with `manifest.json` and a placeholder for anything the mirror
 * does not serve), so the app works with the network gone. See `NOTICE.md` for provenance and
 * licensing.
 *
 * ```bash
 * pnpm --filter ./apps/pokedex generate                 # derive dataset.json from the snapshot
 * pnpm --filter ./apps/pokedex generate -- --fetch      # refresh the snapshot from PokeAPI
 * pnpm --filter ./apps/pokedex generate -- --sprites    # download the sprites + icons
 * ```
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  BASE_STAT_KEYS,
  NATIONAL_DEX_SIZE,
  SNAPSHOT_PATH,
  fetchSnapshot,
  loadSnapshot,
  parseJson,
  writeSnapshot,
  type PokeapiSnapshot,
} from './pokeapi.ts';
import { placeholderSprite, pwaIcon } from './png.ts';

export type { PokeapiSnapshot } from './pokeapi.ts';
export { NATIONAL_DEX_SIZE, SNAPSHOT_PATH, fetchSnapshot, loadSnapshot } from './pokeapi.ts';

export interface MoveRecord {
  accuracy: number | null;
  pp: number;
  power: number | null;
  /** The display name (e.g. `Vine Whip`). */
  name: string;
  type: string;
}

export interface SpeciesMoveRecord {
  learned_at: number;
  method: string;
  /** The move's slug, a key into {@link PokedexDataset.moves}. */
  name: string;
}

export interface SpeciesRecord {
  /** The API slug, the factual identifier (`mr-mime`). */
  name: string;
  /** The English display name the API client renders (`Mr. Mime`). */
  display_name: string;
  id: number;
  /** The generation the species was introduced in, 1..9. */
  generation: number;
  evo_chain: number[];
  flavor_text: string;
  types: string[];
  /** Decimetres. */
  height: number;
  /** Hectograms. */
  weight: number;
  sprites: {
    /** A local path under `public/`: the app must render with the network gone. */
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

export const DATASET_PATH = fileURLToPath(new URL('./dataset.json', import.meta.url));
export const SPRITE_DIR = fileURLToPath(new URL('../public/sprites/', import.meta.url));
export const ICON_DIR = fileURLToPath(new URL('../public/icons/', import.meta.url));
export const MANIFEST_PATH = join(SPRITE_DIR, 'manifest.json');

/** The mirror the sprite files come from (`sprites/pokemon/{id}.png`, `back/{id}.png`). */
const SPRITE_SOURCE = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon';

/** The app-facing path of one sprite, as `dataset.json` stores it. */
export function spritePath(id: number, back = false): string {
  return back ? `/sprites/back/${String(id)}.png` : `/sprites/${String(id)}.png`;
}

/**
 * Builds the dataset from one PokeAPI extraction. Pure: no clock, no network, no I/O.
 *
 * The only transformation is the app's own shape: sprite URLs become the local paths under
 * `public/sprites/`, and the stat record is written in the fixed order the panels render.
 */
export function deriveDataset(snapshot: PokeapiSnapshot): PokedexDataset {
  const moves: Record<string, MoveRecord> = {};
  for (const [key, move] of Object.entries(snapshot.moves)) {
    moves[key] = {
      accuracy: move.accuracy,
      pp: move.pp,
      power: move.power,
      name: move.name,
      type: move.type,
    };
  }

  const species = [...snapshot.species]
    .toSorted((left, right) => left.id - right.id)
    .map((record): SpeciesRecord => {
      const base_stats: Record<string, number> = {};
      for (const key of BASE_STAT_KEYS) {
        base_stats[key] = record.base_stats[key] ?? 0;
      }
      return {
        name: record.name,
        display_name: record.display_name,
        id: record.id,
        generation: record.generation,
        evo_chain: [...record.evo_chain],
        flavor_text: record.flavor_text,
        types: [...record.types],
        height: record.height,
        weight: record.weight,
        sprites: { front: spritePath(record.id), back: spritePath(record.id, true) },
        moves: record.moves.map((move) => ({
          learned_at: move.learned_at,
          method: move.method,
          name: move.name,
        })),
        base_stats,
      };
    });

  return { species, moves };
}

/** The dataset from the committed snapshot (the offline default). */
export function generateDataset(snapshot: PokeapiSnapshot = loadSnapshot()): PokedexDataset {
  return deriveDataset(snapshot);
}

/** Writes `data/dataset.json` compactly: it is a fixture, the snapshot is the readable source. */
export function writeDataset(dataset: PokedexDataset, path: string = DATASET_PATH): void {
  writeFileSync(path, `${JSON.stringify(dataset)}\n`, 'utf8');
  console.log(
    `Wrote ${path} (${String(dataset.species.length)} species, ${String(Object.keys(dataset.moves).length)} moves, ${formatBytes(statSync(path).size)})`,
  );
}

/** One sprite file in the manifest. */
export interface SpriteManifestEntry {
  readonly id: number;
  /** Byte size of the front sprite. */
  readonly front: number;
  /** Byte size of the back sprite. */
  readonly back: number;
}

/** `public/sprites/manifest.json`: what the offline sprite set contains and what it costs. */
export interface SpriteManifest {
  readonly source: string;
  readonly count: number;
  readonly files: number;
  readonly bytes: number;
  readonly front: string;
  readonly back: string;
  readonly placeholder: string;
  readonly entries: readonly SpriteManifestEntry[];
}

/** `1234567` -> `1.18 MB`. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${String(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** Downloads one binary, returning its bytes, or `undefined` on 404. */
async function fetchBinary(url: string, attempts = 3): Promise<Uint8Array | undefined> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- a retry with backoff is sequential by design
    const response = await fetch(url);
    if (response.status === 404) {
      return undefined;
    }
    if (response.ok) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- reading the body of the response just awaited
      return new Uint8Array(await response.arrayBuffer());
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- the backoff is the loop's whole point
    await new Promise((resolve) => {
      setTimeout(resolve, 250 * 2 ** attempt);
    });
  }
  return undefined;
}

/** Options for {@link downloadSprites}. */
export interface DownloadSpritesOptions {
  /** Overwrite files that are already on disk. Default `false`: the set is immutable. */
  readonly refresh?: boolean;
  /** Concurrent downloads. */
  readonly concurrency?: number;
}

/**
 * Downloads the front and back sprite of every species into `public/sprites/`, writes the
 * placeholder for anything the mirror does not serve, and records the result in `manifest.json`.
 *
 * A file already on disk is left alone (the sprite set is immutable), so a second run is offline.
 */
export async function downloadSprites(
  snapshot: PokeapiSnapshot,
  options: DownloadSpritesOptions = {},
): Promise<SpriteManifest> {
  const concurrency = options.concurrency ?? 16;
  mkdirSync(join(SPRITE_DIR, 'back'), { recursive: true });
  mkdirSync(ICON_DIR, { recursive: true });

  const placeholder = join(SPRITE_DIR, 'missing.png');
  const placeholderWritten = (): void => {
    if (!existsSync(placeholder)) {
      writeFileSync(placeholder, placeholderSprite());
    }
  };

  const ids = snapshot.species.map((record) => record.id).toSorted((left, right) => left - right);
  const entries: SpriteManifestEntry[] = Array.from({ length: ids.length }, (_unused, index) => ({
    id: ids[index] ?? index + 1,
    front: 0,
    back: 0,
  }));

  let next = 0;
  let done = 0;
  let missing = 0;
  const runners = Array.from({ length: concurrency }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      const id = ids[index];
      if (id === undefined) {
        return;
      }
      const front = join(SPRITE_DIR, `${String(id)}.png`);
      const back = join(SPRITE_DIR, 'back', `${String(id)}.png`);
      if (options.refresh !== true || !existsSync(front)) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- the pool hands out one species at a time
        const bytes = await fetchBinary(`${SPRITE_SOURCE}/${String(id)}.png`);
        if (bytes === undefined) {
          missing += 1;
          placeholderWritten();
          writeFileSync(front, readFileSync(placeholder));
        } else {
          writeFileSync(front, bytes);
        }
      }
      if (options.refresh !== true || !existsSync(back)) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- the pool hands out one species at a time
        const bytes = await fetchBinary(`${SPRITE_SOURCE}/back/${String(id)}.png`);
        if (bytes === undefined) {
          missing += 1;
          placeholderWritten();
          writeFileSync(back, readFileSync(placeholder));
        } else {
          writeFileSync(back, bytes);
        }
      }
      entries[index] = { id, front: statSync(front).size, back: statSync(back).size };
      done += 1;
      if (done % 200 === 0) {
        console.log(`  ... ${String(done)}/${String(ids.length)} species`);
      }
    }
  });
  await Promise.all(runners);
  placeholderWritten();

  // `back` files live one directory down, so the manifest expresses the pattern rather than a path.
  const files = entries.length * 2 + 1;
  const bytes =
    entries.reduce((sum, entry) => sum + entry.front + entry.back, 0) + statSync(placeholder).size;
  const manifest: SpriteManifest = {
    source: SPRITE_SOURCE,
    count: entries.length,
    files,
    bytes,
    front: '/sprites/{id}.png',
    back: '/sprites/back/{id}.png',
    placeholder: '/sprites/missing.png',
    entries,
  };
  writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest)}\n`, 'utf8');
  console.log(
    `Wrote ${MANIFEST_PATH}: ${String(entries.length)} species, ${String(files)} files, ${formatBytes(bytes)}` +
      (missing === 0 ? '' : `, ${String(missing)} files fell back to the placeholder`),
  );
  return manifest;
}

/** Writes the two install icons the web app manifest points at. */
export function writePwaIcons(): number {
  mkdirSync(ICON_DIR, { recursive: true });
  let bytes = 0;
  for (const size of [192, 512]) {
    const file = join(ICON_DIR, `icon-${String(size)}.png`);
    writeFileSync(file, pwaIcon(size));
    bytes += statSync(file).size;
  }
  console.log(`Wrote ${ICON_DIR}icon-192.png + icon-512.png (${formatBytes(bytes)})`);
  return bytes;
}

/** Reads the manifest back, for the report and for a test that checks the sprite set is complete. */
export function readManifest(path: string = MANIFEST_PATH): SpriteManifest {
  return parseJson<SpriteManifest>(readFileSync(path, 'utf8'));
}

/** Prints what the committed dataset and sprite set contain and cost. */
function report(): void {
  const dataset = generateDataset();
  const datasetBytes = statSync(DATASET_PATH).size;
  const snapshotBytes = statSync(SNAPSHOT_PATH).size;
  const generations = new Map<number, number>();
  for (const record of dataset.species) {
    generations.set(record.generation, (generations.get(record.generation) ?? 0) + 1);
  }
  console.log(`dataset.json   ${formatBytes(datasetBytes)}  (${String(dataset.species.length)} species, ${String(Object.keys(dataset.moves).length)} moves)`);
  console.log(`pokeapi.json   ${formatBytes(snapshotBytes)}  (committed extraction)`);
  console.log(
    `generations    ${[...generations.entries()]
      .toSorted((left, right) => left[0] - right[0])
      .map(([generation, count]) => `gen${String(generation)}:${String(count)}`)
      .join(' ')}`,
  );
  if (existsSync(MANIFEST_PATH)) {
    const manifest = readManifest();
    console.log(
      `sprites        ${formatBytes(manifest.bytes)}  (${String(manifest.count)} species, ${String(manifest.files)} files, ${formatBytes(Math.round(manifest.bytes / manifest.files))} each)`,
    );
  } else {
    console.log('sprites        no manifest yet: run with --sprites');
  }
}

interface CliOptions {
  readonly fetch: boolean;
  readonly sprites: boolean;
  readonly refresh: boolean;
  readonly help: boolean;
}

function parseArgs(argv: readonly string[]): CliOptions {
  const flags = new Set(argv);
  return {
    fetch: flags.has('--fetch') || flags.has('--all'),
    sprites: flags.has('--sprites') || flags.has('--all'),
    refresh: flags.has('--refresh'),
    help: flags.has('--help') || flags.has('-h'),
  };
}

const USAGE = `Usage: generate.ts [options]

  (no options)   derive data/dataset.json from the committed data/pokeapi.json
  --fetch        refresh data/pokeapi.json from PokeAPI (replays data/.cache/ unless --refresh)
  --sprites      download public/sprites/** + manifest.json + the PWA icons
  --all          --fetch and --sprites
  --refresh      ignore the on-disk caches (with --fetch / --sprites)
  --report       print the dataset and sprite footprints
`;

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return;
  }
  if (process.argv.includes('--report')) {
    report();
    return;
  }

  if (options.fetch) {
    writeSnapshot(await fetchSnapshot({ refresh: options.refresh }));
    console.log(`Wrote ${SNAPSHOT_PATH}`);
  } else if (!existsSync(SNAPSHOT_PATH)) {
    console.error(
      `No snapshot at ${SNAPSHOT_PATH}. Run with --fetch once (network required) to create it.`,
    );
    process.exitCode = 1;
    return;
  }

  const snapshot = loadSnapshot();
  if (snapshot.count !== NATIONAL_DEX_SIZE) {
    console.error(
      `The snapshot holds ${String(snapshot.count)} species, expected ${String(NATIONAL_DEX_SIZE)}.`,
    );
    process.exitCode = 1;
    return;
  }

  writeDataset(deriveDataset(snapshot));
  if (options.sprites) {
    await downloadSprites(snapshot, { refresh: options.refresh });
    writePwaIcons();
  }
  report();
}

/** Reads `dataset.json` back, which is what the fixture API imports. */
export function readDataset(path: string = DATASET_PATH): PokedexDataset {
  return parseJson<PokedexDataset>(readFileSync(path, 'utf8'));
}

const entryPoint = process.argv[1];
if (entryPoint !== undefined && import.meta.url === pathToFileURL(entryPoint).href) {
  await main();
}
