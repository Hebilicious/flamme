---
title: "Server rendering"
---

---
title: "Server rendering"
---

# Server-side rendering

The runtime holds no module-level state. One `Client` belongs to one app instance, and on the server that
means one client per request. `createFlamme` builds the client inside a detached `effectScope`, marks it
raw so a `reactive()` wrapper can never deep-proxy the cache, and can hydrate a snapshot before the app
mounts.

## The request container

```ts
import { createClient, createFetchTransport } from '@flamme/runtime';
import { createFlamme } from '@flamme/vue';
import { cacheKeys, defaultKeys } from '$flamme/runtime';

export function makeRequestContainer(endpoint: string) {
  return createFlamme({
    fetch: createFetchTransport({ url: endpoint }),
    keys: cacheKeys,
    defaultKeys,
  });
}
```

`createFlamme` accepts either `{ client }`, an existing client it takes ownership of, or a factory plus
config. The returned `FlammeApp` has:

| Member | Meaning |
| --- | --- |
| `client` | The raw, never-reactive client. Pass `hydrate` in the options to load a snapshot before mount. |
| `plugin` | `app.use(flamme.plugin)`. Provides `FLAMME_KEY`, sets `$flamme`, and disposes on app unmount. |
| `scope` | The detached `effectScope` the client was created in. |
| `dispose()` | Aborts in-flight work, disposes the stack LIFO and stops the scope. Idempotent. |

When you build the client through the factory, `createFlamme` calls `client.hydrate(options.hydrate)`
synchronously before returning, so the first `useQuery` reads hydrated data in the same pass.

## What must not be module-level

- **The client.** A module-level client is shared by every request. Favorites, cached records, in-flight
  requests and subscriptions would leak across users. Build one per request and dispose it after render.
- **A singleton store or `useQuery` call.** Both need an injection context and a live client.
- **Document mutations.** Never write request-specific data into a module-level object.

Safe at module level: generated artifacts and documents (they are immutable data), the config, and pure
helpers. The Vue layer's store registry is a `WeakMap` keyed by the client instance, so it is
request-scoped automatically and a disposed client takes its registry with it.

## `serialize` and `hydrate`

```ts
import type { Client } from '@flamme/runtime';

declare const client: Client;

const payload = client.serialize(); // SerializedCache
client.hydrate(payload);            // replaces the cache contents
```

`serialize` writes the base layer only: records, links, list membership, page snapshots and `fetchedAt`.
An open optimistic layer and any page that exists only in it are excluded.

`hydrate` validates the whole payload before writing anything. A snapshot whose version is not `1`, whose
`compiler` has a different major, whose tables have the wrong shape, or whose `fetchedAt` is not a finite
number throws `SnapshotVersionMismatchError` (`FLM4005`) and leaves the cache untouched. That makes a stale
payload from an old deployment a loud failure rather than a corrupt cache.

See [cache.md](/cache) for the exact `SerializedCache` shape.

## A worked Vite SSR example

This is the shape a Vite SSR host uses. The server entry exports a `render` function; a Node host calls it
per request.

`src/entry-server.ts`:

```ts
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { createFetchTransport } from '@flamme/runtime';
import type { SerializedCache } from '@flamme/runtime';
import { createFlamme } from '@flamme/vue';
import { cacheKeys, defaultKeys } from '$flamme/runtime';
import { Info } from '$flamme';
import App from './App.vue';

export interface RenderedPage {
  readonly html: string;
  readonly payload: SerializedCache;
}

export async function render(url: string): Promise<RenderedPage> {
  const id = Number(new URL(url, 'http://localhost').pathname.replace('/', '')) || 1;

  const flamme = createFlamme({
    fetch: createFetchTransport({ url: 'http://localhost:3000/graphql' }),
    keys: cacheKeys,
    defaultKeys,
  });

  // Fill the cache before rendering. `useQuery` in the tree then seeds synchronously
  // from that cache during render, so the server HTML already has the data.
  await flamme.client.query(Info, { variables: { id } });

  const app = createSSRApp(App);
  app.use(flamme.plugin);

  const html = await renderToString(app);
  const payload = flamme.client.serialize();
  flamme.dispose();

  return { html, payload };
}
```

`src/entry-client.ts`:

```ts
import { createApp } from 'vue';
import { createFetchTransport } from '@flamme/runtime';
import type { SerializedCache } from '@flamme/runtime';
import { createFlamme } from '@flamme/vue';
import { cacheKeys, defaultKeys } from '$flamme/runtime';
import App from './App.vue';

const element = document.getElementById('__FLAMME__');
const snapshot = element?.textContent
  ? (JSON.parse(element.textContent) as SerializedCache)
  : undefined;

const flamme = createFlamme({
  fetch: createFetchTransport({ url: '/graphql' }),
  keys: cacheKeys,
  defaultKeys,
  ...(snapshot === undefined ? {} : { hydrate: snapshot }),
});

createApp(App).use(flamme.plugin).mount('#app');
```

The host embeds the payload in the document:

```ts
import type { RenderedPage } from './entry-server.js';

declare function render(url: string): Promise<RenderedPage>;
declare const req: { readonly url?: string };

const { html, payload } = await render(req.url ?? '/');
const page = `<!doctype html>
<html>
  <head><title>Pokedex</title></head>
  <body>
    <div id="app">${html}</div>
    <script type="application/json" id="__FLAMME__">${JSON.stringify(payload)}</script>
    <script type="module" src="/src/entry-client.ts"></script>
  </body>
</html>`;
```

`JSON.stringify` of the payload is already the value of `SerializedCache`, so the script body is the raw
JSON produced by `serialize` re-encoded once for the HTML. The client parses it and passes it as
`hydrate`, which runs synchronously before mount, so the first client render reads the same values the
server rendered. This is what keeps both passes identical.

On the client the server's `query` did not run, so after hydration the cache is complete and non-stale.
A `useQuery` for the same document and variables is a cache hit unless something marks it stale.

### The Nuxt shape

Not compiled in this repository (it needs Nuxt's own types). The same two rules apply: one container per
request, and hydrate from a payload state before mount.

```ts
// plugins/flamme.ts (illustrative; requires Nuxt types)
import { createFetchTransport } from '@flamme/runtime';
import { createFlamme } from '@flamme/vue';
import { cacheKeys, defaultKeys } from '$flamme/runtime';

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

## The loading path before hydration

`useQuery` seeds its data synchronously from `client.readQuery` on the server and from the hydrated cache
on the client. A document that the server did not prefetch starts with `data: null` and `fetching: true`
on the client, and the first client render differs from the server's. Prefetch every document the tree
needs before `renderToString`, or accept a loading state.

The route loaders do run during a server navigation, so a conventional app does not need that manual
prefetch. Build the same router with a memory history and install `DataLoaderPlugin` before it:

```ts:src/entry-server.ts
import { DataLoaderPlugin } from '@flamme/router';
import { createFlammeRouter, createMemoryHistory } from '@flamme/router/auto';
import App from './pages/+layout.vue';

const { router, dataLoader } = await createFlammeRouter({
  client: flamme.client,
  history: createMemoryHistory(),
});
app.use(DataLoaderPlugin, dataLoader());
app.use(router);
await router.push(url); // the navigation runs every matching route's generated loaders
await router.isReady();
const html = await renderToString(app);
const payload = flamme.client.serialize();
```

A route with no query, and a component-level `useQuery`, still need `client.query(...)` in the server
entry as above: nothing generates a loader for them. See [routing.md](/routing) for the convention
and [router.md](/router) for the explicit API.

## Related pages

- [cache.md](/cache) for `serialize`/`hydrate` semantics and the `SerializedCache` shape.
- [errors.md](/errors) for `SnapshotVersionMismatchError`.
- [getting-started.md](/getting-started) for the client and plugin setup.
