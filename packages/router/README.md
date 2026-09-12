# @houdini-vue/router

The bridge between a route and a GraphQL query, built on vue-router's experimental data loaders.
It wires a route's navigation to `client.query`, so a page's `useQuery` finds the cache already
warm when it renders.

## Install

```sh
pnpm add @houdini-vue/router vue-router
```

`vue-router` is pinned to the 5.x line that ships the loaders (`>= 5.0.0`; this package is built
against `5.3.1`). Loaders are experimental in vue-router and carry no semver promise, so this
package is the only place that imports `vue-router/experimental`.

## Install the plugin

`DataLoaderPlugin` must be registered on the app before the router is installed; the plugin
registers the navigation guards that collect and run the loaders. Pass the error types the app
renders itself as `errors`, so a failed query does not cancel the navigation (see
[Errors and redirects](#errors-and-redirects)).

```ts
import { createApp } from 'vue'
import { createRouter, createWebHistory } from 'vue-router'
import { DataLoaderPlugin, QueryLoaderError } from '@houdini-vue/router'
import { App } from './App'
import { routes } from './routes'

const app = createApp(App)
const router = createRouter({ history: createWebHistory(), routes })

app.use(DataLoaderPlugin, { router, errors: [QueryLoaderError] })
app.use(router)
app.mount('#app')
```

## Define a loader

`queryLoader` takes an options object: a loader runs during navigation, outside any component, so it
has no injection context and the client is passed explicitly. The loader's `data` is a stable
reactive object backed by the client's cache.

```ts
// src/routes/[id]/+page.ts
import { queryLoader } from '@houdini-vue/router'
import { Info } from '$houdini-vue'
import { client } from '../../client'

export const useInfo = queryLoader({
  client,
  artifact: Info,
  // Static variables, or a function of the resolved route.
  variables: (route) => ({ id: Number(route.params.id ?? 1) }),
  // Skip the request for routes that cannot satisfy a precondition.
  enabled: (route) => route.params.id !== undefined,
})
```

Export the loader from the page module, or list it in the route record's `meta.loaders`, so the
navigation guard discovers it (`meta.loaders` is what the Pokédex app uses, because its route
component is imported statically).

```ts
// src/router.ts
import { queryLoader } from '@houdini-vue/router'
import { createRouter, createWebHistory } from 'vue-router'
import { Info } from '$houdini-vue'
import { client } from './client'
import SpeciesPage from './pages/SpeciesPage.vue'

const info = queryLoader({
  client,
  artifact: Info,
  variables: (route) => ({ id: Number(route.params.id ?? 1) }),
})

export const router = createRouter({
  history: createWebHistory(),
  routes: [{ path: '/:id?', component: SpeciesPage, meta: { loaders: [info] } }],
})
```

```vue
<!-- src/pages/SpeciesPage.vue -->
<script setup lang="ts">
import { useQuery } from '@houdini-vue/vue'
import { Info } from '$houdini-vue'

// The loader's request marked the shared store started during navigation, so this read renders that
// request and issues none of its own.
const { data } = useQuery(Info, () => ({ id: 1 }))
</script>
```

Reading the loader's own `error` is what makes a failed read visible: because the loader's request is
the store's first send, `useQuery` never issues a second one to discover the failure.

## Prefetch outside a route

`prefetch` fills the cache for cases with no loader involved (hover, idle, a guard). Two prefetches
of the same artifact and variables share one request: deduplication is the client's own in-flight
table, so a prefetch that races a component's `useQuery` also joins it.

```ts
import { prefetch } from '@houdini-vue/router'
import { Info } from '$houdini-vue'
import { client } from './client'

await prefetch(client, Info, { id: 25 })
await prefetch(client, Info, { id: 25 }, { policy: 'NetworkOnly' })
```

## Errors and redirects

A query that fails with a transport error, or that settles with any non-`CacheOnly`-miss error,
throws `QueryLoaderError`, which carries the `errors` list and the original `cause`. A `partial`
artifact accepts errors next to the data it resolved, so only a non-partial artifact turns a partial
answer into a failure. vue-router puts the error on the loader's `error` ref and reports it through
`router.onError`; there is no `onDataLoaderError` in the published API. An aborted navigation rethrows
the signal's own reason unchanged so the loader machinery swallows it.

By default a thrown loader error also cancels the navigation. An app that renders failures itself (a
missing record, an error page) passes the error types it expects to `DataLoaderPlugin`:

```ts
import { DataLoaderPlugin, QueryLoaderError } from '@houdini-vue/router'

app.use(DataLoaderPlugin, { router, errors: [QueryLoaderError] })
```

The loader opts into that list with `errors: true` (the adapter's own `defineBasicLoader` call), which
is what vue-router requires before it consults the plugin-level list; without the list, the navigation
still fails exactly as it did before. The failure stays on the loader's `error` ref, so the page can
render it: a loader's request is the store's first send, and the page's `useQuery` will not send a
second one to discover the failure itself.

```ts
import { QueryLoaderError, reroute } from '@houdini-vue/router'

export const useInfo = queryLoader({
  client,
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
