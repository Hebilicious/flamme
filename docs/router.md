---
title: "Router integration (explicit API)"
---

# Router integration (explicit API)

`@flamme/router` ships two layers. The default one is the filesystem convention: `src/pages/**` is
the route table, the loaders are generated, and a page reads its own query with `usePageQuery()`. It
is documented on [Routing and route loaders](/routing), and **most apps never need this page**.

This page is the other layer: the explicit API you reach for when a route does not follow the
convention. It is supported, tested and unchanged, and the Pokedex uses one of its pieces on purpose.

## When to use which

| Situation | Use |
| --- | --- |
| A page under `src/pages/` with a query in it, in `+page.gql`, or in a `graphql()` tag | the convention: `usePageQuery()`, nothing else |
| A component that must warm a second document on hover or on mount | `prefetchFragment` (this page) |
| A route table you build yourself, or routes outside `src/pages/` | `createRouteLoaders` + `queryLoader` + `meta.loaders` (this page) |
| A page that must render only after an explicit `refetch()` | `usePageQuery({ fetchOnMount: false })`, or this page's `useRouteQuery` |
| A page with a second, independent document | the convention: a route group, `(name)/+page.gql` + `(name)/+page.vue`, read with `usePageQuery()` there and rendered through `<RouterView />` |
| One route beside the file tree (a legacy URL, a redirect) | a hand-written record in `createFlammeRouter({ handwritten })`, composed with the generated table ([below](#hand-written-routes-beside-the-generated-table)) |
| Several queries in one page file | `routing.document` picks one; a second document is a route group, and beyond that this page |

Both layers share one runtime: the page's data still comes from a cache the loader filled during
navigation, and `usePageQuery` is `useRouteQuery` with the loader looked up from the route instead of
passed in.

## Hand-written routes beside the generated table

`createFlammeRouter` composes two flat tables: the generated one (the `routes` option, by default
`records` from `$flamme/routes`) and the records you pass in `handwritten`. The merge is
`composeFlammeRoutes(generated, handwritten)`, a plain function over the two tables that is exported
for a project building its own. A hand-written record is an ordinary `FlammeRoute`, the same shape
the generator emits, so the vocabulary does not change: `defineFlammeRoutes` nests the composed
table, `createPageLoader(client, Document, params)` is how a hand-written page gets its loader, and
the result is the router you would have got from one table.

```ts:src/routes.ts — one hand-written record beside the generated table
import { createFlammeRouter, type FlammeRoute } from '@flamme/router/auto';
import { createWebHistory } from 'vue-router';
import { records } from '$flamme/routes';

/** `/pokemon/:id` is the app's legacy URL: it renders nothing and loads nothing of its own. */
const legacySpecies: FlammeRoute = {
  name: 'legacy-species',
  path: '/pokemon/:id',
  parent: '+layout', // a generated record: the hand-written record nests under it
  meta: { flamme: 'page' },
  // no `component`: vue-router resolves a redirect before anything renders
  redirect: (to) => ({ name: '[[id]]', params: { id: String(to.params['id']) } }),
};

const { router, dataLoader } = await createFlammeRouter({
  client,
  history: createWebHistory(),
  routes: records, // the generated table, the base
  handwritten: [legacySpecies], // the routes the file tree cannot express
});
```

```ts:@flamme/router/auto
export interface FlammeRouterOptions {
  readonly client: Client;
  readonly history?: RouterHistory;
  /** The generated table the hand-written records compose with. Defaults to `$flamme/routes`. */
  readonly routes?: readonly FlammeRoute[];
  /** Hand-written records, composed with the base table by `composeFlammeRoutes`. */
  readonly handwritten?: readonly FlammeRoute[];
}

/** The generated table with the hand-written records composed into it. */
export function composeFlammeRoutes(
  generated: readonly FlammeRoute[],
  handwritten: readonly FlammeRoute[],
): readonly FlammeRoute[];

export interface FlammeRouter {
  readonly router: Router;
  readonly dataLoader: () => { readonly router: Router; readonly errors: (typeof QueryLoaderError)[] };
  /** The composed flat table the router was built from. */
  readonly routes: readonly FlammeRoute[];
}
```

| The hand-written record | What the composition does |
| --- | --- |
| its `name` matches a generated record | it **replaces** it, in the generated record's slot. That is how a project takes a filesystem route over deliberately: the replacement is used as written, so it declares its own `path`, `component`, `params` and `parent` (nothing is inherited), and the generated records that nest under it by `parent` stay under it, because nesting is by name |
| its `parent` names a generated or hand-written record | it nests under that record, exactly as a generated child does. The order of the two in the list does not matter: a `parent` may name a hand-written record declared **later** |
| its `parent` names no record in either table | `FLM4016`, naming both the record and the parent, instead of a route that never mounts |
| its `parent` chain closes on itself | `FLM4019` from `defineFlammeRoutes`, naming the cycle (`"A" -> "B" -> "A"`). Every record in a cycle nests under another record in it, so the cycle has no root record and vue-router would install none of them, silently |
| its `path` is one a **different** record already owns | `FLM4017`, naming the path and both records, instead of a route vue-router silently never matches. Ownership is read off the **composed** table, so the path a replacement moved away from is free. Empty paths are exempt |
| it replaces a generated record, declares a different `path` **or** a different `parent`, and generated records still nest under that name | `FLM4020`, naming the record, every link it declares instead, and those children: the generator planned their URLs against the generated path **and** the generated parent link, a pathless child renders at its parent's URL and moves with either, and an absolute-path child keeps its own path while the parent's URL no longer contains it. Replace those children in the same table to move the whole subtree deliberately |
| `path: ''` | a **pathless child**: it renders at its parent's URL, which is exactly what a route group (`(name)/+page.vue`) emits. Any number of pathless children may share one parent path |
| neither a `component` nor a `redirect` | a **grouping record**: it has no view of its own and its children render through the nearest `<RouterView>` |
| two hand-written records with one `name` | `FLM4018`: one `name` is what replacement and `parent` resolve through, so a duplicate would drop one of them |

`FLM4017` also fires when one hand-written record's path is one an earlier hand-written record owns.
A hand-written record may reuse the path of the record it replaces (same `name`, same route, new
definition), and a page you add at a path a generated **layout** owns is a pathless child
(`path: ''`, `parent: '<the layout record>'`) or a takeover of that layout by name.

A route group is the generator's own pathless child, and the planner places it with one rule a
hand-written record does not have to follow: the group nests under the record that renders the URL
it sits in. A top-level group therefore nests under the root `index.vue`, never under the root
`+layout.vue`, whose `/` a pathless child would take (vue-router reads a redirect from the last
matched record, so the layout's `/` redirect would die with it). A group whose enclosing directory
has no record at all is `FLM3009`, naming the directory and the file to add, rather than a root
record at `path: ''`; the group's path is never silently dropped. The rule and its diagnostics are
on [routing.md](/routing#a-second-document-a-route-group).

```text:the path-collision diagnostic
The hand-written route "legacy" declares the path "/:id?", which the generated route "[[id]]" already
owns (FLM4017). Two records with one path make the later one unreachable: give the hand-written
record a path of its own, nest it under "[[id]]" with `path: ''`, or claim "[[id]]" as its `name` to
take that record over deliberately.
```

A hand-written page with its own document is the same shape, with `component` and a loader:

```ts:src/routes.ts — a hand-written page with a loader, and a pathless child
const stats: FlammeRoute = {
  name: 'stats',
  // a pathless child of the generated page: a route group written by hand
  path: '',
  parent: '[[id]]',
  meta: { flamme: 'page' },
  component: () => import('./pages/Stats.vue'),
  loaders: [
    {
      load: (client) =>
        createPageLoader(client, Stats, [
          { variable: 'id', param: 'id', coercion: 'int', required: true },
        ]),
    },
  ],
};
```

A project with **no `src/pages`** passes hand-written records alone:

```ts
// no `routes` option and no `$flamme/auto-routes` shim: the hand-written table is the whole table,
// and the missing generated tree is not the FLM4011 failure
const { router } = await createFlammeRouter({ client, handwritten: [stats] });
```

`createFlammeRouter` reads the generated table through a **literal** dynamic
`import('$flamme/auto-routes')`, and only when the `routes` option is absent. Inside a Flamme build
the Vite plugin answers that specifier from its `resolveId`/`load` hooks, so the generated module is
in the bundle and the browser is never handed a bare specifier; outside such a build (a test runner,
a dev server with no `$flamme` alias, a bundler with no plugin) the import is what fails, and every
spelling of that failure counts as "there is no shim": Node's `ERR_MODULE_NOT_FOUND`, the dev
server's and Rollup's "Failed to load url" / "Failed to resolve import", and the browser's own
wording (Chromium's "Failed to resolve module specifier", WebKit's "not a valid absolute URL",
Firefox's "invalid module specifier").

That exemption covers a **missing** shim only. A `$flamme/auto-routes` module that exists and throws
while it evaluates is `FLM4011` with the original error as its cause, hand-written records or not:
treating it as "no generated routes" would install a router with every generated route silently
missing, which is the failure the diagnostic exists to prevent.

The composed table is flat, and it is what `createFlammeRouter` returns as `routes`, so a tool or a
test can read the composition without re-deriving it: generated records keep the generated order (a
replacement included), and hand-written records that declare a new name are appended after them, in
the order they were given. `apps/pokedex` uses this for one record: the legacy URL `/pokemon/:id`
redirects onto the generated `[[id]]` page, nested under the generated `+layout` record.


## The problem it solves

A page component that calls `useQuery` in `setup()` starts its request after the router has already
committed the navigation. The user sees the new URL with a spinner. Worse, each component that needs
data starts its own request, so a page with a header query, a body query and a sidebar query makes
three round trips in sequence.

A route loader moves the request to navigation time. The router waits for it, the components read
the cache, and one navigation is one request (plus whatever genuinely depends on it).

## Mental model

There are three pieces, and each exists for a reason:

- **`createRouteLoaders(client)`** binds the client once. A loader runs outside any component, so it
  has no injection context and cannot call `useFlamme()`; the factory is how the client reaches it
  without every call site naming it.
- **`loaders.query({ artifact, variables })`** builds the loader itself. The route lists it in
  `meta.loaders` so the navigation guard runs it, and a page hands it to `useRouteQuery` so the page
  renders the same read without declaring the document a second time.
- **`useRouteQuery(loader)`** is the page's handle on that read. It is `useQuery`'s handle (data,
  errors, fetching, pagination, `refetch`) plus the loader's own failure merged into `errors`.

## API

```ts:@flamme/router
/** Binds a client once; every loader from the factory needs no client argument. */
export function createRouteLoaders(client: Client): RouteLoaders;

export interface RouteLoaders {
  readonly client: Client;
  query<A extends Artifact<'query'>>(options: QueryDefinitionOptions<A>): RouteQueryLoader<ArtifactData<A>>;
  prefetch<A extends Artifact<'query'>>(
    artifact: A,
    variables: ArtifactInput<A>,
    options?: PrefetchOptions,
  ): Promise<QueryResult<ArtifactData<A>>>;
  prefetchFragment<F extends Artifact<'fragment'>, P extends Artifact<'query'>>(
    fragment: F,
    reference: FragmentReference | null | undefined,
    options: PrefetchFragmentOptions<P>,
  ): Promise<QueryResult<ArtifactData<F>>>;
}

/** `queryLoader`'s options with the client already bound. */
export type QueryDefinitionOptions<A extends Artifact<'query'>> = Omit<QueryLoaderOptions<A>, 'client'>;

export interface QueryLoaderOptions<A extends Artifact<'query'>> {
  readonly client: Client;
  readonly artifact: A;
  /** Static variables, or a function of the resolved route. */
  readonly variables?: ArtifactInput<A> | ((route: RouteLocationNormalizedLoaded) => ArtifactInput<A>);
  readonly policy?: CachePolicy;
  readonly enabled?: (route: RouteLocationNormalizedLoaded) => boolean;
}

/** What `queryLoader` returns: the vue-router loader plus the read's definition. */
export type RouteQueryLoader<TData> = QueryLoader<TData> & RouteQueryDefinition<TData>;

/** The injection key and accessor for the app's loader map. */
export function routeLoadersKey<TMap extends object>(): InjectionKey<TMap>;
export function useRouteLoaders<TMap extends object>(key: InjectionKey<TMap>): TMap;

/** The page's handle on the loader's read. */
export function useRouteQuery<TData>(
  loader: RouteQueryLoader<TData>,
  options?: UseRouteQueryOptions,
): RouteQueryHandle<TData>;

/** The client-first forms, for a call site that has no factory. */
export function queryLoader<A extends Artifact<'query'>>(options: QueryLoaderOptions<A>): RouteQueryLoader<ArtifactData<A>>;
export function prefetch<A extends Artifact<'query'>>(
  client: Client,
  artifact: A,
  variables: ArtifactInput<A>,
  options?: PrefetchOptions,
): Promise<QueryResult<ArtifactData<A>>>;
export function prefetchFragment<F extends Artifact<'fragment'>, P extends Artifact<'query'>>(
  client: Client,
  fragment: F,
  reference: FragmentReference | null | undefined,
  options: PrefetchFragmentOptions<P>,
): Promise<QueryResult<ArtifactData<F>>>;

export class QueryLoaderError extends Error {
  readonly errors: readonly GraphQLResponseError[];
}

export { DataLoaderPlugin, reroute };
```

`QueryLoaderOptions` takes an options object rather than `(artifact, variables)` because a loader
runs during navigation, outside any component, so it has no injection context and the client must be
passed explicitly.

`RouteQueryHandle` is `useQuery`'s handle with two changes: `errors` is a `ComputedRef` that also
carries the loader's failure (deduplicated by message, because the page's read of the same document
reports the same GraphQL errors), and `loaderError` exposes the `QueryLoaderError` alone.

## Usage

A hand-written route table, the way an app with routes outside `src/pages/` would build one. The
file names here are illustrative: nothing about this layer depends on the pages convention.

### The query, from a document file or a module

A loader takes the compiled artifact, not the document text, so the document can be written in
either surface. The compiler exports the artifact from `$flamme` under the document's own name
whichever surface declared it, which is why the loader below imports `Info` without knowing where
`Info` was written.

```graphql:src/documents/Info.gql {style=gql}
query Info($id: Int!) {
  species(id: $id) {
    id
    name
    sprites {
      front
    }
  }
}
```

```ts:src/documents/info.ts {style=ts}
import { graphql } from '$flamme';

export const Info = graphql(`
  query Info($id: Int!) {
    species(id: $id) {
      id
      name
      sprites {
        front
      }
    }
  }
`);
```

A query is never declared inline in a component: an inline query is `FLM1027`. A page's query has a
home the router can find, `+page.gql` or `+page.ts`, and a query that is not a page's own belongs in
a `.gql` file or a module exactly like the two above. Fragments are declared inline in the component
that reads them, and a mutation or a subscription may be too.

```ts:src/loaders.ts
import { createRouteLoaders, routeLoadersKey, useRouteLoaders } from '@flamme/router';
import type { RouteLoaders, RouteQueryLoader } from '@flamme/router';
import type { Client } from '@flamme/runtime';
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

export function useAppLoaders(): AppLoaders {
  return useRouteLoaders(LOADERS_KEY);
}
```

```ts:src/router.ts
import { QueryLoaderError } from '@flamme/router';
import { createRouter, createWebHistory } from 'vue-router';
import SpeciesPage from './pages/SpeciesPage.vue';
import { createAppLoaders } from './loaders.js';

export function createAppRouter(client: Client) {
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
        props: (route) => ({ id: speciesIdOf(route.params['id']) }),
      },
    ],
  });
  return { router, loaders };
}

/** A failed read must not cancel the navigation: the page renders the error. */
export const dataLoaderOptions = (router) => ({ router, errors: [QueryLoaderError] });
```

```ts:src/main.ts
const flamme = createAppClient();
const { router, loaders } = createAppRouter(flamme.client);
const app = createApp(App);

app.use(flamme.plugin);
app.provide(LOADERS_KEY, loaders);
app.use(DataLoaderPlugin, dataLoaderOptions(router));   // before the router
app.use(router);
app.mount('#app');
```

```vue:src/pages/SpeciesPage.vue
<script setup lang="ts">
import { useRouteQuery } from '@flamme/router';
import { useAppLoaders } from '../loaders.js';

// The document, the variables and the policy are in loaders.ts. This page
// declares the query zero times and still gets paging and refetch.
const { data, errors, fetching, loadNextPage, hasNextPage } = useRouteQuery(useAppLoaders().info);
</script>
```

::: warning `DataLoaderPlugin` must be installed before the router
It registers the navigation guards that run `meta.loaders`, and it creates the per-router entry a
loader's refs live in. Installed after the router, or not at all, the loader never runs and
`useRouteQuery` throws with a message naming the install order rather than failing deep inside
vue-router.
:::

## Semantics

| Concern | Behavior |
| --- | --- |
| Install order | `app.use(DataLoaderPlugin, { router })` before `app.use(router)`. |
| Loader context | Only `{ signal }`. No `from`, no `onCollected`, no deferred keys. |
| Variables | Resolved from the resolved route, so an optional param default (`Number(route.params.id ?? 1)`) is the loader's job. |
| Request | `client.query(artifact, { variables, policy, signal })`, with the loader context's `signal` bridged into the request so a canceled navigation aborts the fetch. |
| Returned data | The cache read result the client just wrote, kept live by a cache subscription. The loader's `data` ref is a seed, not the source of truth. |
| Commit mode | The loader default, `after-load`, and the adapter never touches `entry.commit`. |
| Live updates | The page's `useRouteQuery` subscribes to the cache, so a later mutation updates the component even though the loader's ref was frozen at navigation time. |
| Dedupe | A component read for the same `(hash, variables)` joins the store the loader's request started, so the page renders the loader's request and issues none of its own. |
| Errors | A transport rejection, or a settled result carrying a non-`CacheOnly`-miss error, throws `QueryLoaderError`. The router puts it on the loader's `error` ref and reports it through `router.onError`. |
| Expected errors | The loader passes `errors: true` to `defineBasicLoader`, which is what makes `DataLoaderPlugin({ errors: [...] })` apply; vue-router consults that list only for a loader that opted in. With no list configured, a failed query still fails the navigation. |
| Redirects | Throw `reroute({ name, params })` from inside the loader. |
| Abort | A canceled navigation's rejection is rethrown unchanged, so the loader machinery swallows it and it never becomes a `QueryLoaderError`. |
| Caching | The router's loader cache is irrelevant: a basic loader has none, and its `key` is only an SSR hydration slot. |
| SSR | Loaders run during the server navigation. The experimental package never assigns `SERVER_INITIAL_DATA_KEY`, so payload serialization is ours: `client.serialize()` after render. See [ssr.md](/ssr). |

## Prefetching

`prefetch` warms a whole query; `prefetchFragment` warms one fragment for a known parent reference.
Both go through `client.query`, so both share the client's in-flight table: a prefetch that races the
navigation's loader, or a component's own read, is one wire request.

```ts:src/prefetch.ts
import { prefetchFragment } from '@flamme/router';
import { useFlamme } from '@flamme/vue';
import { Info, SpeciesPreview } from '$flamme';

/** Hovering a species link warms that species' page through the fragment it renders first. */
export function useSpeciesPrefetch(): (id: number) => void {
  const client = useFlamme();
  return (id: number): void => {
    void prefetchFragment(
      client,
      SpeciesPreview,
      { parent: `${SpeciesPreview.rootType}:${String(id)}`, variables: {} },
      { parent: Info, variables: { id } },
    )
      // a hover that fails is not an error the page renders: the navigation will fetch it itself
      .catch(() => undefined);
  };
}
```

A fragment has no request of its own, which is why `prefetchFragment` takes the parent document and
its variables: warming the fragment means running the document that reaches it. Already-warm data
returns without a request. `QueryLoaderOptions.enabled` is the flag for skipping the request on
routes that cannot satisfy a precondition.

## Related pages

- [Routing and route loaders](/routing) for the convention, the conventions table and the
  request-count evidence.
- [getting-started.md](/getting-started) for the client the loaders are constructed with.
- [ssr.md](/ssr) for the per-request client and the serialize/hydrate contract.
- [api-reference.md](/api-reference) for every export with its declaration site.
