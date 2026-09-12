# Route loaders built on fragments: the new `@flamme/router` API

Branch `slice/contracts`. Scope: `packages/router/**`, `apps/pokedex/**` (plus
`packages/router/README.md` and `apps/pokedex/README.md`). `packages/vue/**` was **not** changed: the
composable belongs to the router binding, because it needs both the loader (a `@flamme/router` value)
and `useQuery` (`@flamme/vue`) and `vue-router`; putting it in `@flamme/vue` would have made the Vue
package depend on `vue-router`.

## 1. The API, exact signatures

New/changed public surface of `@flamme/router` (all in `packages/router/src/`):

```ts
/* loader.ts — the only file that imports vue-router/experimental */

// `queryLoader` now returns the loader *and* its definition.
export interface RouteQueryDefinition<TData> {
  readonly artifact: Artifact<'query', TData>;
  readonly variables: (route: RouteLocationNormalizedLoaded) => Variables;
  readonly policy: CachePolicy | undefined;
  readonly enabled: ((route: RouteLocationNormalizedLoaded) => boolean) | undefined;
}
export type RouteQueryLoader<TData> = QueryLoader<TData> & RouteQueryDefinition<TData>;

export function queryLoader<A extends Artifact<'query'>>(
  options: QueryLoaderOptions<A>, // { client, artifact, variables?, policy?, enabled? }
): RouteQueryLoader<ArtifactData<A>>;

export interface PrefetchFragmentOptions<P extends Artifact<'query'>> {
  readonly parent: P;                       // the document whose selection spreads the fragment
  readonly variables: ArtifactInput<P>;     // its request variables
  readonly policy?: CachePolicy;
  readonly signal?: AbortSignal;
}
export function prefetchFragment<F extends Artifact<'fragment'>, P extends Artifact<'query'>>(
  client: Client,
  fragment: F,
  reference: FragmentReference | null | undefined,
  options: PrefetchFragmentOptions<P>,
): Promise<QueryResult<ArtifactData<F>>>;

/* loaders.ts — the client bound once (requirement 2) */

export type QueryDefinitionOptions<A extends Artifact<'query'>> = Omit<QueryLoaderOptions<A>, 'client'>;

export interface RouteLoaders {
  readonly client: Client;
  query<A extends Artifact<'query'>>(options: QueryDefinitionOptions<A>): RouteQueryLoader<ArtifactData<A>>;
  prefetch<A extends Artifact<'query'>>(artifact: A, variables: ArtifactInput<A>, options?: PrefetchOptions):
    Promise<QueryResult<ArtifactData<A>>>;
  prefetchFragment<F extends Artifact<'fragment'>, P extends Artifact<'query'>>(
    fragment: F, reference: FragmentReference | null | undefined, options: PrefetchFragmentOptions<P>,
  ): Promise<QueryResult<ArtifactData<F>>>;
}
export function createRouteLoaders(client: Client): RouteLoaders;

/** The typed accessor for the loader values, which exist per app (one client per page load, §8.11). */
export function routeLoadersKey<TMap extends object>(): InjectionKey<TMap>;
export function useRouteLoaders<TMap extends object>(key: InjectionKey<TMap>): TMap; // throws FLM4009

/* query.ts — the page's handle (requirement 1) */

export interface UseRouteQueryOptions { readonly fetchOnMount?: boolean; readonly keepPreviousData?: boolean }

export interface RouteQueryHandle<TData> extends Omit<QueryHandle<TData>, 'errors'> {
  readonly errors: ComputedRef<readonly GraphQLResponseError[] | null>; // read + loader, deduplicated
  readonly loaderError: ComputedRef<QueryLoaderError | null>;
}
export function useRouteQuery<TData>(
  loader: RouteQueryLoader<TData>, options?: UseRouteQueryOptions,
): RouteQueryHandle<TData>;
```

`index.ts` re-exports all of the above; `DataLoaderPlugin` and `reroute` keep being re-exported so no
app imports `vue-router/experimental`. `packages/router/package.json` gained
`"@flamme/vue": "workspace:*"` (the composable is built on `useQuery`), and `tsconfig.build.json`
gained the matching project reference.

## 2. The canonical usage pattern (copy-pasteable)

```ts
// src/loaders.ts — the query is declared here, once, with the client
import { createRouteLoaders, routeLoadersKey, useRouteLoaders, type RouteQueryLoader } from '@flamme/router'
import type { Client } from '@flamme/runtime'
import { Info, type Info$result } from '$flamme'

export interface AppLoaders extends RouteLoaders {
  readonly info: RouteQueryLoader<Info$result>
}
export const LOADERS_KEY = routeLoadersKey<AppLoaders>()

export function createAppLoaders(client: Client): AppLoaders {
  const loaders = createRouteLoaders(client)
  return {
    ...loaders, // client, prefetch, prefetchFragment
    info: loaders.query({
      artifact: Info,
      // `/[[id]]` → `{ id }`, the same mapping the route's `props` function uses
      variables: (route) => ({ id: Number(route.params.id ?? 1) }),
    }),
  }
}
export function useAppLoaders(): AppLoaders {
  return useRouteLoaders(LOADERS_KEY)
}
```

```ts
// src/router.ts — the route lists the loader; no client, no variables
import { createRouter, createWebHistory } from 'vue-router'
import SpeciesPage from './pages/SpeciesPage.vue'
import { createAppLoaders } from './loaders'

export function createAppRouter(client: Client) {
  const loaders = createAppLoaders(client)
  const router = createRouter({
    history: createWebHistory(),
    routes: [{
      path: '/:id?',
      component: SpeciesPage,
      meta: { loaders: [loaders.info] },       // runs during navigation
      props: (route) => ({ id: Number(route.params.id ?? 1) }),
    }],
  })
  return { router, loaders }
}
```

```ts
// src/main.ts
const { router, loaders } = createAppRouter(flamme.client)
app.use(flamme.plugin)
app.provide(LOADERS_KEY, loaders)
app.use(DataLoaderPlugin, { router, errors: [QueryLoaderError] })
app.use(router)
```

```vue
<!-- src/pages/SpeciesPage.vue — the page declares no query at all -->
<script setup lang="ts">
import { useRouteQuery } from '@flamme/router'
import { useAppLoaders } from '../loaders'

const { data, errors, fetching, partial, stale, pageInfo, refetch, loadNextPage, loadPreviousPage } =
  useRouteQuery(useAppLoaders().info)
</script>
```

```vue
<!-- a colocated fragment child: it needs nothing from the loader and issues no request -->
<script setup lang="ts">
import { useFragment } from '@flamme/vue'
import { graphql, type SpeciesPreview$key } from '$flamme'
const props = defineProps<{ readonly species: SpeciesPreview$key }>()
const document = graphql(`fragment SpeciesPreview on Species @loading { name id pokedexNumber }`)
const { data, pending } = useFragment(() => props.species, document)
</script>
```

```ts
// fragment-aware prefetch (hover, modal, sidebar)
const loaders = createAppLoaders(client)
void loaders.prefetchFragment(
  SpeciesPreview,
  { parent: 'Species:25', variables: {} },   // the reference a parent read produced
  { parent: Info, variables: { id: 25 } },   // a fragment has no request of its own
)
```

`packages/router/README.md` carries the same pattern with prose.

## 3. The four requirements and the test that proves each

| # | Requirement | Test (file :: name) | Result |
| --- | --- | --- | --- |
| 1 | One source of truth per route | `apps/pokedex/test/route-query.test.ts :: REQ-1: renders the loader's query from the cache with exactly one request for the navigation` and `:: exposes useQuery's whole handle, sourced from the loader` | PASS |
| 2 | No client plumbing at the call site | `packages/router/test/loaders.test.ts :: builds a loader with no client argument and keeps the read's definition` (and the 4 factory tests) | PASS |
| 3 | Fragments resolve warm, one request | `apps/pokedex/test/route-query.test.ts :: mounts fragment children after the loader and issues no further request`, `:: resolves a layout fragment and a page fragment from their own two requests` | PASS |
| 4 | Fragment-aware prefetch, deduplicated | `packages/router/test/prefetch-fragment.test.ts` (8 tests: warm no-op, parent fetch, in-flight dedupe, two concurrent prefetches, null reference, signal, failure, policy) + `apps/pokedex/test/route-query.test.ts :: REQ-4` (`is a cache read, not a request, when the fragment is already warm`, `warms a species the page never loaded, and the click that follows costs no request`) | PASS |

Extra requirements:

| # | Requirement | Test | Result |
| --- | --- | --- | --- |
| 5 | route params → variables, including an id change without remount | `apps/pokedex/test/route-query.test.ts :: REQ-5` (both tests) + `packages/router/test/loader.test.ts :: re-resolves the getter and refetches when the param changes on the same route` | PASS |
| 6 | loader GraphQL error reaches the page; a redirect/cancellation does not stick | `apps/pokedex/test/route-query.test.ts :: REQ-6` (3 tests: error view, `loaderError` merged+deduplicated on the handle, navigation not cancelled) + `packages/router/test/loader.test.ts :: queryLoader — redirects and cancellation leave nothing loading` (2 tests) | PASS |

The page's `errors` merge is proved with the harness's `rq-loader-errors` field (the loader's
`QueryLoaderError` alone) and `rq-errors` (the merged list, asserted to be exactly one message).

### Request-count evidence (requirement 3)

`mountRoute` mounts the real `SpeciesPage` through the app's router with **no layout**, so the count
is the page's. Real `createClient` (`createFlamme`), a counting transport, real `.flamme` artifacts.

| Scenario | Requests | Assertion |
| --- | --- | --- |
| navigation to `/1` (loader runs, page + all its fragment children mount) | `['Info']` → 1 | `expect(requests(mock)).toEqual(['Info'])` after `flushPromises()` |
| mount another `SpeciesPreview` with a real `$fragments` reference | still 1 | `expect(requests(mock)).toEqual(['Info'])` |
| whole app (layout + page): `Favorites` + `Info`, both fragments rendered | `['Favorites','Info']` → 2 | `expect(requests(mock).toSorted()).toEqual(['Favorites','Info'])` |
| mount another `FavoritePreview` from the layout's list | still 2 | same assertion after the mount |
| hover the second chain entry (fragment already warm) | 0 new | `expect(requests(mock)).toEqual(['Info'])` |
| hover `next` on a cold record (custom fixture) | 1 new (the fragment prefetch's parent `Info`) | `afterHover === 2` |
| click `next` after that hover | 0 new | `expect(mock.calls.length).toBe(afterHover)` |
| `router.back()` from `/2` to `/1` | 0 new | `expect(mock.calls.length).toBe(afterForward)` |

Dedupe/deduplication evidence (requirement 4), router package, real client + deferred transport:

- two concurrent `prefetchFragment(SpeciesPreview, ref, { parent: Info, variables: { id: 2 } })` →
  `transport.requests` has length 1 and both resolve with `{ name: 'Ivysaur' }`;
- a `prefetchFragment` racing an in-flight `client.query(Info, { id: 9 })` → still 1 request;
- an already-warm fragment → 0 requests.

### Parameters, abort, back/forward

- **Params**: `/` → `{ id: 1 }`, `/2` → `{ id: 2 }`, `/bulbasaur` → `{ id: 1 }` (the loader's request
  variables are asserted directly). `/1` → `/2` issues one request for id 2, the page renders dex 2
  with the *same component instance* (`vm.$.uid` unchanged → no remount) and one request per id.
- **Abort**: `apps/pokedex/test/router-loader.test.ts :: cancels the request of a navigation that is
  superseded` — the superseded `/2` request's signal is aborted, it never reaches the fixture, the
  page shows dex 3 with no shimmer, and `app.loaderState()` is `{ isLoading: false, error: null }`.
- **Back/forward**: `router.back()` renders dex 1 from the cache with zero requests.
- **Redirect**: `reroute({ path: '/fast' })` from a loader's `enabled` lands on `/fast`, issues no
  request, and leaves the loader's refs settled.

## 4. App changes

| File | Change |
| --- | --- |
| `apps/pokedex/src/species-id.ts` (new) | `speciesIdOf`/`DEFAULT_SPECIES_ID`, moved out of `router.ts` so the loaders module and the router module stay acyclic |
| `apps/pokedex/src/loaders.ts` (new) | `createAppLoaders(client)` (factory + `info`), `AppLoaders extends RouteLoaders`, `LOADERS_KEY`, `useAppLoaders()`, `useSpeciesPrefetch()` |
| `apps/pokedex/src/router.ts` | `createAppRouter` returns `{ router, loaders }`; `meta.loaders: [loaders.info]`; no `queryLoader({ client })` at the route |
| `apps/pokedex/src/main.ts` | `app.provide(LOADERS_KEY, loaders)` between the client and `DataLoaderPlugin` |
| `apps/pokedex/src/pages/SpeciesPage.vue` | `useQuery(Info, () => ({id}))` + hand-written loader-error merging replaced by `useRouteQuery(useAppLoaders().info)` |
| `apps/pokedex/src/components/NavLink.vue` | optional `prefetch?: () => void` prop fired on `mouseenter` |
| `apps/pokedex/src/components/SpeciesPreview.vue`, `MoveBrowser.vue` | pass `useSpeciesPrefetch()` to their species links |
| `apps/pokedex/test/helpers/app.ts` | `mountApp` mirrors the new `main.ts` (provides `LOADERS_KEY`, always installs the plugin), exposes `loaders`/`fragmentPlugins`/`loaderState()`; `mountWithClient` provides the loaders |
| `apps/pokedex/test/helpers/harnesses.ts` | `RouteQueryHarness` renders the handle's fields (`rq-*`) including `loaderError` alone |
| `apps/pokedex/test/route-query.test.ts` (new) | the 12 tests above |
| `apps/pokedex/test/router-loader.test.ts` | `loaders: false` re-documented (loader off `meta.loaders`, plugin still installed); abort test extended with the stale/loading assertions |
| `apps/pokedex/test/components-query.test.ts` | the two `SpeciesPage` cases mount the whole app at a path (variables now come from the route, not from props) |

Test counts: pokedex **110 → 122** (62 app + 60 server), router **44 → 73** (the six baseline files
declare 44 `it`/`test` cases), vue unchanged at 89.

## 5. Gate results

Required set, `moon run router:lint router:typecheck router:test router:build vue:lint vue:typecheck
vue:test pokedex:lint pokedex:typecheck pokedex:test pokedex:build --force`:

```
Tasks: 18 completed
Time: 30s 177ms            (exit 0)
router:test   Tests  73 passed (73)      router:lint   Found 0 warnings and 0 errors.
vue:test      Tests  89 passed (89)      vue:lint      Found 0 warnings and 0 errors.
pokedex:test  Tests 122 passed (122)     pokedex:lint  Found 0 warnings and 0 errors.
```

Coverage (thresholds 90/90/85/90):

```
router:test   All files  97.24 stmts | 94.31 branch | 93.75 funcs | 97.87 lines
              loader.ts 98.83/96.49/100/98.8   loaders.ts 100/100/100/100
              query.ts  90/82.35/75/92.85      view.ts    100/100/100/100
vue:test      All files  99.68 stmts | 93.71 branch | 98.78 funcs | 99.67 lines
pokedex:test  All files  98.31 stmts | 90.22 branch | 98.5 funcs | 98.26 lines
```

Repo-wide `moon run :lint :typecheck :test :build`:

```
Tasks: 30 completed (27 cached)     (exit 0)
```

All seven projects passed, `core:*` included (the concurrent core work is green on this tree as of
this run; nothing in this slice touches `packages/core`). One environmental note: at the start of the
slice `pokedex:codegen` failed with `Cannot find package '@babel/parser' imported from
packages/core/dist/extract.js` (core's dependency migration was mid-flight). A `@babel/parser`
symlink into `packages/core/node_modules` unblocked local runs until the concurrent agent's
`pnpm install` restored a consistent tree; the symlink is gone now and codegen passes from the
workspace install.

Type strictness: `tsc`/`vue-tsc` pass under `strict` + `exactOptionalPropertyTypes` with no `any` in
the new public types; every `vue-router/experimental` import stays in `packages/router/src/loader.ts`;
no lint rule was disabled (the two `oxlint-disable-next-line` comments that existed before are
unchanged, and one in `options.ts`-style code was removed rather than added).

## 6. Production preview smoke (Playwright)

`moon run pokedex:build` then `vite preview --port 4183` in `apps/pokedex` (the fixture API is
mounted by `vite.fixture-api.ts` on preview too), driven with `playwright-cli`:

```
open /        -> {"dex":"1","flavor":"Field notes mention that it tr","sprite":".../1.png",
                  "chain":["/1","/2","/3"],"fav":"No Favorites Selected"}
goto /2       -> {"dex":"2","chain":["1Bulbasaur","2Ivysaur","3Venusaur"],"move":"Toxin Drip"}
requests      -> 2 POST /graphql (Favorites + Info) for that navigation
hover /3      -> no new request (species 3 is already in the chain: a warm fragment)
click next    -> {"dex":"5"} and exactly one new POST (Info 5)
go-back       -> {"dex":"4"} with zero new requests (cache)
click star    -> {"star":"goldenrod","images":1}
console       -> Total messages: 0 (Errors: 0, Warnings: 0)
```

The cold-fragment hover path (a request issued by a hover) is not reachable in the browser with this
dataset, because every species' evolution chain contains its neighbours, so the hovered record is
always warm; `apps/pokedex/test/route-query.test.ts` covers the cold path with a chain that excludes
the next species.

## 7. What I could not do

- **A zero-plumbing `useRouteQuery()` with no loader argument.** vue-router has no route→meta type
  mapping a component could read, so the page must name its loader somehow. Injection of a typed map
  (`LOADERS_KEY` + `useRouteLoaders`) is the chosen answer; the cost is the four lines in
  `src/loaders.ts`.
- **`useRouteQuery` without `DataLoaderPlugin`.** vue-router keeps a loader's refs in a per-router
  entry only the plugin creates, and calling the loader composable without it throws deep inside
  vue-router. The composable rethrows a readable error naming the plugin. The app's `loaders: false`
  test mode therefore means "the route does not list the loader" (the page's handle triggers it at
  mount) rather than "the plugin is absent".
- **`router.refetch()` racing the handle's first cache-served send.** The client deduplicates by
  `(hash, variables)`, so a `refetch()` issued while that initial read is still in flight joins it and
  resolves from the cache without a network call (found while writing
  `packages/router/test/query.test.ts`; the test settles the first send before refetching). Not a
  router-package defect and not fixed here: the fix would be in `packages/runtime`'s dedupe, which is
  outside this slice.
- **Two small deviations from "the same handle shape as `useQuery`".** `errors` is a `ComputedRef`
  (the merged union) rather than `ShallowRef`, and `loaderError` is additional. Everything else is
  field-for-field the `useQuery` member of the same name, and `test/types.test-d.ts` asserts it with a
  direct assignment to `Omit<QueryHandle<T>, 'errors'>`.
