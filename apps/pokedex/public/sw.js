/**
 * The service worker: what makes a *cold start* offline work.
 *
 * The data is already durable (the local-first store keeps the cache and the write queue in
 * IndexedDB), but a cold start still needs the app's own bytes: `index.html`, the hashed JS and CSS,
 * the manifest, the icons, and the sprites of whatever the reader looks at. This worker serves them
 * from the cache.
 *
 * Strategy, by request kind:
 *
 * - **navigations**: network first, cache as the fallback, with `/index.html` as the last resort, so
 *   any client-side route (`/dex`, `/25`) cold-starts offline;
 * - **`/graphql`**: never cached. The app's data comes from IndexedDB; caching a POST is impossible
 *   and caching the fixture's GET JSON would shadow the local-first store;
 * - **sprites and icons** (`/sprites/`, `/icons/`): cache first, because the files are immutable and
 *   there are 2052 of them (they fill in as the reader scrolls);
 * - **everything else on this origin**: stale-while-revalidate, which is what keeps the hashed build
 *   assets available offline after the first visit.
 *
 * It is a plain script in `public/` with no build step: the app's asset names are hashed, so the
 * worker cannot enumerate them at build time, and the runtime strategies above do not need it to.
 * Bump `VERSION` to invalidate every cache.
 */
const VERSION = 'flamme-pokedex-v2';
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
  '/fonts/space-grotesk-latin.woff2',
  '/fonts/inter-latin.woff2',
  '/fonts/inter-latin-600.woff2',
  '/fonts/ibm-plex-mono-latin.woff2',
  '/fonts/ibm-plex-mono-latin-600.woff2',
  '/fonts/vt323-latin.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => Promise.all(SHELL.map((url) => cache.add(url).catch(() => undefined))))
      .then(() => self.skipWaiting()),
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

/** Cache first for immutable files; the reader's scroll is what fills this cache in. */
async function handleImmutable(request) {
  const cached = await caches.match(request);
  if (cached) {
    return cached;
  }
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(ASSET_CACHE);
    await cache.put(request, response.clone());
  }
  return response;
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
    return;
  }
  if (url.pathname.startsWith('/graphql')) {
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request));
    return;
  }
  if (url.pathname.startsWith('/sprites/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(handleImmutable(request));
    return;
  }
  event.respondWith(handleAsset(request));
});
