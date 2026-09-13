# Effect atoms for a client app: `@flamme/effect/vue`

Implementation report for the agent that owns `docs/**`. Everything here is inside
`packages/effect/**` plus the wiring a package needs (`packages/effect/package.json`,
`tsconfig.base.json` paths, `vitest.config.ts` alias); nothing outside was edited.

## 1. The atom package, the version, and the `.d.ts` evidence

There is no `@effect/atom` package (`npm view @effect/atom` → `E404`). The core atom API ships
**inside `effect`** as the `effect/unstable/reactivity` subpath, and the Vue bindings are a separate
package:

```
$ npm view @effect/atom-vue versions --json | tail -6
  "4.0.0-rc.111",
  "4.0.0-rc.112",
  "4.0.0-rc.113",
  "4.0.0-rc.114",
  "4.0.0-rc.115"
]
$ npm view @effect/atom-vue dist-tags
{ beta: '4.0.0-beta.0', latest: '4.0.0-beta.107', rc: '4.0.0-rc.115' }
```

Pinned: **`@effect/atom-vue@4.0.0-rc.115`** (the `rc` dist-tag, matching the pinned
`effect@4.0.0-rc.115`; `latest` still points at an Effect-3-era `4.0.0-beta.107`). Installed and
read from disk:

- `packages/effect/node_modules/@effect/atom-vue/dist/index.d.ts` → `4.0.0-rc.115`
- `packages/effect/node_modules/effect/dist/unstable/reactivity/Atom.d.ts` → `4.0.0-rc.115`

The surface this package actually uses, quoted from those files:

```ts
// @effect/atom-vue/dist/index.d.ts
export * as Atom from "effect/unstable/reactivity/Atom";
export * as AtomRegistry from "effect/unstable/reactivity/AtomRegistry";
export * as AsyncResult from "effect/unstable/reactivity/AsyncResult";
export declare const registryKey: InjectionKey<AtomRegistry.AtomRegistry>;
export declare const defaultRegistry: AtomRegistry.AtomRegistry;
export declare const injectRegistry: () => AtomRegistry.AtomRegistry;
export declare const useAtom: <R, W, Mode extends "value" | "promise" | "promiseExit" = never>(
  atom: () => Atom.Writable<R, W>, options?: { readonly mode?: ... }
) => readonly [Readonly<Ref<R>>, write: ...];
export declare const useAtomValue: <A>(atom: () => Atom.Atom<A>) => Readonly<Ref<A>>;
```

```ts
// effect/dist/unstable/reactivity/Atom.d.ts
export declare const writable: <R, W>(read: (get: AtomContext) => R,
  write: (ctx: WriteContext<R>, value: W) => void, ...) => Writable<R, W>;
export declare const make: { /* effect | stream | value overloads */ };
export declare const family: <Arg, T extends object>(f: (arg: Arg) => T) => (arg: Arg) => T;
export declare const runtime: RegistryRuntimeFactory;
export declare function context(): RegistryRuntimeFactory;   // registry-scoped memo map
export interface AtomResultFn<Arg, A, E = never>
  extends Writable<AsyncResult.AsyncResult<A, E>, Arg | Reset | Interrupt> {}
```

Behaviour verified by running the installed code (not inferred from types):

- `Atom.runtime(layer)` builds the layer **once per registry**, synchronously: `registry.get(runtime)`
  returns `Success(Context)` with one build on the first call.
- `Atom.keepAlive(runtime)` keeps the runtime atom (and therefore the layer's scope) alive when no
  component subscribes; `registry.dispose()` closes it and runs the layer's release exactly once.
- `Atom.readable(read)` may call `get.setSelf(...)` from a listener registered during the read
  forever after; the read itself runs **once**, and an unchanged value notifies nobody.
- Re-reading an atom runs the previous read's `get.addFinalizer` callbacks first.
- `runtime.fn(fn)` is `Initial(waiting: true)` while the fiber runs and `Success`/`Failure` after;
  `AsyncResult.isWaiting` is the pending flag.

## 2. The atom surface (`@flamme/effect/vue`)

New subpath entry, `packages/effect/src/vue/`, exported as `@flamme/effect/vue`
(`dist/vue/index.js` + `.d.ts`). `effect` stays a peer; `vue`, `vue-router` and `@effect/atom-vue`
are **optional** peers (only this subpath needs them) and devDependencies for the tests.

| Export | What it is |
| --- | --- |
| `createFlammeAtoms(layer, options?)` | the app's atom client: `{ runtime, registry, client, query, page, mutate, subscribe, fragment, refetch, dispose }` |
| `flammeAtomsPlugin(atoms)` | Vue plugin: provides the registry under `@effect/atom-vue`'s `registryKey` and the atoms under its own key; `app.onUnmount(() => atoms.dispose())` |
| `useFlammeAtoms()` | the injected atom client (`FLM4013` when nothing was provided) |
| `atoms.query(artifact, variables?, { policy?, enabled? })` | `QueryAtom<TData>` = `Atom.Writable<AsyncResult<QueryResult<TData>, FlammeError>, void>`; shared by `(artifact, marshalled variables, policy, enabled)`; the write is a `NetworkOnly` refetch |
| `atoms.page(loader, route)` | the same atom for a page loader's artifact and the route's variables |
| `usePageAtom(loader?)` | the current route's page loader, as a getter `useAtom`/`useAtomValue` take |
| `atoms.mutate(artifact)` | `AtomResultFn<MutationInput<TInput>, QueryResult<TData>, FlammeError>`; runs `mutate` through Effect |
| `atoms.subscribe(artifact, variables?)` | `Atom<AsyncResult<QueryResult<TData>, FlammeError \| NoSuchElementError>>` from the Effect `Stream` |
| `atoms.fragment(artifact, parentAtom)` | reads the ` $fragments` entry of the parent record the atom holds |
| `queryData` / `queryErrors` / `queryFetching` / `queryPartial` / `queryResult` / `querySelect` | derived read-only atoms over any `Atom<AsyncResult<QueryResult<T>>>` |
| `mutationPending` / `mutationError` | `AsyncResult.isWaiting` and the failure of a mutation atom |
| `fragmentReferenceOf`, `pageSourceOf`, `isPageQuerySource` | the two untyped boundaries, as runtime lookups |

Design decisions worth knowing:

- A **query atom owns one `DocumentStore`** (`client.observe`), not a private fetch. That is the same
  object `useQuery` renders from, so `fetching`, `partial`, `stale`, `errors`, dedupe, `@defer` state
  and the cache subscription are the runtime's, not a re-implementation. The read seeds
  synchronously from `client.readQuery` (what `useQuery` does at setup), so the first render already
  has the loader's data.
- The atom value is wrapped **once per store state object** (store states are replaced only on a real
  change), which is what makes an unchanged notification a no-op instead of a re-render.
- Fragment atoms re-read only when the reference's `(parent, variables)` changes, and wrap by data
  identity, so a parent that re-rendered for its own reasons does not re-render the fragment.
- The one type-erased family (`Map<string, unknown>` keyed by hash + marshalled variables) is
  narrowed with a type **predicate** (`Atom.isAtom`), not an assertion; there is no `any`, no
  `as` and no `oxlint-disable` anywhere in the new code.

## 3. Page queries: `+page.gql` → generated loader → atom

1. `src/pages/[[id]]/+page.gql` declares `query Info($id: Int! = 1) { … }`.
2. `flamme generate` emits `$flamme/artifacts/Info` and the route table at `$flamme/routes`, whose
   record carries `loaders: [{ load: (client) => createPageLoader(client, DocInfo, [{ variable: 'id', param: 'id', coercion: 'int' }]) }]`.
3. `createFlammeRouter({ client })` → `defineFlammeRoutes` materialises that loader once and puts it
   in the record's `meta.loaders`; `DataLoaderPlugin` runs it during navigation, so the request is
   issued before the page renders.
4. The page calls `usePageAtom()`; it finds the loader the route record carries
   (`meta.pageLoaders` then `meta.loaders`, layouts skipped), resolves `loader.variables(route)` and
   returns the **shared query atom** for `(artifact, marshalled variables)`.
5. The atom reads the cache entry the loader wrote. Its own store sends with the loader's policy,
   and `CacheOrNetwork` over a complete read is a cache hit: **the atom adds no request.**

### The request-count proof (real output)

`packages/effect/test/vue/page.test.ts` mounts the real router over a real `createClient` with a
counting transport and asserts the counts:

```
 ✓ |effect| packages/effect/test/vue/page.test.ts (6 tests) 129ms
   costs exactly one request, the loader’s, and the atom adds none
   adds no request for a second component that reads the same page atom
   follows a param change with the loader’s own request, not a third one
   reads the loader’s entry when the page names its own loader
   reads the same atom the page loader wrote when it is opened outside the router
```

with the assertions `expect(wire.count('SpeciesInfo')).toBe(1)` after the page rendered
`Bulbasaur` through the atom, `expect(wire.calls.map((call) => call.variables['id'])).toEqual([1, 2])`
after a second navigation, and `expect(AsyncResult.isSuccess(data)).toBe(true)` for the out-of-router
read.

## 4. Router wiring, and what `main.ts` looks like

The app names the client **once**, and the router and the atoms share it:

```ts
const atoms = createFlammeAtoms(flammeLayer({ url: '/graphql' }))
const { router, dataLoader } = await createFlammeRouter({ client: atoms.client, history: createWebHistory() })
app.use(DataLoaderPlugin, dataLoader())
app.use(router)
app.use(flammeAtomsPlugin(atoms))
app.mount('#app')
```

`createFlammeAtoms` builds the layer eagerly, which is what lets `atoms.client` exist for
`createFlammeRouter` in the same synchronous block. `flammeAtomsPlugin` is what makes `useAtom` read
this app's registry instead of `@effect/atom-vue`'s module-scope `defaultRegistry`, and its
`app.onUnmount` is the disposal point: registry → every atom finalizer (each query atom cleans up its
store) → the layer's scope → `flammeLayer`'s release → `client.dispose()`. The tests assert exactly
that order (`builds === 1`, then `releases === 1` and `isClientDisposed(client) === true`).

**No additive export of `@flamme/router` was needed.** `PageQuerySource` is declared structurally
(`artifact`, `variables`, `policy`, `enabled`), so a generated `RouteQueryLoader` satisfies it as
written, and `pageSourceOf` performs the same `meta.pageLoaders`/`meta.loaders` walk
`@flamme/router/auto`'s private `pageLoader()` performs. The package therefore keeps **no dependency
on `@flamme/router`**, not even for types (which also keeps `tsc -b` from dragging the router,
vue and core into this package's build).

### One proposal (for the router/compiler agents, not done here)

`usePageAtom()` types its data from `FlammePageRegistry`, an interface this package declares and the
app augments by hand:

```ts
declare module '@flamme/effect/vue' {
  interface FlammePageRegistry { readonly '[[id]]': SpeciesData }
}
```

The generated `$flamme/routes` module already augments `@flamme/router/auto`'s `FlammeGeneratedRoutes`
with exactly that value. Either of these removes the manual line:

- the generator emits the same augmentation for `@flamme/effect/vue` (it knows the page's data type
  per route already), or
- `@flamme/router/auto` exports `export type CurrentPageData = FlammeGeneratedRoutes[keyof FlammeGeneratedRoutes]`
  and this package's types reference it — at the cost of a build-time dependency on `@flamme/router`,
  which was deliberately avoided here.

## 5. The managed runtime for a client

- `Atom.runtime(layer)` once per app; `Atom.keepAlive(...)` so the layer's scope outlives every atom
  (an idle runtime atom would otherwise be disposed and the client disposed with it).
- The registry is per app (`AtomRegistry.make()` by default, injectable through
  `createFlammeAtoms(layer, { registry })`).
- Unused atoms are not a leak and need no TTL: the registry disposes a node as soon as its last
  listener unsubscribes, which runs the query atom's finalizer (`store.cleanup()`: abort in flight,
  drop the cache subscription). A remount re-creates the store and re-reads the cache (no request).
- At app unmount the registry is disposed, the layer's scope closes, and the client is disposed;
  in-flight work is aborted.

## 6. Tests

`packages/effect/test/vue/` (35 new tests, 109 in the project; `// @vitest-environment jsdom` per file, real
`@flamme/runtime` client, counting/controlled/hanging transports, real Vue apps):

| File | Claims |
| --- | --- |
| `atoms.test.ts` (16) | two components → one atom, one store, one request; the atom key includes the variables (ids 1 and 2 → two requests); `fetching` is the store's; `enabled: false` never sends; `policy: 'NetworkOnly'` does; the write refetches; unmount aborts the request (transport signal observed); the mutation writes the cache and every reader re-renders; `useAtom` + `mode: 'promise'` reports pending; the fragment re-render isolation; a parent without the spread reads `null`; the subscription atom delivers pushed payloads and closes on unmount; the selectors; a transport failure lands in `errors`; `mutationPending`/`mutationError`; `fragmentReferenceOf` |
| `page.test.ts` (6) | the request-count proof above, plus `pageSourceOf`'s two `FLM4014` reports |
| `app.test.ts` (7) | layer built once per app; disposed with the client at unmount; `flammeLayer` config path; a dying layer is reported; the plugin provides `registryKey` and the atom client; `useFlammeAtoms` without the plugin reports `FLM4013`; one client per app |
| `types.test-d.ts` (6) | atom values, selector types, the mutation input, and page/fragment/subscription data types, none of them `any` |

Coverage over `packages/effect/src/**` (moon's gate is 90/90/85/90):

```
All files         |   99.22 |    89.72 |   99.21 |   99.58 |
 src/vue          |   99.21 |    90.47 |   98.21 |     100 |
```

## 7. Gate results

`moon run effect:lint effect:typecheck effect:test effect:build --concurrency 1 --force` runs them
one at a time here, because moon aborts the pipeline at the first failing task and prints only that
task's output.

`effect:lint` — **pass**:

```
▮▮▮▮ effect:lint (d5d61ae1)
Found 0 warnings and 0 errors.
Finished in 565ms on 33 files with 229 rules using 22 threads.

Tasks: 1 completed
 Time: 694ms
```

`effect:build` — **pass**:

```
▮▮▮▮ effect:build (49db2407)

Tasks: 1 completed
 Time: 215ms
```

`effect:typecheck` / `effect:test` — **blocked by whatever error `@flamme/router` currently has**,
which is a moving target while that package is edited. Two snapshots from this session:

```
../router/src/query.ts(84,3): error TS2741: Property 'settled' is missing in type '{ data: ShallowRef<TData | null>; … }' but required in type 'RouteQueryHandle<TData>'.
TypeCheckError: Expected 4 arguments, but got 3.   ❯ packages/router/src/loader.ts:310:5
```

`effect:test` runs the whole suite green (`Test Files 12 passed`, `Tests 109 passed`, coverage
`99.22 / 89.72 / 99.21 / 99.58`) and exits 1 only because vitest counts such a source error as an
unhandled error during the run.

Why it is not mine: those files are modified by another agent right now, and
`tsc -p packages/router/tsconfig.json` fails with **the same errors in the router project alone**
(`packages/local`'s typecheck reports them too). My own `src/**` imports nothing from `@flamme/router`; only `test/vue/page.test.ts` does,
because the page-query proof mounts the real router. No error names a file under
`packages/effect/src`, and building `packages/effect/src/**` with the runtime project reference
removed (resolving `@flamme/runtime` from its already-built `dist`) exits 0 and writes
`dist/vue/index.js` + `dist/vue/index.d.ts`.

Earlier in this session the same three gates were also red on
`../runtime/src/network/websocket.ts` (an untracked file another agent was writing; the runtime
project's own build failed identically). That agent fixed it, and `effect:build` went green without
a change on this side.

### Repo-wide

`moon run :lint :typecheck :test :build --concurrency 1 --force` aborts at the first failing task,
and it is never `effect`. Two runs minutes apart stopped at two different packages, which is what
"other agents mid-flight" looks like:

```
# run 1
▮▮▮▮ router:lint (949ab969)
      router:lint |   x typescript(no-unsafe-type-assertion): Unsafe type assertion: type '"hello"' is more narrow than the original type.
      router:lint |      ,-[test/page-documents-runtime.test.ts:208:50]
      router:lint |   x Unused oxlint-disable directive (no problems were reported).
      router:lint |      ,-[src/auto.ts:165:3]
      router:lint | Found 2 warnings and 8 errors.
  × Task router:lint failed to run.

# run 2 (same command, later)
▮▮▮▮ runtime:lint (…)
      runtime:lint |   x Unused oxlint-disable directive (no problems were reported).
      runtime:lint |      ,-[src/network/websocket.ts:306:7]
      runtime:lint |   x Unused oxlint-disable directive (no problems were reported).
      runtime:lint |      ,-[src/network/websocket.ts:372:5]
      runtime:lint | Found 0 warnings and 10 errors.
  × Task runtime:lint failed to run.
```

Running every project's four tasks one by one gives the whole picture (the repository is mid-flight
for several agents; `effect` is in the same column as four other packages because they all
typecheck the same runtime source):

| project | lint | typecheck | test | build | failing files |
| --- | --- | --- | --- | --- | --- |
| core | 0 | 2 | 1 | 1 | `../runtime/src/network/websocket.ts` |
| runtime | 1 | 2 | 1 | 1 | its own `src/network/websocket.ts` |
| vue | 0 | 2 | 1 | 2 | `../runtime/src/network/websocket.ts` |
| **effect** | **0** | **2** | **1** | **2** | `../runtime/src/network/websocket.ts`, `../router/src/query.ts` |
| vite | 0 | 2 | 1 | 0 | `../runtime/src/network/websocket.ts`; 2 real test failures in `vite:test` |
| router | 1 | 2 | 1 | 2 | its own `src/query.ts`, `test/page-documents-runtime.test.ts` |
| local | 0 | 2 | **0** | 2 | `../router/src/query.ts`, `../runtime/src/network/websocket.ts` |
| cli | 0 | 0 | 0 | 0 | — |
| pokedex | 0 | 2 | 2 | 2 | depends on `vue:build` |

Every non-zero verdict that involves `effect` names `../runtime/src/network/websocket.ts` or
`../router/src/query.ts`; the two errors that are not foreign in this table (`vite:test`'s two
failures, `runtime`'s own lint/typecheck) are in packages this slice did not touch.

## 8. The `docs/effect.md` client section (paste-ready)

> The page currently says `@flamme/effect` "is for programs with no component tree: a server, a
> worker, a script, or an Effect service. A Vue app uses the composables." That paragraph is the one
> to replace, and the `## Install` block needs `@effect/atom-vue`. The section below is written to be
> pasted as one piece (a good place is after `## SSR and ManagedRuntime`, before
> `## What is deliberately not wrapped`), and needs no other edit to the page.

````markdown
## In a Vue app: atoms and page queries

The surface above is for a program with no component tree. A Vue app wants the other half: the same
client, driven by `useAtom` from `@effect/atom-vue`, with the page's query declared in `+page.gql`
and the router's own loader doing the fetching.

| You are writing | Use |
| --- | --- |
| a server, a worker, a script, an Effect service | the `Effect`s and `Stream`s above |
| a component that renders a document | atoms from `@flamme/effect/vue`, read with `useAtom` and `useAtomValue` |

Both run over one `Client`, so a page's loader and the atoms that render its data share the cache,
the in-flight table and the request count.

```bash
# the atom bindings are a peer of the /vue entry only; pin the rc, `latest` is an Effect 3 beta
pnpm add @flamme/effect @effect/atom-vue@4.0.0-rc.115 effect@4.0.0-rc.115 vue vue-router
```

The core atom API is not a package of its own: it lives in `effect` as `effect/unstable/reactivity`,
and `@effect/atom-vue` re-exports it as `Atom`, `AtomRegistry` and `AsyncResult`.

### `main.ts`: one client for the loaders and the atoms

```ts
import { DataLoaderPlugin } from '@flamme/router'
import { createFlammeRouter } from '@flamme/router/auto'
import { createApp } from 'vue'
import { createWebHistory } from 'vue-router'

import { flammeLayer } from '@flamme/effect'
import { createFlammeAtoms, flammeAtomsPlugin } from '@flamme/effect/vue'

import App from './pages/+layout.vue'

// the layer is built here, once, so `atoms.client` exists before the router is created
const atoms = createFlammeAtoms(flammeLayer({ url: '/graphql' }))

const { router, dataLoader } = await createFlammeRouter({
  client: atoms.client, // the same client the atoms read
  history: createWebHistory(),
})

const app = createApp(App)
app.use(DataLoaderPlugin, dataLoader())
app.use(router)
app.use(flammeAtomsPlugin(atoms))
app.mount('#app')
```

`flammeAtomsPlugin` provides the app's registry under `@effect/atom-vue`'s own key, which is what
makes `useAtom` in a `<script setup>` block read this app's atoms rather than the package's
module-scope default registry. It also registers `app.onUnmount`: every atom's finalizers run, the
layer's scope closes, and the client is disposed, aborting whatever is in flight.

### A page query, from `+page.gql` to an atom

`src/pages/[[id]]/+page.gql` declares the document:

```graphql
query Info($id: Int! = 1) {
  species(id: $id) {
    id
    name
  }
}
```

`flamme generate` writes the artifact (`$flamme/artifacts/Info`) and the route table
(`$flamme/routes`), whose record carries a loader built from that document.
`createFlammeRouter` materialises that loader into the record's `meta.loaders`, and
`DataLoaderPlugin` runs it **during navigation**, so the request is already in flight before the
page renders.

The page then reads the same document through an atom:

```vue
<script setup lang="ts">
import { useAtomValue } from '@effect/atom-vue'
import { queryData, queryFetching, usePageAtom } from '@flamme/effect/vue'

// no argument: the loader is the one this route's record carries
const page = usePageAtom()
const data = useAtomValue(() => queryData(page()))
const fetching = useAtomValue(() => queryFetching(page()))
</script>

<template>
  <p v-if="fetching && data === null">Loading…</p>
  <h1 v-else>{{ data?.species?.name }}</h1>
</template>
```

**One request.** `usePageAtom()` resolves the loader the route record carries
(`meta.pageLoaders`, then `meta.loaders`), takes its artifact and the variables it computes from the
route, and returns the shared query atom for that pair. The atom is keyed by the artifact's hash and
the *marshalled* variables, so `{ id: '1' }`, `{ id: 1 }` and a variable left to its document
default are one atom. It seeds synchronously from `client.readQuery` (the cache entry the loader
wrote) and its own request is a `CacheOrNetwork` read the cache answers without a round trip. Two
components reading the same page atom share one store, one cache subscription and one request; a
param change selects the atom for the new variables, which the loader's next navigation fills.

`usePageAtom()` takes its data type from a declaration the app owns, one line next to the generated
routes:

```ts
declare module '@flamme/effect/vue' {
  interface FlammePageRegistry {
    readonly '[[id]]': SpeciesData
  }
}
```

A page that prefers to name its loader passes one, and the types are inferred from it:
`usePageAtom(loaders.info)`.

### A mutation, and who re-renders

```vue
<script setup lang="ts">
import { useAtom, useAtomValue } from '@effect/atom-vue'
import { queryData, mutationPending, useFlammeAtoms } from '@flamme/effect/vue'

const atoms = useFlammeAtoms()
const [result, setFavorite] = useAtom(() => atoms.mutate(ToggleFavorite), { mode: 'promise' })
const pending = useAtomValue(() => mutationPending(atoms.mutate(ToggleFavorite)))

async function toggle(id: number) {
  // the optional `optimistic` member is the payload the response is expected to carry: the runtime
  // writes it into an optimistic layer first and rolls it back when the request fails
  await setFavorite({
    variables: { id },
    optimistic: { toggleFavorite: { id, favorite: true } },
  })
}
</script>
```

The write runs through the Effect service (`mutate`, the same function a Node program calls), so the
atom's value is the `AsyncResult` of that run and `AsyncResult.isWaiting` is the pending flag. The
runtime's mutation plugin writes the response into the cache, so every query and fragment atom that
read a record the mutation touched re-renders on its own: no invalidation keys, no refetch call.

### Fragments re-render only their own readers

```vue
<script setup lang="ts">
import { useAtomValue } from '@effect/atom-vue'
import { queryData, querySelect, useFlammeAtoms } from '@flamme/effect/vue'

const atoms = useFlammeAtoms()
// the parent record the fragment reads, straight off the query atom's own value
const record = querySelect(atoms.query(Info, { id }), (data) => data?.species ?? null)
const badge = atoms.fragment(SpriteInfo, record)
const sprite = useAtomValue(() => queryData(badge))
</script>
```

`atoms.fragment` performs the same ` $fragments` lookup `useFragment` does, subscribes at fragment
granularity, and re-reads only when the reference's record or variables change. A write to a field
the parent's document does not select re-renders the fragment's readers and nobody else.

### Subscriptions

```vue
<script setup lang="ts">
import { useAtomValue } from '@effect/atom-vue'
import { queryData, useFlammeAtoms } from '@flamme/effect/vue'

const atoms = useFlammeAtoms()
const spawned = useAtomValue(() => queryData(atoms.subscribe(SpeciesSpawned)))
</script>
```

`atoms.subscribe` is `subscribe`'s `Stream` exposed as an atom: unmounting the component interrupts
the stream, which closes the transport.

### What does not work yet

- **SSR and hydration**: `createFlammeAtoms` is a browser-side runtime. `Atom.serializable`,
  `Atom.withServerValue` and `Hydration` are not wired to `client.serialize()`/`hydrate()`, so an
  atom-rendered page has no server-rendered value yet.
- **Pagination**: `loadNextPage`/`loadPreviousPage` live on `useQuery`'s handle. The atom surface has
  `atoms.refetch(atom)` (or writing the atom) but no cursor arrows; a paginated page should render
  `useRouteQuery`/`usePageQuery` and let the atoms render everything else.
- **Optimistic writes through an atom** are typed (`{ variables, optimistic }`) but untested here.
- **`@flamme/local`** has no atom integration: the atoms read the same client, so a local store's
  writes still reach them, but there is no queue-status atom.
- **`@effect/atom-vue` is Beta.** Pin `4.0.0-rc.115`; the `latest` dist-tag is an Effect-3-era beta.
````

## 9. Deliberately not done

- **No new export of `@flamme/router`** (proposal in §4 instead) and no dependency on it, not even
  for types.
- **No `@flamme/vue` reuse**: the atom layer uses `client.observe` (the same store) directly rather
  than `useQuery`'s internal store registry, which is not exported. A page that renders both
  `usePageQuery()` and `usePageAtom()` therefore holds two stores for one document; both are
  cache-first, so the request count is unchanged (asserted), and each costs one cache subscription.
- **No atoms for incremental delivery** (`@defer` frames): `SubscriptionAtom` covers subscriptions,
  and the query atom carries the store's `deferred`/`hasNext` inside its `QueryResult`, but there is
  no `Atom`-native frame stream.
- **No change to the existing server entry** (`src/index.ts`), its tests, or the coverage numbers of
  the existing files.
- **`pnpm-lock.yaml`**: `@effect/atom-vue`, `vue-router` (already in the lockfile for
  `@flamme/router`) and the `@flamme/router` dev link were added to `packages/effect`; the lockfile
  diff is 26 added lines confined to this importer.
- **Two new error codes for `docs/errors.md`** (the page lists `FLM4001`–`FLM4012` today):
  `FLM4013` — "No Flamme atom client was provided" (`useFlammeAtoms` without
  `flammeAtomsPlugin`), and `FLM4014` — "the route is a page but carries no loader" /
  "no page record" (`pageSourceOf`).
