---
title: "Server rendering"
group: "Guides"
order: 4
slug: "ssr"
---

# Server rendering

A server render has three requirements:

1. **One client per request**, disposed at the end of it. A client shared between requests answers the
   second request out of the first request's records.
2. **A router on a memory history whose first navigation has settled.** The generated loaders are
   navigation guards and `renderToString` renders once: render before the navigation settles and the
   HTML carries the loading state.
3. **The cache those loaders filled, serialized into the payload and hydrated on the client before it
   mounts.** Without it the client refetches every document the server already answered.

For `@defer` the rule is "server waits, client defers": a read that must be complete in the HTML
awaits the whole stream, while a route loader settles on the first payload so the client paints the
boundary and fills in as the patches land.

Two checks back that up, and both run on this page:

```proof
id: ssr-renders-a-route
claim: The server entry renders a route's data to HTML, and the client hydrates it without a second request.
check: ssr-renders-a-route
expected: The rendered HTML carries the page title and body, and the client that hydrates from the same payload records 0 requests.
```

```proof
id: hydration-keeps-the-cache
claim: The payload the server serializes is the cache the client starts from.
check: hydration-keeps-the-cache
expected: The second client answers with the same title as the first and its transport recorded 0 requests.
```

## One client per request

`createFlamme()` is the per-request container. It hydrates a snapshot synchronously when one is
passed, so the first `useQuery` in the first render reads the server's values. The server calls it
inside the request handler and disposes the result in a `finally`; `dispose()` aborts anything still
in flight, disposes the stack LIFO and stops the scope. It is idempotent, so the plugin's own unmount
hook and the entry's `finally` can both call it.

### Why a module-scope client leaks between requests

A `Client` owns the records, links, list membership, page snapshots, the in-flight request table and
every live subscription. A module-level client is one of those shared by every request the process
serves:

- the second request reads the first request's records as if they were its own;
- `serialize()` at the end of the second request writes the first request's data into the second
  request's payload, so one reader's data can be embedded in another reader's HTML;
- a mutation or an optimistic layer opened by one request is visible to the next one.

The runtime reports the case it can see. Installing one client into a second app on the server warns
once, in development, with the storage consequence spelled out:

```text
The same flamme client was installed into a second app on the server. Create one client per SSR
request (createFlamme({ fetch, … }) inside the request), or the previous request's records leak
into this request's serialize() payload (FLM4008).
```

Safe at module level: generated artifacts and documents (immutable data), the config, and pure
helpers. The Vue layer's store registry is a `WeakMap` keyed by the client instance, so it is
request-scoped automatically and a disposed client takes its registry with it.

## The router on the server

The server builds the same router as the browser with one argument changed: `createMemoryHistory()`
in place of `createWebHistory()`. A memory history takes the request's URL as a value instead of
reading `window.location`, which a server does not have. `createMemoryHistory` is re-exported from
`@flamme-graphql/router/auto`, so the server names one module for the router, its history and
`DataLoaderPlugin`.

The router must then be awaited before `renderToString`. The generated loaders are navigation
guards: they run while a navigation is resolving, and `renderToString` renders once. The order that
works is:

```ts
const app = createSSRApp(App);
app.use(flamme.plugin);
app.use(DataLoaderPlugin, dataLoader()); // installs the guards that run `meta.loaders`
app.use(router); // starts the initial navigation on the memory history

await router.push(url); // the navigation the request actually asked for
await router.isReady(); // and it has settled: every matching loader has finished

const html = await renderToString(app);
```

`DataLoaderPlugin` goes on before the router, exactly as in the browser. On a memory history,
`router.push(url)` is how the request's path reaches the router, and `isReady()` resolves once every
matching loader has finished. Render before it settles and the page renders its loading state, with
nobody left to render the data into it afterwards.

## What a route loader does during SSR

The loader runs in the server navigation, so it has already filled the cache by the time the tree
renders. `usePageQuery()`, `useQuery()` and `useFragment()` seed their handles synchronously from
`client.readQuery` at setup, which puts data in the server's HTML instead of a spinner.

A page shows the shape without any SSR-specific code: its document is `src/pages/[[id]]/+page.gql`,
the generator turned it into the route's loader, and the component only reads the handle.

```vue:src/pages/[[id]]/+page.vue
<script setup lang="ts">
import { usePageQuery } from '@flamme-graphql/router/auto';

// No document import, no client, no variables getter: the loader ran during the navigation and
// the cache already holds this page's read.
const { data, errors, fetching, refetch } = usePageQuery();
</script>
```

Two consequences:

- The client runs the _same_ loaders during its first navigation. Against the hydrated cache and the
  default `CacheOrNetwork` policy each one is a cache hit: a request goes out only when the read has
  no data, is partial, or is stale, and a hydrated snapshot is none of those. The page issues nothing
  on the client for the documents the server fetched.
- A document the server did _not_ prefetch has no loader to run it. A component-level `useQuery`
  starts its request at setup, on the server too, but `renderToString` does not await it: the HTML
  carries the loading frame and the request is dropped when the app's scope stops. Give the document
  a loader, await it with `useAwaitedQuery`, or prefetch it with `client.query(...)` before rendering.

### An awaited document with no loader

`useAwaitedQuery(artifact, variables?, options?)` adds one behaviour to `useQuery`: on the server it
waits for the request before `setup` returns, so `renderToString` renders the data instead of the
loading frame. On the client it behaves as `useQuery`: the hydrated payload answers the read, the
cache policy sees a complete read, and no request goes out.

```vue:src/components/SpeciesCard.vue
<script setup lang="ts">
import { useAwaitedQuery } from '@flamme-graphql/vue';
import { SpeciesCard as document } from '$flamme';

// `await` makes this an async component: it needs a <Suspense> boundary above it.
const { data } = await useAwaitedQuery(document, () => ({ id: props.id }));
</script>
```

The two requirements match every async `setup`: the component sits under a `<Suspense>` boundary, and
the document is one a route loader does not cover. A page's own query belongs in its `+page.gql` (or
`+page.ts`), where the router's loader already awaits it; `useAwaitedQuery` is for a shared document
read with an explicit `useQuery`, `loaders: false`, or a component off the route.

## The payload: serialize and hydrate

`client.serialize()` returns the `SerializedCache` the host embeds, `client.hydrate(snapshot)` writes
one into a client that already exists, and `createFlamme({ hydrate })` loads it before mount. A
payload a species read produces looks like this (the sprite URL is shortened):

```json
{
  "v": 2,
  "compiler": "0.0.0",
  "records": {
    "Species:1": {
      "__typename": "Species",
      "favorite": false,
      "id": 1,
      "name": "Bulbasaur",
      "sprites": {
        "__typename": "SpeciesSprites",
        "front": "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/1.png"
      }
    }
  },
  "links": { "_ROOT_": { "favorites": ["Species:1"], "species(id: 1)": "Species:1" } },
  "lists": {},
  "pages": {},
  "fetchedAt": 1789257282002
}
```

Read it as two tables plus metadata. `records` holds scalars and inlined embedded objects (the
`sprites` object above); `links` holds one entry per composite link, as a record id, a list of ids,
or `null`; `lists` and `pages` carry list membership and page snapshots; `fetchedAt` is the value a
later read compares against the staleness rules. `serialize` writes the base layer only, so an
optimistic layer and any page that exists only in it are excluded.

`hydrate` validates the whole payload before writing anything. A snapshot whose `v` is not `2`, whose
`compiler` has a different major, whose tables have the wrong shape, or whose `fetchedAt` is not a
finite number throws `SnapshotVersionMismatchError` (`FLM4005`) and leaves the cache untouched, so a
payload from an old deployment fails loudly instead of corrupting the cache.

Every serialized snapshot also stamps a `scope` header derived from the snapshot format version,
the compiled `schemaHash` (exported from `$flamme` / `.flamme/runtime/index.ts`), and the cache's
resolved key configuration (`keys` and `defaultKeys`), or an explicit `scope` string passed to
`createClient` / `createFlamme`. Hydrating a snapshot whose `scope` does not match throws
`SnapshotScopeMismatchError` (`FLM4022`) and leaves the cache untouched.

`hydrate(snapshot, options?)` accepts two options:

- `merge`: `'preserve'` (the default) keeps fields, links, lists and pages already in the base
  layer and fills only missing fields, links, lists, and pages; `'replace'` resets the base layer
  and obsolete base lists to the snapshot. Open optimistic layers are never touched in either mode.
- `limits`: overrides the default payload bounds (`DEFAULT_SNAPSHOT_LIMITS`: `maxBytes` 16 MiB,
  checked before `JSON.parse` on `hydrateJSON` and cumulatively across object hydration, plus
  `maxRecords` 50 000, `maxFieldsPerRecord` 1 000, `maxLists` 1 000, `maxPages` 10 000,
  `maxCollectionLength` 10 000, `maxStringLength` 1 MiB, `maxDepth` 32). Exceeding any limit throws
  `SnapshotLimitExceededError` (`FLM4023`) before writing to the cache.

[Cache](/cache) has the full `SerializedCache` shape.

### If hydration is skipped

Skipping `hydrate` does not corrupt anything, but it costs the round trip hydration was there to
avoid: the client's cache starts empty, so each document the server had fetched is fetched once more
by the same loader. Whether the first client render still matches the server's HTML then depends on
the entry's order. With `await router.isReady()` before `mount`, the loaders have refilled the cache by
the time the app renders, so there is no hydration mismatch, only one extra request per document.
Mounting before the navigation settles paints the loading state over the server's HTML, a mismatch the
development build reports.

## `@defer`: the server waits, the client defers

A document that declares `@defer`/`@stream` is answered with `multipart/mixed` delivery. Its own
request, `await client.query(...)`, resolves after the last patch with `hasNext: false` and every
deferral target `ready`, on the server as much as on the client. A component-owned read therefore
waits, which is what the server needs: the HTML carries the deferred data and the `<Deferred>` boundary
renders its default slot, so the fallback never appears in the server's HTML.

A **route loader** is the exception: it settles when its own response's first payload reaches the
cache and returns while the request keeps streaming. A server render driven by the router therefore
paints the pending state and serializes the cache as it stands at that moment, with the patches
landing after the navigation settled. The pending state is the `@loading` placeholders rather than
the boundary's `#fallback` slot, and [Limitations](/limitations) records that residue. A server
render that must include the deferred parts awaits the document explicitly instead, for example with
[`useAwaitedQuery`](#an-awaited-document-with-no-loader).

On the client the same loader paints the fallback first and the patches fill it in, from one
request. [Directives](/directives) covers `@defer` and its labels.

## A complete server entry

The whole request in one function: create the client, run the loaders on a memory history, render,
serialize, close. Change the endpoint and the app import, and it runs.

```js:server.mjs
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';

import { DataLoaderPlugin, createFlammeRouter, createMemoryHistory } from '@flamme-graphql/router/auto';
import { createFlamme } from '@flamme-graphql/vue';
import { cacheKeys, defaultKeys } from '$flamme';

import App from './src/pages/+layout.vue';
import { createTransport } from './src/client.js';

// A server has no document to resolve `/graphql` against, so the transport takes an absolute URL.
const transport = createTransport('http://localhost:3000/graphql');

export async function render(url) {
  // One container per request: the cache, the in-flight table and the subscriptions are its own.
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

    // The loaders run in this navigation: rendering before it settles ships the loading state.
    await router.push(url);
    await router.isReady();

    const html = await renderToString(app);
    return { html, payload: flamme.client.serialize() };
  } finally {
    flamme.dispose(); // aborts anything still in flight and stops the detached scope
  }
}
```

The host embeds both halves, and the payload is the value of `SerializedCache` re-encoded once for the
document:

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
  <head><meta charset="utf-8" /><title>Species</title></head>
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
ran:

```ts:src/entry-client.ts
import { createApp } from 'vue';
import { DataLoaderPlugin, createFlammeRouter } from '@flamme-graphql/router/auto';
import { createFlamme } from '@flamme-graphql/vue';
import type { SerializedCache } from '@flamme-graphql/runtime';
import { cacheKeys, defaultKeys } from '$flamme';

import App from './pages/+layout.vue';
import { createTransport } from './client.js';

const element = document.getElementById('__FLAMME__');
const snapshot: SerializedCache | undefined = element?.textContent
  ? (JSON.parse(element.textContent) as SerializedCache)
  : undefined;

// `hydrate` runs synchronously inside `createFlamme`, so the first `useQuery` reads the server's
// values in the same pass as the first client render.
const flamme = createFlamme({
  fetch: createTransport('/graphql'),
  keys: cacheKeys,
  defaultKeys,
  ...(snapshot === undefined ? {} : { hydrate: snapshot }),
});
const { router, dataLoader } = await createFlammeRouter({ client: flamme.client });
const app = createApp(App);

app.use(flamme.plugin);
app.use(DataLoaderPlugin, dataLoader());
app.use(router);

// The same loaders run again. Against the hydrated cache and the default `CacheOrNetwork` policy
// each one is a hit, so this settles without a request.
await router.isReady();
app.mount('#app');
```

[Routing](/routing) has the loader convention, the coercion rules and the request counts;
[Errors](/errors) has `SnapshotVersionMismatchError` and the rest of the error surface. In a Nuxt
app, `@flamme-graphql/nuxt` applies all three rules with Nuxt's own payload: see [Nuxt](/nuxt).
