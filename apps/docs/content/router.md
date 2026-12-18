---
title: "Router integration (explicit API)"
group: "Guides"
order: 3
slug: "router"
---

# Router integration (explicit API)

`@flamme-graphql/router` ships two layers. The default one is the filesystem convention: `src/pages/**` is the
route table, the loaders are generated, and a page reads its own query with `usePageQuery()`. It is
documented on [routing.md](/routing), and **most apps never need this page**.

This page covers the explicit API for a route that does not follow the convention. `useRouteQuery` is
the escape hatch: it reads a loader you built rather than one the compiler generated.

## When to use which

| Situation                                                                     | Use                                                                                                                   |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| A page under `src/pages/` with a query in it, in `+page.gql` or in `+page.ts` | the convention: `usePageQuery()`, nothing else                                                                        |
| Chrome that must exist before the page paints                                 | the convention: a layout's `+layout.gql`, read with `useQuery(Chrome)`                                                |
| A link that must be free to follow, on hover or in view                       | `prefetchRoute` (this page)                                                                                           |
| A component that must warm one document or one fragment it names              | `prefetch` or `prefetchFragment` (this page)                                                                          |
| A route table you build yourself, or routes outside `src/pages/`              | `createRouteLoaders` + `queryLoader` + `meta.loaders` (this page)                                                     |
| A page that must render only after an explicit `refetch()`                    | `usePageQuery({ fetchOnMount: false })`, or this page's `useRouteQuery`                                               |
| Data a component renders that the route already loads                         | the convention: a fragment declared next to the component and spread by the route's document, read with `useFragment` |
| A region whose data no loader selected, with variables of its own             | a component-owned query: a document beside the component, read with `useQuery(Artifact, variables)`                   |
| One route beside the file tree (a legacy URL, a redirect)                     | a hand-written record in `createFlammeRouter({ handwritten })`, composed with the generated table                     |

Both layers share one runtime: the page's data comes from a cache the loader filled during navigation,
and `usePageQuery()` is `useRouteQuery(loader)` with the loader looked up from the route instead of
passed in.

## The explicit loader

`queryLoader` takes an options object rather than `(artifact, variables)` because a loader runs during
navigation, outside any component. It has no injection context, so the client must be passed
explicitly.

```ts:src/loaders.ts
import { createRouteLoaders, routeLoadersKey, useRouteLoaders } from '@flamme-graphql/router';
import type { RouteLoaders, RouteQueryLoader } from '@flamme-graphql/router';
import type { Client } from '@flamme-graphql/runtime';
import { Info, type Info$result } from '$flamme';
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

/** The page's own accessor, so a component never names the client or the variables. */
export function useAppLoaders(): AppLoaders {
  return useRouteLoaders(LOADERS_KEY);
}
```

```ts:src/router.ts
import { QueryLoaderError } from '@flamme-graphql/router';
import { createRouter, createWebHistory } from 'vue-router';

import SpeciesPage from './pages/SpeciesPage.vue';
import { createAppLoaders } from './loaders.js';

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
        // The loader is listed here, so navigation runs it before the page mounts.
        meta: { loaders: [loaders.info] },
      },
    ],
  });
  return { router, loaders };
}

/** A failed read must not cancel the navigation: the page renders the error itself. */
export const dataLoaderOptions = (router: Router) => ({ router, errors: [QueryLoaderError] });
```

```ts:src/main.ts
const flamme = createAppClient();
const { router, loaders } = createAppRouter(flamme.client);
const app = createApp(App);

app.use(flamme.plugin);
app.provide(LOADERS_KEY, loaders);
app.use(DataLoaderPlugin, dataLoaderOptions(router)); // before the router
app.use(router);
app.mount('#app');
```

```vue:src/pages/SpeciesPage.vue
<script setup lang="ts">
import { useRouteQuery } from '@flamme-graphql/router';

import { useAppLoaders } from '../loaders.js';

// The document, the variables and the policy live in loaders.ts. This page
// declares the query zero times and still gets paging and refetch.
const { data, errors, fetching, hasNextPage, loadNextPage } = useRouteQuery(useAppLoaders().info);
</script>
```

::: warning `DataLoaderPlugin` must be installed before the router
It registers the navigation guards that run `meta.loaders`, and it creates the per-router entry a
loader's refs live in. Installed after the router, or not at all, the loader never runs and
`useRouteQuery` throws with a message naming the install order rather than failing inside vue-router.
:::

`RouteQueryHandle` is `useQuery`'s handle with two changes: `errors` also carries the loader's
failure, deduplicated by message because the page's own read of the same document reports the same
GraphQL errors, and `loaderError` exposes the `QueryLoaderError` alone.

## Semantics

| Concern         | Behaviour                                                                                                                                                                                           |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Install order   | `app.use(DataLoaderPlugin, { router })` before `app.use(router)`.                                                                                                                                   |
| Loader context  | Only `{ signal }`. No `from`, no `onCollected`, no deferred keys.                                                                                                                                   |
| Variables       | Resolved from the resolved route, so a default for an optional param (`Number(route.params['id'] ?? 1)`) is the loader's job.                                                                       |
| Request         | `client.query(artifact, { variables, policy, signal })`, with the loader context's `signal` bridged into the request, so a cancelled navigation aborts the fetch.                                   |
| Returned data   | The cache read the client just wrote, kept live by a cache subscription. The loader's `data` ref is a seed, not the source of truth.                                                                |
| Commit mode     | The loader default, `after-load`; this adapter never touches `entry.commit`.                                                                                                                        |
| Live updates    | The page's `useRouteQuery` subscribes to the cache, so a later mutation updates the component even though the loader's ref was frozen at navigation time.                                           |
| Dedupe          | A component read for the same `(hash, variables)` joins the store the loader's request started, so the page renders the loader's request and issues none of its own.                                |
| Errors          | A transport rejection, or a settled result carrying a miss error, throws `QueryLoaderError`. The router puts it on the loader's `error` ref and reports it through `router.onError`.                |
| Expected errors | The loader passes `errors: true` to vue-router's basic loader, which is what makes `DataLoaderPlugin({ errors: [...] })` apply. With no list configured, a failed query still fails the navigation. |
| Redirects       | Throw `reroute({ name, params })` from inside the loader.                                                                                                                                           |
| Abort           | A cancelled navigation's rejection is rethrown unchanged, so the loader machinery swallows it and it never becomes a `QueryLoaderError`.                                                            |
| Caching         | The router's own loader cache is irrelevant: a basic loader has none, and its `key` is only an SSR hydration slot.                                                                                  |
| SSR             | Loaders run during the server navigation. Serialization is the app's: `client.serialize()` after render, see [ssr.md](/ssr).                                                                        |

## Hand-written routes beside the generated table

`createFlammeRouter` composes the generated table (the `routes` option, by default the table the
`$flamme/auto-routes` shim installs) with the records you pass in `handwritten`. The merge is
`composeFlammeRoutes(generated, handwritten)`, a plain function over the two tables. A hand-written
record is an ordinary `FlammeRoute`, the shape the generator emits, so the vocabulary does not change:
`defineFlammeRoutes` nests the composed table, `createPageLoader(client, Document, params)` is how a
hand-written page gets its loader, and the result is the router one table would have produced.

```ts:src/routes.ts
import { createFlammeRouter, type FlammeRoute } from '@flamme-graphql/router/auto';
import { records } from '$flamme/routes';

/** `/pokemon/:id` is the app's legacy URL: it renders nothing and loads nothing of its own. */
const legacySpecies: FlammeRoute = {
  name: 'legacy-species',
  path: '/pokemon/:id',
  parent: '+layout', // a generated record: the hand-written record nests under it
  meta: { flamme: 'page' },
  // no `component`: vue-router resolves a redirect before anything renders
  redirect: (to) => ({ name: '[id]', params: { id: String(to.params['id']) } }),
};

export const { router, dataLoader } = await createFlammeRouter({
  client,
  routes: records, // the generated table, the base
  handwritten: [legacySpecies], // the routes the file tree cannot express
});
```

| The hand-written record                                                                                                 | What the composition does                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| its `name` matches a generated record                                                                                   | it **replaces** it in the generated record's slot. The replacement is used as written: it declares its own `path`, `component`, `params` and `parent`, and generated records that nest under it by `parent` stay under it, because nesting is by name |
| its `parent` names a generated or hand-written record                                                                   | it nests under that record, exactly as a generated child does. The order of the two in the list does not matter: a `parent` may name a hand-written record declared later                                                                             |
| its `parent` names no record in either table                                                                            | `FLM4016`, naming both the record and the parent, instead of a route that never mounts                                                                                                                                                                |
| its `parent` chain closes on itself                                                                                     | `FLM4019`, naming the cycle (`"A" -> "B" -> "A"`). Every record in a cycle nests under another record in it, so vue-router would install none of them                                                                                                 |
| its `path` is one a different record already owns                                                                       | `FLM4017`, naming the path and both records. Ownership is read off the composed table, so the path a replacement moved away from is free. Empty paths are exempt                                                                                      |
| it replaces a generated record and moves its `path` or its `parent`, while generated records still nest under that name | `FLM4020`, naming the record, the links it declares instead, and those children: the generator planned their URLs against the generated path and the generated parent link                                                                            |
| `path: ''`                                                                                                              | a **pathless child**: it renders at its parent's URL. Any number of pathless children may share one parent path                                                                                                                                       |
| neither a `component` nor a `redirect`                                                                                  | a **grouping record**: it has no view of its own and its children render through the nearest `<RouterView />`                                                                                                                                         |
| two hand-written records with one `name`                                                                                | `FLM4018`: one `name` is what replacement and `parent` resolve through, so a duplicate would drop one of them                                                                                                                                         |

```text:the path-collision diagnostic
The hand-written route "legacy" declares the path "/:id?", which the generated route "[id]" already
owns (FLM4017). Two records with one path make the later one unreachable: give the hand-written
record a path of its own, nest it under "[id]" with `path: ''`, or claim "[id]" as its `name` to
take that record over deliberately.
```

## Prefetching

`prefetchRoute` warms what a navigation will read, so following the link costs nothing; `prefetch`
warms one query you name; `prefetchFragment` warms one fragment for a parent reference you hold. All
three go through `client.query` and share the client's in-flight table, so a warm that races the
navigation's loader, or a component's own read, is one wire request: the second caller joins the
request in flight and settles at its first payload.

```ts:src/prefetch.ts
import { prefetch, prefetchFragment, prefetchRoute } from '@flamme-graphql/router';
import type { Client, QueryResult } from '@flamme-graphql/runtime';
import type { Router } from 'vue-router';
import { Info, SpeciesCard, type Info$result, type SpeciesCard$key } from '$flamme';

// Hover on a link: the route's own documents, with the variables the loader will use.
export function warmRoute(client: Client, router: Router, href: string): Promise<readonly QueryResult[]> {
  return prefetchRoute(client, router, href);
}

// Warm one document you name, when the target is not a route.
export function warmSpecies(client: Client, id: number): Promise<QueryResult<Info$result>> {
  return prefetch(client, Info, { id });
}

// Hover on a card: one fragment's fields for a reference the current page already read.
export function warmCard(client: Client, species: SpeciesCard$key): Promise<unknown> {
  return prefetchFragment(client, SpeciesCard, { parent: species, variables: {} });
}
```

`prefetchRoute` resolves the location with vue-router, takes the deepest matched record that carries
loaders, and issues each loader's own read: the same artifact, the same coerced variables, the same
policy the navigation would use. A record whose loader is disabled for that location is skipped, and
a location a redirect record answers warms nothing, because a redirect has no loader and resolution
does not follow it. `prefetch` and `prefetchFragment` are the bound forms' two calls with the client
already held.

## Related pages

- [routing.md](/routing) for the convention, fragments, component-owned queries and the catch-all rules.
- [ssr.md](/ssr) for the server navigation and the hydration payload.
- [errors.md](/errors) for `QueryLoaderError` and the `FLM4xxx` codes, including the `FLM4015`
  failure of the removed `usePageQuery({ document })` option, whose replacement is a fragment or a
  component-owned query.
