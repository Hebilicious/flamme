---
title: "Nuxt"
group: "Guides"
order: 5
slug: "nuxt"
---

# Nuxt

`@flamme-graphql/nuxt` integrates Flamme with Nuxt 4+: it compiles your GraphQL documents, creates an isolated client per SSR request, serializes the normalized cache into Nuxt's payload, auto-imports composables and documents, and wires `vue-router` data loaders onto your Nuxt pages.

Nuxt keeps ownership of `app/pages/` and your app installs `DataLoaderPlugin` in a Nuxt plugin, following Vue Router's [Nuxt data loaders guide](https://router.vuejs.org/data-loaders/nuxt.html).

## Setup

### 1. Install packages

```bash
pnpm add @flamme-graphql/nuxt nuxt vue-router
```

Ensure only a single copy of `vue-router` (`^5.4.0`) is installed in your lockfile (`pnpm why vue-router`). Duplicate copies create separate `DataLoaderPlugin` instances that cannot see each other's loaders.

### 2. Configure Nuxt and Flamme

Add `@flamme-graphql/nuxt` to `nuxt.config.ts` and keep your compiler configuration in `flamme.config.ts`:

```ts:nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@flamme-graphql/nuxt'],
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
  include: ['app/**/*.{vue,ts,gql}'],
});
```

`flamme.config.ts` remains the single source of truth for your schema and compiler options. The Nuxt module automatically sets `routing.pagesDir` to Nuxt's pages directory and `routing.convention` to `'nuxt'`, while preserving your `routing.loaders`, `routing.compose`, and `routing.params` settings.

### 3. Register `DataLoaderPlugin`

Create `app/plugins/data-loaders.ts` so your app owns `DataLoaderPlugin` (allowing non-serializable options like `errors` and `selectNavigationResult`):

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

- `isSSR: import.meta.server`: runs loaders during SSR so server HTML includes fetched data.
- `errors: [QueryLoaderError]`: lets failed page queries render your page's error state via `usePageQuery().errors` instead of aborting navigation.

Omitting this plugin throws `"DataLoaderPlugin is not installed on this app"` when a page loads.

## Pages and colocated queries

Place a `.gql` (or `.graphql`) file beside any Nuxt page with the same basename:

| Nuxt page                        | Colocated query                  | Route                           |
| -------------------------------- | -------------------------------- | ------------------------------- |
| `app/pages/index.vue`            | `app/pages/index.gql`            | `/`                             |
| `app/pages/species/[id].vue`     | `app/pages/species/[id].gql`     | `/species/:id`                  |
| `app/pages/generation.vue`       | `app/pages/generation.gql`       | `/generation` (parent page)     |
| `app/pages/generation/[gen].vue` | `app/pages/generation/[gen].gql` | `/generation/:gen` (child page) |

Route parameters automatically map to matching GraphQL variables and coerce by GraphQL type (for example, `$id: Int!` parses `params.id` as an integer). Use `routing.params` in `flamme.config.ts` to remap mismatched names (`'/species/:id': { id: 'speciesId' }`). Multiple subdirectories can each contain `[id].gql` without triggering duplicate-name errors (`FLM1010` skips the pages directory).

Read the page's data using the auto-imported `usePageQuery()`:

```vue:app/pages/species/[id].vue
<script setup lang="ts">
import type { Species$result } from '$flamme';

const { data, errors } = usePageQuery<Species$result>();
</script>

<template>
  <h2 v-if="data?.species">{{ data.species.name }}</h2>
</template>
```

You can also import a page-specific typed `usePageQuery` directly from its generated module (`$flamme/pages/species__id_`).

### How loaders attach to pages

For every page with a colocated query, Flamme generates a loader module under `.flamme/pages/` using `defineFlammePage` from `@flamme-graphql/router/auto` and injects its export into the page's non-setup `<script>` block at build time:

```vue
<!-- Generated virtual export added to app/pages/species/[id].vue -->
<script lang="ts">
import { useFlammePage } from "$flamme/pages/species__id_";
export { useFlammePage };
</script>
```

`DataLoaderPlugin` discovers `useFlammePage` automatically alongside any custom loaders you export yourself:

```vue:app/pages/mixed/[id].vue
<script lang="ts">
import { useTrainerNote } from '~/loaders/trainer';
export { useTrainerNote };
</script>

<script setup lang="ts">
import type { MixedSpecies$result } from '$flamme';

const { data } = usePageQuery<MixedSpecies$result>();
const { data: note } = useTrainerNote();
</script>
```

Both `defineBasicLoader` and `defineColadaLoader` compose cleanly with Flamme page loaders in the same navigation.

## Nested pages vs Nuxt layouts

Nuxt's `app/layouts/` are not Vue Router records, so they cannot carry route loaders:

- **For shared route data that composes into one request:** use a **parent page** (`app/pages/generation.vue` rendering `<NuxtPage />` with `generation.gql`). With the default `routing.compose: 'route'`, navigating to `/generation/1` merges `generation.gql` and `generation/[gen].gql` into a single GraphQL request.
- **For data inside `app/layouts/`:** put the query in a regular document file (such as `app/documents/DexSize.gql`) and await it with `useAwaitedQuery()` so SSR waits for it:

```vue:app/layouts/default.vue
<script setup lang="ts">
const { data } = await useAwaitedQuery(DexSize);
</script>
```

## Server rendering, payload, and header forwarding

The module's runtime plugin implements all [Server rendering](/ssr) safeguards automatically:

- **Per-request isolation:** Calls `createFlamme()` once per SSR request and disposes it when the request completes (normal render, redirect, error page, SSR stream finish/failure, or client disconnect). Because Vue Router runs loaders inside `app.runWithContext()`, shared loader modules always inject the active request's client (calling a loader outside an app context throws `FLM4021`).
- **Zero-refetch hydration:** On `app:rendered`, the plugin stores `client.serialize()` in `nuxtApp.payload.flamme`. In the browser, the client hydrates synchronously before initial navigation, so server-loaded routes render with **0 client GraphQL requests**.
- **Origin-safe header forwarding:** Requests go through Nuxt's `$fetch` (running relative endpoints like `/graphql` in-process on the server). Incoming `cookie` and `authorization` headers (`forwardHeaders`) forward **only to the app's own origin** by default. To forward them to an external API origin, explicitly allowlist it in `forwardHeadersTo`.

### Setting HTTP status codes on failed reads

When `errors: [QueryLoaderError]` is enabled, set the HTTP response status inside the page by distinguishing missing entities (`404`) from authentication (`401`/`403`) and upstream transport or server failures (`502`/`5xx`):

```vue:app/pages/species/[id].vue
<script setup lang="ts">
import { HttpError } from '@flamme-graphql/runtime';
import type { Species$result } from '$flamme';

const { data, errors, loaderError } = usePageQuery<Species$result>();
const event = useRequestEvent();

if (event !== undefined) {
  const cause = loaderError.value?.cause;
  if (cause instanceof HttpError) {
    setResponseStatus(event, cause.status === 401 || cause.status === 403 ? cause.status : 502);
  } else if (errors.value !== null) {
    const codes = new Set(errors.value.map((error) => error.extensions?.code));
    if (codes.has('UNAUTHENTICATED')) {
      setResponseStatus(event, 401);
    } else if (codes.has('FORBIDDEN')) {
      setResponseStatus(event, 403);
    } else if (codes.has('NOT_FOUND')) {
      setResponseStatus(event, 404);
    } else {
      setResponseStatus(event, 502);
    }
  } else if ((data.value?.species ?? null) === null) {
    setResponseStatus(event, 404);
  }
}
</script>
```

Failed reads write nothing to the serialized cache, so the browser automatically retries a failed query on hydration while keeping successful queries (such as layout data) cached.

## Navigation and link prefetching

- **Parallel chunk + data loading:** A `beforeEach` hook calls `prefetchOnNavigate` using `meta.flammePage`, starting the GraphQL query while the lazy page chunk downloads. The loader joins the in-flight request, and superseded navigations abort cleanly.
- **`NuxtLink` prefetching:** When `NuxtLink` prefetches a route (controlled by `NuxtLink`'s `prefetchOn`), Flamme also runs `prefetchRoute` to warm its GraphQL data. Set `prefetchLinks: false` in `nuxt.config.ts` to disable data prefetching on links.
- **Background navigation:** Setting `routing.loaders: 'background'` in `flamme.config.ts` commits client navigations immediately without blocking on data (SSR still awaits loaders).

## DevTools

In development (`nuxi dev`), `@flamme-graphql/nuxt` enables Flamme's Vue DevTools integration on the client automatically and keeps it off during SSR. Open Nuxt DevTools and navigate to the embedded Vue DevTools **Inspectors** (**Flamme GraphQL**) and **Timeline** (**Flamme Operations**) panels to inspect normalized records, Base/Optimistic/Local cache layers, active queries/fragments/subscriptions, recent operations, and outbox state.

Flamme respects Nuxt's top-level `devtools` config (`devtools: { enabled: false }`) and also accepts `flamme: { devtools: false }` to disable it independently. Production builds (`nuxi build`) tree-shake all DevTools code to 0 bytes. See [DevTools](/devtools) for full details.

## Module options and auto-imports

| Option             | Default                       | Description                                                                                                              |
| ------------------ | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `endpoint`         | `'/graphql'`                  | GraphQL endpoint URL. Overridable at runtime via `runtimeConfig.public.flamme.endpoint` (`NUXT_PUBLIC_FLAMME_ENDPOINT`). |
| `endpoints`        | `{}`                          | Per-client endpoints for multi-client projects, keyed by client name.                                                    |
| `forwardHeaders`   | `['cookie', 'authorization']` | Incoming request headers forwarded during SSR to same-origin endpoints.                                                  |
| `forwardHeadersTo` | `[]`                          | Additional trusted origins allowed to receive forwarded headers (e.g. `['https://api.example.com']`).                    |
| `prefetchLinks`    | `true`                        | Warm target route queries when `NuxtLink` prefetches a link.                                                             |
| `devtools`         | `true`                        | Register the Flamme GraphQL inspector in Vue/Nuxt DevTools during development (tree-shaken in production).               |
| `configFile`       | `'flamme.config.ts'`          | Path to your Flamme config file relative to the Nuxt root.                                                               |

### Auto-imported APIs

The module auto-imports:

- **Composables:** `useQuery`, `useFragment`, `usePaginatedFragment`, `useMutation`, `useSubscription`, `useAwaitedQuery`, `useFlamme`, `usePageQuery`, and `useRouteQuery`.
- **Compiled documents:** Every operation and fragment exported from `$flamme` (or `$flamme/<client>`). Note that Nuxt collects auto-imports at startup, so adding a brand-new document during `nuxi dev` requires a dev server restart for auto-import pickup.
- **Explicit import required for `graphql()`:** Import `graphql` from `$flamme` explicitly in components that declare inline fragments, because the compiler resolves `graphql()` tags via their `$flamme` import binding.

The module also wires the `$flamme` alias, adds `.flamme/**/*.ts` to Nuxt's generated `tsconfig.json`, and runs codegen automatically during `nuxi prepare` (and `nuxi typecheck`).

## Current limitations

- **Vue pages only for colocated loaders:** Page queries must live beside `.vue` pages (inline queries inside components trigger `FLM1027`; colocating queries with `.tsx`, `.ts`, `.jsx`, or `.js` pages fails with `FLM3017`).
- **No built-in `@flamme-graphql/local` wiring:** Persistence must run only in the browser and is not enabled automatically by the Nuxt module.
- **No Nitro server helper yet.**
- **`@defer` during SSR:** Route loaders still settle on the first payload (see [Server rendering](/ssr#defer-during-ssr)).
