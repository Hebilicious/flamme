# Vue Router data loaders and rstore: source-level research

Scope: how Vue Router's data loaders work and how a third-party GraphQL client can plug in; what rstore is and whether it can serve as the reactive cache for a fragment-first GraphQL client.

Method: docs pages were fetched, but every claim below is grounded in source. Clones at `/tmp/hv-research/vue-router` (HEAD `511a7f4`, `vue-router` package version **5.3.1**) and `/tmp/hv-research/rstore` (HEAD `f6a336e`, monorepo version **0.8.4**). Anything I could not verify in source or on npm is explicitly marked **[unverified]**.

---

## A. Vue Router data loaders

### A.1 Status and minimum version

- Data loaders live behind the `vue-router/experimental` subpath. `packages/router/package.json` declares:
  ```json
  "./experimental": { "types": "./dist/experimental/index.d.ts", "import": "./dist/experimental/index.js" },
  "./experimental/pinia-colada": { "types": "./dist/experimental/pinia-colada.d.ts", "import": "./dist/experimental/pinia-colada.js" }
  ```
- **Minimum version: `vue-router@5.0.0`** (published 2026-01-29 per `packages/router/CHANGELOG.md:209`). Verified against the published artifacts: `vue-router@4.6.4`'s `dist/experimental/index.mjs` contains zero occurrences of `defineBasicLoader`/`DataLoaderPlugin`; `vue-router@5.0.0`'s contains both. `4.6.4` also has an `./experimental` export, but it is the route-resolver work, not loaders.
- Before v5 the same code shipped as `unplugin-vue-router/data-loaders/basic`. The v5 migration guide (`packages/router/CHANGELOG.md:251`) is: `unplugin-vue-router/data-loaders/*` → `vue-router/experimental`.
- **Experimental, not stable.** The docs page carries `WARNING Data Loaders are experimental. Feedback is very welcome to shape the future of data loaders in Vue Router.` (`packages/docs/data-loaders/basic/index.md`). The RFC (`packages/docs/data-loaders/rfc.md`) is still open with unchecked TODOs, including *"Extendable API for data fetching libraries like vue-apollo, vuefire, vue-query, etc"*. It is not covered by vue-router's semver guarantees.

### A.2 Exact public API

Exported surface for loaders, `packages/router/src/experimental/index.ts:69-124`:

```ts
export {
  // Core
  DataLoaderPlugin,
  NavigationResult as _NavigationResult,
  reroute,
  useIsDataLoading,
  type DataLoaderPluginOptions,
  type SetupLoaderGuardOptions,
  // Loader types
  type UseDataLoader,
  type UseDataLoaderInternals,
  type UseDataLoaderResult,
  type DataLoaderContextBase,
  type DataLoaderEntryBase,
  type DefineDataLoaderOptionsBase_LaxData,
  type DefineDataLoaderOptionsBase_DefinedData,
  type DefineLoaderFn,
  // Utilities
  getCurrentContext,
  setCurrentContext,
  withLoaderContext,
  trackRoute,
  toLazyValue,
  type ErrorDefault,
} from './data-loaders/entries/index'
```

plus `defineBasicLoader` and its option/result types (`experimental/index.ts:105-124`), and from `vue-router/experimental/pinia-colada`: `defineColadaLoader` with `DataLoaderColadaEntry`, `DataColadaLoaderContext`, `DefineDataColadaLoaderOptions_*`, `UseDataLoaderColada_*` (`data-loaders/entries/pinia-colada.ts`).

**What does not exist in this version** (all checked by grep over `packages/router/src`):

- no `onDataLoaderError` — error interception is via the `errors` option and `router.onError()`;
- no `useDataLoader` export — `UseDataLoader` is a *type*; the internal accessor is `useDataLoaderResult`-shaped and not exported;
- no generic `defineLoader` — only `defineBasicLoader` and `defineColadaLoader`;
- no `DataLoader` factory — `createDataLoader.ts` declares `CreateDataLoaderOptions` (`data-loaders/createDataLoader.ts:84-92`) but **nothing in the repo consumes it**; the only reference is its own declaration.

`DataLoaderPlugin` is installed **before** the router (`packages/docs/data-loaders/index.md`):

```ts
app.use(DataLoaderPlugin, { router })
app.use(router)
```

```ts
export function DataLoaderPlugin(app: App, options: DataLoaderPluginOptions) {
  const effect = effectScope(true)
  const removeGuards = setupLoaderGuard(assign({ app, effect }, options))
  app.onUnmount(() => { effect.stop(); removeGuards() })
}
```
(`data-loaders/navigation-guard.ts:385-392`; options `{ router, isSSR?, errors? }` at `:397-410`.)

### A.3 The loader function and its context

`DefineLoaderFn` (`data-loaders/createDataLoader.ts:313-319`):

```ts
export interface DefineLoaderFn<
  Data,
  Context extends DataLoaderContextBase = DataLoaderContextBase,
  Route = RouteLocationNormalizedLoaded,
> {
  (route: Route, context: Context): Promise<Data>
}
```

The context is minimal (`createDataLoader.ts:181-186`):

```ts
export interface DataLoaderContextBase {
  /** Signal associated with the current navigation. It is aborted when the navigation is canceled or an error occurs. */
  signal: AbortSignal | undefined
}
```

Call site, `data-loaders/defineLoader.ts:208-210`:

```ts
const currentLoad = Promise.resolve(
  loader(to, { signal: to.meta[ABORT_CONTROLLER_KEY]?.signal })
)
```

So: `to` is argument 1, `from` is *not* in the context (the guard's `load(to, router, from, parent)` accepts it and uses it only for `toLazyValue(options.lazy, to, from)`), and there is no `data`/`currentRoute` on the context. `currentRoute` is reachable the normal way (`useRoute()` inside the loader works because loaders run inside `app.runWithContext`, `navigation-guard.ts:162-166`). `inject()` works before the first `await` (documented in `packages/docs/data-loaders/defining-loaders.md`, "Global Properties").

### A.4 How `data` is defined

There is no `{ key: fn }` shorthand. Two shapes exist:

**Basic** — `defineBasicLoader(routeNameOrLoader, loaderOrOptions?, options?)`, overloads at `data-loaders/defineLoader.ts:43-98`:

```ts
export const useUserData = defineBasicLoader('/users/[id]', async (to, { signal }) => {
  return getUserById(to.params.id, { signal })
}, { key: 'user-data' })
```

Options (`defineLoader.ts:448-457`, `createDataLoader.ts:99-156`): `lazy` (`boolean` or `(to, from) => boolean`), `server` (boolean), `errors` (`false | Constructor[] | (reason) => boolean`), `commit: 'after-load' | 'immediate'`, and `key` (basic loader only: *"Key to use for SSR state. This will be used to read the initial data from `initialData`'s object."*). Defaults (`defineLoader.ts:466-472`):

```ts
const DEFAULT_DEFINE_LOADER_OPTIONS = { lazy: false as boolean, server: true, commit: 'after-load' }
```

**Colada** — an options object with `query` and `key` (docs `packages/docs/data-loaders/colada/index.md`):

```ts
export const useUserData = defineColadaLoader({
  async query(to, { signal }) { return getUserById(to.params.id, { signal }) },
  key: to => ['users', to.params.id],
  staleTime: 10000,
})
```

The returned composable is a hybrid: callable as a composable, and awaitable inside another loader (`createDataLoader.ts:226-234`, `_PromiseMerged` at `utils.ts:60-61`). Result shape (`createDataLoader.ts:280-308`):

```ts
export interface UseDataLoaderResult<TData = unknown, TError = ErrorDefault> {
  data: ShallowRef<TData>
  isLoading: ShallowRef<boolean>
  error: ShallowRef<TError | null>
  reload(): Promise<void>
  reload(route: RouteLocationNormalizedLoaded): Promise<void>
}
```

`defineColadaLoader`'s result extends this with `isPending`, `status`, `asyncStatus`, `state`, `refetch`, `refresh` (`defineColadaLoader.ts:600-630`).

**Attachment to routes**: a loader must be *exported* from a lazy page component, or listed in `meta.loaders` (`packages/docs/data-loaders/defining-loaders.md`, "Connecting a loader to a page"). The guard walks `record.mods` looking for values with the marker key (`navigation-guard.ts:119-143`):

```ts
for (const exportName in viewModule) {
  const exportValue = viewModule[exportName]
  if (isDataLoader(exportValue)) { to.meta[LOADER_SET_KEY]!.add(exportValue) }
}
```
`isDataLoader` is just `loader && loader[IS_USE_DATA_LOADER_KEY]` (`utils.ts:12-14`). A Vite plugin can auto-append `export const __loaders = [...]` to pages (`data-loaders/auto-exports.ts`, enabled by `experimental.autoExportsDataLoaders`, `unplugin/options.ts:246`).

### A.5 Caching, keys, deduplication

- **Basic loader has no cache.** Its `key` is only an SSR hydration key. Navigating `/users/2` → `/users/3` always refetches.
- **Deduplication is per navigation, not content-based.** Entries are held in a `WeakMap` keyed by the loader function itself (`meta-extensions.ts:17-25`):
  ```ts
  export type _DefineLoaderEntryMap<DataLoaderEntry extends DataLoaderEntryBase<unknown> = DataLoaderEntryBase<unknown>> =
    WeakMap<object, DataLoaderEntry>
  ```
  and re-entry for the same `to` returns the pending promise (`defineLoader.ts:161-164`).
- **Colada loader** gets query caching, `staleTime`, invalidation and dedupe from `@pinia/colada`. Its `key` is passed straight through to `useQuery` and serialized deterministically (`defineColadaLoader.ts:119-145`, `serializeQueryKey`/`stringifyFlatObject` at the end of the file: `JSON.stringify(obj, Object.keys(obj).sort())`). It also tracks which route fields the `query` function actually read, and only refetches when those change (`trackRoute` at `utils.ts:70-107`; `hasRouteChanged` at `defineColadaLoader.ts:~760`).
- **Nested loaders**: `await useOtherLoader()` inside a loader; only called once per navigation, and the parent/child relation is tracked in `entry.children` so a parent's commit cascades (`defineLoader.ts:314-317`).

### A.6 Pinia integration

Pinia is an **optional peer dependency** of vue-router (`packages/router/package.json`: `pinia: "^3.0.4 || ^4.0.2"`, `@pinia/colada: ">=0.21.2"`, both in `peerDependenciesMeta` as optional). The basic loader needs neither. The Colada loader imports `useQuery`, `defineQuery`, `useQueryCache` from `@pinia/colada` (`defineColadaLoader.ts:27-34`) and drives the *same* navigation lifecycle: it exposes its own `load`/`commit` in the entry, and mirrors Colada state into the loader refs with `watch`:

```ts
watch(ext!.data, newData => { if (!router[PENDING_LOCATION_KEY]) { data.value = newData } })
watch(ext!.isLoading, isFetching => { if (!router[PENDING_LOCATION_KEY]) { isLoading.value = isFetching } })
```
(`defineColadaLoader.ts:453-464` in the `useDataLoader` result; the watchers are the bridge that lets cache updates outside a navigation reach `data`.)

### A.7 Navigation, abort, redirect, commit

Implemented by four guards in `setupLoaderGuard` (`data-loaders/navigation-guard.ts:47-296`):

1. `beforeEach` (`:81-102`): aborts the previous pending navigation's controller, records `PENDING_LOCATION_KEY`, creates a fresh `Set` for the loader set and a fresh `AbortController` per navigation:
   ```ts
   to.meta[LOADER_SET_KEY] = new Set()
   to.meta[ABORT_CONTROLLER_KEY] = new AbortController()
   ```
2. `beforeResolve` (`:104-226`): collects loaders from records and lazy component modules, runs them in parallel via `app.runWithContext(() => loader._.load(to, router, from))`, skips `server: false` on SSR, does not await lazy loaders on the client, and translates results:
   ```ts
   .catch(error =>
     error instanceof NavigationResult ? error.value
       : signal.aborted && error === signal.reason ? false
       : Promise.reject<never>(error))
   ```
   So a thrown error aborts navigation and reaches `router.onError`, `reroute(value)` redirects or cancels, and an aborted signal is swallowed.
3. `afterEach` (`:230-272`): aborts the signal on failure, resets pending state on duplicated navigations, and **commits** every `commit: 'after-load'` loader.
4. `onError` (`:275-284`): aborts the signal.

`reroute` (`:347-368`):

```ts
export class NavigationResult { constructor(public readonly value: _DataLoaderRedirectResult) {} }
export function reroute(to: _DataLoaderRedirectResult): never { throw new NavigationResult(to) }
```

`commit` (`defineLoader.ts:287-319`) is the deferred-write step: the loader writes into `staged`/`stagedError`, and only `commit(to)` moves them into the refs, which is what makes "all loaders resolve together" possible:

```ts
if (this.staged !== STAGED_NO_VALUE) { this.data.value = this.staged }
this.error.value = this.stagedError
this.staged = STAGED_NO_VALUE
this.pendingTo = null
this.to = to
for (const childEntry of this.children) { childEntry.commit(to) }
```

`commit: 'immediate'` bypasses this from the load's `finally` (`defineLoader.ts:262-267`). Outside a navigation (`reload()`), the guard never commits, so `useDataLoader`'s `reload()` calls `load(...).then(() => entry.commit(to))` itself (`defineLoader.ts:384-387`), which is why reload errors stay in `error` instead of aborting anything (`packages/docs/data-loaders/reloading-data.md`).

### A.8 SSR state

The read path exists: `key` + router-level `INITIAL_DATA_KEY` (`defineLoader.ts:168-184`). The **write path does not**: `SERVER_INITIAL_DATA_KEY` is declared and typed (`defineLoader.ts:478-484`, `meta-extensions.ts:73,80`) but never assigned anywhere in `packages/router/src`; the test that asserts it is skipped:

```ts
describe('initialData', () => { it.skip('stores initialData', async () => { ... } })
```
(`data-loaders/defineLoader.spec.ts:123-125`.)

The docs are blunt: *"Use [Colada Loader](./colada/) to take advantage of its SSR caching capabilities. If you don't need SSR, you can use any loader implementation."* (`packages/docs/data-loaders/ssr.md`). Colada gets SSR from `@pinia/colada` (and `@pinia/colada-nuxt`).

### A.9 The seam: how a third-party data source plugs in

Three levels, in increasing invasiveness:

**Level 1 — supported, public: wrap `defineBasicLoader`.** The loader function is arbitrary async code; the only contract is "return the data". A GraphQL client can read from its normalized cache and return a *stable reactive proxy* per fragment so that later cache writes are visible even though `data` is a `shallowRef` that is only reassigned on commit. This is the only approach that touches nothing internal.

**Level 2 — the Colada pattern (unsupported but precedented): write a custom loader implementation.** `defineColadaLoader` is 786 lines that reimplement `load`, `commit`, `useDataLoader`, entry management and the `_` internals, then register themselves in the router's `WeakMap` and expose the marker key. A GraphQL loader would do the same. The types exist for this (`DataLoaderEntryBase`, `UseDataLoaderInternals`, `DataLoaderContextBase`) but the intended factory (`CreateDataLoaderOptions` with `before`/`after`) is **unimplemented and unused**, and the RFC lists the extendable API as a TODO. Any level-2 implementation depends on `vue-router/experimental` internals (`LOADER_ENTRIES_KEY`, `STAGED_NO_VALUE`, `entry.commit`, `IS_USE_DATA_LOADER_KEY`) that can change without a major.

**Level 3 — fork/patch vue-router.** Not justified.

**Sketch (level 1, verified against the real types):**

```ts
// loaders/user.ts — our compiler emits this file next to the route
import { defineBasicLoader, useIsDataLoading } from 'vue-router/experimental'
import { graphql, readFragment } from 'houdini-vue'          // our client
import { UserFragment } from './$houdini'                     // generated artifact

export const useUserData = defineBasicLoader('/users/[id]', async (to, { signal }) => {
  // 1. fetch through the normalized cache: network only if the selection is missing
  const res = await graphql.store.fetch({
    artifact: UserFragment,
    variables: { id: to.params.id },
    signal,
    policy: 'CacheOrNetwork',
  })
  // 2. return a *stable reactive proxy* into the cache, not a snapshot.
  //    `data` is a shallowRef (defineLoader.ts:140) committed once, so the proxy
  //    is what keeps the value live between navigations.
  return graphql.store.readFragmentProxy(UserFragment, { id: to.params.id }) ?? res.data
}, {
  key: `user:${'{id}'}`,   // SSR hydration slot (read path only, see A.8)
})
```

```vue
<script setup lang="ts">
const { data: user, isLoading, error, reload } = useUserData()
// `user` is a shallowRef<FragmentProxy>; nested reads track the cache directly.
</script>
```

If we need cache writes to flow into `data` *without* relying on a proxy (for example when a mutation patches the cache while the page stays mounted), level 2 is the only way to hook it, and the pattern to copy is the Colada watcher bridge shown in A.6. A minimal level-2 loader must set `useDataLoader[IS_USE_DATA_LOADER_KEY] = true`, attach `_.load`, `_.options`, `_.getEntry`, and store entries under `router[LOADER_ENTRIES_KEY]`; that is exactly the shape `defineLoader.ts:408-419` produces.

**Practical recommendation for the seam:** build on level 1, keep a thin internal adapter module that is the *only* file importing from `vue-router/experimental`, and pin vue-router exactly. Do not rely on `onDataLoaderError` (does not exist) or on a `createDataLoader()` factory (does not exist).

---

## B. rstore

### B.1 What it is, and its provenance

- "rstore is a local-first data store for Vue and Nuxt applications. It gives you a normalized reactive cache, a structured query and mutation API, and plugin-based integration with your own data sources." (`README.md`).
- Monorepo `datastore-monorepo`, 0.8.4, packages: `@rstore/core`, `@rstore/shared`, `@rstore/vue`, `@rstore/nuxt`, `@rstore/directus`, `@rstore/offline`, `@rstore/devtools`, `@rstore/monospace`, `@rstore/nuxt-drizzle`, `@rstore/nuxt-multiplayer` (`packages/`).
- **License MIT** (`LICENSE`: "Copyright (c) 2025 Guillaume Chau"), `version: 0.8.4` on npm for `@rstore/vue` and `@rstore/core`.
- **Maintainer: Guillaume Chau (Akryum)**, not Directus the company. `git log` over the last 20 commits: 19 by `Guillaume Chau <guillaume.b.chau@gmail.com>`, 1 by Hannes Küttner. The clone URL is `github.com/directus/rstore` while every `package.json` still points at `github.com/Akryum/rstore.git`; README badges point to `Akryum/rstore`.
- **Maturity: 0.x, single maintainer.** npm `@rstore/vue` first published 2025-03-04, latest 0.8.4 on 2026-03-08. In-repo docs describe v0.9 features (`<Badge text="New in v0.9" />` for batching and foreground/background fetch state) that are not in the released 0.8.4, so `main` is ahead of npm.
- **No GraphQL plugin exists.** `grep -rn graphql` over `packages/` and `docs/` matches only the boilerplate README line "Plugins for REST, GraphQL, local databases, and custom backends" (copied into 18 READMEs) and one docs paragraph using GraphQL as an example of what *batching* enables (`docs/guide/data/batching.md:3,126,148`). `grep -ri fragment` over `packages/` and `docs/` returns nothing.

### B.2 Mental model

Collections (schema) → normalized cache → declarative queries/mutations → plugins that talk to backends.

```ts
const store = await createStore({ schema: [withItemType<Todo>().defineCollection({ name: 'todos' })], plugins: [] })
const { data: todos } = store.todos.query(q => q.many())
```
(`packages/vue/src/store.ts:96-99`, `docs/guide/schema/collection.md`, `docs/guide/data/query.md`.)

- **Normalization**: the cache is `collectionState[key]` per collection, key from `defaultGetKey = (item) => item.id ?? item.__id` (`packages/core/src/collection.ts:3`; write path `packages/vue/src/cache/writes.ts:16-25` — `const item = collectionState[key]`). Relations are links by key on the parent item, resolved through indexes built from `defineRelations` (`normalizeCollectionRelations` at `collection.ts:188-222`, `resolveCollectionOppositeRelations` at `:229-252`).
- **Items are wrapped**: `wrapItem` returns a `Proxy` over the cached item that adds `$update`, `$delete`, `$updateForm`, `$getKey`, `$collection` (`packages/vue/src/item.ts:23-50`; type `WrappedItem = WrappedItemBase & ResolvedCollectionItem`, `packages/shared/src/types/item.ts:45-49`).
- **Queries are client-side computed** over the cache, plus fetching per `fetchPolicy`: `cache-first`, `cache-and-fetch`, `cache-only`, `fetch-only`, `no-cache` (`packages/core/src/fetchPolicy.ts:1-11`). `docs/guide/learn-more.md:175-190` states the difference to Pinia Colada/TanStack Query: rstore is "local-first (compute client-side)", normalized, collection-structured, "Fetching through plugins"; Colada/TanStack are query-cache/server-first.
- **Plugins** implement the data source. `definePlugin` is identity; `setup({ hook, addCollectionDefaults })` registers hook callbacks (`packages/core/src/plugin.ts:24-76`), with `category: 'virtual' | 'local' | 'remote' | 'processing'` and `before`/`after` ordering (`plugin.ts:78-140`).

### B.3 Public API (exact)

From `@rstore/vue` (`packages/vue/src/index.ts`): `createStore`, `useStore`, `RstorePlugin` (the `install` function), `injectionKey`, `addCollection`, `removeCollection`, `setActiveStore`, `defineModule`, `defineCollection`, `defineRelations`, `withItemType`, `definePlugin`, `addCollectionRelations`, `createFormObject`, `createFormObjectWithChangeDetection`, `optimizeOpLog`, `useQueryTracking`, `cacheWriteEventHook`, `realtimeReconnectEventHook`.

**There is no `useQuery`, `useMutation`, `useLiveQuery` or `useForm` export.** Those are *per-collection methods on the store proxy* (`packages/vue/src/api/types.ts:72-154`):

```ts
export interface VueCollectionApi<...> {
  peekFirst, findFirst, peekMany, findMany,
  query:    <TOptions ...>(optionsGetter: (queryBuilder) => TOptions) => QueryResult<...>
  liveQuery:<TOptions ...>(optionsGetter: (queryBuilder) => TOptions) => LiveQueryResult<...>
  subscribe, create, createMany, createForm, update, updateMany, updateForm,
  delete, deleteMany, mutate, getKey, writeItem, clearItem
}
```

`createStore` is **async** and returns a store proxy whose properties are collections (`packages/vue/src/store.ts:96-207`); `useStore()` reads the injection or a test-global fallback (`packages/vue/src/plugin.ts:15-28`). `store.$collection(nameOrRef)` gives a dynamic API. Query results are a "hybrid promise": awaitable and destructurable (`docs/guide/data/query.md`).

Query result surface: `data`, `loading`, `error`, `foreground`/`background`, `refresh`, `pages`, `mainPage`, `fetchMore`, `getPage`, `meta`. Mutations: `create/update/delete` (`+ *Many`), `mutate` as an escape hatch that "does not use optimistic layers or batch scheduling" (`docs/guide/data/mutation.md:285-287`).

### B.4 Reactivity and caching

- The cache is Vue-reactive: `store.$cache` exposes `readItem`/`readItems`/`writeItem`/`writeItems`/`deleteItem`/`clearCollection`/`addLayer`/`removeLayer`, with writes queued and batched (`packages/vue/src/cache/api.ts:15-45`, `writePublication.ts:5-19`: `invalidateCollectionWrite` evicts derived state; `setCollectionItem` writes silently during a batch).
- Reads are tracked at **field level**: `useQueryTracking` records which fields a result read, so a write only invalidates queries that depend on them (`packages/vue/src/tracking.ts:22`, `invalidateCollectionStateCache`/`evictCollectionStateCache` in `cache/context.ts`).
- Relations use indexes rather than scans (`collection.ts:229-252`, `packages/vue/src/cache/indexes.ts`).
- There is an `experimentalGarbageCollection` option (`packages/vue/src/store.ts:42-45`).

### B.5 Pinia

**No relation.** `packages/vue/package.json` dependencies are `@rstore/core`, `@rstore/shared`, `@vueuse/core`, `fast-equals`, `klona`, with peer `vue ^3.5.21`. `grep pinia` finds only documentation comparisons (`docs/guide/learn-more.md:163-200`, `docs/guide/data/module.md:46`). rstore manages its own state with Vue refs and `app.provide`. It can coexist with Pinia but does not use it.

### B.6 Mutations, optimistic updates, form plugin

- Optimistic by default: "the record will be updated in the store immediately, without waiting for the server to confirm the change. If an error is thrown during the mutation, the change will be automatically reverted." Disable with `optimistic: false`, or pass an object merged into the optimistic item (`docs/guide/data/mutation.md:293-341`).
- Mechanism: `CacheLayer` overlays — `{ id, collectionName, state, deletedItems, skip?, optimistic?, prevent? }` (`packages/shared/src/types/layer.ts:1-9`), managed through `createOptimisticLayerLifecycle` and guarded by `assertMutationAllowed` (`packages/core/src/mutation/optimistic.ts:24-70`). `prevent` blocks a competing update/delete against a pending optimistic item.
- **Form "plugin"** is not a plugin; it is part of `@rstore/vue`: `store.todos.createForm()` / `updateForm(key)` return a reactive form with `$submit`, `$reset`, `$loading`, `$error`, `$onSuccess`, `$schema`, backed by Standard Schema validation (`StandardSchemaV1`), an op-log for replay/rebase (`packages/vue/src/form/opLog.ts`, `rebase.ts`) and changed-props-only update payloads (`packages/vue/src/api/createCollectionApi.ts:98-112`). Docs: `docs/guide/data/form.md`.
- **Subscriptions/realtime**: `subscribe()` and `liveQuery()` exist on the API, but the transport is a plugin hook pair `subscribe`/`unsubscribe` (`packages/shared/src/types/hooks/realtime.ts:12-38`). With `plugins: []` there is nothing to perform the subscription (**[unverified as an explicit error]**; inferred from the hook-only design).

### B.7 Query/mutation extension points (how a backend is wired)

Hooks are the seam (`packages/shared/src/types/hooks/`):

- fetch: `resolveFindOptions`, `beforeFetch`, `afterFetch`, `fetchFirst`, `fetchMany`, `beforeCacheReadFirst/Many`, `cacheFilterFirst/Many`, `fetchRelations`, `parseItem`, `serializeItem` (`hooks/fetch.ts`). Each receives `{ store, meta, collection, key?, findOptions?, getResult, setResult, setMarker, abort }` — a plugin calls `setResult(items)` and rstore caches/normalizes them.
- mutation: `beforeMutation`, `afterMutation`, `beforeManyMutation`, `afterManyMutation`, `createItem`, `createMany`, `updateItem`, `updateMany`, `deleteItem`, `deleteMany` (`hooks/mutation.ts`).
- batching: a `batch` hook "receiving every fetch and mutation across every collection. Best for a protocol like GraphQL where fetches and mutations can live in the same request." (`docs/guide/data/batching.md:126,148`) — **not in the released 0.8.4**.

`setResult(result, options?: AbortableOptions)` gives plugins abort support. Caching, normalization, relations, optimistic layers and query invalidation are handled by the core, not the plugin.

### B.8 TypeScript inference

Types are inferred from a **hand-written schema**, not from query documents:

```ts
import { createStore, withItemType } from '@rstore/vue'
interface TodoType { id: string; title: string; completed: boolean }
const store = await createStore({ schema: [withItemType<TodoType>().defineCollection({ name: 'todos' })], plugins: [] })
const { data: todos } = store.todos.query(q => q.many())   // todos: TodoType[]
```
`withItemType<T>()` returns `{ defineCollection }` whose return carries `'~item': TItem` phantom types (`packages/core/src/collection.ts:10-26`); `CollectionsFromStoreSchema<TSchema>` maps collection names to `VueCollectionApi` (`packages/vue/src/store.ts:75-90`); relations are typed through `defineRelations` with `'~collection'` markers and resolved recursively into `ResolvedCollectionItem` (`collection.ts:35-53`). **There is no codegen step and no document→type derivation.**

### B.9 SSR

Nuxt module only: the whole cache state is serialized into the Nuxt payload and restored on the client (`packages/nuxt/src/runtime/plugin.ts:34-47`):

```ts
nuxtApp.hook('app:rendered', () => { nuxtApp.payload.state['$srstore'] = markRaw(store.$cache.getState()) })
if (import.meta.client && nuxtApp.payload.state['$srstore']) { store.$cache.setState(nuxtApp.payload.state['$srstore']) }
```
plus `isServer: !!import.meta.server` passed to `createStore`. For a plain Vite/Vue SSR app there is no equivalent helper in the repo (**[unverified]** — I only checked `packages/vue` and `packages/nuxt`).

---

## C. Comparison against our requirements

| Concern | Vue Router data loaders (`vue-router/experimental`, 5.0.0+) | rstore (`@rstore/vue` 0.8.4) |
|---|---|---|
| Navigation integration | Native: guards, blocking/lazy, dedupe per navigation, `reroute`, abort signal, deferred commit. Exactly what we need. | None. rstore has no router awareness; we would write the loader ourselves either way. |
| Normalization | None (basic). Colada: query-keyed cache, not normalized. | Yes: `collectionState[key]`, `getKey = item.id ?? item.__id`, relations by key with indexes. Item-level, key-based. |
| Fragment masking | No concept of documents/selections. `data` is a `ShallowRef` of whatever the loader returns. | No concept of documents/selections. No `grep fragment` hit anywhere. A fragment tree cannot be modeled; collections are flat item types. |
| Cursor pagination | Loader-dependent; Colada has no pagination primitive beyond key/staleTime (Colada docs, not inspected in depth). | Offset only: `pageIndex`/`pageSize`, `pages[]`, `fetchMore`, `getPage`. No cursor/connection type (`grep cursor` finds only CRDT text cursors and sync cursors). |
| Optimistic updates | None. `commit` only defers *data assignment*. | Yes, first-class: cache layers, `optimistic: false` to opt out, custom optimistic payloads, automatic rollback, `prevent` guards. |
| Partial data / `@defer` | Not addressed. `commit` gives all-or-nothing per pack. | Layer overlays + `cache-and-fetch` background state; not `@defer`/incremental-delivery shaped, but layered partials are the closest analogue. |
| SSR | Read path exists (`key` + `INITIAL_DATA_KEY`), write path absent (skipped test). Docs: use Colada. Colada SSR via `@pinia/colada`. | Nuxt payload of the whole cache; `isServer` flag. No framework-agnostic helper. |
| Reactivity granularity | `data` is a `shallowRef` reassigned on commit. Live updates require a proxy in `data` or the Colada-style watcher bridge (Colada `watch(ext.data, ...)`) or level-2 internals. | Field-level read tracking (`useQueryTracking`), query invalidation on tracked-field change, derived-state eviction on writes. Finer than the loader refs. |
| TS inference | Inferred from the loader function's return type; route params typed via generated `RouteMap` when file-based routing is enabled. | Inferred from a hand-written schema (`withItemType<T>()`), no codegen, no document typing. |
| Extension points | `defineBasicLoader` (public, safe), custom loader implementation (needs `IS_USE_DATA_LOADER_KEY`, `LOADER_ENTRIES_KEY`, `entry.commit`; the intended `createDataLoader()` factory is unimplemented). | Plugin hooks (`fetchFirst`/`fetchMany`/`createItem`/... ) plus batch hooks; collection and plugin categories with ordering; cache layers; `parseItem`/`serializeItem`. Clean and documented. |
| Stability | Experimental subpath, open RFC, no semver guarantee. | 0.x, single maintainer, docs ahead of releases. |

---

## D. Recommendation

**1. Router seam: use `defineBasicLoader` as-is, wrapped.** It is the only public, supported integration point, and the RFC explicitly wants third-party data layers to plug in eventually. One adapter module owns all `vue-router/experimental` imports and pins the vue-router version. Rationale: the loader gives us navigation blocking, dedupe, `signal`, `reroute`, `errors` and deferred commit for free; we do not need to reimplement a guard.

**2. Cache: reimplement, do not adopt rstore.** Reasons, in order of weight:
   - rstore has no fragment concept. Our entire compiler model (fragment documents, masking, per-fragment artifacts) has no counterpart; mapping fragments onto `collections` would either lose masking or force a second schema, i.e. two sources of truth.
   - Its cache is keyed by a single item id per collection with flat relations; GraphQL fragments select arbitrary trees, including unions/interfaces, connections and fields defined only in a selection set. rstore normalizes by id, not by selection.
   - Pagination is offset pages; GraphQL connections (cursors, `pageInfo`, `edges`/`node`) are not modeled at all.
   - No subscription transport, no batching in the released version, and the one thing that would fit our transport (batch hooks) is unreleased.
   - Its type story starts from a hand-written schema, whereas ours starts from generated documents; adopting it would invert our inference direction.
   - 0.x, single maintainer, docs describing an unreleased v0.9.

**3. Where rstore is still worth wrapping:** nothing in our critical path. If we ever ship a non-GraphQL (REST/collection-shaped) adapter, rstore's plugin hooks plus optimistic layers are a genuinely good fit and cheaper than extending our cache. Treat it as prior art to copy, not a dependency: the three ideas worth stealing are (a) cache *layers* as the optimistic-update mechanism, with `prevent` guards against competing writes (`packages/shared/src/types/layer.ts`, `mutation/optimistic.ts`), (b) field-level read tracking to invalidate only affected queries (`packages/vue/src/tracking.ts`), and (c) hook payloads that hand the plugin `getResult`/`setResult`/`abort` so transport code never touches cache internals (`shared/types/hooks/fetch.ts`).

**4. Per concern:**
   - Navigation/loading lifecycle — **use as-is** (`defineBasicLoader` + a `reload()` bridge to our cache).
   - Normalized store, fragment artifacts, masking, connections/cursors, subscriptions — **reimplement**.
   - Optimistic updates / partial data — **reimplement**, copying rstore's layer model.
   - Transport batching — **reimplement**; rstore's batch hook design is a good template but unreleased.
   - SSR — **reimplement** with our own cache snapshot; do not expect vue-router's `key` path to write anything (A.8), and Colada's SSR would drag in Pinia.
   - TS inference — **reimplement** from generated documents; do not adopt rstore's schema-first inference.

---

## E. Risks

1. **vue-router data loaders are experimental and not semver-protected.** They are exported from `vue-router/experimental`, and the public docs carry an explicit experimental warning. Pin the exact vue-router version and keep all imports in one adapter file. (`packages/docs/data-loaders/basic/index.md`; `packages/router/package.json` exports.)
2. **The documented "extensible loader" story is aspirational.** `CreateDataLoaderOptions` is dead code, no `createDataLoader()` or `defineLoader()` exists, and the RFC's extendability item is unchecked. If our proxy-in-`data` approach proves insufficient for live updates, the fallback is an unsupported reimplementation of `defineColadaLoader`'s 786 lines against internal symbols.
3. **`data` is a `shallowRef`** (`defineLoader.ts:140`, `createDataLoader.ts:283-284`). Anything that reassigns rather than mutates will not be reactive; whole-value replacement of large fragment trees also defeats Vue's fine-grained tracking. Returning a stable cache proxy is the mitigation but is an untested pattern here.
4. **`onDataLoaderError` does not exist** in this version. Error UX must be built on the `errors` option plus a global `DataLoaderPlugin` `errors` predicate, and on `router.onError` for unexpected failures.
5. **SSR is unsolved upstream for the basic loader.** `SERVER_INITIAL_DATA_KEY` is never written; the corresponding test is `it.skip`. We own cache serialization and hydration.
6. **Loader attachment is implicit.** Loaders must be exported from lazy page components (or listed in `meta.loaders`); using a loader without exporting it produces a dev warning and no pre-navigation fetch (`defineLoader.ts:431-446`, `diagnostics.VUE_ROUTER_R1004`). Our compiler must not generate loaders that users then import without exporting.
7. **Entry lifecycle / GC.** The entries `WeakMap` is keyed by the loader function, and the basic loader never cleans entries (`// TODO: cleanup if gc` in the Colada loader); long-lived apps with many generated loaders need their own pruning strategy **[unverified: no measured leak, only absent cleanup code]**.
8. **rstore's risk profile if adopted:** 0.x with a single maintainer, docs ahead of released code (v0.9 features on `main`, 0.8.4 on npm), and a `createStore()` that is async, which complicates synchronous SSR bootstrapping.
9. **Sourcing note.** npm metadata and unpkg artifacts were checked on the live registry; repo file paths/line numbers refer to the two clones above and may drift on `main`.
