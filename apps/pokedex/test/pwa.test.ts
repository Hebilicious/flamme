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

import { useOfflineMedia } from '../src/offline-media.js';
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
  vi.unstubAllGlobals();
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
    const worker = read('../public/sw.js');
    expect(worker).toContain("'/sprites/missing.png'");
    expect(worker).toContain("'/fonts/vt323-latin.woff2'");
  });
});

describe('registerServiceWorker', () => {
  it('does nothing outside a production build, and reports the API it needs', () => {
    expect(serviceWorkersSupported()).toBe(false);
    expect(() => registerServiceWorker()).not.toThrow();
    expect(registrations()).toEqual([]);
  });

  it('registers the worker in a production build, immediately when the page has loaded', () => {
    vi.stubEnv('PROD', true);
    installServiceWorker();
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

describe('Offline media', () => {
  it('counts cached art and warms only missing front sprites with six requests in flight', async () => {
    const media = useOfflineMedia();
    const keys = new Set(Array.from({ length: 1017 }, (_, i) => '/sprites/' + (i + 1) + '.png'));
    keys.add('/sprites/missing.png');
    keys.add('/sprites/back/1018.png');
    keys.add('/sprites/1018.png?v=old');
    keys.add('https://example.org/sprites/1018.png');
    keys.add(
      'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/25.png',
    );
    keys.add(
      'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/shiny/25.png',
    );
    const cache = {
      keys: async () => [...keys].map((path) => ({ url: new URL(path, location.origin).href })),
      put: async (path: string) => keys.add(path),
    };
    const open = vi.fn<(name: string) => Promise<typeof cache>>(async () => cache);
    vi.stubGlobal('caches', { open });
    await media.refresh();
    expect(open).toHaveBeenCalledWith(
      read('../public/sw.js').match(/const VERSION = '([^']+)'/)?.[1] + '-assets',
    );
    expect(media.available.value).toBe(true);
    expect(media.sprites.value).toBe(1017);
    expect(media.artwork.value).toBe(2);
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    let active = 0;
    let peak = 0;
    let fallback = true;
    const fetch = vi.fn<(path: string) => Promise<Response>>(async (path) => {
      peak = Math.max(peak, ++active);
      await next;
      active--;
      const url = fallback && path.endsWith('/1025.png') ? '/sprites/missing.png' : path;
      return Object.defineProperty(
        new Response(null, { headers: { 'Content-Type': 'image/png' } }),
        'url',
        { value: new URL(url, location.origin).href },
      );
    });
    vi.stubGlobal('fetch', fetch);
    const warming = media.cacheAll();
    expect(media.warming.value).toBe(true);
    await media.cacheAll();
    release();
    await warming;
    expect(peak).toBe(6);
    expect(fetch).toHaveBeenCalledTimes(8);
    expect(media.sprites.value).toBe(1024);
    expect(media.incomplete.value).toBe(true);
    expect(media.warming.value).toBe(false);
    fallback = false;
    await media.cacheAll();
    expect(fetch).toHaveBeenCalledTimes(9);
    expect(fetch).toHaveBeenLastCalledWith('/sprites/1025.png');
    expect(media.sprites.value).toBe(1025);
    expect(media.incomplete.value).toBe(false);
  });

  it('handles denied cache access without starting any downloads', async () => {
    const media = useOfflineMedia();
    const fetch = vi.fn<typeof globalThis.fetch>();
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('caches', {
      open: async () => {
        throw new Error('Access denied');
      },
    });
    await media.refresh();
    expect(media.available.value).toBe(false);
    await media.cacheAll();
    expect(media.warming.value).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
});
