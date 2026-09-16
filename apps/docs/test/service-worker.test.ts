/**
 * The service worker's behaviour, driven through the generated script.
 *
 * These tests are what make the offline story checkable without a browser: they run the exact string
 * `dist/sw.js` is made of (`renderServiceWorker`), against the stub environment in
 * `test/service-worker-harness.ts`, and assert what the mechanism promises:
 *
 *   - the manifest's files are precached before anything else happens, and an incomplete precache
 *     never takes over;
 *   - a **content-hashed** asset is answered from the cache without asking the network, because its
 *     name is its content and no build can change the bytes under it;
 *   - every **non-hashed** URL (a document, the search index, the favicon, any JSON) is revalidated
 *     against the network, and the cached copy is only the answer when the network has none;
 *   - an activation keeps the generation it replaced (the grace a page that has not reloaded yet
 *     needs for its own chunks) and deletes every older one, so two updates leave two caches;
 *   - nothing a page asks for at runtime is written into the cache, so the cache can only ever hold
 *     files the build produced;
 *   - the version handshake and the takeover messages still work, and a request the worker does not
 *     own is left alone.
 *
 * The browser-level claim - a plain reload with the network off, and a rebuilt app reaching an open
 * page - is `scripts/offline-check.ts` and `scripts/update-check.ts`; these tests are the same claims
 * at the logic level, and they are what a CI run can check on every commit.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { appDir } from '../scripts/build-content.ts';
import { precacheUrls } from '../scripts/precache.ts';
import {
  ACTIVATED,
  ASK_VERSION,
  renderServiceWorker,
  SKIP_WAITING,
} from '../scripts/service-worker.ts';
import {
  GENERATION_CACHE_LIMIT,
  GENERATION_PREFIX,
  HASHED_ASSET_PATTERN_SOURCE,
  isContentHashed,
  META_CACHE_NAME,
  strategyFor,
} from '../scripts/sw-policy.ts';
import {
  asset,
  FakeCache,
  FakeResponse,
  navigation,
  newState,
  WorkerHarness,
  type WorkerState,
} from './service-worker-harness.js';

/** The URLs a built tree's manifest names, read without asserting the file's shape. */
function manifestFiles(text: string): string[] {
  const parsed: unknown = JSON.parse(text);
  const files: unknown =
    typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'files') : undefined;
  return Array.isArray(files) ? files.filter((file): file is string => typeof file === 'string') : [];
}

/** Three builds, and the chunks only one of them has. */
const V1 = '1111111111111111';
const V2 = '2222222222222222';
const V3 = '3333333333333333';
const SHEET_1 = '/assets/style-Bdo8ZKHe.css';
const ENTRY_1 = '/assets/index-Bd3xY9z1.js';
const ENTRY_2 = '/assets/index-Ce4yZ0a2.js';
const THEMES_V1 = ['/', '/index.html', '/proofs', '/proofs/', '/search-index.json', '/favicon.svg'];

/** What one build serves: its files, and a body that names the build that wrote it. */
function tree(version: string, files: readonly string[]): Map<string, FakeResponse> {
  const network = new Map<string, FakeResponse>();
  network.set('/precache-manifest.json', new FakeResponse(JSON.stringify({ version, files })));
  for (const file of files) {
    network.set(file, new FakeResponse(`${version} ${file}`));
  }
  return network;
}

/**
 * Publishes one build: a worker for `version`, installed and activated over `files`, sharing `state`
 * with every other build a test publishes. What it leaves in `state.caches` is the observation.
 */
async function publish(
  state: WorkerState,
  version: string,
  files: readonly string[],
): Promise<WorkerHarness> {
  const harness = new WorkerHarness(tree(version, files), state);
  harness.run(renderServiceWorker({ version }));
  await harness.dispatch('install', {});
  await harness.dispatch('activate', {});
  return harness;
}

/** The files one build of the app has, as its manifest names them. */
function buildFiles(version: string, chunk: string): string[] {
  return [...THEMES_V1, chunk, version === V1 ? SHEET_1 : '/assets/style-Cf5zA1b3.css'];
}

describe('the generated service worker', () => {
  describe('the source-level guards', () => {
    it('names its cache after the build version', () => {
      // A changed byte is a new cache name, which is what keeps two builds out of one cache.
      const script = renderServiceWorker({ version: 'abc123' });
      expect(script).toContain('const VERSION = "abc123"');
      expect(script).toContain(`const CACHE = ${JSON.stringify(GENERATION_PREFIX)} + VERSION;`);
      expect(renderServiceWorker({ version: 'one' })).not.toBe(
        renderServiceWorker({ version: 'two' }),
      );
    });

    it('carries no third-party or cross-origin URL', () => {
      expect(renderServiceWorker({ version: 'abc123' })).not.toMatch(/https?:\/\/(?!localhost)/);
    });

    it('carries the shared hashed-asset pattern, and gates the cache-first branch on it', () => {
      // The pattern is `scripts/sw-policy.ts`'s, so the guard below and the worker cannot disagree.
      const script = renderServiceWorker({ version: 'abc123' });
      expect(script).toContain(`const HASHED = new RegExp(${JSON.stringify(HASHED_ASSET_PATTERN_SOURCE)});`);
      expect(script).toContain("if (request.mode !== 'navigate' && isHashed(url.pathname))");
    });

    it('revalidates every non-navigated URL it did not classify as hashed', () => {
      // The one place a request is re-issued: `no-cache` is the revalidation a non-hashed URL needs.
      // The only bare `fetch(request)` in the script is the hashed branch's network fallback.
      const script = renderServiceWorker({ version: 'abc123' });
      expect(script).toContain("await fetch(request, { cache: 'no-cache' })");
      expect(script.match(/return fetch\(request\);/g)).toHaveLength(1);
      expect(script.match(/cache\.match\(request, \{ ignoreSearch: true \}\)/g)).toHaveLength(1);
    });

    it('takes over only after a complete precache, and claims its pages', () => {
      // `addAll` rejects on the first file it cannot fetch, so a rejected install never reaches
      // `skipWaiting`; there is no waiting room for a completed one, and the open pages are claimed.
      const script = renderServiceWorker({ version: 'abc123' });
      expect(script).toMatch(/await precache\(\);[\s\S]*await self\.skipWaiting\(\)/);
      expect(script).toContain('await self.clients.claim()');
      expect(script).toContain('page.postMessage({ type: ACTIVATED, version: VERSION })');
    });

    it('records the generations in a cache the purge never deletes, and keeps two of them', () => {
      const script = renderServiceWorker({ version: 'abc123' });
      expect(script).toContain(`const KEEP = ${String(GENERATION_CACHE_LIMIT)};`);
      expect(script).toContain(`const META = ${JSON.stringify(META_CACHE_NAME)};`);
      expect(script).toContain('name !== META');
      expect(script).toContain('slice(0, KEEP)');
    });

    it('makes every non-hashed URL the build produces network-first', () => {
      // The oracle is `precacheUrls`, the function that writes the manifest: whatever it emits is
      // what the worker is asked for, and a URL whose name does not carry its content hash can change
      // under that name. The list is the shapes the build produces for every asset class.
      const produced = [
        'index.html',
        'proofs/index.html',
        'search-index.json',
        'favicon.svg',
        'assets/index-Bd3xY9z1.js',
        'assets/style-Bdo8ZKHe.css',
        'assets/inter-latin-9f2c1a3b.woff2',
        'sw.js',
        'precache-manifest.json',
        'assets/index-Bd3xY9z1.js.map',
      ];
      // And the real build's own list, when one is on disk: the same assertion over the actual tree.
      const manifest = resolve(appDir, 'dist/precache-manifest.json');
      const built: string[] = existsSync(manifest) ? manifestFiles(readFileSync(manifest, 'utf8')) : [];
      const urls = [...precacheUrls(produced), ...built];
      const wrong = urls.filter((url) => (strategyFor(url) === 'cache-first') !== isContentHashed(url));
      expect(wrong).toEqual([]);
      // The non-hashed classes are all here, so the assertion above is not vacuous.
      const plainly = ['/', '/proofs', '/search-index.json', '/favicon.svg', '/index.html'];
      const hashed = ['/assets/index-Bd3xY9z1.js', '/assets/style-Bdo8ZKHe.css'];
      expect(plainly.filter((url) => strategyFor(url) !== 'network-first')).toEqual([]);
      expect(hashed.filter((url) => strategyFor(url) !== 'cache-first')).toEqual([]);
    });
  });

  describe('install and activate', () => {
    it('precaches every file the manifest names, on install', async () => {
      const state = newState();
      const harness = await publish(state, V1, buildFiles(V1, ENTRY_1));
      const cache = harness.cache(`${GENERATION_PREFIX}${V1}`);
      expect([...cache.entries.keys()].toSorted()).toEqual(
        [...buildFiles(V1, ENTRY_1)].toSorted(),
      );
      expect(harness.fetched).toContain('/precache-manifest.json');
    });

    it('precaches before it takes over, so an incomplete build never activates', async () => {
      // `addAll` rejects on the first file it cannot fetch; the install fails, so `skipWaiting` is
      // never reached and the previous version keeps serving.
      const network = tree(V1, buildFiles(V1, ENTRY_1));
      network.delete(ENTRY_1);
      const harness = new WorkerHarness(network);
      harness.run(renderServiceWorker({ version: V1 }));
      await expect(harness.dispatch('install', {})).rejects.toThrow(`could not fetch ${ENTRY_1}`);
      expect(harness.skipped).toEqual([]);
    });

    it('takes over as soon as it has installed, and claims and announces on activation', async () => {
      const state = newState();
      const harness = await publish(state, V1, buildFiles(V1, ENTRY_1));
      expect(harness.skipped).toEqual([true]);
      expect(harness.claimed).toEqual([true]);
      expect(harness.posted).toEqual([{ type: ACTIVATED, version: V1 }]);
    });
  });

  describe('the fetch strategies', () => {
    it('answers a navigation from the cache with the network off', async () => {
      const harness = await publish(newState(), V1, buildFiles(V1, ENTRY_1));
      harness.online = false;
      const response = await harness.fetchEvent(navigation('/proofs'));
      expect(response.body).toBe(`${V1} /proofs`);
    });

    it('answers the slash-less spelling of a directory route', async () => {
      const harness = await publish(newState(), V1, buildFiles(V1, ENTRY_1));
      harness.online = false;
      expect((await harness.fetchEvent(navigation('/proofs/'))).body).toBe(`${V1} /proofs/`);
      expect((await harness.fetchEvent(navigation('/'))).body).toBe(`${V1} /`);
    });

    it('falls back to the shell for a route the build never wrote', async () => {
      const harness = await publish(newState(), V1, buildFiles(V1, ENTRY_1));
      harness.online = false;
      const response = await harness.fetchEvent(navigation('/no-such-route'));
      expect(response.body).toBe(`${V1} /index.html`);
    });

    it('serves a content-hashed asset from the cache without asking the network', async () => {
      const harness = await publish(newState(), V1, buildFiles(V1, ENTRY_1));
      harness.fetched.length = 0;
      const response = await harness.fetchEvent(asset(ENTRY_1));
      expect(response.body).toBe(`${V1} ${ENTRY_1}`);
      expect(harness.fetched).toEqual([]);
      expect((await harness.fetchEvent(asset(SHEET_1))).body).toBe(`${V1} ${SHEET_1}`);
      expect(harness.fetched).toEqual([]);
    });

    it('revalidates a document instead of serving the cached copy', async () => {
      // A poisoned cache entry of the current generation is the failure this rules out: HTML can
      // change under its own URL, so a cached document is never the answer while the network is up.
      const harness = await publish(newState(), V1, buildFiles(V1, ENTRY_1));
      harness.cache(`${GENERATION_PREFIX}${V1}`).entries.set(
        '/proofs',
        new FakeResponse('POISONED DOCUMENT'),
      );
      const response = await harness.fetchEvent(navigation('/proofs'));
      expect(response.body).toBe(`${V1} /proofs`);
    });

    it('revalidates a non-hashed asset instead of serving the cached copy', async () => {
      const harness = await publish(newState(), V1, buildFiles(V1, ENTRY_1));
      harness.cache(`${GENERATION_PREFIX}${V1}`).entries.set(
        '/search-index.json',
        new FakeResponse('POISONED INDEX'),
      );
      harness.cache(`${GENERATION_PREFIX}${V1}`).entries.set(
        '/favicon.svg',
        new FakeResponse('POISONED ICON'),
      );
      expect((await harness.fetchEvent(asset('/search-index.json'))).body).toBe(
        `${V1} /search-index.json`,
      );
      expect((await harness.fetchEvent(asset('/favicon.svg'))).body).toBe(`${V1} /favicon.svg`);
    });

    it('falls back to the cached copy of a non-hashed asset with the network off', async () => {
      const harness = await publish(newState(), V1, buildFiles(V1, ENTRY_1));
      harness.online = false;
      expect((await harness.fetchEvent(asset('/search-index.json'))).body).toBe(
        `${V1} /search-index.json`,
      );
      expect((await harness.fetchEvent(asset('/favicon.svg'))).body).toBe(`${V1} /favicon.svg`);
    });

    it('never writes a runtime request into the cache', async () => {
      // The precache is complete by construction, so a miss is a URL the build did not produce. A
      // cache that fills itself would hold responses no build vouches for, and the next request for
      // the same URL would be answered from it.
      const harness = await publish(newState(), V1, buildFiles(V1, ENTRY_1));
      harness.network.set('/assets/late-abcdefgh.js', new FakeResponse('late chunk'));
      harness.network.set('/graphql', new FakeResponse('{"data":null}'));
      expect((await harness.fetchEvent(asset('/assets/late-abcdefgh.js'))).body).toBe('late chunk');
      expect((await harness.fetchEvent(asset('/graphql?query=x'))).body).toBe('{"data":null}');
      const cache = harness.cache(`${GENERATION_PREFIX}${V1}`);
      expect([...cache.entries.keys()]).not.toContain('/assets/late-abcdefgh.js');
      expect([...cache.entries.keys()]).not.toContain('/graphql');
    });

    it('does not answer a hashed asset the build never produced', async () => {
      const harness = await publish(newState(), V1, buildFiles(V1, ENTRY_1));
      harness.online = false;
      await expect(harness.fetchEvent(asset('/assets/missing-abcdefgh.js'))).rejects.toThrow(
        'offline',
      );
    });

    it('ignores a mutation and a cross-origin request', async () => {
      const harness = await publish(newState(), V1, buildFiles(V1, ENTRY_1));
      await expect(
        harness.fetchEvent({ method: 'POST', url: 'http://localhost/graphql', mode: 'cors' }),
      ).rejects.toThrow('did not answer');
      await expect(
        harness.fetchEvent({ method: 'GET', url: 'https://example.com/x.js', mode: 'cors' }),
      ).rejects.toThrow('did not answer');
    });
  });

  describe('the grace and the purge', () => {
    it('keeps the generation it replaced, and serves the old chunk from it', async () => {
      // The page that has not reloaded yet still has the previous build's markup, which names the
      // previous build's chunks. The deploy renamed them, so the previous cache is the only answer.
      const state = newState();
      await publish(state, V1, buildFiles(V1, ENTRY_1));
      const v2 = await publish(state, V2, buildFiles(V2, ENTRY_2));
      expect(v2.cacheNames()).toEqual(
        [`${GENERATION_PREFIX}${V1}`, `${GENERATION_PREFIX}${V2}`, META_CACHE_NAME].toSorted(),
      );
      v2.online = false;
      expect((await v2.fetchEvent(asset(ENTRY_1))).body).toBe(`${V1} ${ENTRY_1}`);
      expect((await v2.fetchEvent(asset(SHEET_1))).body).toBe(`${V1} ${SHEET_1}`);
      expect((await v2.fetchEvent(asset(ENTRY_2))).body).toBe(`${V2} ${ENTRY_2}`);
    });

    it('prefers the current generation when both hold the URL', async () => {
      const state = newState();
      await publish(state, V1, buildFiles(V1, ENTRY_1));
      const v2 = await publish(state, V2, buildFiles(V2, ENTRY_2));
      v2.cache(`${GENERATION_PREFIX}${V1}`).entries.set(ENTRY_2, new FakeResponse('older copy'));
      expect((await v2.fetchEvent(asset(ENTRY_2))).body).toBe(`${V2} ${ENTRY_2}`);
    });

    it('deletes the oldest generation after two updates, and its chunks with it', async () => {
      // The bound: one grace generation, never a pile of them. After two updates the first build is
      // gone from the device, so an even older page cannot hold the app open forever.
      const state = newState();
      await publish(state, V1, buildFiles(V1, ENTRY_1));
      await publish(state, V2, buildFiles(V2, ENTRY_2));
      const v3 = await publish(state, V3, buildFiles(V3, '/assets/index-Df6aB2c4.js'));
      expect(v3.cacheNames()).toEqual(
        [`${GENERATION_PREFIX}${V2}`, `${GENERATION_PREFIX}${V3}`, META_CACHE_NAME].toSorted(),
      );
      v3.online = false;
      await expect(v3.fetchEvent(asset(ENTRY_1))).rejects.toThrow('offline');
      expect((await v3.fetchEvent(asset(ENTRY_2))).body).toBe(`${V2} ${ENTRY_2}`);
    });

    it('leaves a cache that is not one of its generations alone', async () => {
      const state = newState();
      state.caches.set('another-app', new FakeCache(new Map<string, FakeResponse>()));
      await publish(state, V1, buildFiles(V1, ENTRY_1));
      await publish(state, V2, buildFiles(V2, ENTRY_2));
      expect(state.caches.has('another-app')).toBe(true);
    });

    it('keeps the current generation when the record of the previous one is gone', async () => {
      // The record is a cache entry, not a fact about the world: losing it costs the grace and never
      // the build being served, and the next activation records a fresh list.
      const state = newState();
      await publish(state, V1, buildFiles(V1, ENTRY_1));
      state.caches.get(META_CACHE_NAME)?.entries.clear();
      const v2 = await publish(state, V2, buildFiles(V2, ENTRY_2));
      expect(v2.cacheNames()).toEqual(
        [`${GENERATION_PREFIX}${V2}`, META_CACHE_NAME].toSorted(),
      );
      expect((await v2.fetchEvent(asset(ENTRY_2))).body).toBe(`${V2} ${ENTRY_2}`);
    });
  });

  describe('the page protocol', () => {
    it('answers a page that asks which build it is', async () => {
      const harness = await publish(newState(), V1, buildFiles(V1, ENTRY_1));
      harness.posted.length = 0;
      const port = { postMessage: (message: unknown): void => void harness.posted.push(message) };
      await harness.dispatch('message', { data: { type: ASK_VERSION }, ports: [port] });
      expect(harness.posted).toEqual([{ version: V1 }]);
    });

    it('still honours SKIP_WAITING from a page of an older build', async () => {
      // Builds before this one shipped an update button; its click must not hang on the new worker.
      const harness = await publish(newState(), V1, buildFiles(V1, ENTRY_1));
      harness.skipped.length = 0;
      await harness.dispatch('message', { data: { type: SKIP_WAITING } });
      expect(harness.skipped).toEqual([true]);
    });

    it('ignores a message it does not know', async () => {
      const harness = await publish(newState(), V1, buildFiles(V1, ENTRY_1));
      harness.posted.length = 0;
      await harness.dispatch('message', { data: { type: 'something-else' } });
      expect(harness.posted).toEqual([]);
    });
  });
});
