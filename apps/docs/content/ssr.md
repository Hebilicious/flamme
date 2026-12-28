---
title: "Server rendering"
description: "Render Flamme routes on the server with an isolated per-request client, serialize the normalized cache into HTML, and hydrate on the client with zero duplicate requests."
group: "Guides"
order: 4
slug: "ssr"
---

# Server rendering

Server-side rendering with Flamme follows three rules:

1. **Create one client per request and call `flamme.dispose()` in `finally`.** Sharing a client across requests leaks cached records between users.
2. **Use `createMemoryHistory()` and await `router.isReady()` before `renderToString`.** Loaders populate the cache during navigation.
3. **Serialize the cache into HTML and pass it to `createFlamme({ hydrate })` on the client.** Hydration runs synchronously before mount so the browser issues zero duplicate requests.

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

In Nuxt, `@flamme-graphql/nuxt` automates all three rules via Nuxt's payload ([Nuxt](/nuxt)).

## 1. One client per request

Instantiate `createFlamme()` inside each request handler and dispose of it in `finally` (`dispose()` is idempotent, aborts in-flight requests, and clears subscriptions). Never create a client at module scope: installing the same client into a second SSR app logs `FLM4008` in dev. Compiled artifacts, `cacheKeys`, and config objects are immutable and safe at module scope.

## 2. Settling the router before rendering

Push the request URL with `createMemoryHistory()` and await `router.isReady()` before calling `renderToString(app)`:

```ts
const app = createVaporSSRApp(App);
app.use(flamme.plugin);
app.use(DataLoaderPlugin, dataLoader());
app.use(router);

await router.push(url);
await router.isReady();

const html = await renderToString(app);
```

Because loaders seed the normalized cache during navigation, `usePageQuery(Doc)`, `useQuery()`, `useFragment()`, and `useFragments()` read synchronously during `setup()` with no SSR branches in your components. On the client, initial navigation hits the hydrated cache and sends **0 requests**.

::: note Standard Vue (VDOM) SSR
The examples below use `createVaporSSRApp` as the recommended default. Standard Vue VDOM apps work identically: substitute `createSSRApp` (on both server and client), `<script setup lang="ts">`, and standard `RouterView` from `vue-router`. VDOM apps can use either `<Deferred>` or `useDeferred()` for `@defer` boundaries; pure Vapor apps without `vaporInteropPlugin` use `useDeferred()` directly.
:::

### Non-route queries with `useAwaitedQuery`

Plain `useQuery()` does not suspend `renderToString`. For standalone queries outside route loaders, `prefetch` them before render or use `useAwaitedQuery()` inside `<Suspense>`:

```vue:src/components/SpeciesCard.vue
<script setup vapor lang="ts">
import { useAwaitedQuery } from '@flamme-graphql/vue';
import SpeciesCard from './SpeciesCard.gql';

const props = defineProps<{ readonly id: number }>();
const { data } = await useAwaitedQuery(SpeciesCard, () => ({ id: props.id }));
</script>
```

## 3. Serializing and hydrating the cache

After `renderToString(app)`, call `flamme.client.serialize()` to produce a JSON-safe `SerializedCache` snapshot (base layer only; optimistic layers are excluded):

```json
{
  "v": 2,
  "compiler": "0.1.0",
  "records": {
    "Species:1": {
      "__typename": "Species",
      "favorite": false,
      "id": 1,
      "name": "Bulbasaur"
    }
  },
  "links": {
    "_ROOT_": {
      "species(id: 1)": "Species:1"
    }
  },
  "lists": {},
  "pages": {},
  "fetchedAt": 1789257282002
}
```

Pass the parsed snapshot to `createFlamme({ hydrate: snapshot })` (or `client.hydrate(snapshot, { merge, limits })`). Hydration validates the snapshot atomically before writing:

| Guard            | Failure                                                                              |
| ---------------- | ------------------------------------------------------------------------------------ |
| Format / version | `v !== 2`, bad shape, or compiler major mismatch throws `FLM4005`                    |
| Schema / keys    | Mismatched `scope` hash throws `FLM4022`                                             |
| Size / depth     | Exceeding `DEFAULT_SNAPSHOT_LIMITS` (16 MiB, 50k records, depth 32) throws `FLM4023` |

`merge: 'preserve'` (default) fills only missing entries; `merge: 'replace'` swaps the base layer without touching active optimistic layers. Always await `router.isReady()` before `app.mount('#app')` to prevent hydration mismatches.

## `@defer` and `@stream` during SSR

Component queries (`await client.query(...)` / `useAwaitedQuery`) wait for all `@defer` and `@stream` patches (`hasNext: false`) so `renderToString` HTML contains complete data.

For streaming SSR with `renderToWebStream` or `renderToNodeStream`, route loaders settle on the first payload so the server flushes the initial HTML shell (including `@stream(initialCount: n)` items) immediately while remaining `@defer` fragments and `@stream` list chunks continue arriving over the GraphQL response:

1. Create a request-scoped stream controller with `const ssrStream = flamme.client.createSsrStream({ signal, onAbort })` before awaiting `router.isReady()`.
2. Call `ssrStream.captureInitial()` after the initial payload settles, then stream the shell and incremental patches with `streamDeferredHtml` (Web `ReadableStream<Uint8Array>`) or `streamDeferredChunks` (async iterable for Node `Readable.from(...)`) from `@flamme-graphql/vue/ssr`. `@stream` lists serialize their `initialCount` items in the initial snapshot and emit incremental `streamItems` append patches (`recordId`, `fieldKey`, `path`, `index`, `items`, `done`) as subsequent chunks arrive. Every `<script>` tag accepts a CSP `nonce` and escapes `<`, `>`, `&`, `U+2028`, and `U+2029`.
3. On the browser, hydrate `snapshot` + `pendingDeferred` from `readDeferredBootstrap()` before `app.mount('#app')`, then call `attachDeferredStream(flamme.client)` right after `app.mount('#app')`. Chunks that arrived before mount sit in an in-memory buffer and replay after mount without overwriting browser mutations or touching optimistic layers, producing 0 Vue 3.6 Vapor hydration warnings and 0 duplicate GraphQL requests.

```ts:server-stream.ts
import { createVaporSSRApp } from 'vue';
import { renderToWebStream } from 'vue/server-renderer';
import {
  DataLoaderPlugin,
  createFlammeRouter,
  createMemoryHistory,
} from '@flamme-graphql/router/auto';
import { createFlamme } from '@flamme-graphql/vue';
import { streamDeferredHtml } from '@flamme-graphql/vue/ssr';
import { cacheKeys, defaultKeys } from 'virtual:flamme/runtime';

import App from './src/pages/+layout.vue';
import { createTransport } from './src/client.js';

const transport = createTransport('http://localhost:3000/graphql');

export async function handleRequest(request: Request, nonce: string): Promise<Response> {
  const flamme = createFlamme({ fetch: transport, keys: cacheKeys, defaultKeys });
  try {
    const ssrStream = flamme.client.createSsrStream({
      signal: request.signal,
      onAbort: () => flamme.dispose(),
    });
    const app = createVaporSSRApp(App);
    app.use(flamme.plugin);

    const { router, dataLoader } = await createFlammeRouter({
      client: flamme.client,
      history: createMemoryHistory(),
    });
    app.use(DataLoaderPlugin, dataLoader());
    app.use(router);

    const url = new URL(request.url);
    await router.push(`${url.pathname}${url.search}`);
    await router.isReady();
    ssrStream.captureInitial();

    const body = streamDeferredHtml({
      shell: renderToWebStream(app),
      stream: ssrStream,
      nonce,
      signal: request.signal,
      onFinally: () => flamme.dispose(),
    });
    return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } });
  } catch (error) {
    flamme.dispose();
    throw error;
  }
}
```

```ts:entry-client-stream.ts
import { createVaporSSRApp } from 'vue';
import { createFlamme } from '@flamme-graphql/vue';
import { attachDeferredStream, readDeferredBootstrap } from '@flamme-graphql/vue/ssr';

const bootstrap = readDeferredBootstrap();
const flamme = createFlamme({
  fetch: transport,
  keys: cacheKeys,
  defaultKeys,
  ...(bootstrap && 'snapshot' in bootstrap ? { hydrate: bootstrap.snapshot } : {}),
});
if (bootstrap && 'pendingDeferred' in bootstrap) {
  flamme.client.hydratePendingDeferred(bootstrap.pendingDeferred);
}

const app = createVaporSSRApp(App);
app.use(flamme.plugin);
await router.isReady();
app.mount('#app');
attachDeferredStream(flamme.client);
```

## Complete SSR example

### Server render function

```ts:server.ts
import { createVaporSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';
import {
  DataLoaderPlugin,
  createFlammeRouter,
  createMemoryHistory,
} from '@flamme-graphql/router/auto';
import type { SerializedCache } from '@flamme-graphql/runtime';
import { createFlamme } from '@flamme-graphql/vue';
import { cacheKeys, defaultKeys } from 'virtual:flamme/runtime';

import App from './src/pages/+layout.vue';
import { createTransport } from './src/client.js';

const transport = createTransport('http://localhost:3000/graphql');

export async function render(url: string): Promise<{ html: string; payload: SerializedCache }> {
  const flamme = createFlamme({ fetch: transport, keys: cacheKeys, defaultKeys });
  try {
    const app = createVaporSSRApp(App);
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

Escape `<` as `\u003c` inside `<script type="application/json">` so user data cannot close the tag:

```ts:server-host.ts
import { createServer } from 'node:http';
import { render } from './server.js';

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
    .catch((error: unknown) => {
      res.statusCode = 500;
      res.end(String(error));
    });
}).listen(3000);
```

### Client hydration entry

```ts:src/entry-client.ts
import { createVaporSSRApp } from 'vue';
import { DataLoaderPlugin, createFlammeRouter } from '@flamme-graphql/router/auto';
import { createFlamme } from '@flamme-graphql/vue';
import type { SerializedCache } from '@flamme-graphql/runtime';
import { cacheKeys, defaultKeys } from 'virtual:flamme/runtime';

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
const app = createVaporSSRApp(App);

app.use(flamme.plugin);
app.use(DataLoaderPlugin, dataLoader());
app.use(router);

await router.isReady();
app.mount('#app');
```

## Related pages

- [Routing and route loaders](/routing) for file-based loaders and request composition.
- [Cache](/cache) for `SerializedCache` format and policies.
- [Nuxt](/nuxt) for automatic SSR client isolation and payload hydration.
- [Errors](/errors) for `FLM4005`, `FLM4008`, `FLM4022`, and `FLM4023`.
