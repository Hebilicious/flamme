---
title: "Router integration (explicit API)"
description: "Build custom Vue Router tables, mix hand-written routes with generated routes, and trigger route, query, or fragment prefetching manually."
group: "Guides"
order: 3
slug: "router"
---

# Router integration (explicit API)

Most Flamme apps use the file-based convention in `src/pages/**` with `usePageQuery(Doc)` ([Routing and route loaders](/routing)). Use the explicit API here when you maintain a manual Vue Router table, mix hand-written routes into generated routes, or prefetch links and fragments imperatively.

Both layers share the same runtime: loaders seed the normalized cache during navigation, and `usePageQuery(Doc)` is simply `useRouteQuery(loader)` bound automatically to the matched route record (`FLM4010`).

## Choosing the right API

| Need                                 | API                                                     |
| ------------------------------------ | ------------------------------------------------------- |
| Standard `src/pages/` page           | `+page.gql` + `usePageQuery(Doc)` ([Routing](/routing)) |
| Persistent layout chrome             | `+layout.gql` + `useQuery(Chrome)`                      |
| Child component slice                | `<fragment>` or `.gql` + `fragmentProp` + `useFragment` |
| Independent widget                   | Standalone `.gql` + `useQuery(Doc, variables)`          |
| Link hover or visibility warm-up     | `prefetchRoute()`                                       |
| Direct query or fragment warm-up     | `prefetch()` or `prefetchFragment()`                    |
| Manual Vue Router table              | `createRouteLoaders()` + `useRouteQuery()`              |
| Adding custom routes to `src/pages/` | `createFlammeRouter({ handwritten })`                   |

## Building explicit route loaders

Because navigation guards run outside `setup()`, bind loaders to a `Client` once using `createRouteLoaders(client)` (or `queryLoader({ client, artifact, variables })`):

```ts:src/loaders.ts
import {
  createRouteLoaders,
  routeLoadersKey,
  useRouteLoaders,
  type RouteLoaders,
  type RouteQueryLoader,
} from '@flamme-graphql/router';
import type { Client } from '@flamme-graphql/runtime';
import Info, { type Info$result } from './pages/[[id]]/+page.gql';
import { speciesIdOf } from './species-id.js';

export interface AppLoaders extends RouteLoaders {
  readonly info: RouteQueryLoader<Info$result>;
}

export const LOADERS_KEY = routeLoadersKey<AppLoaders>();

export function createAppLoaders(client: Client): AppLoaders {
  const loaders = createRouteLoaders(client);
  return {
    ...loaders,
    info: loaders.query({
      artifact: Info,
      variables: (route) => ({ id: speciesIdOf(route.params['id']) }),
    }),
  };
}

export function useAppLoaders(): AppLoaders {
  return useRouteLoaders(LOADERS_KEY);
}
```

Attach loaders via `meta.loaders`, and pass `errors: [QueryLoaderError]` to `DataLoaderPlugin` so failed queries render inside the page rather than aborting navigation:

```ts:src/router.ts
import { QueryLoaderError } from '@flamme-graphql/router';
import { createRouter, createWebHistory, type Router } from 'vue-router';
import type { Client } from '@flamme-graphql/runtime';

import SpeciesPage from './pages/SpeciesPage.vue';
import { createAppLoaders, type AppLoaders } from './loaders.js';

export function createAppRouter(client: Client): {
  readonly router: Router;
  readonly loaders: AppLoaders;
} {
  const loaders = createAppLoaders(client);
  const router = createRouter({
    history: createWebHistory(),
    routes: [
      {
        path: '/:id?',
        name: 'species',
        component: SpeciesPage,
        meta: { loaders: [loaders.info] },
      },
    ],
  });
  return { router, loaders };
}

export const dataLoaderOptions = (router: Router) => ({
  router,
  errors: [QueryLoaderError],
});
```

Install `DataLoaderPlugin` **before** `router` in `src/main.ts`:

```ts:src/main.ts
import { DataLoaderPlugin } from '@flamme-graphql/router';
import { createVaporApp } from 'vue';

import App from './App.vue';
import { createAppClient } from './client.js';
import { LOADERS_KEY } from './loaders.js';
import { createAppRouter, dataLoaderOptions } from './router.js';

const flamme = createAppClient();
const { router, loaders } = createAppRouter(flamme.client);

const app = createVaporApp(App);
app.use(flamme.plugin);
app.provide(LOADERS_KEY, loaders);
app.use(DataLoaderPlugin, dataLoaderOptions(router));
app.use(router);
app.mount('#app');
```

::: warning Plugin install order matters
Call `app.use(DataLoaderPlugin, ...)` before `app.use(router)`. Installing it afterward prevents loaders from running and makes `useRouteQuery()` throw at mount.
:::

Read the loader in your page with `useRouteQuery()`:

```vue:src/pages/SpeciesPage.vue
<script setup vapor lang="ts">
import { useRouteQuery } from '@flamme-graphql/router';
import { useAppLoaders } from '../loaders.js';

const { data, errors, fetching, hasNextPage, loadNextPage } = useRouteQuery(useAppLoaders().info);
</script>
```

`RouteQueryHandle` matches `useQuery()` plus merged `errors` and the raw `loaderError` (`QueryLoaderError`).

### Loader behavior reference

| Aspect        | Behavior                                                                 |
| ------------- | ------------------------------------------------------------------------ |
| Plugin order  | `DataLoaderPlugin` must install before `router`                          |
| Cancellation  | Passes `{ signal }` to `client.query`; cancelled navigations abort       |
| Reactivity    | Loaders seed the cache; `useRouteQuery` stays live on cache writes       |
| Deduplication | Same `(hash, variables)` joins the in-flight loader with 0 extra calls   |
| Errors        | Wraps failures in `QueryLoaderError` so pages render error states        |
| Redirects     | Throw `reroute({ name, params })` from a loader                          |
| SSR           | `await router.push(url); await router.isReady()` before `renderToString` |

## Combining hand-written routes with generated routes

`createFlammeRouter()` merges generated routes with custom `FlammeRoute` entries in `handwritten`. Build loaders for hand-written pages with `createPageLoader(client, Document, params)`:

```ts:src/routes.ts
import { createFlammeRouter, type FlammeRoute } from '@flamme-graphql/router/auto';
import { records } from 'virtual:flamme/routes';

const legacySpecies: FlammeRoute = {
  name: 'legacy-species',
  path: '/pokemon/:id',
  parent: '+layout',
  meta: { flamme: 'page' },
  redirect: (to) => ({ name: '[id]', params: { id: String(to.params['id']) } }),
};

export const { router, dataLoader } = await createFlammeRouter({
  client,
  routes: records,
  handwritten: [legacySpecies],
});
```

| Hand-written route shape                                  | Outcome                                                |
| --------------------------------------------------------- | ------------------------------------------------------ |
| Matching `name` of a generated record                     | Replaces it in place; generated children stay nested   |
| `parent` naming any record                                | Nests under that parent regardless of order            |
| `path: ''`                                                | Pathless child rendering at parent's URL               |
| No `component` or `redirect`                              | Grouping record rendering children in `<RouterView />` |
| Unknown `parent`                                          | Fails with `FLM4016`                                   |
| Duplicate `path` owned by another record                  | Fails with `FLM4017`                                   |
| Duplicate `name` among hand-written routes                | Fails with `FLM4018`                                   |
| Cycle in `parent` chain                                   | Fails with `FLM4019`                                   |
| Changing `path`/`parent` on replaced parent with children | Fails with `FLM4020`                                   |

## Prefetching

All three prefetch helpers share the client's deduplication table so warming right before a click still sends one network request:

```ts:src/prefetch.ts
import { prefetch, prefetchFragment, prefetchRoute } from '@flamme-graphql/router';
import type { Client, QueryResult } from '@flamme-graphql/runtime';
import type { Router } from 'vue-router';
import Info, { type Info$result } from './pages/[[id]]/+page.gql';
import SpeciesCard, {
  type SpeciesCard$data,
  type SpeciesCard$key,
} from './components/SpeciesCard/SpeciesCard.gql';

export function warmRoute(
  client: Client,
  router: Router,
  href: string,
): Promise<readonly QueryResult[]> {
  return prefetchRoute(client, router, href);
}

export function warmSpecies(client: Client, id: number): Promise<QueryResult<Info$result>> {
  return prefetch(client, Info, { id });
}

export function warmCard(
  client: Client,
  species: SpeciesCard$key,
  id: number,
): Promise<QueryResult<SpeciesCard$data>> {
  return prefetchFragment(client, SpeciesCard, species[' $fragments'].SpeciesCard, {
    parent: Info,
    variables: { id },
  });
}
```

## Related pages

- [Routing and route loaders](/routing) for file-based conventions and `usePageQuery(Doc)`.
- [Server rendering](/ssr) for server loaders and cache hydration.
- [Errors](/errors) for `QueryLoaderError`, `FLM4015`, and `FLM4016` through `FLM4020`.
