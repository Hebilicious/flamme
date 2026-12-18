---
title: "Nuxt"
group: "Guides"
order: 5
slug: "nuxt"
---

# Nuxt

`@flamme-graphql/nuxt` is the Nuxt module. A Nuxt app lists it, keeps its own `flamme.config.ts`, and writes
no other Flamme wiring: the module builds the documents, creates one client per request, carries the
cache in Nuxt's payload, auto-imports the composables, and gives every page that has a query a loader
the page component exports.

Routing is vue-router's data loaders, set up the way vue-router's
[guide for Nuxt](https://router.vuejs.org/data-loaders/nuxt.html) and its reference app
([posva/nuxt-examples-data-loaders](https://github.com/posva/nuxt-examples-data-loaders)) set them
up. Nuxt owns the route table (`app/pages/`), the **app** owns `DataLoaderPlugin`, and a page's
loaders are exports of the page component. The module never installs `DataLoaderPlugin`.
`apps/nuxt-pokedex` in this repository is that setup, end to end.

## Install

```sh
pnpm add @flamme-graphql/nuxt nuxt vue-router
```

`vue-router` is a peer of `@flamme-graphql/router` (`^5.4.0`), so the app's own copy, the one Nuxt ships, is
the one the generated loaders belong to. Two copies would make two `DataLoaderPlugin`s, and the app's
would not recognize Flamme's loaders. `pnpm why vue-router` in the app shows one version.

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

`flamme.config.ts` stays the one source of truth for the compiler. The module sets only what Nuxt
decides: `routing.pagesDir` is Nuxt's pages directory and `routing.convention` is `'nuxt'`. Every
other routing option you set (`loaders`, `compose`, `params`) is kept.

## The data-loader plugin the app owns

The app installs `DataLoaderPlugin` in a plain Nuxt plugin, as the guide does. The guide chooses a
plugin over a module because options such as `selectNavigationResult` and the error handlers cannot be
serialized into `nuxt.config.ts`:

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

A page rendered without it fails with "DataLoaderPlugin is not installed on this app", which names
this plugin.

| Option   | What to pass                                                                                                                                                                                         |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `isSSR`  | `import.meta.server`, so the loaders run in the server navigation and the server renders their data.                                                                                                 |
| `errors` | `[QueryLoaderError]`, so a page whose query fails renders its own error state (`usePageQuery().errors`) instead of cancelling the navigation. Leave it out and a failed query aborts the navigation. |

## Pages and their documents

A page declares its query in the document **beside it, with its own name**:

| Page                             | Its document                     | Route                          |
| -------------------------------- | -------------------------------- | ------------------------------ |
| `app/pages/index.vue`            | `app/pages/index.gql`            | `/`                            |
| `app/pages/species/[id].vue`     | `app/pages/species/[id].gql`     | `/species/:id`                 |
| `app/pages/generation.vue`       | `app/pages/generation.gql`       | `/generation` (a parent page)  |
| `app/pages/generation/[gen].vue` | `app/pages/generation/[gen].gql` | `/generation/:gen` (its child) |

The document's variables are read from the route's params by name and coerced by the variable's
type: `$id: Int!` reads `params.id` as a number. `routing.params` renames a param for one route, keyed
by the route's pattern (`'/species/:id': { id: 'speciesId' }`). Two pages may both be `[id].vue`, so
two documents may both be `[id].gql`: nothing imports a page's document by path, and the compiler does
not report them as ambiguous (`FLM1010` skips the pages directory).

The page reads its query with `usePageQuery()`, auto-imported:

```vue:app/pages/species/[id].vue
<script setup lang="ts">
import type { Species$result } from '$flamme';

const { data, errors } = usePageQuery<Species$result>();
</script>

<template>
  <h2 v-if="data?.species">{{ data.species.name }}</h2>
</template>
```

`usePageQuery()` is typed against every page's data, so a page names its own (`Species$result`); the
type argument is checked against the app's pages. Each page's generated module also exports a
`usePageQuery` typed to that page alone (`$flamme/pages/species__id_`).

### What the build adds to the page

For each page with a query, the generator writes a loader module under `.flamme/pages/` (it builds the
page's loaders with `defineFlammePage` from `@flamme-graphql/router/auto`), and the Vite plugin adds its loader to the page component's non-setup `<script>` block, the way the guide exports a
loader by hand:

```vue
<!-- app/pages/species/[id].vue, as the bundler sees it -->
<script lang="ts">
import { useFlammePage } from "$flamme/pages/species__id_";
export { useFlammePage };
</script>
```

The app's `DataLoaderPlugin` collects it from the lazy page component's exports, which is the lookup
it does for any loader, and `usePageQuery()` finds the page's read through the same exports. A page
that already has a `<script>` block keeps it, and the export is appended.

### Mixing loaders on one page

A page can export loaders of its own beside Flamme's, and one navigation runs them all:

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

`useTrainerNote` is vue-router's own `defineBasicLoader`. A `defineColadaLoader` loader mixes the same
way.

## Nested pages instead of layouts

Nuxt's `layouts/` are not route records, so a layout cannot have a loader. What Flamme calls a
layout document is a **parent page** in Nuxt: `generation.vue` renders `<NuxtPage />`, and every page
under `generation/` is its child. A parent page's document and its child's compose into **one**
request for the navigation (`routing.compose: 'route'`, the default): the child's composed loader
carries both, and both pages read their own documents from it.

A component in `layouts/` reads its data with a query it owns, awaited so the server renders it:

```vue:app/layouts/default.vue
<script setup lang="ts">
const { data } = await useAwaitedQuery(DexSize);
</script>
```

The layout's document is an ordinary `.gql` file outside the pages directory
(`app/documents/DexSize.gql`), and `DexSize` is auto-imported with every other document of the
generated barrel.

## Server rendering and the payload

The module's runtime plugin follows the [Server rendering](/ssr) rules with Nuxt's own machinery:

- **One client per request.** The plugin creates the container (`createFlamme`) once per server
  request and disposes it when the request ends, however it ends: a rendered page (after its cache
  went into the payload), a redirect, an error page, a streamed render (`experimental.ssrStreaming`)
  that finished or failed, or a client that went away. An error does not dispose it early: Nuxt
  still renders the error page with the app, and that render serializes the cache as any other. In
  the browser it creates one for the app.
- **The client inside a loader.** vue-router runs every loader inside `app.runWithContext()`, so a
  generated loader injects the client of the app it runs in. The loaders are module values shared by
  every request a server renders; each keeps its cache view per client, so two requests rendering at
  once never share data. A loader called outside any injection context throws `FLM4021`.
- **The payload.** On `app:rendered` the plugin writes `client.serialize()` into
  `nuxtApp.payload.flamme`, which Nuxt serializes with devalue. In the browser the container
  hydrates it as it is created, before the router's first navigation runs a loader, so a page whose
  loader ran on the server answers from the cache with **0 requests**.
- **Requests.** The client posts through Nuxt's `$fetch`, so a relative endpoint is served in process
  on the server. The incoming request's `cookie` and `authorization` headers (`forwardHeaders`) are
  forwarded **only to the app's own origin**: a relative endpoint, or an absolute one on the incoming
  request's origin. An endpoint on another origin receives none of them unless the app names that
  origin in `forwardHeadersTo`, the same rule Nuxt's `useFetch` follows, so a user's credentials never
  reach a third-party API by default.

### A page whose read fails

With `errors: [QueryLoaderError]` a failed read renders the page's own error state
(`usePageQuery().errors`). The status is the page's to decide, because only the page knows what the
failure means; a page that renders "not found" says so on the server:

```vue:app/pages/species/[id].vue
<script setup lang="ts">
import type { Species$result } from '$flamme';

const { data, errors } = usePageQuery<Species$result>();
const event = useRequestEvent();
if (event !== undefined && (errors.value !== null || (data.value?.species ?? null) === null)) {
  setResponseStatus(event, 404);
}
</script>
```

Without that the error page answers 200. The payload carries the cache, and a failed read wrote
nothing to it, so the browser's first navigation sends that document again: a failure is retried on
hydration rather than replayed from the server. A read that succeeded, the layout's included, is not
sent again.

## Navigations and prefetching

`DataLoaderPlugin` runs a navigation's loaders once the page components have loaded. The module also
starts the navigation's reads in `beforeEach` (`prefetchOnNavigate`), from the page key Nuxt's route
record carries (`meta.flammePage`), so the request is on the wire while the page chunk downloads and
the loader joins it. A navigation that a newer one supersedes aborts its request.

`NuxtLink`'s prefetch also warms the target page's reads with `prefetchRoute`, so a click on a
prefetched link is a cache read. `NuxtLink`'s `prefetchOn` decides when a link prefetches; set the
module's `prefetchLinks: false` to keep it to components.

`routing.loaders: 'background'` makes every generated loader lazy: the navigation commits without
waiting and the page renders its pending state. The server awaits it anyway.

## Module options

| Option             | Default                       | Meaning                                                                                                                           |
| ------------------ | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `endpoint`         | `'/graphql'`                  | The endpoint the client posts to; `runtimeConfig.public.flamme.endpoint` (`NUXT_PUBLIC_FLAMME_ENDPOINT`) overrides it at runtime. |
| `endpoints`        | `{}`                          | One endpoint per client of a multi-client project, by client name.                                                                |
| `forwardHeaders`   | `['cookie', 'authorization']` | The incoming request's headers a server request forwards, to the app's own origin only.                                           |
| `forwardHeadersTo` | `[]`                          | Other origins that also receive the forwarded headers (`['https://api.example.com']`).                                            |
| `prefetchLinks`    | `true`                        | Whether `NuxtLink`'s prefetch warms the target page's reads.                                                                      |
| `configFile`       | `flamme.config.ts`            | The Flamme config file, relative to the Nuxt root.                                                                                |

The composables auto-imported are `useQuery`, `useFragment`, `usePaginatedFragment`, `useMutation`,
`useSubscription`, `useAwaitedQuery`, `useFlamme`, `usePageQuery` and `useRouteQuery`, and so is every
document of the generated barrel (`$flamme`, or `$flamme/<client>` per client), by its name. The list
of documents is read when Nuxt builds its imports, so a document added under `nuxi dev` is
auto-imported after a restart. `graphql()` is not auto-imported: the compiler binds a `graphql` tag
through its `$flamme` import, so a component that declares a fragment imports it. `$flamme` is
aliased to the generated directory and its files are part of Nuxt's generated `tsconfig`, and
`nuxi prepare` (so `nuxi typecheck`) runs the codegen.

## Limits

- A page's query has to be in the document beside it: an inline query in a component is still
  `FLM1027`, and only `.vue` pages get a generated loader. A `.tsx` (or `.ts`, `.jsx`, `.js`) page
  with a document beside it is reported at build time (`FLM3017`).
- `@flamme-graphql/local` is not wired by the module; persistence must not run during a server render.
- There is no Nuxt DevTools tab, and no helper yet for running a document from a Nitro server route.
- `@defer` keeps the server-render limit [Server rendering](/ssr) describes: a route loader settles
  on the first payload.
