/**
 * The installable, cold-start-offline contract: the web app manifest, the service worker and the
 * document head that points at both.
 *
 * The files are static (`public/**`), so the assertions read them the way a browser would. The one
 * runtime piece, `registerServiceWorker()`, is asserted to be inert outside a production build and
 * without the API, which is what keeps the dev server and the jsdom suite free of a worker.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { registerServiceWorker, serviceWorkersSupported } from '../src/pwa.js';

/** Every `register()` call the stub worker surface recorded. */
const registered: [string, string][] = [];

/** Installs a `navigator.serviceWorker` stub; jsdom has none. */
function installServiceWorker(): void {
  registered.length = 0;
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      register: (url: string, options: { scope: string }) => {
        registered.push([url, options.scope]);
        return Promise.resolve({ scope: options.scope });
      },
    },
  });
}

/** Removes the stub again. */
function uninstallServiceWorker(): void {
  Reflect.deleteProperty(navigator, 'serviceWorker');
}

/** The recorded registrations. */
function registrations(): [string, string][] {
  return [...registered];
}

afterEach(() => {
  uninstallServiceWorker();
  vi.unstubAllEnvs();
});

const fromHere = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const read = (path: string): string => readFileSync(fromHere(path), 'utf8');

/** `true` for a plain object, which is the only shape the manifest reader accepts. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The manifest, parsed and narrowed. */
function manifest(): Record<string, unknown> {
  const parsed: unknown = JSON.parse(read('../public/manifest.webmanifest'));
  if (!isRecord(parsed)) {
    throw new Error('the manifest is not an object');
  }
  return parsed;
}

/** One manifest icon, narrowed. */
function icon(value: unknown): { readonly src: string; readonly sizes: string } {
  if (!isRecord(value) || typeof value['src'] !== 'string' || typeof value['sizes'] !== 'string') {
    throw new Error('the manifest declares an icon without a src or sizes');
  }
  return { src: value['src'], sizes: value['sizes'] };
}

describe('the web app manifest', () => {
  it('makes the app installable, starting at the dex', () => {
    const app = manifest();
    expect(app['name']).toBe('Flamme Pokédex');
    expect(app['short_name']).toBe('Pokédex');
    expect(app['start_url']).toBe('/dex');
    expect(app['scope']).toBe('/');
    expect(app['display']).toBe('standalone');
    expect(app['theme_color']).toBe('#e3350d');
  });

  it('declares the two icon sizes and ships them', () => {
    const declared = manifest()['icons'];
    if (!Array.isArray(declared)) {
      throw new Error('the manifest declares no icons');
    }
    const icons = declared.map(icon);
    expect(icons.map((entry) => entry.sizes)).toContain('192x192');
    expect(icons.map((entry) => entry.sizes)).toContain('512x512');
    for (const entry of icons) {
      expect(existsSync(fromHere(`../public${entry.src}`))).toBe(true);
    }
  });

  it('is linked from the document head, with the safe-area viewport', () => {
    const html = read('../index.html');
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(html).toContain('viewport-fit=cover');
    expect(html).toContain('name="theme-color"');
  });
});

describe('the service worker', () => {
  it('is a static script (no build step) that precaches the shell', () => {
    const worker = read('../public/sw.js');
    for (const entry of ["'/'", "'/dex'", "'/index.html'", "'/manifest.webmanifest'"]) {
      expect(worker).toContain(entry);
    }
    expect(worker).toContain('skipWaiting');
    expect(worker).toContain('clients.claim');
  });

  it('never answers for the API: the local-first store owns the data', () => {
    const worker = read('../public/sw.js');
    expect(worker).toContain("url.pathname.startsWith('/graphql')");
    // caching a POST is impossible, and the fixture's GET JSON must not shadow the store
    expect(worker).toContain("request.method !== 'GET'");
  });

  it('serves sprites cache-first and everything else with a fallback', () => {
    const worker = read('../public/sw.js');
    expect(worker).toContain("url.pathname.startsWith('/sprites/')");
    expect(worker).toContain('handleImmutable');
    expect(worker).toContain('handleNavigation');
    expect(worker).toContain('handleAsset');
  });

  it('precaches the sprite of a missing species and the device’s font', () => {
    // The sprites the reader scrolls to are cached as they are fetched (the app also preloads the
    // rows about to enter the viewport, `src/sprite-preload.ts`); the two files a cold start cannot
    // fetch are precached. The font matters for the same reason the sprites do: without it a cold
    // start offline draws every readout in the fallback face.
    const worker = read('../public/sw.js');
    expect(worker).toContain("'/sprites/missing.png'");
    expect(worker).toContain("'/fonts/vt323-latin.woff2'");
  });
});

describe('registerServiceWorker', () => {
  it('does nothing outside a production build, and reports the API it needs', () => {
    // vitest runs with `import.meta.env.PROD === false`, so this is the dev path: no worker at all
    expect(serviceWorkersSupported()).toBe(false);
    expect(() => registerServiceWorker()).not.toThrow();
    expect(registrations()).toEqual([]);
  });

  it('registers the worker in a production build, immediately when the page has loaded', () => {
    vi.stubEnv('PROD', true);
    installServiceWorker();
    // jsdom reports `complete`, which is the path a late call takes (the app awaits IndexedDB first)
    registerServiceWorker();

    expect(registrations()).toEqual([['/sw.js', '/']]);
    uninstallServiceWorker();
  });

  it('waits for the load event when the page is still loading', () => {
    vi.stubEnv('PROD', true);
    installServiceWorker();
    const readyState = Object.getOwnPropertyDescriptor(Document.prototype, 'readyState');
    Object.defineProperty(document, 'readyState', { configurable: true, value: 'loading' });

    registerServiceWorker();
    expect(registrations()).toEqual([]);
    window.dispatchEvent(new Event('load'));
    expect(registrations()).toEqual([['/sw.js', '/']]);

    if (readyState !== undefined) {
      Object.defineProperty(document, 'readyState', readyState);
    }
    uninstallServiceWorker();
  });
});
