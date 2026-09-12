# Slice 4 report — the Vue layer (`packages/vue/**`)

Scope: `packages/vue/**` only. Branch `slice/contracts`. Committed nothing.
`packages/runtime/src/**`, `packages/core`, `packages/vite`, `packages/cli`, `packages/router`, `apps/**`,
root configs, `spec/**` were not edited (only this report, under `research/`).

## 1. Module map

| File | Lines | Contents |
|---|---|---|
| `src/index.ts` | 46 | The public barrel: plugin, five composables, the re-exported predicates/sentinel, the contract types |
| `src/client.ts` | 191 | `HOUDINI_KEY`, `createHoudini`, `HoudiniVue`, `useHoudini`, `HoudiniOptions`, `HoudiniApp`, `HoudiniVueOptions`, the `ComponentCustomProperties` augmentation |
| `src/query.ts` | 269 | `useQuery`, `QueryHandle`, `UseQueryOptions` |
| `src/fragment.ts` | 158 | `useFragment`, `FragmentHandle` |
| `src/mutation.ts` | 128 | `useMutation`, `MutationHandle`, `MutateOptions`, `DeepPartial` |
| `src/subscription.ts` | 149 | `useSubscription`, `SubscriptionHandle` |
| `src/stores.ts` | 86 | the per-client `DocumentStore` registry (`acquireStore`/`releaseStore`) |
| `src/keys.ts` | 52 | `storeKey`, `stableStringify`, `sameVariables`, `asVariables`, `isVariables`, `isRecord` |
| `src/dev.ts` | 29 | `warnOnce`/`resetWarnings`, dev-only gating |

Tests: 13 files, 74 tests, 1830 lines, 19 fixture `.vue` components under `test/fixtures/`.
Harness: `test/fakes/artifacts.ts` (hand-written stand-in for the generated tree) and
`test/fakes/fake-client.ts` (`FakeClient` + `FakeDocumentStore` over the **real** `Cache` value export,
with a queued, test-resolved transport and a manual `flushNow()`).

## 2. Public API (exact signatures)

```ts
export const HOUDINI_KEY: InjectionKey<Client>                                  // Symbol.for('houdini-vue')
export function createHoudini(options: HoudiniOptions): HoudiniApp
export const HoudiniVue: { install(app: App, options: HoudiniVueOptions): void }
export function useHoudini(): Client

export interface HoudiniOptions {            // §8.1's option list, plus two construction seams
  client?: Client                            //   install an existing client
  createClient?: (config: ClientConfig) => Client   //   build one inside the detached scope
  fetch?: TransportFn; subscribe?: SubscribeFn; cache?: Cache; plugins?: readonly ClientPlugin[]
  cachePolicy?: CachePolicy; keys?: Readonly<Record<string, readonly string[]>>
  defaultKeys?: readonly string[]; scalars?: Readonly<Record<string, { unmarshal?: (v: unknown) => unknown }>>
  hydrate?: SerializedCache
}
export interface HoudiniApp { client: Client; plugin: { install(app: App): void }; scope: EffectScope; dispose(): void }

export function useQuery<A extends Artifact<'query'>>(
  artifact: A, variables?: MaybeRefOrGetter<ArtifactInput<A>>, options?: UseQueryOptions,
): QueryHandle<ArtifactData<A>>
export interface QueryHandle<TData> {         // §8.3 verbatim + `source`, `store`
  data: ShallowRef<TData | null>; errors: ShallowRef<readonly GraphQLResponseError[] | null>
  fetching|partial|stale: ComputedRef<boolean>; source: ComputedRef<DataSource | null>
  variables: ShallowRef<Variables | null>; pageInfo: ComputedRef<PageInfo | null>
  hasNextPage|hasPreviousPage|loadingNextPage|loadingPreviousPage: ComputedRef<boolean>
  loadNextPage(): Promise<void>; loadPreviousPage(): Promise<void>; refetch(): Promise<void>
  store: DocumentStore<TData>
}
export interface UseQueryOptions { policy?: CachePolicy; enabled?: MaybeRefOrGetter<boolean>;
  fetchOnMount?: boolean; keepPreviousData?: boolean }

export function useFragment<A extends Artifact<'fragment'>>(
  reference: MaybeRefOrGetter<ArtifactKey<A> | null | undefined>, artifact: A,
): FragmentHandle<ArtifactData<A>>
export interface FragmentHandle<TData> { data: ComputedRef<TData | null>; pending: ComputedRef<boolean> }

export function useMutation<A extends Artifact<'mutation'>>(
  artifact: A,
): MutationHandle<ArtifactData<A>, ArtifactInput<A>>
export interface MutationHandle<TData, TInput> {  // §8.5 + `fetching` and `data`
  mutate(options: MutateOptions<TData, TInput>): Promise<TData | null>
  pending: ComputedRef<boolean>; fetching: ComputedRef<boolean>
  errors: ShallowRef<readonly GraphQLResponseError[] | null>; data: ShallowRef<TData | null>
}
export type DeepPartial<T> = …                   // §8.5 verbatim
export interface MutateOptions<TData, TInput> { variables: TInput; optimistic?: DeepPartial<TData>; throwOnError?: boolean }

export function useSubscription<A extends Artifact<'subscription'>>(
  artifact: A, variables?: MaybeRefOrGetter<ArtifactInput<A>>,
): SubscriptionHandle<ArtifactData<A>>
export interface SubscriptionHandle<TData> { data: ShallowRef<TData | null>;
  errors: ShallowRef<readonly GraphQLResponseError[] | null>; connected: ShallowRef<boolean>; close(): void }

export { Pending, PendingValue, isPending, isLoaded, fragmentKey, isFragmentRef } from '@houdini-vue/runtime'
export type { Artifact, ArtifactData, ArtifactInput, ArtifactKey, CachePolicy, Client, DataSource,
  FragmentRef, FragmentReference, GraphQLResponseError, LoadedBranchOf, LoadingType, PageInfo,
  QueryResult, SerializedCache, Variables } from '@houdini-vue/runtime'
```

Every export has a one-line JSDoc; no `any` appears anywhere in `src/` (grepped); the package imports
no `@houdini-vue/core` (D1); the cache is never wrapped in `reactive`/`ref`.

## 3. The ten behaviours

| # | Behaviour | Test | Result |
|---|---|---|---|
| 1 | `createHoudini`/`HoudiniVue` provide the client; `useHoudini()` is loud outside an app | `plugin.test.ts` (8) | PASS |
| 2 | `useQuery` handle + exactly one refetch on variables change, previous data kept | `use-query.test.ts` (7) | PASS |
| 3 | Granularity: unrelated record/field does not re-render; the rendered field does | `granularity.test.ts` (3) | PASS |
| 4 | `useFragment`: masked data, prop identity, `null` without the spread, nested composition | `use-fragment.test.ts` (5) | PASS |
| 5 | Parent→child `$key` handoff typechecks (positive + `@ts-expect-error` negative) | `types.test-d.ts` (6) + `TypeHandoffParent/Child.vue` | PASS |
| 6 | `useMutation`: `mutate`/`fetching`/`errors`/`data`, optimistic before resolution, rollback on error | `use-mutation.test.ts` (5) | PASS |
| 7 | Teardown: N mount/unmount returns `cache.subscriptions.size` to baseline; in-flight aborted | `teardown.test.ts` (5) | PASS |
| 8 | `effectScope` awareness: stopping a detached scope unsubscribes; detached use is retained | `teardown.test.ts`, `options.test.ts` | PASS |
| 9 | SSR: `renderToString` equals the client render, `serialize()` is JSON-safe, hydrate issues no request | `ssr.test.ts` (3) | PASS |
| 10 | `isPending`/`isLoaded` re-exported and correct on real handles, including the `continue` case | `loading.test.ts` (3) | PASS |

Plus the spec's §8.6 `useSubscription` (`use-subscription.test.ts`, 4) and the option/edge paths
(`options.test.ts`, 16, `keys.test.ts`, 4).

## 4. The reactivity contract as implemented

* The cache is plain TypeScript and reached only through `inject(HOUDINI_KEY)`; each composable owns
  exactly one `shallowRef` snapshot (query/result, fragment result, mutation data/errors, subscription
  data/errors/connected) written from a cache callback, and is seeded synchronously at `setup()`
  (`client.readQuery(...).data` as the store's `initialValue`, `client.readFragment(...)` directly).
* **Triggers a re-render**: a write to a field the component's own fragment/query selection reads
  (field-scoped dirty set, new snapshot identity → `shallowRef` write); a `fetching`/`errors`/`partial`
  change on the handle; a variable change once the new store has data.
* **Never triggers one**: a write to another record (the subscription key is `record::fragmentHash`), a
  write to a field outside the selection (the listener is not called at all), an equal-variables object
  (`sameVariables` gate), and a rebuild whose `computed` selector output is `Object.is`-equal (the
  identity gate, §6.5 rule 5).
* Pagination lives only on the query handle: `pageInfo` is `computed(extractPageInfo(data, refetch.path))`,
  `loadNextPage`/`loadPreviousPage` go through `Client.fetchNextPage/PreviousPage` with local pending
  flags, so a page request never flips `fetching`.
* Teardown: `onScopeDispose` inside a scope, `client.retain({dispose})` plus one dev warning outside one;
  the last release of a shared store runs `DocumentStore.cleanup()` and drops the registry entry.

## 5. SSR wiring

`createHoudini()` per app/request: `effectScope(true)` (detached) → client built inside it when a
factory is given → `client.hydrate(options.hydrate)` **before** any mount → `markRaw(client)` →
`app.provide(HOUDINI_KEY, raw)` + `Object.assign(app.config.globalProperties, { $houdiniVue: raw })` +
`app.onUnmount(() => houdini.dispose())`; `dispose()` is idempotent (`client.dispose()` then
`scope.stop()`). The entry point serializes with `toRaw(houdini.client).serialize()` after
`renderToString` and disposes explicitly (§8.11). `ssr.test.ts` proves the server HTML equals the
hydrated client render (comment markers aside), that the payload survives
`JSON.parse(JSON.stringify(...))` with no function/symbol/`undefined` at any path, that
`isReactive(cache) === false` and `reactive(client) === client` (the `markRaw` guard), and that a fresh
hydrated client issues **zero** requests on first mount.

## 6. RED → GREEN evidence (TDD, REQ-1.3)

| Cycle | RED (captured) | GREEN |
|---|---|---|
| 1 plugin | `Tests 8 failed (8)` — `TypeError: createHoudini is not a function`, `useHoudini is not a function` | `Tests 8 passed (8)` |
| 2 useQuery | `Tests 7 failed (7)` — `TypeError: useQuery is not a function` | `Tests 7 passed (7)` |
| 3 granularity | `Tests 3 failed (3)` — `TypeError: useFragment is not a function` | `Tests 3 passed (3)` |
| 4 useFragment | `Tests 5 failed (5)`; after the harness was fixed, `3 failed` on real defects: the nested `sprites` write did not wake the child, and `isPending(snapshot())` stayed `false` for a merged nested frame | `Tests 5 passed (5)` |
| 5 types | vue-tsc with the pre-review all-optional brand: `TypeHandoffParent.vue(27,22): error TS2322: Type 'LoadedSpecies \| LoadingSpecies \| null' is not assignable to type 'SpriteInfo$key \| null'`, `types.test-d.ts(40,45): error TS2554` (the `@ts-expect-error` line no longer errors) | `0` diagnostics in `src/`+`test/`, `TS types.test-d.ts (6 tests) ✓` |
| 6 useMutation | `Tests 5 failed (5)` — `TypeError: useMutation is not a function` | `Tests 5 passed (5)` |
| 7+8 teardown/scope | `Tests 3 failed` — plus the real defect `getCurrentScope()` is `undefined` (not `null`), so `onScopeDispose` ran with no scope, Vue warned, and the subscription was never retained | `Tests 5 passed (5)` |
| 9 SSR | `Tests 1 failed` — SSR/client markup differed by Vue's `<!--[-->`/`<!--]-->` fragment markers | `Tests 3 passed (3)` (markers stripped, values compared exactly) |
| 10 loading | no new RED of its own: the re-export shipped in cycle 1 and the merge in cycle 4, so this file passed on first run — its RED evidence is cycle 4's `expected false to be true` (`isPending` on the merged frame) and the pre-cycle-4 fixture read, which had no `@loading` frame at all | `Tests 3 passed (3)` |
| subscription | `Tests 4 failed (4)` — `TypeError: useSubscription is not a function` | `Tests 4 passed (4)` |

Two findings the tests forced out of the harness/implementation, both fixed:

1. **`getCurrentScope()` truthiness** (`src/query.ts`, `src/fragment.ts`, `src/subscription.ts`): Vue
   returns `undefined`, so `!== null` sent detached use down the `onScopeDispose` path; the tests caught
   the Vue warning and the never-retained subscription.
2. **`@loading` read semantics**: the real `Cache` has no read mode that returns stored values plus
   placeholders for the *missing* fields, so `FakeClient` implements the documented merge (normal read
   wins; the frame fills what it missed; a container that ends up with a *direct* placeholder is a
   frame, one whose pending-ness is only nested is not). That is what makes §8.7's `continue`
   consequence hold: `isPending(species) === false` with `isPending(species.moves) === true`.

## 7. Gate results

`moon run vue:lint vue:typecheck vue:test vue:build --force` → **EXIT=0, 4 tasks completed**:

```
 vue:lint | Found 0 warnings and 0 errors.        (43 files, 229 rules)
 vue:test |  Test Files  13 passed (13)
 vue:test |       Tests  74 passed (74)
 vue:test | All files | 99.66 | 92.74 | 98.73 | 99.65 |    (stmts/branch/funcs/lines; thresholds 90/90/90/85, no exclusions)
 vue:build| (tsc --build, no output)
```

Repo-wide `moon run :lint :typecheck :test :build` → **EXIT=1**, and every failure is another slice's:

```
 core:lint    | Found 0 warnings and 1 error.     test/fragment-contract.test.ts:212 (`expect` outside a test)
 runtime:lint | Found 3 warnings and 3-9 errors.  packages/runtime/src/**
 runtime:typecheck | packages/runtime/test/** (e.g. `process` without @types/node, type-only import)
```

With `:runtime` excluded, `core:typecheck core:test core:build vue:* vite:* cli:* router:* pokedex:*`
all pass (the concurrent run also hit one tooling flake: `vue:lint`'s `tsgolint` helper crashed under
concurrent type-aware linting; the standalone `vue:lint` is green and is the number reported above).

## 8. Ambiguities, choices, and the runtime signatures I could not find

1. **`createClient` is not a value export.** `packages/runtime/src/index.ts` re-exports `createClient`
   with `export type`, and §5.1 declares `Client` as a class (now implemented with ECMAScript private
   fields), so `packages/vue` cannot build a client from `HoudiniOptions.fetch` alone. Needed:
   `export { createClient } from './client.js'` (value). Until then `createHoudini` accepts
   `{ client }` (the task's own form) or `{ createClient, fetch, … }` and throws a message naming the
   missing export for `{ fetch }` alone. **Blocker for the PoC entry point** (`apps/pokedex/src/client.ts`
   calls `createHoudini({ fetch, keys, defaultKeys, hydrate })`).
2. **`DocumentStore.initialValue` is the seed contract.** `useQuery` seeds synchronously with
   `client.readQuery(artifact, variables).data` passed as `observe({ …, initialValue })`; that is what
   makes the SSR/hydration first render read the cache with no `watch`. Needed (and used):
   `ObserveOptions.initialValue?: TData | null` — already in the contract.
3. **`$key` vs the frame discriminant.** §8.9/§3.4 print `SpriteInfo$key` with
   `' $loadingFrame'?: undefined`, but §8.4 and required behaviour 5 need a loading frame
   (`' $loadingFrame': true`) to be assignable to it; those two are contradictory. `packages/core`'s
   emitter already resolves it the only consistent way (`SpriteInfo.ts.golden`: `$key` = ` $fragments`
   only, `$data` carries the discriminant), and the fixtures mirror the emitter. Worth a spec erratum.
4. **`Client.subscribe()` has no payload channel** (`subscribe<TData>(artifact, options): () => void`),
   so `SubscriptionHandle.data` cannot be fed through it. Decision: `useSubscription` drives
   `ClientConfig.subscribe` (the raw `SubscribeFn`) and writes each payload with
   `client.cache.write({ selection, data, variables })`, then re-reads masked. Needed: either
   `subscribe(artifact, options, listener)` or a runtime subscription store the Vue layer can observe.
5. **Initial-send trigger.** §5.3's "first subscriber starts the store" is implemented by the runtime as
   `send({ setup: true })` (cache read + subscription, no request), so `useQuery` issues the actual
   request itself:
   `store.send({ variables, policy })`. Two components sharing a registry entry send once because the
   registry marks the entry started. Needed: nothing extra; recorded because it is an interface
   assumption another slice must keep.
6. **`@loading` read mode** (see §6.2): `ReadOptions` needs a mode that substitutes placeholders only
   for fields absent from the cache (`loading: 'missing'`), or the client's read helpers must do the
   merge. The PoC needs it for the §7.1 `continue` case.
7. **`markLoadingFrame`/`isLoadingFrame`/`LOADING_FRAME` are not exported** from the runtime entry
   (`loading.ts` keeps them private). The fake re-derives the documented
   `Symbol.for('houdini-vue.loadingFrame')` to mark merged frames; exporting `isLoadingFrame` would let
   `useFragment` test the reference directly instead of via `isPending(reference)`.
8. Detached composables cannot call `useHoudini()` outside an app context at all: Vue's
   `hasInjectionContext()` is false without `app.runWithContext(...)`. Tests therefore call detached
   code through `app.runWithContext(() => scope.run(...))`, which is also the route-loader shape §8.8
   describes.
9. `throwOnError: false` resolves `null`; the parsed error list is read from the rejection when the
   client attaches one (`error.errors`), otherwise from the resolved result. There is no runtime error
   class for a GraphQL response payload, so a rejection is a plain `Error(firstMessage)`.
10. The store registry lives in a `WeakMap<Client, Map<key, entry>>` in `src/stores.ts`: per client, no
    module-level records (D6/SSR pitfall 1). If the runtime's `observe` ever dedupes stores itself, this
    registry stays correct (it only calls `cleanup()` when the last composable releases).

## 9. Left out

* `ReactiveQueryLifecycle`/`useLifecycle` (§5.8's optional Vue wrapper) — the handle already exposes
  the four flags and `store`; a lifecycle-shaped handle has no consumer in v1.
* No `@houdini-vue/router` loader, no Nuxt plugin, no devtools payload hook (not this slice).
* `apps/pokedex` wiring is blocked by item 1 and by the runtime's current lint/typecheck state.
* The tests double the client (not `Client`), so they cannot catch a contract drift inside
  `packages/runtime`; `fake-client.ts` records that and the coverage gate excludes test files by
  construction (`--coverage.include=packages/vue/src/**/*.ts`).
