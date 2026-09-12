# Slice 0 — `@houdini-vue/runtime` shared contract module

Branch `slice/contracts`, package `packages/runtime/**` only (nothing committed). All four runtime
gates are green: `moon run runtime:lint runtime:typecheck runtime:test runtime:build`.
The module is dependency-free: no `vue`, no `@houdini-vue/core`, no `graphql`, no `node:*` import
anywhere in `src/` or `test/` (grep-verified; `runtime` is the root of the workspace graph).

## 1. Modules and exported surface

`V` = implemented runtime value, `D` = contract declaration (`declare class` / `declare function`,
exported type-only so `dist/index.js` never exposes a binding that does not exist), `T` = type.

| Module | Kind | Exports |
|---|---|---|
| `artifact.ts` (§3.2) | T | `ArtifactKind`, `CachePolicy`, `DataSource`, `Artifact`, `ArtifactData`, `ArtifactInput`, `ArtifactKey`, `SubscriptionSelection`, `FieldSpec`, `FragmentSpec`, `DirectiveSpec`, `GraphQLValue`, `FrameKey`, `LoadingSpec`, `ListSpec`, `ListOperation`, `PaginationSpec`, `RefetchSpec`, `InputObject`, `RecordId`, `Variables`, `FragmentKey`, `FragmentReference`, `FragmentRef`, `FragmentMarker` |
| `mask.ts` (§3.2/D2) | V | `fragmentKey` (`' $fragments'`), `isFragmentRef` |
| `loading.ts` (§8.7, D3) | V | `Pending`, `PendingValue`, `LoadingType`, `LoadedBranchOf`, `isPending`, `isLoaded`; module-level only (not re-exported from `index.ts`): `LOADING_FRAME`, `markLoadingFrame`, `isLoadingFrame` |
| `result.ts` (§5.4) | T | `QueryResult` |
| `client.ts` (§5.1) | T + D | `TransportRequest`, `TransportResponse`, `GraphQLResponseError`, `TransportFn`, `SubscribeFn`, `ClientConfig`, `ResolvedClientConfig`, `ObserveOptions`, `QueryOptions`, `MutationOptions`; D: `Client`, `createClient` |
| `pipeline.ts` (§5.2) | T | `PipelineStage`, `RequestContext`, `ClientPlugin` |
| `lifecycle.ts` (§5.8) | T + D | `QueryLifecycle`, `QueryLifecycleOptions`, `DefaultQueryLifecycle`; D: `createQueryLifecycle` |
| `store.ts` (§5.3) | T + D | `DocumentStoreOptions`, `SendOptions`; D: `DocumentStore` |
| `disposal.ts` (§5.7) | D | `DisposalStack` |
| `cache.ts` (§6.1–6.9) | T + D | `CacheLayer`, `StorageSnapshot`, `CacheConfig`, `ReadOptions`, `ReadResult`, `WriteOptions`, `WriteResult`, `SubscriptionSpec`, `CacheMessage`, `ListHandle`, `ListSnapshot`, `PageInfo`, `ConnectionSnapshot`; D: `InMemoryStorage`, `Cache`, `CacheSubscriptions`, `ListManager`, `StaleManager`, `GarbageCollector`, `computeKey`, `evaluateKey`, `computeID`, `keyFieldsForType`, `extractPageInfo`, `cursorHandlers` |
| `serialize.ts` (§6.10) | T | `PageKey`, `SerializedPage`, `SerializedCache` |
| `errors.ts` (§12.1) | V | `HoudiniRuntimeErrorOptions`, abstract `HoudiniRuntimeError`, `NetworkError` (HV3001, `cause`), `HttpError` (HV3002, `status`, `body`), `GraphQLHttpError` (HV3003, `status`, `body`), `SubscriptionTransportError` (HV3004), `MissingRecordError` (HV4001, `type`), `MissingFragmentSpreadError` (HV4002, `fragment`, `parent`), `UnknownListError` (HV4003, `list`), `UnknownPaginationError` (HV4004, `artifact`), `SnapshotVersionMismatchError` (HV4005, `found`, `expected: 1`), `ClientDisposedError` (HV4006), `MaskedFieldReadError` (HV4007, `field`, `recordId`), `FrozenSnapshotError` (HV4008, `recordId`) |

`index.ts` re-exports the world: values with `export { … }`, every contract and type with
`export type { … }` (verified in `dist/index.d.ts`; `dist/index.js` contains only the value
re-exports). Tests: `test/loading.test.ts` (17), `test/errors.test.ts` (27), `test/mask.test.ts`
(5), `test/exports.test.ts` (2), `test/types.test-d.ts` (19 type tests, 93 imported names + a
`ContractSurface` record that references every contract once).

## 2. TDD evidence (REQ-1.3)

* **RED** — tests written first, run against placeholder `src/loading.ts` / `src/mask.ts` /
  `src/errors.ts` (shapes only: no sentinel identity, no frame marker, no leading space, no HV
  codes). Full capture: `packages/runtime/test/__red-evidence.txt`.

  ```
  ⎯⎯⎯⎯⎯⎯ Failed Tests 33 ⎯⎯⎯⎯⎯⎯
   FAIL  |runtime| test/errors.test.ts > … > NetworkError carries its name, code and message
   FAIL  |runtime| test/loading.test.ts > isPending > finds a placeholder inside a loading frame at any depth
   FAIL  |runtime| test/mask.test.ts > fragmentKey > is the ` $fragments` marker key, leading space included (D2)
   FAIL  |runtime| test/types.test-d.ts > the marker key is ` $fragments`, with its leading space
   FAIL  |runtime| test/types.test-d.ts > isPending narrows a leaf field to the placeholder, and the false branch is usable
   FAIL  |runtime| test/types.test-d.ts > every runtime error carries its HV code as a literal type
  AssertionError: expected 'Error' to be 'NetworkError' // Object.is equality
   Test Files  4 failed | 1 passed (5)
        Tests  33 failed | 35 passed (68)
  ```

  Failures are assertions and type-predicate failures, not a missing module: every test file
  imports successfully and 35 tests pass in the same run.

* **GREEN** — after implementing `loading.ts` (sentinel, frame marker, both predicates),
  `mask.ts` (key + guard) and `errors.ts` (13 classes):

  ```
  ✓ |runtime| test/exports.test.ts (2 tests)   ✓ |runtime| test/mask.test.ts (5 tests)
  ✓ |runtime| test/loading.test.ts (17 tests)  ✓ |runtime| test/errors.test.ts (27 tests)
  ✓ |runtime|  TS  test/types.test-d.ts (19 tests)
   Test Files  5 passed (5)      Tests  70 passed (70)      Type Errors  no errors
   All files | 100 | 100 | 100 | 100        errors.ts 100 · loading.ts 100 · mask.ts 100
  ```

* Four test-side corrections were needed while going red→green; none of them changed an
  implementation, and all four are recorded here for the reviewer: (a) `document.hash` /
  `rootType` / `policy` widen to `string` / `CachePolicy` on the `Artifact` handle, so the literal
  assertions moved to the artifact literal (`infoArtifact.hash`); (b) `Parameters<typeof X>` does
  not work on a class, `ConstructorParameters` does; (c) the value form `expectTypeOf(fragmentKey)`
  reports `string` for the const (its declared type is the literal, confirmed in
  `dist/mask.d.ts`), so the pin is `const key: ' $fragments' = fragmentKey`; (d)
  `expectTypeOf(missingModifiers).not.toExtend<FieldSpec>()` does not typecheck in the value form,
  so the negative FieldSpec pin stays a `@ts-expect-error`.

## 3. Gate results

Runtime, forced (`moon run --force runtime:lint runtime:typecheck runtime:test runtime:build`),
exit 0:

```
runtime:lint | Found 0 warnings and 0 errors.  (18 files, 229 rules)
runtime:typecheck | (no output, exit 0)
runtime:test | Test Files 5 passed (5) · Tests 70 passed (70) · Type Errors no errors
runtime:test | All files 100 % stmts / 100 % branch / 100 % funcs / 100 % lines
runtime:build | tsc --build tsconfig.build.json, exit 0
Tasks: 4 completed
```

Repo-wide (`moon run :lint :typecheck :test :build`, then forced per project). Everything that
fails is outside `packages/runtime`, and every `runtime:*` task passes in those same runs:

| Task | Verdict | Cause |
|---|---|---|
| `runtime:lint/typecheck/test/build` | **pass** | — |
| `core:lint/typecheck/test/build` | fail | in-progress core slice (untracked `packages/core/src/*.ts` changed between two consecutive runs); e.g. `core:typecheck` fails on `packages/core/test/golden/tree/artifacts/Info.ts` using `FragmentRef` without importing it, `core:test` on its own golden-tree test |
| `cli:typecheck/build` | fail | core's removed placeholder `createArtifact` (not mine) |
| `vite:typecheck/test/build` | fail | core's `createArtifact` (not mine) plus vite's scaffold test asserting `artifact.code` on the placeholder artifact shape |
| `vue:typecheck/test/build` | fail | **consequence of this slice**: `vue/src/index.ts` and its two tests import the scaffold placeholders `RuntimeStore`, `createStore`, `seedStore`, which this slice removes |
| `router:typecheck/test/build` | fail | **consequence of this slice**: `router/src/index.ts` imports `createStore`/`RuntimeStore`; also `packages/router/tsconfig.json` has neither DOM nor node lib, so `AbortSignal` in §5.1/§5.2 is unresolved |
| `pokedex:typecheck/build` | fail | **consequence of this slice**: `apps/pokedex/src/App.vue` imports `createStore`; `pokedex:test` and `pokedex:lint` pass |

The scaffold's placeholder `RuntimeStore`/`createStore`/`seedStore` cannot be kept: `seedStore`
called `@houdini-vue/core`'s `createArtifact`, and `runtime` must not import `core` (D1, §2.2
rule 3). Their consumers above are placeholder files owned by the vue/router/pokedex/vite slices.
`packages/runtime/tsconfig.build.json` also lost its project reference to `core`, so
`runtime:build` no longer drags core's in-progress build in.

## 4. Ambiguities, and what was chosen

1. **Unimplemented spec classes/functions.** The spec declares `Client`, `Cache`, `InMemoryStorage`,
   `DocumentStore`, `CacheSubscriptions`, `ListManager`, `StaleManager`, `GarbageCollector`,
   `DisposalStack`, `createClient`, `createQueryLifecycle`, `computeKey`, `evaluateKey`,
   `computeID`, `keyFieldsForType`, `extractPageInfo`, `cursorHandlers` as values whose bodies belong
   to later slices. Chosen: `declare class` / `declare function` (exact signature, constructors
   included, zero emit) exported **type-only** from `index.ts`. A later slice replaces `declare`
   with the real body and flips that one name to a value export. Rejected: throwing stubs (fake
   surface, coverage loss) and `interface`-only declarations (loses constructor signatures).
2. **`SendOptions<TData>`.** §5.3 declares the type parameter but no field uses it, and
   `noUnusedParameters` rejects an unused type parameter. Chosen: `SendOptions` without it;
   `DocumentStore.send(options: SendOptions): Promise<QueryResult<TData>>` is unchanged.
3. **`AbortSignal` needs a lib.** §5.1/§5.2 use `AbortSignal`, but the base tsconfig sets
   `types: []` and runtime is not Node-side. Chosen: `"lib": ["ES2023", "DOM"]` in
   `packages/runtime/tsconfig.json` (type-only; no DOM API is called). Consumers that import the
   client types need the same: `router` has neither DOM nor node types today (see §3), `vue` and
   the app already have DOM, `vite`/`cli`/`core` have `@types/node`.
4. **`ResolvedClientConfig` is never defined.** Chosen: `extends ClientConfig` with the defaulted
   members required (`cache`, `plugins`, `cachePolicy`, `partial`, `keys`, `defaultKeys`, `scalars`,
   `enabled`, `lifecycle`); `subscribe` stays optional because subscriptions are genuinely optional.
5. **Error constructors are unspecified.** Chosen: `(message, …codeFields, options?: { hint?,
   cause? })`, `name` set explicitly per class, `hint` **absent** (not `undefined`) when not given,
   `cause` passed through `ErrorOptions`. No default message or hint text is invented; the 2 KiB
   body truncation in §12.1 is left to the transport, not done in the constructor.
6. **`isPending` frame walk.** Spec-literal: true for a `Pending`, for an array containing one at
   any depth, and for a *marked* frame containing one. An unmarked object stops the walk (that is
   what makes a resolved composite not pending while a nested frame still is), and a frame with no
   `Pending` anywhere returns false (§8.7 property 1's wording; the child's `pending` uses the
   marker's `loading: true` for that case). Cycles are cut with a `WeakSet`.
7. **`isLoaded` is exactly `!isLoadingFrame`.** Forced by the declared predicate:
   `LoadedBranchOf<number | LoadingType>` keeps `LoadingType`, so `isLoaded(PendingValue)` is
   `true` and `isPending` stays the leaf predicate. The alternative (`instanceof Pending` → false)
   would make the false branch unsound. Pinned by a test with that rationale.
8. **Frame marking is shared, not public.** `LOADING_FRAME` (`Symbol.for`), `markLoadingFrame`,
   `isLoadingFrame` are exported from `src/loading.ts` for the cache slice, but not re-exported from
   `index.ts` (not in §2.1). Frames must be **marked before they are frozen** (a frozen object
   cannot take a new property); documented in the JSDoc.
9. **`fragmentKey` / `isFragmentRef`.** §2.1 lists `fragmentKey` as a value and §3.2 defines it only
   in a comment, so this module owns the single spelling `' $fragments'` (`mask.ts`).
   `isFragmentRef` is **not** in the spec; the slice brief allowed "any tiny predicate … if
   specified", so it is an addition (`(value: unknown): value is FragmentRef`, requires
   `parent: string` and an object `variables`). Flagged as an addition, not a spec name.
10. **D3 conflicts with §3.4/§8.9 about the loading frame and `$key`.** §8.4/§8.9 and D3 require a
    fragment's `$key` to be satisfied by the parent's loaded object **and by that object's loading
    frame**, but §3.4 prints `$key` with `readonly ' $loadingFrame'?: undefined` while §3.3/§8.7
    print a frame as `readonly ' $loadingFrame': true`; `true` is not assignable to `undefined`, so
    the printed `$key` rejects the frame (TS2322 at `:species="species"`). The spec's own proof tree
    (`/tmp/hv-spec-fix/proof/new/artifacts.ts`) only passes because it intersects the *loading*
    branch with `FrameKey`, i.e. it drops `true` from the frame, which silently disables
    `isLoaded` narrowing on that union. Chosen here: keep `FrameKey` exactly as §3.2 prints it, and
    pin the two satisfiable facts separately (loaded branch extends `$key`; a raw unmasked object
    does not; frames carry `true` and `LoadedBranchOf` removes them). **Recommended fix for the
    compiler slice:** omit `' $loadingFrame'` from the generated `$key` (or type it
    `undefined | true`); `$key` stays a plain object shape and still rejects `{}` and raw unmasked
    objects, and `isLoaded` keeps working on `$result`.
11. **`Pending` and the `' $loadingFrame'` discriminant.** §8.7 defines `Pending` as a class with a
    private brand only, and states the discriminant is type-level on generated composites and never
    present on a value. Chosen: implement exactly that (`private constructor`,
    `declare private readonly __brand: typeof brand`, `PendingValue` built and frozen in the class's
    own static initializer because the constructor is private, `instanceof Pending` for detection);
    the discriminant type lives in `FrameKey` (artifact) and `LoadedBranchOf` (loading), both
    exported. `__brand`/`__data`/`__input`/`__key` keep the spec spelling: `no-underscore-dangle`
    does not fire on class or interface members (verified).
12. **§3.3's artifact module is missing an import.** Its `Info$result` uses `FragmentRef` but the
    module imports only `Artifact, LoadingType`. The runtime exports `FragmentRef`; the emitter
    (and the core golden fixture that reproduces §3.3 literally) must add it to the artifact's type
    import list.

## 5. Deliberately left out

* No cache, client, pipeline runner, plugin, store or composable implementation (brief §5).
* `InFlightRequest` (§5.6) is shown without `export` and is absent from §2.1: client-slice internals.
* `marshalInputs` (§2.1 lists the name, the spec never gives a signature) and the plugin factories
  (`cachePlugin`, `queryPlugin`, `fragmentPlugin`, `mutationPlugin`, `subscriptionPlugin`,
  `fetchPlugin`, `throwOnError`) — no signature exists to declare.
* No `CacheMiss` type: §5.5's `errors: [CacheMiss]` is a plain marker object that already satisfies
  `GraphQLResponseError`, and §12.1 says it is not a class.
* No default error messages or hints, no `ResolvedPolicy`-style helper types, no speculative
  aliases; the surface is the spec's names plus `isFragmentRef`.
* ~~`packages/runtime/package.json` still lists `@houdini-vue/core` as a workspace dependency.~~
  **Superseded (correction, hardening pass): this described the slice session, not commit `f0400dc`.**
  At that commit `packages/runtime/package.json` has no `dependencies` block at all, so there is
  nothing left to drop. The rest of this section's export table is likewise superseded: the commit
  ships `Cache`, `InMemoryStorage`, `computeKey`, … as *values*, not as `declare`-only stubs (the
  declared-stub design applies only to the client/plugin surface listed there). See
  `research/review-slice01-adversarial.md` A19.
