---
title: "Nuxt"
group: "Guides"
order: 5
slug: "nuxt"
---

# Nuxt

`@flamme-graphql/nuxt` integrates Flamme with Nuxt 5, Nitro 3, and Vue Vapor. It compiles your `.gql` files and `<fragment lang="graphql">` blocks, registers `@flamme-graphql/content-mapper` and `@flamme-graphql/content-mapper/vue-plugin` (alongside `@vue/content-mapper` when installed) in Nuxt's generated `tsconfig.json`, isolates clients per SSR request, hydrates via Nuxt's payload, auto-imports composables, and wires `vue-router` data loaders onto Nuxt pages.

Nuxt keeps ownership of `app/pages/` and your app registers `DataLoaderPlugin` in a Nuxt plugin, following Vue Router's [Nuxt data loaders guide](https://router.vuejs.org/data-loaders/nuxt.html).

## Setup

### 1. Install packages

```bash
pnpm add @flamme-graphql/nuxt nuxt@5x nitro vue@rc vue-router
pnpm add -D @flamme-graphql/content-mapper @vue/content-mapper typescript
```

Ensure only one copy of `vue-router` (`^5.7.0`) is installed in your lockfile (`pnpm why vue-router`), because duplicate copies create separate `DataLoaderPlugin` registries. See [Compatibility](/compatibility#support-matrix) for the full Nuxt 5 and peer dependency matrix.

### 2. Configure Nuxt and Flamme

```ts:nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@flamme-graphql/nuxt'],
  vue: {
    vapor: true,
  },
  flamme: {
    endpoint: '/graphql',
  },
  experimental: {
    typedPages: true,
  },
});
```

```ts:flamme.config.ts
import { defineConfig } from '@flamme-graphql/core';

export default defineConfig({
  schemaPath: './server/schema.graphql',
  include: ['app/**/*.{gql,graphql,vue,ts,tsx,js,jsx}'],
});
```

The module automatically sets `routing.pagesDir` to Nuxt's pages folder, `routing.layoutsDir` to Nuxt's layouts folder, and `routing.convention` to `'nuxt'`, ignores `**/*.page.ts` and `**/*.layout.ts` from Nuxt's route/layout scanners, and honors your `routing.loaders`, `routing.compose`, and `routing.params`.

### 3. Register `DataLoaderPlugin`

Create `app/plugins/data-loaders.ts` so your app owns non-serializable loader options such as `errors`:

```ts:app/plugins/data-loaders.ts
import { QueryLoaderError } from '@flamme-graphql/router';
import { DataLoaderPlugin, type DataLoaderPluginOptions } from 'vue-router/experimental';

export default defineNuxtPlugin({
  name: 'data-loaders',
  dependsOn: ['nuxt:router'],
  setup(nuxtApp) {
    nuxtApp.vueApp.use(DataLoaderPlugin, {
      router: nuxtApp.vueApp.config.globalProperties.$router,
      isSSR: import.meta.server,
      errors: [QueryLoaderError],
    } satisfies DataLoaderPluginOptions);
  },
});
```

`isSSR: import.meta.server` ensures SSR awaits loaders, and `errors: [QueryLoaderError]` surfaces failed queries via `usePageQuery(Doc).errors` instead of aborting navigation.

## Pages and colocated queries

Place a `<name>.page.gql` (or `.page.graphql`, or programmatic `<name>.page.ts` exporting `Page`) beside any Nuxt page (`.vue`, `.ts`, `.tsx`, `.js`, `.jsx`, `.mts`, or `.mjs`) with the same basename. Plain `.gql` files inside `app/pages/` stay standalone queries (`useQuery`) or fragments (`useFragment`), matching Vite's `+page.gql` boundary:

| Nuxt page                        | Page loader                           | Route                      |
| -------------------------------- | ------------------------------------- | -------------------------- |
| `app/pages/index.vue`            | `app/pages/index.page.gql`            | `/`                        |
| `app/pages/species/[id].vue`     | `app/pages/species/[id].page.gql`     | `/species/:id`             |
| `app/pages/dashboard.tsx`        | `app/pages/dashboard.page.gql`        | `/dashboard`               |
| `app/pages/about.vue`            | `app/pages/about.page.ts` (`Page`)    | `/about`                   |
| `app/pages/generation.vue`       | `app/pages/generation.page.gql`       | `/generation` (parent)     |
| `app/pages/generation/[gen].vue` | `app/pages/generation/[gen].page.gql` | `/generation/:gen` (child) |

Route parameters map and coerce automatically (`$id: Int!` turns `params.id` into an integer). Use `routing.params` to remap differing names. Import the `.page.gql` file directly and pass it to the auto-imported `usePageQuery(Doc)`:

```vue:app/pages/species/[id].vue
<script setup vapor lang="ts">
import Species from './[id].page.gql';

const { data, errors } = usePageQuery(Species);
</script>

<template>
  <h2 v-if="data?.species">{{ data.species.name }}</h2>
</template>
```

At build time, Flamme injects `export { useFlammePage }` into each page with a colocated or inherited loader (into the non-setup `<script>` block for `.vue` SFCs, or appended directly to `.ts`/`.tsx`/`.js`/`.jsx`/`.mts`/`.mjs` page modules) so `DataLoaderPlugin` discovers it alongside any custom `defineBasicLoader` or `defineColadaLoader` exports you write. Inline queries inside `.vue` single-file components remain disallowed (`FLM1027`): page queries live in colocated `*.page.{gql,graphql,ts}` files.

## Static layouts, dynamic layouts, and nested pages

Place `<name>.layout.gql` (or `.layout.graphql` / `.layout.ts` exporting `Page`) beside a Nuxt layout in `app/layouts/` to compose shared chrome data with every page that statically selects that layout:

```vue:app/layouts/default.vue
<script setup vapor lang="ts">
import DefaultChrome from './default.layout.gql';

const { data } = useQuery(DefaultChrome);
</script>

<template>
  <header>{{ data?.site }}</header>
  <slot />
</template>
```

- **Static layouts compose into 1 request:** Pages with no `definePageMeta({ layout })` compose with `app/layouts/default.layout.gql`, and pages with a static string literal (`definePageMeta({ layout: 'admin' })`) compose with `app/layouts/admin.layout.gql`. The layout reads the already-warm cache via `useQuery(LayoutDoc)` with zero extra requests.
- **Runtime-dynamic layouts do not statically compose:** Layouts switched at runtime via `setPageLayout()` or a reactive `<NuxtLayout :name="...">` (or a non-literal `definePageMeta({ layout: expr })`) cannot be merged at build time. Read their data inside the layout with `await useAwaitedQuery(Doc)` (separate request).
- **Multi-level nested shared data:** Nuxt allows one `app/layouts/<name>.vue` per page, and `(group)/` folders only strip URL segments without auto-attaching a layout. Use static `app/layouts/*.layout.gql` for pathless shared chrome, and use Nuxt nested parent pages (`app/pages/generation.vue` rendering `<NuxtPage />` with `generation.page.gql`) for multi-level nested composition.

## Server rendering, payload, and header forwarding

The runtime plugin handles [Server rendering](/ssr) isolation automatically:

- **Per-request client:** Creates one client per SSR request, serializes the cache in `app:rendered` while keeping the client readable for sibling `app:rendered` plugins (such as logging or telemetry), and disposes it at request end (Node `res` `finish`/`close`, Web `Request.signal` `abort`, or Nitro middleware response completion), or keeps the client alive when `@defer` fragments or `@stream` lists remain pending after `app:rendered` until all incremental patches finish or the client disconnects (`FLM4021` if a loader runs outside an app context).
- **Streaming `@defer` and `@stream` SSR:** Registers an H3 v2 / Nitro 3 server middleware (`addServerHandler({ middleware: true })`) that wraps SSR HTML `Response` objects with a streaming `ReadableStream<Uint8Array>`, flushes initial shell data (including `@stream` `initialCount` items) immediately, injects CSP nonce-aware (`event.context.nonce`) `<script>` patch chunks before `</body>`, and auto-attaches `attachDeferredStream` on `app:mounted` in the browser (0 Vapor hydration warnings, 0 duplicate GraphQL requests).
- **Zero-refetch hydration:** Serializes `client.serialize()` into `nuxtApp.payload.flamme` on `app:rendered` and hydrates synchronously before initial client navigation (**0 client requests**).
- **Origin-safe headers:** Forwards `cookie` and `authorization` (`forwardHeaders`) through `$fetch` only to same-origin endpoints by default; allowlist external origins explicitly with `forwardHeadersTo`.

### Setting HTTP status codes on failed reads

```vue:app/pages/species/[id].vue
<script setup vapor lang="ts">
import { HttpError } from '@flamme-graphql/runtime';
import Species from './[id].page.gql';

const { data, errors, loaderError } = usePageQuery(Species);
const event = useRequestEvent();

if (event !== undefined) {
  const cause = loaderError.value?.cause;
  if (cause instanceof HttpError) {
    setResponseStatus(event, cause.status === 401 || cause.status === 403 ? cause.status : 502);
  } else if (errors.value !== null) {
    const codes = new Set(errors.value.map((error) => error.extensions?.code));
    const status = codes.has('UNAUTHENTICATED')
      ? 401
      : codes.has('FORBIDDEN')
        ? 403
        : codes.has('NOT_FOUND')
          ? 404
          : 502;
    setResponseStatus(event, status);
  } else if ((data.value?.species ?? null) === null) {
    setResponseStatus(event, 404);
  }
}
</script>
```

Failed reads write nothing to the serialized cache, so the client retries failed queries while keeping successful layout data cached.

## Prefetching, local-first, and DevTools

`beforeEach` warms target queries in parallel with lazy page chunks via `prefetchOnNavigate`, and `NuxtLink` prefetching warms GraphQL data automatically (`prefetchLinks: false` disables it).

Enable browser-only local-first persistence and offline mutation queuing directly in `nuxt.config.ts` with `flamme.local`:

```ts:nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@flamme-graphql/nuxt'],
  flamme: {
    endpoint: '/graphql',
    local: {
      key: 'my-app.local.v1',
      maxAge: 24 * 60 * 60 * 1000,
      maxBytes: 2 * 1024 * 1024,
    },
  },
});
```

`flamme.local` is forwarded to `createFlamme({ local })` only in browser builds and runtime (`!import.meta.server`), so SSR requests stay strictly request-scoped and never touch browser storage. On hydration, the browser hydrates the fresher SSR payload first, merges only missing records and root links from persisted storage, and restores queued offline mutations on top via `useSyncStatus()` and `useMutation()`. See [Local-first](/local-first).

In `nuxi dev`, the module also registers the Vue/Nuxt DevTools **Flamme GraphQL** inspector and **Flamme Operations** timeline automatically (0 bytes in production; disable via `flamme: { devtools: false }`). See [DevTools](/devtools).

## Customizing the client (`flamme:config`), uploads, and split SSR endpoints

### Split SSR and browser endpoints

When the server reaches the GraphQL API over an internal network URL while browsers hit a public URL or proxy path, set `ssrEndpoint` (or per-client `ssrEndpoints`):

```ts:nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@flamme-graphql/nuxt'],
  flamme: {
    endpoint: '/graphql',
    ssrEndpoint: 'http://api-internal:4000/graphql',
    forwardHeadersTo: ['http://api-internal:4000'],
  },
});
```

`ssrEndpoint` and `ssrEndpoints` live in server-private `runtimeConfig.flamme` (`NUXT_FLAMME_SSR_ENDPOINT`) and are never exposed to the browser bundle. Add any external or internal SSR origin to `forwardHeadersTo` if incoming SSR cookies/authorization headers should be forwarded there.

### Dynamic headers, subscriptions, and `ClientPlugin` hooks

Register a Nuxt plugin with `enforce: 'pre'` that hooks `flamme:config` to attach dynamic per-request headers (sync or async), a subscription transport (`createWebSocketTransport` / `createSseTransport`), custom `ClientPlugin`s, or a custom `fetch` transport per client:

```ts:app/plugins/flamme-config.ts
import { createWebSocketTransport } from '@flamme-graphql/runtime';

export default defineNuxtPlugin({
  enforce: 'pre',
  setup(nuxtApp) {
    nuxtApp.hook('flamme:config', (ctx) => {
      ctx.headers = async () => ({
        authorization: `Bearer ${await getAccessToken()}`,
      });
      if (import.meta.client) {
        ctx.subscribe = createWebSocketTransport({ url: 'wss://api.example.com/graphql' });
      }
      ctx.plugins.push(myErrorReportingPlugin);
    });
  },
});
```

### Embedded value-object merging and multipart uploads

- **`cacheMerge` (`types.<Type>.merge: true`):** `#build/flamme.mjs` imports `cacheMerge` from `$flamme` (or each `$flamme/<client>` barrel) and passes it to `createFlamme({ mergeTypes })` automatically.
- **Multipart `File` / `Blob` uploads:** `createNuxtTransport` detects `File` and `Blob` leaves in `variables` and encodes the request as `FormData` per the GraphQL multipart request specification (`operations`, `map`, and indexed file parts) while stripping `content-type` so `$fetch` emits the multipart boundary automatically.

## Module options and auto-imports

| Option             | Default                       | Purpose                                                                     |
| ------------------ | ----------------------------- | --------------------------------------------------------------------------- |
| `endpoint`         | `'/graphql'`                  | Browser (and default SSR) GraphQL URL (`NUXT_PUBLIC_FLAMME_ENDPOINT`)       |
| `endpoints`        | `{}`                          | Per-client browser (and default SSR) endpoints for multi-client setups      |
| `ssrEndpoint`      | `undefined`                   | Server-only SSR GraphQL URL (`NUXT_FLAMME_SSR_ENDPOINT`, never sent to CSR) |
| `ssrEndpoints`     | `{}`                          | Per-client server-only SSR endpoints for multi-client setups                |
| `forwardHeaders`   | `['cookie', 'authorization']` | Headers forwarded during SSR to same-origin endpoints                       |
| `forwardHeadersTo` | `[]`                          | Additional trusted origins for forwarded headers                            |
| `prefetchLinks`    | `true`                        | Warm route queries when `NuxtLink` prefetches                               |
| `devtools`         | `true`                        | Register Vue/Nuxt DevTools panels in dev                                    |
| `local`            | `false`                       | Browser-only `@flamme-graphql/local` persistence options                    |
| `configFile`       | `'flamme.config.ts'`          | Flamme config path relative to Nuxt root                                    |

Auto-imported composables: `fragmentProp`, `useQuery`, `useFragment`, `useFragments`, `usePaginatedFragment`, `useMutation`, `useSubscription`, `useSyncStatus`, `useAwaitedQuery`, `useFlamme`, `usePageQuery`, and `useRouteQuery`.
