/**
 * The service worker's behaviour, driven through the generated script.
 *
 * These tests are what make the offline story checkable without a browser: they run the exact string
 * `dist/sw.js` is made of (`renderServiceWorker`), against the stub environment in
 * `test/service-worker-harness.ts`, and assert what the mechanism promises: the manifest's files are
 * precached before anything else happens, a navigation is answered from the cache with the network
 * gone, an earlier version's cache is deleted on activation, a new build takes over as soon as it has
 * installed and tells the pages which version they are on, and a request the worker does not own is
 * left alone.
 *
 * The browser-level claim - a plain reload with the network off - is
 * `scripts/offline-check.ts`; these tests are the same claim at the logic level, and they are what a
 * CI run can check on every commit.
 */

import { describe, expect, it } from 'vitest';

import { ACTIVATED, ASK_VERSION, renderServiceWorker, SKIP_WAITING } from '../scripts/service-worker.ts';
import { asset, FakeResponse, navigation, WorkerHarness } from './service-worker-harness.js';

/** The manifest the worker reads on install, as `scripts/prerender.ts` writes it. */
const MANIFEST = {
  version: 'deadbeefdeadbeef',
  files: ['/', '/index.html', '/proofs', '/proofs/', '/assets/app.js', '/assets/app.css'],
};

/** A network that serves the manifest and every precached file. */
function networkWithManifest(): Map<string, FakeResponse> {
  const network = new Map<string, FakeResponse>();
  network.set('/precache-manifest.json', new FakeResponse(JSON.stringify(MANIFEST)));
  for (const file of MANIFEST.files) {
    network.set(file, new FakeResponse(`<html>${file}</html>`));
  }
  return network;
}

/** A harness with the worker installed. */
async function installed(): Promise<WorkerHarness> {
  const harness = new WorkerHarness(networkWithManifest());
  harness.run(renderServiceWorker({ version: MANIFEST.version }));
  await harness.dispatch('install', {});
  return harness;
}

describe('the generated service worker', () => {
  it('names its cache after the build version', () => {
    const script = renderServiceWorker({ version: 'abc123' });
    expect(script).toContain('const VERSION = "abc123"');
    expect(script).toContain("'flamme-docs-' + VERSION");
  });

  it('carries no third-party or cross-origin URL', () => {
    const script = renderServiceWorker({ version: 'abc123' });
    expect(script).not.toMatch(/https?:\/\/(?!localhost)/);
  });

  it('precaches every file the manifest names, on install', async () => {
    const harness = await installed();
    const cache = harness.caches.get(`flamme-docs-${MANIFEST.version}`);
    expect(cache).toBeDefined();
    expect([...(cache?.entries.keys() ?? [])].toSorted()).toEqual([...MANIFEST.files].toSorted());
    expect(harness.fetched).toContain('/precache-manifest.json');
  });

  it('answers a navigation from the cache with the network off', async () => {
    const harness = await installed();
    harness.online = false;
    const response = await harness.fetchEvent(navigation('/proofs'));
    expect(response.body).toBe('<html>/proofs</html>');
  });

  it('answers the slash-less spelling of a directory route', async () => {
    const harness = await installed();
    harness.online = false;
    expect((await harness.fetchEvent(navigation('/proofs/'))).body).toBe('<html>/proofs/</html>');
    expect((await harness.fetchEvent(navigation('/'))).body).toBe('<html>/</html>');
  });

  it('falls back to the shell for a route the build never wrote', async () => {
    const harness = await installed();
    harness.online = false;
    const response = await harness.fetchEvent(navigation('/no-such-route'));
    expect(response.body).toBe('<html>/index.html</html>');
  });

  it('serves an asset from the cache, and fills the cache on a miss', async () => {
    const harness = await installed();
    const cached = await harness.fetchEvent(asset('/assets/app.js'));
    expect(cached.body).toBe('<html>/assets/app.js</html>');

    harness.network.set('/assets/late.js', new FakeResponse('late'));
    const fresh = await harness.fetchEvent(asset('/assets/late.js'));
    expect(fresh.body).toBe('late');
    const cache = harness.caches.get(`flamme-docs-${MANIFEST.version}`);
    expect(cache?.entries.get('/assets/late.js')?.body).toBe('late');
  });

  it('takes over as soon as it has installed, without waiting for the page', async () => {
    // A waiting worker is a reader on the previous build: the deploy is complete, the cache is
    // complete, and nothing about it is the reader's to accept.
    const harness = await installed();
    expect(harness.skipped).toEqual([true]);
  });

  it('precaches before it takes over, so an incomplete build never activates', async () => {
    // `addAll` rejects on the first file it cannot fetch; the install fails, so `skipWaiting` is
    // never reached and the previous version keeps serving.
    const network = networkWithManifest();
    network.delete('/assets/app.js');
    const harness = new WorkerHarness(network);
    harness.run(renderServiceWorker({ version: MANIFEST.version }));
    await expect(harness.dispatch('install', {})).rejects.toThrow('could not fetch /assets/app.js');
    expect(harness.skipped).toEqual([]);
  });

  it('claims the open pages on activation and announces the version it is on', async () => {
    const harness = await installed();
    harness.caches.set('flamme-docs-oldversion', harness.caches.get('flamme-docs-' + MANIFEST.version)!);
    await harness.dispatch('activate', {});
    expect([...harness.caches.keys()]).toEqual([`flamme-docs-${MANIFEST.version}`]);
    expect(harness.claimed).toEqual([true]);
    expect(harness.posted).toEqual([
      { type: ACTIVATED, version: MANIFEST.version },
    ]);
  });

  it('answers a page that asks which build it is', async () => {
    const harness = await installed();
    const port = { postMessage: (message: unknown): void => void harness.posted.push(message) };
    await harness.dispatch('message', { data: { type: ASK_VERSION }, ports: [port] });
    expect(harness.posted).toEqual([{ version: MANIFEST.version }]);
  });

  it('still honours SKIP_WAITING from a page of an older build', async () => {
    // Builds before this one shipped an update button; its click must not hang on the new worker.
    const harness = await installed();
    harness.skipped.length = 0;
    await harness.dispatch('message', { data: { type: SKIP_WAITING } });
    expect(harness.skipped).toEqual([true]);
  });

  it('ignores a mutation and a cross-origin request', async () => {
    const harness = await installed();
    await expect(
      harness.fetchEvent({ method: 'POST', url: 'http://localhost/graphql', mode: 'cors' }),
    ).rejects.toThrow('did not answer');
    await expect(
      harness.fetchEvent({ method: 'GET', url: 'https://example.com/x.js', mode: 'cors' }),
    ).rejects.toThrow('did not answer');
  });
});
