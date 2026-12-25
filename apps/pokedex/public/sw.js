/**
 * The service worker: what makes a *cold start* offline work across every route and every species.
 *
 * Strategy, by request kind:
 *
 * - **install precache**: caches the app shell, fonts, icons, AND every hashed JS/CSS/WASM bundle
 *   listed in `/precache-manifest.json` (emitted at build time by `vite.fixture-api.ts`), including
 *   the lazy in-browser offline GraphQL engine chunk;
 * - **navigations**: network first, cache as the fallback, with `/index.html` as the last resort, so
 *   any client-side route (`/dex`, `/25`, `/party`, `/moves`) cold-starts offline;
 * - **`/graphql`**: never cached by the worker (Flamme's IndexedDB cache + lazy in-browser offline
 *   GraphQL engine handle all GraphQL reads and writes);
 * - **sprites, icons, and remote PokeAPI artwork/cries**: cache first, so viewed artwork, shiny
 *   sprites, local pixel sprites, and cries stay available offline;
 * - **everything else on this origin**: stale-while-revalidate.
 *
 * Bump `VERSION` to invalidate every cache.
 */
const VERSION = 'flamme-pokedex-v3';
const SHELL_CACHE = `${VERSION}-shell`;
const ASSET_CACHE = `${VERSION}-assets`;
const SHELL = [
  '/',
  '/dex',
  '/index.html',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/sprites/missing.png',
  '/items.webp',
  '/fonts/space-grotesk-latin.woff2',
  '/fonts/inter-latin.woff2',
  '/fonts/inter-latin-600.woff2',
  '/fonts/ibm-plex-mono-latin.woff2',
  '/fonts/ibm-plex-mono-latin-600.woff2',
  '/fonts/vt323-latin.woff2',
];

const CACHEABLE_MEDIA_PREFIXES = [
  'https://raw.githubusercontent.com/PokeAPI/sprites/',
  'https://raw.githubusercontent.com/PokeAPI/cries/',
];

async function readPrecacheManifest() {
  try {
    const response = await fetch('/precache-manifest.json', { cache: 'no-cache' });
    if (!response.ok) return [];
    const list = await response.json();
    return Array.isArray(list) ? list.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const [shellCache, assetCache, manifest] = await Promise.all([
        caches.open(SHELL_CACHE),
        caches.open(ASSET_CACHE),
        readPrecacheManifest(),
      ]);
      await Promise.all([
        ...SHELL.map((url) => shellCache.add(url).catch(() => undefined)),
        ...manifest.map((url) => assetCache.add(url).catch(() => undefined)),
      ]);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => !key.startsWith(VERSION)).map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

/** Network first, then the cache, then the shell: a navigation must never fail offline. */
async function handleNavigation(request) {
  try {
    const response = await fetch(request);
    const cache = await caches.open(SHELL_CACHE);
    await cache.put('/index.html', response.clone());
    return response;
  } catch {
    const cached = (await caches.match(request)) || (await caches.match('/index.html'));
    if (cached) {
      return cached;
    }
    return new Response('offline', { status: 503, headers: { 'content-type': 'text/plain' } });
  }
}

/** Cache first for immutable files; viewed sprites, artwork, and cries stay available offline. */
async function handleImmutable(request) {
  const cached = await caches.match(request);
  if (cached) {
    return cached;
  }
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(ASSET_CACHE);
      await cache.put(request, response.clone());
    }
    return response;
  } catch {
    if (new URL(request.url).pathname.startsWith('/sprites/')) {
      const fallback = await caches.match('/sprites/missing.png');
      if (fallback) return fallback;
    }
    return new Response('offline', { status: 503 });
  }
}

/** Stale-while-revalidate: instant from the cache, refreshed for the next cold start. */
async function handleAsset(request) {
  const { pathname } = new URL(request.url);
  const staticFile = pathname.startsWith('/assets/') || pathname.startsWith('/fonts/');
  const cached = await caches.match(request, { ignoreVary: staticFile });
  const network = fetch(request)
    .then(async (response) => {
      if (response.ok) {
        const cache = await caches.open(ASSET_CACHE);
        await cache.put(request, response.clone());
      }
      return response;
    })
    .catch(() => undefined);
  if (cached) {
    return cached;
  }
  const response = await network;
  return response || new Response('offline', { status: 503 });
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') {
    return;
  }
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    if (CACHEABLE_MEDIA_PREFIXES.some((prefix) => request.url.startsWith(prefix))) {
      event.respondWith(handleImmutable(request));
    }
    return;
  }
  if (url.pathname.startsWith('/graphql')) {
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request));
    return;
  }
  if (
    url.pathname.startsWith('/sprites/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname.startsWith('/draco/')
  ) {
    event.respondWith(handleImmutable(request));
    return;
  }
  event.respondWith(handleAsset(request));
});
