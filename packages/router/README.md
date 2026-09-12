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
registers the navigation guards that collect and run the loaders.

```ts
import { createApp } from 'vue'
import { createRouter, createWebHistory } from 'vue-router'
import { DataLoaderPlugin } from '@houdini-vue/router'
import { App } from './App'
import { routes } from './routes'
import { client } from './client'

const app = createApp(App)
const router = createRouter({ history: createWebHistory(), routes })

app.use(DataLoaderPlugin, { router })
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

Export the loader from the page module (or list it in `meta.loaders`) so the navigation guard
discovers it.

```vue
<!-- src/routes/[id]/+page.vue -->
<script setup lang="ts">
import { useQuery } from '@houdini-vue/vue'
import { Info } from '$houdini-vue'
import { useInfo } from './+page'

// The loader already seeded the cache during navigation; this is a cache hit, not a request.
const { data } = useQuery(Info, () => ({ id: 1 }))
const { data: routeData, isLoading, error, reload } = useInfo()
</script>
```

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

A query that fails with a GraphQL or transport error throws `QueryLoaderError`, which carries the
`errors` list and the original `cause`. vue-router puts it on the loader's `error` ref and reports it
through `router.onError`; there is no `onDataLoaderError` in the published API. An aborted navigation
rethrows the signal's own reason unchanged so the loader machinery swallows it.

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
