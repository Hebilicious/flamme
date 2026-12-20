/**
 * The precache: which files the service worker owns, and the version its cache is named after.
 *
 * `scripts/prerender.ts` writes the two files from this module at the end of a build; the update check
 * (`scripts/update-check.ts`) reads it to rebuild a served tree the way a build would, so the version
 * it hashes is the same function the build hashes with.
 *
 * The version is a hash of every precached file's path and bytes, which is what makes mixing versions
 * impossible: a changed byte is a new cache name, and the new worker fills that cache before it
 * activates. Two builds can never share a cache, so a page can never be assembled from one build's
 * HTML and another build's chunks. The activation keeps the generation it replaced for one update
 * (`scripts/sw-policy.ts`, `GENERATION_CACHE_LIMIT`), so a page that has not reloaded yet can still
 * fetch the chunks its own markup names.
 */

import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { extname, join, relative, resolve, sep } from 'node:path';

import { BUILD_PLACEHOLDER } from '../src/sw-protocol.ts';
import { renderServiceWorker } from './service-worker.ts';

/** The manifest the worker fetches on install. */
export const MANIFEST_FILE = 'precache-manifest.json';
/** The worker itself; never precached, because it is what does the precaching. */
export const SERVICE_WORKER_FILE = 'sw.js';
/**
 * The version is a hash of every precached file, and every HTML file carries the version (the
 * `flamme-build` meta tag, whose placeholder is `BUILD_PLACEHOLDER` in `src/sw-protocol.ts`), so the
 * hash cannot be taken over the bytes as written: it would depend on itself. The build tag is
 * normalised back to its placeholder before hashing instead, which keeps the version a function of
 * everything else in the tree and makes the calculation idempotent: hashing a finished tree gives the
 * version it names.
 */
/** The tag that carries it. One per document, and `replace` is enough for a non-global pattern. */
const BUILD_TAG = /<meta name="flamme-build" content="[^"]*" \/>/;
/** What the build tag is replaced with while the version is computed. */
const BUILD_TAG_NORMALISED = `<meta name="flamme-build" content="${BUILD_PLACEHOLDER}" />`;

/** Every file under `dir`, as POSIX paths relative to it, sorted. */
export async function listFiles(dir: string, base: string = dir): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const found = await Promise.all(
    entries.map(async (entry): Promise<string[]> => {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        return listFiles(full, base);
      }
      return entry.isFile() ? [relative(base, full).split(sep).join('/')] : [];
    }),
  );
  return found.flat().toSorted((left, right) => left.localeCompare(right));
}

/** Optional progressive GPU textures loaded only when hardware GPU and motion are active. */
const PROGRESSIVE_GPU_ASSETS = new Set(['hero/data.webp', 'hero/clean.avif', 'hero/clean.webp']);

/**
 * The URLs to precache: every file the build produced, minus the service worker, its manifest,
 * Cloudflare's `_headers` control file, the LLM crawler index (`llms.txt`), source maps, and
 * optional progressive GPU hero textures (so `prefers-reduced-motion: reduce` and non-GPU clients
 * never download GPU textures on install).
 * `x/index.html` is reachable as both `/x` and `/x/`, so both spellings are cached.
 */
export function precacheUrls(files: readonly string[]): string[] {
  const urls = new Set<string>();
  for (const file of files) {
    if (
      file === SERVICE_WORKER_FILE ||
      file === MANIFEST_FILE ||
      file === '_headers' ||
      file === 'llms.txt' ||
      file.startsWith('errors/FLM') ||
      file.endsWith('.map') ||
      PROGRESSIVE_GPU_ASSETS.has(file)
    ) {
      continue;
    }
    if (file === 'index.html') {
      urls.add('/');
      urls.add('/index.html');
      continue;
    }
    if (file.endsWith('/index.html')) {
      const dir = file.slice(0, -'index.html'.length).replace(/\/$/, '');
      urls.add(`/${dir}`);
      urls.add(`/${dir}/`);
      continue;
    }
    urls.add(`/${file}`);
  }
  return [...urls].toSorted((left, right) => left.localeCompare(right));
}

/** The file a cached URL is served from: a directory route is its `index.html`, anything else itself. */
export function fileFor(url: string): string {
  const path = url.replace(/^\//, '').replace(/\/$/, '');
  if (path === '') return 'index.html';
  return extname(path) === '' ? `${path}/index.html` : path;
}

/** The cache version: a hash of every precached file's path and bytes, build tag normalised. */
export async function versionOf(dist: string, urls: readonly string[]): Promise<string> {
  const hash = createHash('sha256');
  const parts = await Promise.all(
    urls.map(async (url) => [url, await readFile(resolve(dist, fileFor(url)))] as const),
  );
  for (const [url, bytes] of parts) {
    hash.update(url);
    const html = fileFor(url).endsWith('.html');
    hash.update(html ? normaliseBuildTag(bytes.toString('utf8')) : bytes);
  }
  return hash.digest('hex').slice(0, 16);
}

/** The bytes of an HTML file with its build tag reduced to a constant, whatever it currently says. */
function normaliseBuildTag(html: string): string {
  return html.replace(BUILD_TAG, BUILD_TAG_NORMALISED);
}

/** Writes the version into every HTML file's build tag. Returns how many files it changed. */
export async function stampBuild(dist: string, version: string): Promise<number> {
  const files = (await listFiles(dist)).filter((file) => file.endsWith('.html'));
  const stamped = await Promise.all(
    files.map(async (file): Promise<boolean> => {
      const path = resolve(dist, file);
      const html = await readFile(path, 'utf8');
      const next = html.replace(BUILD_TAG, `<meta name="flamme-build" content="${version}" />`);
      if (next === html) return false;
      await writeFile(path, next, 'utf8');
      return true;
    }),
  );
  return stamped.filter(Boolean).length;
}

/** What a build's precache consists of. */
export interface PrecachePlan {
  /** Every URL the worker precaches. */
  readonly urls: readonly string[];
  /** The version the cache is named after. */
  readonly version: string;
}

/** Scans a built tree and computes the version its service worker must be written with. */
export async function planPrecache(dist: string): Promise<PrecachePlan> {
  const urls = precacheUrls(await listFiles(dist));
  return { urls, version: await versionOf(dist, urls) };
}

/**
 * Writes `precache-manifest.json` and `sw.js` from a plan. The two files are the last thing a build
 * writes, and `sw.js` carries the version, so a rebuild that changes any precached byte changes the
 * worker's own bytes: that difference is what the browser's update check sees.
 */
export async function writePrecache(dist: string, plan: PrecachePlan): Promise<void> {
  await writeFile(
    resolve(dist, MANIFEST_FILE),
    `${JSON.stringify({ version: plan.version, files: plan.urls }, null, 2)}\n`,
    'utf8',
  );
  await writeFile(
    resolve(dist, SERVICE_WORKER_FILE),
    renderServiceWorker({ version: plan.version }),
    'utf8',
  );
}

/**
 * The version a built tree's manifest names, or `null` when the tree has no manifest.
 *
 * The two browser checks read it: `scripts/offline-check.ts` compares the build a page reports with
 * the build on disk, and `scripts/update-check.ts` reads it before and after each rebuild.
 */
export async function manifestVersion(dist: string): Promise<string | null> {
  let raw: string;
  try {
    raw = await readFile(resolve(dist, MANIFEST_FILE), 'utf8');
  } catch {
    return null;
  }
  const parsed: unknown = JSON.parse(raw);
  const version =
    typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'version') : undefined;
  return typeof version === 'string' ? version : null;
}
