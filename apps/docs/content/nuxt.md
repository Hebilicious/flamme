---
title: "Nuxt"
group: "Guides"
order: 5
slug: "nuxt"
---

# Nuxt

`@flamme-graphql/nuxt` integrates Flamme with Nuxt 5, Nitro 3, and Vue Vapor. It compiles your `.gql` files and `<fragment lang="graphql">` blocks, registers `@flamme-graphql/content-mapper` in Nuxt's generated `tsconfig.json`, isolates clients per SSR request, hydrates via Nuxt's payload, auto-imports composables, and wires `vue-router` data loaders onto Nuxt pages.

Nuxt keeps ownership of `app/pages/` and your app registers `DataLoaderPlugin` in a Nuxt plugin, following Vue Router's [Nuxt data loaders guide](https://router.vuejs.org/data-loaders/nuxt.html).

## Setup

### 1. Install packages

```bash
pnpm add @flamme-graphql/nuxt nuxt@5x nitro vue@rc vue-router
pnpm add -D @flamme-graphql/content-mapper @vue/content-mapper typescript
```

Ensure only one copy of `vue-router` (`^5.7.0`) is installed in your lockfile (`pnpm why vue-router`), because duplicate copies create separate `DataLoaderPlugin` registries.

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
  include: ['app/**/*.{gql,graphql,vue}'],
});
```

The module automatically sets `routing.pagesDir` to Nuxt's pages folder and `routing.convention` to `'nuxt'`, while honoring your `routing.loaders`, `routing.compose`, and `routing.params`.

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

Place a `.gql` (or `.graphql`) file beside any Nuxt page with the same basename:

| Nuxt page                        | Colocated query                  | Route                      |
| -------------------------------- | -------------------------------- | -------------------------- |
| `app/pages/index.vue`            | `app/pages/index.gql`            | `/`                        |
| `app/pages/species/[id].vue`     | `app/pages/species/[id].gql`     | `/species/:id`             |
| `app/pages/generation.vue`       | `app/pages/generation.gql`       | `/generation` (parent)     |
| `app/pages/generation/[gen].vue` | `app/pages/generation/[gen].gql` | `/generation/:gen` (child) |

Route parameters map and coerce automatically (`$id: Int!` turns `params.id` into an integer). Use `routing.params` to remap differing names. Import the `.gql` file directly and pass it to the auto-imported `usePageQuery(Doc)`:

```vue:app/pages/species/[id].vue
<script setup vapor lang="ts">
import Species from './[id].gql';

const { data, errors } = usePageQuery(Species);
</script>

<template>
  <h2 v-if="data?.species">{{ data.species.name }}</h2>
</template>
```

At build time, Flamme injects `export { useFlammePage }` into each page with a colocated query so `DataLoaderPlugin` discovers it alongside any custom `defineBasicLoader` or `defineColadaLoader` exports you write in `<script lang="ts">`.

## Nested pages vs Nuxt layouts

Nuxt's `app/layouts/` are not Vue Router records, so they cannot carry route loaders. For shared route data that composes into one request, use a parent page (`app/pages/generation.vue` rendering `<NuxtPage />` with `generation.gql`). For data inside `app/layouts/`, await a standalone `.gql` document with `useAwaitedQuery()`:

```vue:app/layouts/default.vue
<script setup vapor lang="ts">
import DexSize from '~/documents/DexSize.gql';

const { data } = await useAwaitedQuery(DexSize);
</script>
```

## Server rendering, payload, and header forwarding

The runtime plugin handles [Server rendering](/ssr) isolation automatically:

- **Per-request client:** Creates one client per SSR request and disposes it when rendering ends, or keeps the client alive when `@defer` streams remain pending after `app:rendered` until all deferred patches finish or the client disconnects (Node `res` `finish`/`close` or Web `Request.signal` `abort`, `FLM4021` if a loader runs outside an app context).
- **Streaming `@defer` SSR:** Registers an H3 v2 / Nitro 3 server middleware (`addServerHandler({ middleware: true })`) that wraps SSR HTML `Response` objects with a streaming `ReadableStream<Uint8Array>`, injects CSP nonce-aware (`event.context.nonce`) `<script>` patch chunks before `</body>`, and auto-attaches `attachDeferredStream` on `app:mounted` in the browser (0 Vapor hydration warnings, 0 duplicate GraphQL requests).
- **Zero-refetch hydration:** Serializes `client.serialize()` into `nuxtApp.payload.flamme` on `app:rendered` and hydrates synchronously before initial client navigation (**0 client requests**).
- **Origin-safe headers:** Forwards `cookie` and `authorization` (`forwardHeaders`) through `$fetch` only to same-origin endpoints by default; allowlist external origins explicitly with `forwardHeadersTo`.

### Setting HTTP status codes on failed reads

```vue:app/pages/species/[id].vue
<script setup vapor lang="ts">
import { HttpError } from '@flamme-graphql/runtime';
import Species from './[id].gql';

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

## Prefetching and DevTools

`beforeEach` warms target queries in parallel with lazy page chunks via `prefetchOnNavigate`, and `NuxtLink` prefetching warms GraphQL data automatically (`prefetchLinks: false` disables it). In `nuxi dev`, the module also registers the Vue/Nuxt DevTools **Flamme GraphQL** inspector and **Flamme Operations** timeline automatically (0 bytes in production; disable via `flamme: { devtools: false }`). See [DevTools](/devtools).

## Module options and auto-imports

| Option             | Default                       | Purpose                                                       |
| ------------------ | ----------------------------- | ------------------------------------------------------------- |
| `endpoint`         | `'/graphql'`                  | GraphQL URL (runtime override: `NUXT_PUBLIC_FLAMME_ENDPOINT`) |
| `endpoints`        | `{}`                          | Per-client endpoints for multi-client setups                  |
| `forwardHeaders`   | `['cookie', 'authorization']` | Headers forwarded during SSR to same-origin endpoints         |
| `forwardHeadersTo` | `[]`                          | Additional trusted origins for forwarded headers              |
| `prefetchLinks`    | `true`                        | Warm route queries when `NuxtLink` prefetches                 |
| `devtools`         | `true`                        | Register Vue/Nuxt DevTools panels in dev                      |
| `configFile`       | `'flamme.config.ts'`          | Flamme config path relative to Nuxt root                      |

Auto-imported composables: `fragmentProp`, `useQuery`, `useFragment`, `useFragments`, `usePaginatedFragment`, `useMutation`, `useSubscription`, `useAwaitedQuery`, `useFlamme`, `usePageQuery`, and `useRouteQuery`.

## Current limitations

Page queries must live beside `.vue` pages (`FLM1027` for inline operations; `FLM3017` for `.ts`/`.tsx` pages). `@flamme-graphql/local` persistence is browser-only and configured manually, and `@stream` list chunks still await completion on SSR ([Server rendering](/ssr#defer-during-ssr)).
