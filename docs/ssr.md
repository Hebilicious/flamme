---
title: "Server rendering"
---

# Server-side rendering

Flamme keeps no module-level state, so server rendering is about *where* the one client is created
and *when* the router has finished navigating. Three things have to be true before `renderToString`
is called:

1. one client per request, disposed at the end of that request;
2. a router on a **memory** history whose first navigation has settled, so the generated route
   loaders have already run;
3. the cache those loaders filled, serialized into the payload and hydrated on the client before it
   mounts.

The Pokedex in this repository is client-only and takes the simpler path described at the end
(`src/main.ts` mounts before the first navigation settles and never hydrates). Everything before
that section is the general shape, with the app's own code where it already matches it.

## One client per request

`createFlamme()` is the per-request container. It builds the runtime's client inside a detached
`effectScope`, marks it raw so a `reactive()` wrapper can never deep-proxy the cache, hydrates a
snapshot synchronously when one is passed, and disposes client and scope together.

```ts:src/client.ts — the Pokedex's container, one per page load and one per request on a server
import { browserAdapter, type LocalAdapter, type LocalFirst, type OnlineSource } from '@flamme/local';
import type { SerializedCache, TransportFn } from '@flamme/runtime';
import { createFlamme, type FlammeApp } from '@flamme/vue';
import { cacheKeys, defaultKeys } from '$flamme';

export const LOCAL_SNAPSHOT_KEY = 'pokedex.local.v1';

// Above this block the same file declares `ENDPOINT`, `createTransport(endpoint)` and
// `transport = createTransport(ENDPOINT)`, which the factory below defaults to.

export interface AppClientOptions {
  /** Transport override; defaults to the app's POST to `/graphql`. */
  readonly fetch?: TransportFn;
  /** A cache payload to hydrate synchronously before the app mounts. */
  readonly hydrate?: SerializedCache;
  /** Where the durable snapshot lives. Default IndexedDB, then `localStorage`, then memory. */
  readonly adapter?: LocalAdapter;
  /** The adapter key of the snapshot. Default `LOCAL_SNAPSHOT_KEY`. */
  readonly key?: string;
  /** Connectivity source. Default the platform's (`navigator.onLine`). */
  readonly online?: OnlineSource;
}

export interface AppClient extends FlammeApp {
  readonly local: LocalFirst;
}

export function createAppClient(options: AppClientOptions = {}): AppClient {
  const flamme = createFlamme({
    fetch: options.fetch ?? transport,
    keys: cacheKeys,
    defaultKeys,
    local: {
      adapter: options.adapter ?? browserAdapter(),
      key: options.key ?? LOCAL_SNAPSHOT_KEY,
      ...(options.online === undefined ? {} : { online: options.online }),
    },
    ...(options.hydrate === undefined ? {} : { hydrate: options.hydrate }),
  });
  const local = flamme.local;
  if (local === null) {
    throw new Error('createFlamme() built no local store although the app asked for one');
  }
  return { ...flamme, local };
}
```

The same file exports `createTransport(endpoint)`, which asks for `multipart/mixed` when the document
declares `@defer`, and `transport`, the POST to `/graphql` the factory defaults to. `local` is the
Pokedex's own mode: a server entry builds the same container without it, as the complete entry below
does.

The server calls that factory inside the request handler and disposes the result in a `finally`:

```ts
const flamme = createAppClient();
try {
  // … the request: router, render, serialize
} finally {
  flamme.dispose();
}
```

`dispose()` aborts anything still in flight, disposes the stack LIFO and stops the scope. It is
idempotent, so the plugin's own unmount hook and the entry's `finally` can both call it.

### Why a module-level client leaks between requests

A `Client` owns the records, links, list membership, page snapshots, the in-flight request table and
every live subscription. A module-level client is a single one of those shared by every request that
the process serves:

- the second request reads the first request's records as if they were its own;
- `serialize()` at the end of the second request writes the first request's data into the second
  request's payload, so one reader's data can be embedded in another reader's HTML;
- a mutation or an optimistic layer opened by one request is visible to the next one.

The runtime reports the case it can see. Installing one client into a second app on the server warns
once, in development, with the storage consequence spelled out:

```text
The same flamme client was installed into a second app on the server. Create one client per SSR
request (createFlamme({ fetch, … }) inside the request), or the previous request's records leak
into this request's serialize() payload (FLM4008, …).
```

Safe at module level: generated artifacts and documents (immutable data), the config, and pure
helpers. The Vue layer's store registry is a `WeakMap` keyed by the client instance, so it is
request-scoped automatically and a disposed client takes its registry with it.

## The router on the server

The server builds the same router as the browser with one argument changed: `createMemoryHistory()`
instead of `createWebHistory()`. A web history reads `window.location` and writes to the browser's
session history; neither exists on the server, and the URL a request wants to render is a value the
host already has.

```ts
import { createFlammeRouter, createMemoryHistory } from '@flamme/router/auto';

const { router, dataLoader } = await createFlammeRouter({
  client: flamme.client,
  history: createMemoryHistory(),
});
```

`createMemoryHistory` is re-exported from `@flamme/router/auto`, so the server names one module for
the router, its history and `DataLoaderPlugin`.

The router must then be **awaited before `renderToString`**. The generated loaders are navigation
guards: they run while a navigation is resolving, and `renderToString` renders once, synchronously
as far as data is concerned. Render before the navigation settles and the page renders its loading
state, with nobody left to render the data into it afterwards. The order that works is:

```ts
const app = createSSRApp(App);
app.use(flamme.plugin);
app.use(DataLoaderPlugin, dataLoader()); // installs the guards that run `meta.loaders`
app.use(router); // starts the initial navigation on the memory history

await router.push(url); // the navigation a request actually asked for
await router.isReady(); // and it has settled: every matching loader has finished

const html = await renderToString(app);
```

`DataLoaderPlugin` goes on before the router, exactly as in the browser. On a memory history
`router.push(url)` is not a URL change anyone can see; it is how the request's path reaches the
router, and `isReady()` is what makes "the loaders have run" an awaitable fact rather than a hope.

## What a route loader does during SSR

The loader runs in the server navigation, so it has already filled the cache by the time the tree
renders. `usePageQuery()`, `useQuery()` and `useFragment()` seed their handles synchronously from
`client.readQuery` at setup, which is what makes the server's HTML contain data instead of a
spinner.

The Pokedex page shows the shape without any SSR-specific code: its document is
`src/pages/[[id]]/+page.gql`, the generator turned it into the route's loader, and the component only
reads the handle.

```vue:apps/pokedex/src/pages/[[id]].vue (the part the loader feeds)
<script setup lang="ts">
import { usePageQuery } from '@flamme/router/auto';

// No document import, no client, no variables getter: the loader ran during the navigation and
// the cache already holds this page's read.
const { data, errors, fetching, refetch } = usePageQuery();
</script>
```

Two consequences are worth stating, because they are what "the client must not refetch" means:

- The client runs the *same* loaders during its first navigation. With the hydrated cache and the
  default `CacheOrNetwork` policy, each one is a cache hit: `resolveCachePolicy` sends a request only
  when the read has no data, is partial, or is stale, and a hydrated snapshot is none of those. The
  page therefore issues nothing on the client for the documents the server fetched.
- A document the server did *not* prefetch has no loader to run it. A component-level `useQuery`
  starts its request at setup, on the server too, but `renderToString` does not await it: the HTML
  carries the loading frame and the request is dropped when the app's scope stops. Either give the
  document a loader, await it with `useAwaitedQuery` (below), or prefetch it with `client.query(...)`
  before rendering (see [routing.md](/routing) for the convention and [router.md](/router) for
  `prefetch`).

### An awaited document with no loader

`useAwaitedQuery(artifact, variables?, options?)` is `useQuery` plus one behaviour: **on the server**
it waits for the request before `setup` returns, so `renderToString` renders the data instead of the
loading frame. **On the client** it is `useQuery` unchanged: the hydrated payload answers the read,
the cache policy sees a complete read, and no request is issued.

```vue:src/components/SpeciesCard.vue — a document no route owns
<script setup lang="ts">
import { useAwaitedQuery } from '@flamme/vue';
import { SpeciesCard as document } from '$flamme';

// await, because an awaited setup is an async component: this needs a <Suspense> boundary above it
const { data } = await useAwaitedQuery(document, () => ({ id: props.id }));
</script>
```

The two requirements are the ones every async `setup` has: the component sits under a `<Suspense>`
boundary, and the read is a document a loader does not cover. A page's own query belongs in its
`+page.gql` (or `+page.ts`), where the router's loader already awaits it; `useAwaitedQuery` is for an
explicit `useQuery` on a shared document, `loaders: false`, or a component whose document is not the
route's. `QueryHandle.settled?()` is the primitive underneath, and only the handles `useQuery` builds
implement it, because a route handle always has its loader.

## The payload: `serialize` and `hydrate`

`client.serialize()` returns the `SerializedCache` the host embeds, and `createFlamme({ hydrate })`
loads it before mount. A payload the real cache produces for a species read looks like this (the sprite URL is the real
one, shortened here):

```json
{
  "v": 1,
  "compiler": "0.0.0",
  "records": {
    "Species:1": {
      "__typename": "Species",
      "favorite": false,
      "flavor_text": "A strange seed was planted on its back at birth.",
      "id": 1,
      "name": "Bulbasaur",
      "sprites": {
        "__typename": "SpeciesSprites",
        "front": "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/1.png"
      }
    }
  },
  "links": { "_ROOT_": { "favorites": ["Species:1"], "species(id: 1, delay: 500)": "Species:1" } },
  "lists": {},
  "pages": {},
  "fetchedAt": 1789257282002
}
```

Read it as two tables plus metadata. `records` holds scalars and **inlined embedded objects** (the
`sprites` object above); `links` holds one entry per composite link, as a record id, a list of ids,
or `null`; `lists` and `pages` carry list membership and page snapshots; `fetchedAt` is what a later
`read` compares against the staleness rules. `serialize` writes the base layer only, so an open
optimistic layer and any page that exists only in it are excluded.

`hydrate` validates the whole payload before writing anything. A snapshot whose `v` is not `1`, whose
`compiler` has a different major, whose tables have the wrong shape, or whose `fetchedAt` is not a
finite number throws `SnapshotVersionMismatchError` (`FLM4005`) and leaves the cache untouched, which
makes a payload from an old deployment a loud failure rather than a corrupt cache. See
[cache.md](/cache) for the full `SerializedCache` shape.

### If hydration is skipped

Skipping `hydrate` is not corruption, but it does cost the round trip it was there to avoid: the
client's cache starts empty, so each document the server had fetched is fetched once more by the same
loader.

Whether the first client render still matches the server's HTML then depends on the order the entry
uses:

- with `await router.isReady()` **before** `mount` (the entry below), the loaders have refilled the
  cache by the time the app renders, so there is no hydration mismatch, just one extra request per
  document;
- mounting **before** the navigation settles (the Pokedex's client-only order) paints the loading
  state over the server's HTML, which is a hydration mismatch that the development build reports.

`hydrate` is what makes the first client render correct without the round trip.

## `@defer` on the server: the store waits, the route loader does not

A document that declares `@defer`/`@stream` is answered with `multipart/mixed` delivery. The
transport returns the initial payload plus an async iterable of patches, and the runtime's cache
plugin consumes that iterable with `await consumePatches(...)` as part of the request. So the store's
own request, `await client.query(...)`, resolves **after the last patch**, with `hasNext: false` and
every deferral target `ready`, on the server as much as on the client:

- A component-owned read waits for that request, which is what `packages/vue/test/ssr-defer.test.ts`
  asserts: the server's HTML carries the deferred data, and its `<Deferred>` boundary renders the
  default slot, so the fallback is never part of the server's HTML.
- A **route loader** is the exception since the first-payload change in `@flamme/router`: it settles
  when its own response's first payload reaches the cache and returns while the request keeps
  streaming. A server render driven by the router therefore paints the pending state and serializes
  the cache as it stands at that moment, and the patches land after the navigation settled. The
  pending state is the `@loading` placeholders rather than the boundary's `#fallback` slot, because a
  store created after the first payload reads a missing `@loading(count:)` field as a delivered key;
  [limitations.md](/limitations) records that residue. A server render that must include the deferred
  parts awaits the document explicitly instead, for example with
  [`useAwaitedQuery`](#an-awaited-document-with-no-loader).

The two-render behaviour the feature exists for is observable when nothing waits: a **page-owned
read**, where the loader is not in `meta.loaders` and the component's own `useQuery` starts after
mount. The Pokedex keeps that variant as a test seam, not as app behaviour:

```ts:apps/pokedex/src/routes.ts — the pending-paint variant, used by tests only
export function stripLoaders(generated: readonly FlammeRoute[]): readonly FlammeRoute[] {
  return generated.map((route) => ({
    ...route,
    loaders: [],
    ...(route.loaders === undefined ? {} : { unattachedLoaders: route.loaders }),
  }));
}
```

With the loaders stripped, the document's initial payload carries `hasNext: true`, so
`deferred['evolutionChain']` is `pending`, and the chain's patch flips it to `ready` in a second
render. `apps/pokedex/test/deferred.test.ts` asserts exactly that: the fallback placeholders exist on
the first paint, the chain's three links replace them after the patch, and the whole exchange is
**one** request. On the server there is no second render, which is why the server's route must await
the stream. See [directives.md](/directives) for `@defer` and its labels.

## A complete server entry

The whole request in one function: create the client, run the loaders on a memory history, render,
serialize, close. Change the endpoint and the app import, and it runs.

```js:server.mjs
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';

import { DataLoaderPlugin, createFlammeRouter, createMemoryHistory } from '@flamme/router/auto';
import { createFlamme } from '@flamme/vue';
import { cacheKeys, defaultKeys } from '$flamme';

import App from './src/pages/+layout.vue';
import { createTransport } from './src/client.js';

// A server has no document to resolve `/graphql` against, so the transport takes an absolute URL.
const transport = createTransport('http://localhost:3000/graphql');

export async function render(url) {
  // One container per request: the cache, the in-flight table and the subscriptions belong to this
  // request and to nobody else.
  const flamme = createFlamme({ fetch: transport, keys: cacheKeys, defaultKeys });
  try {
    const app = createSSRApp(App);
    app.use(flamme.plugin);

    const { router, dataLoader } = await createFlammeRouter({
      client: flamme.client,
      history: createMemoryHistory(),
    });
    app.use(DataLoaderPlugin, dataLoader()); // before the router: it installs the loader guards
    app.use(router);

    // The generated loaders run here, in this navigation. Rendering before it settles would ship
    // the loading state: the server has no second pass.
    await router.push(url);
    await router.isReady();

    const html = await renderToString(app);
    return { html, payload: flamme.client.serialize() };
  } finally {
    // Aborts anything still in flight and stops the detached scope.
    flamme.dispose();
  }
}
```

The host embeds the two halves, and the payload is the value of `SerializedCache` re-encoded once
for the document:

```js:server-host.mjs
import { createServer } from 'node:http';

import { render } from './server.mjs';

createServer((req, res) => {
  void render(req.url ?? '/')
    .then(({ html, payload }) => {
      // `\u003c` keeps a literal `</script>` inside the data from ending the block early.
      const json = JSON.stringify(payload).replace(/</g, '\\u003c');
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Pokédex</title></head>
  <body>
    <div id="app">${html}</div>
    <script type="application/json" id="__FLAMME__">${json}</script>
    <script type="module" src="/src/entry-client.ts"></script>
  </body>
</html>`);
    })
    .catch((error) => {
      res.statusCode = 500;
      res.end(String(error));
    });
}).listen(3000);
```

The client entry reads the payload, hydrates before mount, and awaits the same loaders the server
ran. `createAppClient` and `createAppRouter` are the Pokedex's own factories, so the two halves of
the app cannot drift apart.

```ts:src/entry-client.ts
import { createApp } from 'vue';
import { DataLoaderPlugin } from '@flamme/router';
import type { SerializedCache } from '@flamme/runtime';

import App from './pages/+layout.vue';
import { createAppClient } from './client.js';
import { createAppRouter } from './routes.js';

const element = document.getElementById('__FLAMME__');
const snapshot: SerializedCache | undefined = element?.textContent
  ? (JSON.parse(element.textContent) as SerializedCache)
  : undefined;

// `hydrate` runs synchronously inside `createFlamme`, so the first `useQuery` reads the server's
// values in the same pass as the first client render.
const flamme = createAppClient(snapshot === undefined ? {} : { hydrate: snapshot });
const { router, dataLoader } = await createAppRouter({ client: flamme.client });
const app = createApp(App);

app.use(flamme.plugin);
app.use(DataLoaderPlugin, dataLoader());
app.use(router);

// The same loaders run again. Against the hydrated cache and the default `CacheOrNetwork` policy
// each one is a hit, so this settles without a request.
await router.isReady();
app.mount('#app');
```

### The Nuxt shape

Not compiled in this repository (it needs Nuxt's own types). The same two rules apply: one container
per request, and hydrate from the payload state before mount.

```ts
// plugins/flamme.ts (illustrative; requires Nuxt types)
import { createFetchTransport } from '@flamme/runtime';
import { createFlamme } from '@flamme/vue';
import { cacheKeys, defaultKeys } from '$flamme';

export default defineNuxtPlugin((nuxtApp) => {
  const payload = nuxtApp.ssrContext ? undefined : nuxtApp.payload.flamme;
  const flamme = createFlamme({
    fetch: createFetchTransport({ url: '/graphql' }),
    keys: cacheKeys,
    defaultKeys,
    ...(payload === undefined ? {} : { hydrate: payload }),
  });

  nuxtApp.vueApp.use(flamme.plugin);

  if (nuxtApp.ssrContext) {
    nuxtApp.hook('app:rendered', () => {
      nuxtApp.payload.flamme = flamme.client.serialize();
      flamme.dispose();
    });
  }
});
```

## What the Pokedex does

The app is client-only: there is no server entry, no payload and no memory history, and it still
uses both factories the SSR entries do (`createAppClient`, `createAppRouter`). Two differences are
deliberate and worth knowing before copying its order into a server entry:

- `src/main.ts` mounts **before** the first navigation settles. The layout's `Favorites` query is a
  component-level read, and the comment there says why: waiting for the page's loader first would
  leave that query reading a cache the loader had just written, so it would never send a request of
  its own. On the server there is no second pass, so a server entry awaits `isReady()` instead.
- It never hydrates, because there is nothing to hydrate from. The browser entry passes no
  `hydrate`, so the one option a server would use stays unused in the Pokedex; a server entry passes
  the payload as the entry below does.

## Related pages

- [routing.md](/routing) for the loader convention, the coercion rules and the request counts.
- [router.md](/router) for `createFlammeRouter`, `prefetch` and the explicit loader API.
- [cache.md](/cache) for `serialize`/`hydrate` semantics and the `SerializedCache` shape.
- [directives.md](/directives) for `@defer`/`@stream` and their labels.
- [errors.md](/errors) for `SnapshotVersionMismatchError` and the rest of the error surface.
