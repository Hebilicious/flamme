# @flamme/router

The bridge between a route and a GraphQL query, built on vue-router's experimental data loaders.

`src/pages/**` is the route table. `flamme()` (or `flammeRoutesPlugin()` in `flamme.config.ts`, for
the CLI) generates one route record per page, each carrying the loader of the query that page
declares, so neither the router nor the page names a document, a variable or the client:

```ts
// src/main.ts — the client is named once
import { DataLoaderPlugin } from '@flamme/router'
import { createFlammeRouter } from '@flamme/router/auto'
import { createApp } from 'vue'
import { createWebHistory } from 'vue-router'
import App from './pages/+layout.vue'
import { createAppClient } from './client.js'

const flamme = createAppClient()
const { router, dataLoader } = await createFlammeRouter({
  client: flamme.client,
  history: createWebHistory(),
})
const app = createApp(App)

app.use(flamme.plugin)
app.use(DataLoaderPlugin, dataLoader()) // before the router
app.use(router)
app.mount('#app')
```

```vue
<!-- src/pages/[[id]].vue — no loader import, no client, no variables getter -->
<script setup lang="ts">
import { usePageQuery } from '@flamme/router/auto'

const { data, errors, fetching, loadNextPage, pageInfo } = usePageQuery()
</script>
```

`src/pages/[[id]].vue` is `/:id?`; the loader's `$id` comes from `params.id`, coerced from the
document's own `Int!` (a param that cannot be coerced falls back to the document's default). The
explicit API below is unchanged and is the **escape hatch** for routes that do not follow the
convention — a hover prefetch, an app with its own route table, a loader with no page.

One route the file tree cannot express (a legacy URL, a redirect) does not need that escape hatch:
`createFlammeRouter({ client, routes: records, handwritten: [record] })` composes hand-written
`FlammeRoute` records with the generated table. A hand-written `name` that matches a generated record
**replaces** it, a `parent` nests under a generated record, `path: ''` is a pathless child (the
route-group shape), and a `path` collision or an unknown `parent` is a diagnostic (`FLM4017`,
`FLM4016`) rather than a route that is silently unreachable.

```ts
// src/loaders.ts — the escape hatch: the one place the query is declared, client included
import { createRouteLoaders, routeLoadersKey, type RouteQueryLoader } from '@flamme/router'
import { Info, type Info$result } from '$flamme'
import { client } from './client'

const loaders = createRouteLoaders(client)

export const info = loaders.query({
  artifact: Info,
  variables: (route) => ({ id: Number(route.params.id ?? 1) }),
})

export interface AppLoaders {
  readonly info: RouteQueryLoader<Info$result>
}
export const LOADERS_KEY = routeLoadersKey<AppLoaders>()
```

## Install

```sh
pnpm add @flamme/router vue-router
```

`vue-router` is pinned to the 5.x line that ships the loaders (`>= 5.0.0`; this package is built
against `5.3.1`). Loaders are experimental in vue-router and carry no semver promise, so this
package is the only place that imports `vue-router/experimental`.

`DataLoaderPlugin` must be registered on the app before the router is installed; the plugin
registers the navigation guards that collect and run the loaders. Pass the error types the app
renders itself as `errors`, so a failed query does not cancel the navigation (see
[Errors and redirects](#errors-and-redirects)).

## `createRouteLoaders(client)`

A loader runs during navigation, outside any component, so it cannot `inject` the client the app
installed. The factory binds the client **once**, at router-creation time, and every loader,
prefetch and fragment prefetch after it takes no client argument:

```ts
import { createRouteLoaders } from '@flamme/router'

const loaders = createRouteLoaders(client) // `client` is a `@flamme/runtime` Client

const info = loaders.query({ artifact: Info, variables: (route) => ({ id: route.params.id }) })
const warm = loaders.prefetch(Info, { id: 25 }) // a whole query
const fragment = loaders.prefetchFragment(SpriteInfo, reference, {
  // one fragment, for a known parent reference
  parent: Info,
  variables: { id: 25 },
})

void warm
void fragment
```

| member | purpose |
| --- | --- |
| `query({ artifact, variables, policy?, enabled? })` | the route loader: list it in `meta.loaders` |
| `prefetch(artifact, variables, { policy?, signal? }?)` | warm a whole query (hover, idle, a guard) |
| `prefetchFragment(fragment, reference, { parent, variables, policy?, signal? })` | warm one fragment for a known parent reference |
| `client` | the client the factory bound |

`variables` is either a static object or a function of the resolved route; `enabled(route)` skips the
request for routes that cannot satisfy a precondition; `policy` overrides the artifact's cache policy
for this loader's request.

`client.queryLoader({ client, … })` remains the client-first form the factory delegates to. Use it
directly only when the client must be named per loader.

## `useRouteQuery(loader)`

The composable returns `useQuery`'s handle — `data`, `errors`, `fetching`, `partial`, `stale`,
`source`, `variables`, `connection`, `pageInfo`, `hasNextPage`, `hasPreviousPage`,
`loadingNextPage`, `loadingPreviousPage`, `loadNextPage()`, `loadPreviousPage()`, `refetch()`,
`store` — with two differences:

- it is built from the loader's artifact, variables and policy, so the page declares nothing; and
- `errors` is a `computed` union of the read's errors and the loader's, deduplicated by message, and
  `loaderError` exposes the loader's `QueryLoaderError` on its own.

Because the handle is `useQuery`, a page renders, pages and refetches exactly as it did before. And
because the loader's request already ran during navigation, mounting the page (and every fragment
child under it) issues **no** further request: the page reads the warm cache.

`DataLoaderPlugin` must be installed (it is what creates the per-router loader entry). A route that
does not list the loader still works: the page's handle triggers the loader at mount, so the first
paint is the loading state and the request is still the loader's one.

## Route params to variables

One function of the route is the whole mapping:

```ts
const info = loaders.query({
  artifact: Info,
  // `/[[id]]` → `{ id }`, with the same fallback the route's `props` function uses
  variables: (route) => ({ id: Number(route.params.id ?? 1) }),
})
```

When the param changes while the route stays the same (`/1` → `/2`), the loader re-runs for the new
variables, the page's handle re-points at the new `(artifact, variables)` store, and the component is
not remounted.

## Fragments resolve warm

A route's colocated fragments are the reason the loader exists. The loader runs the page's query
during navigation, so each child component's `useFragment` reads its own fragment out of the cache
with no request of its own:

```vue
<!-- SpeciesPreview.vue — the child declares only its fragment -->
<script setup lang="ts">
import { useFragment } from '@flamme/vue'
import { graphql } from '$flamme'
import type { SpeciesPreview$key } from '$flamme'

const props = defineProps<{ readonly species: SpeciesPreview$key }>()
const document = graphql(`fragment SpeciesPreview on Species @loading { name id pokedexNumber }`)
const { data, pending } = useFragment(() => props.species, document)
</script>
```

The request count is the proof: one `Info` request for the navigation, then mounting `SpeciesPanel`,
`SpeciesPreview`, `Sprite`, `FavoritePreview` and the rest of the fragment tree adds none — the
loader's single request is what filled every fragment. `apps/pokedex/test/route-query.test.ts`
asserts exactly that, with the real client, a counting transport and the generated artifacts.

## Fragment-aware prefetch

`prefetch` warms a whole query; `prefetchFragment` warms **one fragment** for a known parent
reference (a hover, a modal, a sidebar). A fragment has no request of its own, so the parent document
is part of the call:

```ts
const loaders = createRouteLoaders(client)

// The reference a parent read produced: `{ parent: 'Species:25', variables: {} }`
void loaders.prefetchFragment(SpeciesPreview, { parent: 'Species:25', variables: {} }, {
  parent: Info, // the document whose selection spreads the fragment
  variables: { id: 25 },
})
```

- **Already warm** data is returned without a request: a hover over a record the current page already
  loaded is a cache read.
- **Otherwise** the parent document is fetched and the fragment is re-read; that request is the
  client's own in-flight entry for `(parent hash, variables)`, so it deduplicates against an
  identical read that is already running (a component's `useQuery`, the route's loader, another
  prefetch).
- A failed parent request still resolves when the fragment read produced data, and rethrows only when
  it did not.

## Prefetch outside a route

`prefetch` fills the cache for cases with no loader involved (hover, idle, a guard). Two prefetches
of the same artifact and variables share one request: deduplication is the client's own in-flight
table, so a prefetch that races a component's `useQuery` also joins it.

```ts
const loaders = createRouteLoaders(client)

await loaders.prefetch(Info, { id: 25 })
await loaders.prefetch(Info, { id: 25 }, { policy: 'NetworkOnly' })
```

## Errors and redirects

A query that fails with a transport error, or that settles with any non-`CacheOnly`-miss error,
throws `QueryLoaderError`, which carries the `errors` list and the original `cause`. A `partial`
artifact accepts errors next to the data it resolved, so only a non-partial artifact turns a partial
answer into a failure. vue-router puts the error on the loader's `error` ref and reports it through
`router.onError`; there is no `onDataLoaderError` in the published API. An aborted navigation rethrows
the signal's own reason unchanged so the loader machinery swallows it, and the loader settles rather
than staying in a loading state.

By default a thrown loader error also cancels the navigation. An app that renders failures itself (a
missing record, an error page) passes the error types it expects to `DataLoaderPlugin`:

```ts
import { DataLoaderPlugin, QueryLoaderError } from '@flamme/router'

app.use(DataLoaderPlugin, { router, errors: [QueryLoaderError] })
```

The loader opts into that list with `errors: true` (the adapter's own `defineBasicLoader` call), which
is what vue-router requires before it consults the plugin-level list; without the list, the navigation
still fails exactly as it did before. The failure reaches the page through the handle:
`useRouteQuery(loader)` merges the loader's error into `errors` (deduplicated, so a page whose own
read reports the same GraphQL error renders one message) and exposes it alone as `loaderError`.

```ts
import { reroute } from '@flamme/router'

const info = loaders.query({
  artifact: Info,
  variables: (route) => ({ id: Number(route.params.id ?? 1) }),
  enabled: (route) => {
    if (Number.isNaN(Number(route.params.id))) reroute({ name: 'not-found' })
    return true
  },
})
```

## Why `defineBasicLoader`

The loader wraps vue-router's `defineBasicLoader`, not the Pinia Colada variant. The basic loader is
the only public integration point with no extra peer dependencies, and the client's normalized cache
already owns caching, deduplication and staleness, so a second query cache would be a second source
of truth. `defineColadaLoader` would pull in `pinia` and `@pinia/colada` and cache by query key,
neither of which fits a fragment-first cache.
