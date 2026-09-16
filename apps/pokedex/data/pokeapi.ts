/**
 * PokeAPI client for the fixture dataset, with an on-disk response cache.
 *
 * The generator's network step lives here: it walks the National Dex (1..{@link NATIONAL_DEX_SIZE},
 * the full Gen 1..9 range) against <https://pokeapi.co> and extracts exactly the fields the app
 * renders. Every response is cached under `data/.cache/` (gitignored) keyed by its URL, so re-running
 * the generator after a partial run, or with the network gone, costs nothing: `fetchSnapshot()`
 * replays the cache, and {@link loadSnapshot} reads the committed fixture without touching the network
 * at all.
 *
 * Provenance: the values extracted here (names, dex numbers, types, base stats, height, weight,
 * flavour lines, evolution chains, move sets, sprite URLs) come from PokeAPI, which publishes the
 * games' data. Sprites are downloaded from the PokeAPI sprites mirror (`data/generate.ts`); see
 * `NOTICE.md`.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BASE_STAT_KEYS, MOVE_METHODS, decodeSnapshot, encodeSnapshot } from './compact.ts';

/** The API root the snapshot records as its source. */
export const POKEAPI_SOURCE = 'https://pokeapi.co/api/v2';

/** The National Dex size the app ships: every species through Gen 9 (Scarlet/Violet). */
export const NATIONAL_DEX_SIZE = 1025;

/** `data/.cache/`: raw responses, one file per URL (gitignored). */
const CACHE_DIR = fileURLToPath(new URL('./.cache', import.meta.url));

/** The committed fixture: the extraction in the compact encoding (`data/compact.ts`). */
export const SNAPSHOT_PATH = fileURLToPath(new URL('./pokeapi.json', import.meta.url));

/** One move a species can learn, in one generation, as the dataset stores the reference. */
export interface SnapshotMoveRef {
  /** The move's slug, the key into {@link PokeapiSnapshot.moves}. */
  readonly name: string;
  readonly method: string;
  readonly learned_at: number;
  /**
   * The generation whose games list this learnset entry, 1..9.
   *
   * A species' moves are partitioned by generation, not unioned: Bulbasaur's 48 move Scarlet/Violet
   * learnset and its 23 move Red/Blue one are different lists, and a client that shows "the learnset"
   * has to say which games it means. The same move can appear in several generations (with a
   * different method or level in each), which is why the reference carries the generation rather than
   * the species.
   */
  readonly generation: number;
}

/** One move's definition, shared by every species that learns it. */
export interface SnapshotMove {
  /** The display name PokeAPI publishes (e.g. `Vine Whip`). */
  readonly name: string;
  readonly type: string;
  readonly power: number | null;
  readonly accuracy: number | null;
  readonly pp: number;
}

/** One species, reduced to the fields the app renders. */
export interface SnapshotSpecies {
  readonly id: number;
  /** The API's slug, the factual identifier documents and search use (e.g. `mr-mime`). */
  readonly name: string;
  /** The English display name (e.g. `Mr. Mime`). */
  readonly display_name: string;
  readonly types: readonly string[];
  readonly base_stats: Readonly<Record<string, number>>;
  /** Decimetres, as PokeAPI reports it. */
  readonly height: number;
  /** Hectograms, as PokeAPI reports it. */
  readonly weight: number;
  /** The generation the species was introduced in, 1..9. */
  readonly generation: number;
  /** One normalized English flavour line. */
  readonly flavor_text: string;
  /** The whole evolution family, ordered by dex number, as ids. */
  readonly evo_chain: readonly number[];
  readonly moves: readonly SnapshotMoveRef[];
}

/** The committed extraction: everything `data/generate.ts` needs, with no network in reach. */
export interface PokeapiSnapshot {
  readonly source: string;
  /** When the extraction ran; metadata only, the derivation never reads it. */
  readonly captured: string;
  readonly count: number;
  readonly species: readonly SnapshotSpecies[];
  readonly moves: Readonly<Record<string, SnapshotMove>>;
}

/** The `move_learn_method` values PokeAPI uses, mapped onto the four the dataset keeps. */
function learnMethod(name: string): string {
  switch (name) {
    case 'level-up':
    case 'machine':
    case 'egg':
    case 'tutor':
      return name;
    default:
      return 'special';
  }
}

/** The learn method's rank, from the one table the move list's order and the fixture share. */
const METHOD_RANKS: ReadonlyMap<string, number> = new Map(
  MOVE_METHODS.map((method, rank) => [method, rank]),
);

/** The generation number of a `generation-ix` style name. */
function generationNumber(name: string): number {
  const roman = name.replace('generation-', '');
  const table: Readonly<Record<string, number>> = {
    i: 1,
    ii: 2,
    iii: 3,
    iv: 4,
    v: 5,
    vi: 6,
    vii: 7,
    viii: 8,
    ix: 9,
  };
  const generation = table[roman];
  if (generation === undefined) {
    // A generation the fixture does not know is not a value to guess at: the learnsets are
    // partitioned by it, and a wrong number would silently move a move's games.
    throw new Error(`"${name}" is not a generation this fixture knows (Gen 1..9).`);
  }
  return generation;
}

/** The dex number at the end of a PokeAPI resource URL. */
function idFromUrl(url: string): number {
  const match = /\/(\d+)\/?$/.exec(url);
  return match === null ? Number.NaN : Number(match[1]);
}

/**
 * Parses a JSON body. This is the one boundary where a string becomes a typed value, so it is the one
 * place the shape is asserted; every call site then narrows the fields it actually reads.
 */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- the parameter *is* the parsed value's type: this is the typed JSON boundary
export function parseJson<TValue>(text: string): TValue {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the JSON boundary: callers narrow what they read
  return JSON.parse(text) as TValue;
}

/** Resolves after `ms`. */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** A request that failed in a way a retry can fix. */
class RetryableError extends Error {}

/** Reads the cached body of one URL, or `undefined` when it was never fetched. */
function readCache(url: string): string | undefined {
  const file = join(CACHE_DIR, `${createHash('sha1').update(url).digest('hex')}.json`);
  return existsSync(file) ? readFileSync(file, 'utf8') : undefined;
}

/** Writes one response body to the cache. */
function writeCache(url: string, body: string): void {
  mkdirSync(CACHE_DIR, { recursive: true });
  const file = join(CACHE_DIR, `${createHash('sha1').update(url).digest('hex')}.json`);
  writeFileSync(file, body, 'utf8');
}

/** One HTTP GET, retried on 429/5xx with a growing backoff. */
async function request(url: string, attempts = 4): Promise<string> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop -- a retry with backoff is sequential by design
      const response = await fetch(url, {
        headers: { accept: 'application/json', 'user-agent': 'flamme-pokedex-fixture' },
      });
      if (response.status === 404) {
        // A missing resource is an answer, not a failure: the caller decides what to do with it.
        return '';
      }
      if (response.status === 429 || response.status >= 500) {
        throw new RetryableError(`${response.status} for ${url}`);
      }
      if (!response.ok) {
        throw new Error(`${response.status} for ${url}`);
      }
      // oxlint-disable-next-line eslint/no-await-in-loop -- reading the body of the response just awaited
      return await response.text();
    } catch (error) {
      lastError = error;
      if (error instanceof RetryableError || error instanceof TypeError) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- the backoff is the loop's whole point
        await sleep(250 * 2 ** attempt);
        continue;
      }
      throw error;
    }
  }
  throw new Error(`gave up on ${url}: ${String(lastError)}`);
}

interface FetchJsonOptions {
  /** Ignore the cache and ask the API again. */
  readonly refresh?: boolean;
}

/** GETs one JSON document through the cache. */
async function fetchJson<T>(url: string, options: FetchJsonOptions): Promise<T> {
  const cached = options.refresh === true ? undefined : readCache(url);
  const body = cached ?? (await request(url));
  if (cached === undefined && body !== '') {
    writeCache(url, body);
  }
  return parseJson<T>(body === '' ? 'null' : body);
}

/** Runs `worker` over `items` with at most `limit` requests in flight, reporting progress. */
async function mapPool<TItem, TResult>(
  items: readonly TItem[],
  limit: number,
  worker: (item: TItem, index: number) => Promise<TResult>,
): Promise<TResult[]> {
  const results: TResult[] = Array.from({ length: items.length });
  let next = 0;
  let done = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) {
        return;
      }
      const item = items[index];
      if (item === undefined) {
        continue;
      }
      // oxlint-disable-next-line eslint/no-await-in-loop -- one handed-out index at a time is the pool
      results[index] = await worker(item, index);
      done += 1;
      if (done % 200 === 0) {
        console.log(`  ... ${String(done)}/${String(items.length)}`);
      }
    }
  });
  await Promise.all(runners);
  return results;
}

/** The subset of `/pokemon/{id}` this generator reads. */
interface PokemonResponse {
  readonly id: number;
  readonly name: string;
  readonly height: number;
  readonly weight: number;
  readonly types: readonly { readonly slot: number; readonly type: { readonly name: string } }[];
  readonly stats: readonly {
    readonly base_stat: number;
    readonly stat: { readonly name: string };
  }[];
  readonly moves: readonly {
    readonly move: { readonly name: string };
    readonly version_group_details: readonly {
      readonly level_learned_at: number;
      readonly move_learn_method: { readonly name: string };
      readonly version_group: { readonly name: string };
    }[];
  }[];
  readonly sprites: { readonly front_default: string | null; readonly back_default: string | null };
}

/** The subset of `/pokemon-species/{id}` this generator reads. */
interface SpeciesResponse {
  readonly id: number;
  readonly name: string;
  readonly names: readonly {
    readonly name: string;
    readonly language: { readonly name: string };
  }[];
  readonly flavor_text_entries: readonly {
    readonly flavor_text: string;
    readonly language: { readonly name: string };
  }[];
  readonly generation: { readonly name: string };
  readonly evolution_chain: { readonly url: string } | null;
}

/** The subset of `/evolution-chain/{id}` this generator reads. */
interface EvolutionChainResponse {
  readonly chain: ChainLink;
}

interface ChainLink {
  readonly species: { readonly name: string; readonly url: string };
  readonly evolves_to: readonly ChainLink[];
}

/** The subset of `/version-group/{name}` this generator reads: which generation a game belongs to. */
interface VersionGroupResponse {
  readonly name: string;
  readonly generation: { readonly name: string; readonly url: string };
}

/** The subset of `/move/{name}` this generator reads. */
interface MoveResponse {
  readonly name: string;
  readonly power: number | null;
  readonly accuracy: number | null;
  readonly pp: number;
  readonly type: { readonly name: string };
  readonly names: readonly {
    readonly name: string;
    readonly language: { readonly name: string };
  }[];
}

/** Every flavour line arrives with form feeds and hard wraps; the app renders one clean line. */
function normalizeFlavor(text: string): string {
  const flat = text
    .replace(/[\f\n\r\t\u00ad]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (flat.length <= 240) {
    return flat;
  }
  const cut = flat.slice(0, 240);
  const lastSpace = cut.lastIndexOf(' ');
  return `${cut.slice(0, lastSpace > 0 ? lastSpace : 240)}…`;
}

/** The English display name, or the slug capitalized when the API names no English entry. */
function displayName(species: SpeciesResponse): string {
  const english = species.names.find((entry) => entry.language.name === 'en');
  if (english !== undefined) {
    return english.name;
  }
  return species.name.charAt(0).toUpperCase() + species.name.slice(1);
}

/** One English flavour line, preferring the most recent version's entry. */
function flavorText(species: SpeciesResponse): string {
  const english = species.flavor_text_entries.filter((entry) => entry.language.name === 'en');
  const last = english[english.length - 1];
  return last === undefined ? '' : normalizeFlavor(last.flavor_text);
}

/** Ranks a learn method, so a species' move list is ordered the way a player meets it. */
function methodRank(method: string): number {
  const rank = METHOD_RANKS.get(method);
  return rank ?? MOVE_METHODS.length;
}

/**
 * The learnset of one species in one generation: level-up moves by level first, then the rest,
 * deduplicated.
 *
 * The **whole** learnset of that generation, with no cap. There was one (`MAX_MOVES = 8`) because the
 * app's move browser fetched one move per press and every press was a round trip; the species screen
 * now reads the list once and pages it in memory, so a cap would only hide moves the reader can reach
 * for free.
 *
 * `generationOf` is what partitions the learnset: every `version_group_details` entry names the
 * version group it belongs to (Red/Blue, Scarlet/Violet, the DLCs, ...), and the version group's
 * generation is the bucket it lands in. Within one generation the best entry for a move wins (lowest
 * method rank, then lowest level), exactly as the whole-dex union used to. The largest per-generation
 * learnset in the dex is Mew's 246 in Gen 8.
 */
function selectMoves(
  pokemon: PokemonResponse,
  generationOf: ReadonlyMap<string, number>,
): SnapshotMoveRef[] {
  const best = new Map<string, SnapshotMoveRef>();
  for (const entry of pokemon.moves) {
    for (const detail of entry.version_group_details) {
      const versionGroup = detail.version_group.name;
      const generation = generationOf.get(versionGroup);
      if (generation === undefined) {
        throw new Error(`No generation known for version group "${versionGroup}".`);
      }
      const method = learnMethod(detail.move_learn_method.name);
      const level = method === 'level-up' ? detail.level_learned_at : 0;
      const current = best.get(`${String(generation)}:${entry.move.name}`);
      const better =
        current === undefined ||
        methodRank(method) < methodRank(current.method) ||
        (method === current.method && level < current.learned_at);
      if (better) {
        best.set(`${String(generation)}:${entry.move.name}`, {
          name: entry.move.name,
          method,
          learned_at: level,
          generation,
        });
      }
    }
  }

  return [...best.values()].toSorted((left, right) => {
    const generation = left.generation - right.generation;
    if (generation !== 0) {
      return generation;
    }
    const rank = methodRank(left.method) - methodRank(right.method);
    if (rank !== 0) {
      return rank;
    }
    const level = left.learned_at - right.learned_at;
    return level !== 0 ? level : left.name.localeCompare(right.name);
  });
}

/** Flattens an evolution tree depth-first into the family's ids, in dex order. */
function flattenChain(link: ChainLink, into: number[] = []): number[] {
  into.push(idFromUrl(link.species.url));
  for (const child of link.evolves_to ?? []) {
    flattenChain(child, into);
  }
  return into;
}

/** Options for {@link fetchSnapshot}. */
export interface FetchSnapshotOptions {
  /** Ask the API again instead of replaying `data/.cache/`. */
  readonly refresh?: boolean;
  /** Concurrent requests. PokeAPI is a free service; 12 keeps the run quick and polite. */
  readonly concurrency?: number;
}

/**
 * Walks the whole National Dex and returns the extraction `data/generate.ts` derives from.
 *
 * Four passes: `/pokemon/{id}` and `/pokemon-species/{id}` for every id, then one
 * `/evolution-chain/{id}` per distinct chain, then one `/version-group/{name}` per version group any
 * learnset entry names (the game a learnset belongs to, and therefore its generation), then one
 * `/move/{name}` per distinct move any species learns. Every response goes through the on-disk cache,
 * so an interrupted run resumes for free.
 */
export async function fetchSnapshot(options: FetchSnapshotOptions = {}): Promise<PokeapiSnapshot> {
  const concurrency = options.concurrency ?? 12;
  const ids = Array.from({ length: NATIONAL_DEX_SIZE }, (_unused, index) => index + 1);

  console.log(`Fetching ${String(ids.length)} pokemon + species records ...`);
  const pairs = await mapPool(ids, concurrency, async (id) => {
    const [pokemon, species] = await Promise.all([
      fetchJson<PokemonResponse>(`${POKEAPI_SOURCE}/pokemon/${String(id)}`, options),
      fetchJson<SpeciesResponse>(`${POKEAPI_SOURCE}/pokemon-species/${String(id)}`, options),
    ]);
    return { pokemon, species };
  });

  const chainUrls = [
    ...new Set(
      pairs.flatMap((pair) =>
        pair.species.evolution_chain === null ? [] : [pair.species.evolution_chain.url],
      ),
    ),
  ].toSorted();
  console.log(`Fetching ${String(chainUrls.length)} evolution chains ...`);
  const chains = await mapPool(chainUrls, concurrency, (url) =>
    fetchJson<EvolutionChainResponse>(url, options),
  );
  const families = new Map<string, number[]>();
  chainUrls.forEach((url, index) => {
    const chain = chains[index];
    if (chain !== null && chain !== undefined) {
      families.set(
        url,
        flattenChain(chain.chain).filter((id) => Number.isInteger(id) && id <= NATIONAL_DEX_SIZE),
      );
    }
  });

  // Every version group a learnset entry names, so a move's games can be read as a generation. The
  // learnset is partitioned by generation, and this is the only place that mapping comes from: it is
  // PokeAPI's own (`/version-group/{name}`), never a table this generator keeps in step by hand.
  const versionGroups: string[] = [
    ...new Set(
      pairs.flatMap((pair): string[] =>
        pair.pokemon.moves.flatMap((entry) =>
          entry.version_group_details.map((detail) => detail.version_group.name),
        ),
      ),
    ),
  ].toSorted();
  console.log(`Fetching ${String(versionGroups.length)} version groups ...`);
  const versionGroupRecords = await mapPool(versionGroups, concurrency, (name) =>
    fetchJson<VersionGroupResponse>(`${POKEAPI_SOURCE}/version-group/${name}`, options),
  );
  const generationOf = new Map<string, number>();
  versionGroups.forEach((name, index) => {
    const record = versionGroupRecords[index];
    if (record !== null && record !== undefined) {
      generationOf.set(name, generationNumber(record.generation.name));
    }
  });

  const species: SnapshotSpecies[] = pairs.map((pair) => {
    const stats: Record<string, number> = {};
    for (const key of BASE_STAT_KEYS) {
      stats[key] = pair.pokemon.stats.find((entry) => entry.stat.name === key)?.base_stat ?? 0;
    }
    const chainUrl = pair.species.evolution_chain?.url;
    const family = chainUrl === undefined ? [] : (families.get(chainUrl) ?? []);
    return {
      id: pair.pokemon.id,
      // The **species** slug, not the default form's: PokeAPI names form 386 `deoxys-normal` and
      // species 386 `deoxys`, and the dex is a species list.
      name: pair.species.name,
      display_name: displayName(pair.species),
      types: [...pair.pokemon.types]
        .toSorted((left, right) => left.slot - right.slot)
        .map((entry) => entry.type.name),
      base_stats: stats,
      height: pair.pokemon.height,
      weight: pair.pokemon.weight,
      generation: generationNumber(pair.species.generation.name),
      flavor_text: flavorText(pair.species),
      evo_chain: family.includes(pair.pokemon.id) ? family : [...family, pair.pokemon.id].toSorted((a, b) => a - b),
      moves: selectMoves(pair.pokemon, generationOf),
    };
  });

  const moveNames: string[] = [
    ...new Set(species.flatMap((record) => record.moves.map((move) => move.name))),
  ].toSorted();
  console.log(`Fetching ${String(moveNames.length)} move definitions ...`);
  const moveRecords = await mapPool(moveNames, concurrency, (name) =>
    fetchJson<MoveResponse>(`${POKEAPI_SOURCE}/move/${name}`, options),
  );
  const moves: Record<string, SnapshotMove> = {};
  moveNames.forEach((name, index) => {
    const record = moveRecords[index];
    if (record === null || record === undefined) {
      return;
    }
    const english = record.names.find((entry) => entry.language.name === 'en');
    moves[name] = {
      name: english?.name ?? name.charAt(0).toUpperCase() + name.slice(1),
      type: record.type.name,
      power: record.power,
      accuracy: record.accuracy,
      pp: record.pp,
    };
  });

  return {
    source: POKEAPI_SOURCE,
    captured: new Date().toISOString(),
    count: species.length,
    species,
    moves,
  };
}

/**
 * Reads the committed fixture, decoding it (`data/compact.ts`). Pure I/O, no network: this is the
 * offline path the default `generate` run and the fixture API both take.
 */
export function loadSnapshot(path: string = SNAPSHOT_PATH): PokeapiSnapshot {
  return decodeSnapshot(parseJson<unknown>(readFileSync(path, 'utf8')));
}

/** Writes the fixture compactly, with the trailing newline every text file in the tree has. */
export function writeSnapshot(snapshot: PokeapiSnapshot, path: string = SNAPSHOT_PATH): void {
  writeFileSync(path, `${JSON.stringify(encodeSnapshot(snapshot))}\n`, 'utf8');
}

