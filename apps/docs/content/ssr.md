---
title: "Server rendering"
description: "Render Flamme routes on the server with an isolated per-request client, serialize the normalized cache into HTML, and hydrate on the client with zero duplicate requests."
group: "Guides"
order: 4
slug: "ssr"
---

# Server rendering

Server-side rendering (SSR) with Flamme comes down to three rules:

1. **Create one client per request and dispose of it in `finally`.** Sharing a client across requests leaks cached records between users.
2. **Use `createMemoryHistory()` and await `router.isReady()` before `renderToString`.** Route loaders run during navigation; rendering before navigation settles outputs loading states instead of data.
3. **Serialize the cache into the HTML response and hydrate it before mounting on the client.** That lets the browser reuse server-fetched data with zero duplicate GraphQL requests.

```proof
id: ssr-renders-a-route
claim: Server rendering populates the route's HTML and client hydration reuses it without a second request.
check: ssr-renders-a-route
expected: The rendered HTML contains the page title and body, and the hydrated browser client records 0 GraphQL requests.
```

```proof
id: hydration-keeps-the-cache
claim: Serializing the server cache and hydrating the browser client preserves cached data with zero refetches.
check: hydration-keeps-the-cache
expected: The hydrated client returns the same page title as the server client while recording 0 transport requests.
```

If you use Nuxt, `@flamme-graphql/nuxt` handles all three rules automatically using Nuxt's payload (see [Nuxt](/nuxt)).

## 1. One client per request

Call `createFlamme()` (or `createClient()`) inside your request handler and call `flamme.dispose()` in a `finally` block. `dispose()` aborts any in-flight requests, cleans up subscriptions, and stops Vue's effect scope (it is idempotent, so calling it in both `finally` and app unmount is safe).

Never instantiate a client at module scope on the server:

- Request B would read records cached by Request A.
- `client.serialize()` would embed Request A's private data into Request B's HTML payload.
- Optimistic layers from one request would bleed into concurrent requests.

In development, installing the same Flamme client into a second SSR app logs `FLM4008`:

```text
The same flamme client was installed into a second app on the server. Create one client per SSR
request (createFlamme({ fetch, … }) inside the request), or the previous request's records leak
into this request's serialize() payload (FLM4008).
```

Generated artifacts, `cacheKeys`, and config objects are immutable and safe to keep at module scope.

## 2. Settling the router before rendering

On the server, pass `createMemoryHistory()` (re-exported from `@flamme-graphql/router/auto`) instead of `createWebHistory()`. Push the incoming request URL and await `router.isReady()` before calling `renderToString(app)`:

```ts
const app = createSSRApp(App);
app.use(flamme.plugin);
app.use(DataLoaderPlugin, dataLoader()); // must precede router
app.use(router);

await router.push(url);
await router.isReady(); // every matched route loader has now populated the cache

const html = await renderToString(app);
```

Because route loaders fill the normalized cache during navigation, `usePageQuery(Doc)`, `useQuery()`, and `useFragment()` read populated data synchronously during `setup()` with no SSR-specific code in your components:

```vue:src/pages/[[id]]/+page.vue
<script setup vapor lang="ts">
import { usePageQuery } from '@flamme-graphql/router/auto';
import Info from './+page.gql';

const { data, errors, fetching, refetch } = usePageQuery(Info);
</script>
```

On the client, the same route loaders run during initial navigation, hit the hydrated cache under the default `CacheOrNetwork` policy, and issue **0 requests**.

### Non-route queries with `useAwaitedQuery`

Plain `useQuery()` starts fetching in `setup()`, but Vue's `renderToString` does not await non-async setup calls. For queries outside a route loader (such as a layout widget or a standalone component), either `prefetch` them before rendering or use `useAwaitedQuery()` inside a `<Suspense>` boundary:

```vue:src/components/SpeciesCard/SpeciesCard.vue
<script setup vapor lang="ts">
import { useAwaitedQuery } from '@flamme-graphql/vue';
import SpeciesCard from './SpeciesCard.gql';

const { data } = await useAwaitedQuery(SpeciesCard, () => ({ id: props.id }));
</script>
```

On the server, `useAwaitedQuery` awaits the response so `renderToString` outputs real HTML. On the client, it reads directly from the hydrated cache with no duplicate request.

## 3. Serializing and hydrating the cache

After `renderToString(app)` finishes, call `flamme.client.serialize()` to produce a JSON-safe `SerializedCache` snapshot (base layer only; optimistic layers are excluded; `compiler` is shown with an illustrative version string):

```json
{
  "v": 2,
  "compiler": "0.1.0",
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
  "links": {
    "_ROOT_": {
      "favorites": ["Species:1"],
      "species(id: 1)": "Species:1"
    }
  },
  "lists": {},
  "pages": {},
  "fetchedAt": 1789257282002
}
```

On the client, pass the parsed snapshot to `createFlamme({ hydrate: snapshot })` (or call `client.hydrate(snapshot, options)`). Hydration runs synchronously before mount so the very first render reads the server's data.

### Snapshot validation and safety limits

Before writing anything to the cache, `hydrate()` validates the snapshot atomically:

- **Format & compiler version:** Invalid structure, `v !== 2`, incompatible compiler major version, or non-finite `fetchedAt` throws `SnapshotVersionMismatchError` (`FLM4005`).
- **Schema & key scope:** Every snapshot carries a `scope` hash derived from snapshot format, compiled `schemaHash`, and cache key config (or an explicit `scope` option on `createFlamme` / `createClient`). A mismatch throws `SnapshotScopeMismatchError` (`FLM4022`).
- **Payload size & depth limits:** Exceeding `DEFAULT_SNAPSHOT_LIMITS` (`maxBytes`: 16 MiB, `maxRecords`: 50,000, `maxFieldsPerRecord`: 1,000, `maxLists`: 1,000, `maxPages`: 10,000, `maxCollectionLength`: 10,000, `maxStringLength`: 1 MiB, `maxDepth`: 32) throws `SnapshotLimitExceededError` (`FLM4023`).

`client.hydrate(snapshot, options)` accepts two optional settings:

- `merge`: `'preserve'` (default) fills only missing fields, links, lists, and pages; `'replace'` replaces the base layer with the snapshot. Neither mode touches active optimistic layers.
- `limits`: overrides any bound from `DEFAULT_SNAPSHOT_LIMITS`.

If you skip hydration on the client, nothing corrupts, but the browser refetches every query the server already ran. Always await `router.isReady()` before `app.mount('#app')` to avoid Vue hydration mismatches when loaders need to run.

## `@defer` during SSR

- **Component queries (`await client.query(...)` / `useAwaitedQuery`):** Wait for all `@defer` patches to finish (`hasNext: false`), so the server HTML includes the complete data and `<Deferred>` renders its default slot.
- **Route loaders:** Settle on the first payload so client navigations paint immediately and stream patches in place. During SSR, a route loader using `@defer` renders `@loading` placeholders into HTML rather than waiting for deferred patches (see [Limitations](/limitations)). If you need deferred fragments in the initial SSR HTML, await the document explicitly with `useAwaitedQuery` or `client.query()`.

## Complete SSR example

### Server render function

```js:server.mjs
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';
import {
  DataLoaderPlugin,
  createFlammeRouter,
  createMemoryHistory,
} from '@flamme-graphql/router/auto';
import { createFlamme } from '@flamme-graphql/vue';
import { cacheKeys, defaultKeys } from '$flamme';

import App from './src/pages/+layout.vue';
import { createTransport } from './src/client.js';

// Node fetch requires an absolute URL
const transport = createTransport('http://localhost:3000/graphql');

export async function render(url) {
  const flamme = createFlamme({ fetch: transport, keys: cacheKeys, defaultKeys });
  try {
    const app = createSSRApp(App);
    app.use(flamme.plugin);

    const { router, dataLoader } = await createFlammeRouter({
      client: flamme.client,
      history: createMemoryHistory(),
    });
    app.use(DataLoaderPlugin, dataLoader());
    app.use(router);

    await router.push(url);
    await router.isReady();

    const html = await renderToString(app);
    return { html, payload: flamme.client.serialize() };
  } finally {
    flamme.dispose();
  }
}
```

### HTTP server host

Escape `<` as `\u003c` when embedding JSON inside a `<script>` tag so user data containing `</script>` cannot break out of the block:

```js:server-host.mjs
import { createServer } from 'node:http';
import { render } from './server.mjs';

createServer((req, res) => {
  void render(req.url ?? '/')
    .then(({ html, payload }) => {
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

### Client hydration entry

```ts:src/entry-client.ts
import { createSSRApp } from 'vue';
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

const flamme = createFlamme({
  fetch: createTransport('/graphql'),
  keys: cacheKeys,
  defaultKeys,
  ...(snapshot === undefined ? {} : { hydrate: snapshot }),
});

const { router, dataLoader } = await createFlammeRouter({ client: flamme.client });
const app = createSSRApp(App);

app.use(flamme.plugin);
app.use(DataLoaderPlugin, dataLoader());
app.use(router);

// Re-runs the same loaders; hits the hydrated cache with 0 network requests
await router.isReady();
app.mount('#app');
```

## Related pages

- [Routing and route loaders](/routing): file-based loaders and request composition.
- [Cache](/cache): `SerializedCache` format and cache policies.
- [Nuxt](/nuxt): automatic SSR client isolation and payload hydration in Nuxt.
- [Errors](/errors): `FLM4005`, `FLM4008`, `FLM4022`, and `FLM4023`.
