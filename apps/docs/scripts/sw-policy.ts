/**
 * The service worker's policy: which URL gets which strategy, and how its caches are named.
 *
 * The worker is a string (`scripts/service-worker.ts`) rendered into `dist/sw.js`, so nothing in it
 * can be imported by a test. This module is the shared half instead: the pattern that decides whether
 * a URL is content-hashed, and the constants that name the caches. The worker template interpolates
 * them (`renderServiceWorker`), so the emitted script and the checks that guard it read the same
 * source; a change to the pattern changes both at once and can never drift.
 *
 * The rule the pattern encodes, and the reason the two strategies are safe:
 *
 *   - a **content-hashed** URL names its own bytes (`/assets/index-Bd3xY9z1.js`). Whatever cache the
 *     answer comes from, the bytes under that name are the bytes the requesting document asked for,
 *     so serving a copy is always right and a page can never be handed another build's code;
 *   - anything else (HTML, the search index, `favicon.svg`, any JSON) can change under its own URL,
 *     so a cached copy may be a previous build's. Those requests are revalidated against the network
 *     and the copy is only the fallback for an offline reader.
 *
 * `test/service-worker.test.ts` checks the second rule against the URLs `precacheUrls` produces, so a
 * non-hashed file can never be added to the cache-first branch without failing it.
 */

/**
 * A content-hashed build file, as `vite build` names them: `/assets/<name>-<hash>.<ext>`, the hash
 * being eight base64url characters.
 *
 * Anchored and exact on purpose. `[^/]+-[A-Za-z0-9_-]{8}\.` does not match a hand-named file such as
 * `/assets/logo-long-name.svg` (the eight characters before the dot have to be the whole segment),
 * and `/assets/**` is the only place vite writes a hash into a name. A file that does not match is
 * treated as changeable, which is the safe direction to be wrong in.
 */
export const HASHED_ASSET_PATTERN_SOURCE = '^\\/assets\\/[^/]+-[A-Za-z0-9_-]{8}\\.[A-Za-z0-9]+$';

const HASHED_ASSET = new RegExp(HASHED_ASSET_PATTERN_SOURCE);

/** What the worker does with one request. */
export type SwStrategy = 'cache-first' | 'network-first';

/** `true` for a URL whose file name carries its content hash. Takes a pathname, not a full URL. */
export function isContentHashed(pathname: string): boolean {
  return HASHED_ASSET.test(pathname);
}

/**
 * The strategy for a URL: cache-first only for a content-hashed file, network-first for everything
 * else. `test/service-worker.test.ts` holds every URL the build produces to this function.
 */
export function strategyFor(pathname: string): SwStrategy {
  return isContentHashed(pathname) ? 'cache-first' : 'network-first';
}

/** Every cache the app's worker owns starts with this. */
export const GENERATION_PREFIX = 'flamme-docs-';

/**
 * The record of which generations exist, newest first. It is a cache of one JSON entry rather than a
 * cache name of its own so that the worker needs no storage API beyond the one it already uses, and
 * it is never deleted: the purge reads it to know what to keep, so losing it would lose the grace.
 */
export const META_CACHE_NAME = `${GENERATION_PREFIX}meta`;
/** The entry inside {@link META_CACHE_NAME} holding the generation names, newest first. */
export const GENERATIONS_KEY = '/generations';

/**
 * How many generations a purge keeps: the current one and the one before it.
 *
 * The second is the grace. A page that is still running the previous build keeps asking for that
 * build's chunks, and the deploy that renamed them is exactly why they are no longer on the server;
 * the previous cache is what answers those requests until the page reloads itself onto the new build.
 * Deleting it on activation is what turns "the reader has not reloaded yet" into a broken page.
 * Keeping more would be hoarding: two deploys later the oldest is gone, which is the bound.
 */
export const GENERATION_CACHE_LIMIT = 2;
