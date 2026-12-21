---
title: "Router integration (explicit API)"
description: "Build custom Vue Router tables, mix hand-written routes with generated routes, and trigger route, query, or fragment prefetching manually."
group: "Guides"
order: 3
slug: "router"
---

# Router integration (explicit API)

Most Flamme apps use the file-based convention in `src/pages/**` with `usePageQuery(Doc)`, covered in [Routing and route loaders](/routing). Reach for the explicit API on this page when you:

- Build your own Vue Router route table outside `src/pages/**`.
- Mix hand-written routes (such as redirects or custom paths) into a generated route table.
- Trigger route, query, or fragment prefetching manually on hover or intersection.

Both layers share the exact same runtime: route loaders seed the normalized cache during navigation, and `usePageQuery(Doc)` is simply `useRouteQuery(loader)` with the loader resolved automatically from the matched route record and checked against `Doc` (`FLM4010`).

## Choosing the right API

| Need                                                      | Recommended API                                                          |
| --------------------------------------------------------- | ------------------------------------------------------------------------ |
| Standard page under `src/pages/` with `+page.gql`         | File convention + `usePageQuery(Doc)` ([Routing](/routing))              |
| Persistent layout chrome loaded with the route            | `+layout.gql` + `useQuery(Chrome)` ([Routing](/routing))                 |
| Child component reading data already fetched by the route | Colocated `.gql` fragment + `fragmentProp()` + `useFragment()`           |
| Independent widget with its own variables/lifecycle       | Standalone `.gql` + `useQuery(Artifact, variables)`                      |
| Prefetching a link on hover or visibility                 | `prefetchRoute()` (this page)                                            |
| Warming a specific query or fragment directly             | `prefetch()` or `prefetchFragment()` (this page)                         |
| Custom Vue Router table with manual data loaders          | `createRouteLoaders()` / `queryLoader()` + `useRouteQuery()` (this page) |
| Adding or overriding specific routes beside `src/pages/`  | `createFlammeRouter({ handwritten })` (this page)                        |

## Building explicit route loaders

Route loaders execute inside Vue Router navigation guards, outside any Vue component's `setup()` context. Because `inject()` is unavailable there, bind your loaders to a `Client` instance once using `createRouteLoaders(client)` (or `queryLoader({ client, artifact, variables })` for a standalone loader):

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

Attach loaders to route records via `meta.loaders`, and pass `errors: [QueryLoaderError]` to `DataLoaderPlugin` if you want failed queries to render inside the page rather than aborting navigation:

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
import { createApp } from 'vue';

import App from './App.vue';
import { createAppClient } from './client.js';
import { LOADERS_KEY } from './loaders.js';
import { createAppRouter, dataLoaderOptions } from './router.js';

const flamme = createAppClient();
const { router, loaders } = createAppRouter(flamme.client);

const app = createApp(App);
app.use(flamme.plugin);
app.provide(LOADERS_KEY, loaders);
app.use(DataLoaderPlugin, dataLoaderOptions(router)); // must come before app.use(router)
app.use(router);
app.mount('#app');
```

::: warning Plugin install order matters
Always call `app.use(DataLoaderPlugin, ...)` before `app.use(router)`. `DataLoaderPlugin` registers the navigation guards that run `meta.loaders` and initializes loader state on the router. Installing it afterward (or omitting it) prevents loaders from running and causes `useRouteQuery()` to throw with a setup-order error.
:::

Read the loader inside your page component with `useRouteQuery()`:

```vue:src/pages/SpeciesPage.vue
<script setup lang="ts">
import { useRouteQuery } from '@flamme-graphql/router';
import { useAppLoaders } from '../loaders.js';

const { data, errors, fetching, hasNextPage, loadNextPage } = useRouteQuery(useAppLoaders().info);
</script>
```

`RouteQueryHandle` matches `useQuery()`'s return shape with two additions:

- `errors` merges loader errors with read errors (deduplicated by message).
- `loaderError` exposes the raw `QueryLoaderError` instance from the navigation guard.

### Loader behavior reference

| Aspect         | Behavior                                                                                                                                                                                       |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plugin order   | `app.use(DataLoaderPlugin, { router })` must run before `app.use(router)`.                                                                                                                     |
| Loader context | Passes `{ signal }` bridged to `client.query(...)`; cancelling a navigation aborts the HTTP request.                                                                                           |
| Variables      | Computed from the target route location (including any defaults for optional params).                                                                                                          |
| Reactivity     | Loaders seed the normalized cache; `useRouteQuery()` subscribes to the cache so subsequent mutations and updates stay live.                                                                    |
| Deduplication  | Component reads for the same `(hash, variables)` join the loader's in-flight store with zero duplicate requests.                                                                               |
| Error handling | Transport failures and GraphQL miss errors throw `QueryLoaderError`. Add `errors: [QueryLoaderError]` to `DataLoaderPlugin` to render errors inside the page instead of cancelling navigation. |
| Redirects      | Throw `reroute({ name, params })` from a loader to redirect during navigation.                                                                                                                 |
| Aborts         | Cancelled-navigation aborts rethrow unchanged so Vue Router swallows them cleanly rather than turning them into `QueryLoaderError`.                                                            |
| SSR            | Loaders run during server navigation (`await router.push(url); await router.isReady()`); serialize the cache with `client.serialize()` ([Server rendering](/ssr)).                             |

## Combining hand-written routes with generated routes

`createFlammeRouter()` automatically merges generated file-based routes with any custom `FlammeRoute` records you pass in `handwritten` via `composeFlammeRoutes(generated, handwritten)`, then nests them into Vue Router records with `defineFlammeRoutes()`. If a hand-written page needs a Flamme loader, build one with `createPageLoader(client, Document, params)`.

(Inside Vite builds, the generated `$flamme/auto-routes` shim calls `setGeneratedRoutes(records)` automatically so `createFlammeRouter()` finds your generated routes without passing `routes` explicitly.)

```ts:src/routes.ts
import { createFlammeRouter, type FlammeRoute } from '@flamme-graphql/router/auto';
import { records } from '$flamme/routes';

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

### Composition rules and diagnostics

| Hand-written route shape                                                                                       | Result                                                                                      |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Matching `name` of a generated record                                                                          | Replaces that record in place; generated children referencing it by `parent` stay attached. |
| `parent` naming a generated or hand-written record                                                             | Nests under that record (declaration order does not matter).                                |
| `path: ''`                                                                                                     | Pathless child rendering at its parent's URL (multiple allowed).                            |
| No `component` and no `redirect`                                                                               | Grouping record whose children render through the nearest `<RouterView />`.                 |
| Unknown `parent`                                                                                               | Fails with `FLM4016` naming both the record and missing parent.                             |
| Duplicate `path` owned by another record                                                                       | Fails with `FLM4017` naming the conflicting path and both records (empty paths exempt).     |
| Duplicate `name` among hand-written records                                                                    | Fails with `FLM4018`.                                                                       |
| Cycle in `parent` chain (`A -> B -> A`)                                                                        | Fails with `FLM4019`.                                                                       |
| Replacing a generated parent while changing its `path` or `parent` when generated children still nest under it | Fails with `FLM4020` to prevent silently broken child URLs.                                 |

Example diagnostic for a path collision:

```text:FLM4017 example
The hand-written route "legacy" declares the path "/:id?", which the generated route "[id]" already
owns (FLM4017). Two records with one path make the later one unreachable: give the hand-written
record a path of its own, nest it under "[id]" with `path: ''`, or claim "[id]" as its `name` to
take that record over deliberately.
```

## Prefetching

`@flamme-graphql/router` exports three prefetch helpers. All three run through `client.query()` and share the client's in-flight deduplication table, so prefetching right before a click or mount still issues only one network request:

```ts:src/prefetch.ts
import { prefetch, prefetchFragment, prefetchRoute } from '@flamme-graphql/router';
import type { Client, QueryResult } from '@flamme-graphql/runtime';
import type { Router } from 'vue-router';
import { Info, SpeciesCard, type Info$result, type SpeciesCard$key } from '$flamme';

// Warm all loaders for a target URL (ideal for link hover or viewport intersection)
export function warmRoute(
  client: Client,
  router: Router,
  href: string,
): Promise<readonly QueryResult[]> {
  return prefetchRoute(client, router, href);
}

// Warm a single query directly
export function warmSpecies(client: Client, id: number): Promise<QueryResult<Info$result>> {
  return prefetch(client, Info, { id });
}

// Warm a fragment for an entity reference already on screen
export function warmCard(client: Client, species: SpeciesCard$key): Promise<unknown> {
  return prefetchFragment(client, SpeciesCard, { parent: species, variables: {} });
}
```

`prefetchRoute()` resolves `href` through Vue Router, locates the deepest matched record with loaders, and runs each enabled loader with the same coerced variables and cache policy that navigation would use. Redirect-only routes have no loaders and are skipped.

## Related pages

- [Routing and route loaders](/routing): file-based route conventions, request composition, and `usePageQuery(Doc)`.
- [Server rendering](/ssr): running loaders on the server and hydrating snapshots.
- [Errors](/errors): `QueryLoaderError`, `FLM4015` (the removed `usePageQuery({ document })` option), and `FLM4016` through `FLM4020`.
