# Slice 6 report — `@houdini-vue/router` (vue-router data-loader adapter)

Branch `slice/contracts`. Scope: `packages/router/**` only (plus the lockfile change from
`pnpm install`). Nothing committed.

## 1. Module map

| File | Lines | Role |
|---|---|---|
| `packages/router/src/index.ts` | 25 | Public surface. Re-exports from `./loader.js`; imports no experimental path itself. |
| `packages/router/src/loader.ts` | 275 | **The only file importing `vue-router/experimental`.** `queryLoader`, `prefetch`, `QueryLoaderError`, option types; re-exports `DataLoaderPlugin` and `reroute`. |
| `packages/router/src/view.ts` | 82 | `createCacheView`: the stable Vue `reactive` object and the top-level sync from a cache read. |
| `packages/router/test/{view,loader,prefetch,integration,exports}.test.ts`, `types.test-d.ts` | 732 | 44 tests (vitest, node). |
| `packages/router/test/{fixture,fake-client,harness,transport,assert}.ts` | 200 | Fixtures, a `FakeClient extends Client`, the real router harness, a deferred transport, a `QueryLoaderError` guard. |
| `packages/router/README.md` | 118 | Usage guide with a real page/loader example. |

`grep -rn "from 'vue-router/experimental'" packages/router --include=*.ts` returns exactly one hit:
`src/loader.ts:21`. The emitted `dist/loader.js` is the only dist file with the subpath. No file
imports `@houdini-vue/core`.

## 2. Public API

```ts
// values
export { DataLoaderPlugin, QueryLoaderError, prefetch, queryLoader, reroute } from './loader.js'
// types
export type { PrefetchOptions, QueryLoader, QueryLoaderOptions } from './loader.js'

export interface QueryLoaderOptions<A extends Artifact<'query'>> {
  readonly client: Client
  readonly artifact: A
  readonly variables?: ArtifactInput<A> | ((route: RouteLocationNormalizedLoaded) => ArtifactInput<A>)
  readonly policy?: CachePolicy
  readonly enabled?: (route: RouteLocationNormalizedLoaded) => boolean
}
export type QueryLoader<TData> = UseDataLoaderBasic_DefinedData<TData | null>
export class QueryLoaderError extends Error {
  readonly errors: readonly GraphQLResponseError[]
}
export function queryLoader<A extends Artifact<'query'>>(o: QueryLoaderOptions<A>): QueryLoader<ArtifactData<A>>
export function prefetch<A extends Artifact<'query'>>(
  client: Client, artifact: A, variables: ArtifactInput<A>,
  options?: { readonly policy?: CachePolicy; readonly signal?: AbortSignal },
): Promise<QueryResult<ArtifactData<A>>>
```

No `any` in the public types; every export carries a one-line JSDoc. The only assertions are one
justified `as` in `asQueryArtifact` (the phantom `__data` carrier is unnameable otherwise), one in
`asVariables`, and one in `view.value`'s return, each with a one-line justification.

Runtime contract used (all real exports at the time of writing): values
`ROOT_RECORD`, `marshalInputs`, `stableStringify`, `isAbortError`, `isCacheMiss`; types `Client`,
`Artifact`, `ArtifactData`, `ArtifactInput`, `CachePolicy`, `QueryOptions`, `QueryResult`,
`Variables`, `GraphQLResponseError`; methods `client.query`, `client.readQuery`,
`client.cache.subscribe`.

## 3. vue-router version and experimental exports

- `npm view vue-router version` → `5.3.1`; `pnpm add vue-router@5.3.1 --filter @houdini-vue/router`
  wrote the exact pin `"vue-router": "5.3.1"` (`.npmrc` has `save-exact=true`); installed version
  reported as `5.3.1`. `vue` is a peer/dev dependency (`3.5.42`).
- Read `dist/experimental/index.d.ts` from the published 5.3.1 tarball (and the installed copy). It
  exports the loaders from `dist/index-D7ja2BKs.d.ts`: value `DataLoaderPlugin`, `defineBasicLoader`,
  `reroute` (plus `useIsDataLoading`, `getCurrentContext`, `setCurrentContext`,
  `withLoaderContext`, `trackRoute`, `toLazyValue`, `NavigationResult`, `definePage`) and types
  `UseDataLoader`, `UseDataLoaderResult`, `UseDataLoaderBasic_DefinedData`,
  `UseDataLoaderBasic_LaxData`, `DataLoaderContextBase`, `DataLoaderContext`, `DefineLoaderFn`,
  `DataLoaderPluginOptions`, `DataLoaderEntryBase`, … The subpath exists in 5.0.0+ only.
- Relied on: `DataLoaderPlugin`, `defineBasicLoader`, `reroute`,
  `type UseDataLoaderBasic_DefinedData`. Nothing else. `defineColadaLoader` lives only under
  `vue-router/experimental/pinia-colada` and is not imported. I did not touch
  `IS_USE_DATA_LOADER_KEY`, `LOADER_ENTRIES_KEY`, `STAGED_NO_VALUE` or `entry.commit`; the loader
  context used is exactly `{ signal }`.

## 4. Loader lifecycle implemented

1. `queryLoader(options)` builds one `CacheView` and per-navigation state
   (`resolved` variables, `attached` key, `stop` subscription).
2. On each load: resolve variables (`undefined` → `{}`, object → itself, getter → `getter(route)`),
   marshal through `marshalInputs` (defaults + `stripVariables`), then if the variables changed,
   drop the old subscription and install one at `${ROOT_RECORD}::${artifact.hash}` with
   `variables: () => resolved`; re-read the cache into the stable view.
3. If `enabled(route) === false`: return the view with no request.
4. Otherwise `await client.query(artifact, { variables, policy?, signal? })`; on data, sync the view
   and return the same object identity.
5. Errors: no data + real errors (a `CacheOnly` miss is filtered via `isCacheMiss`) throws
   `QueryLoaderError`. A rejection rethrows `signal.reason` when `signal.aborted` (the guard only
   swallows `error === signal.reason`); a stray `AbortError` is rethrown unchanged; everything else
   becomes `QueryLoaderError(errors, { cause })`, where `errors` is the §5.2 error list when the
   client rejected with it, else `[{ message }]`.
6. The cache subscription re-reads on every message, so a later mutation updates the loader's `data`
   without a new request and the component's own `useQuery` remains the live source of truth.

`prefetch` is a thin `client.query` wrapper; deduplication is the client's §5.6 in-flight table
(`RequestRegistry`), so the adapter keeps no second table.

## 5. `defineBasicLoader` vs `defineColadaLoader`

`defineBasicLoader`. It is the only public, supported integration point (research A.9, level 1), it
has no extra peer dependencies, and its contract is exactly "return the data". The client's
normalized cache already owns caching, dedup, staleness and fragment masking, so Colada's query-key
cache would be a second source of truth and would drag in `pinia` + `@pinia/colada`; its
`staleTime`/route-tracking would also duplicate the cache's invalidation. The chosen commit mode is
the loader default (`after-load`): we never touch `entry.commit`, and the loader's ref stays a seed.

## 6. RED → GREEN evidence

RED 1 — `view.test.ts` before `src/view.ts`:

```
 FAIL  |router| packages/router/test/view.test.ts [ packages/router/test/view.test.ts ]
Error: Cannot find module '../src/view.js' imported from .../packages/router/test/view.test.ts
 Test Files  1 failed (1)   Tests  no tests
```
GREEN 1 — `✓ |router| packages/router/test/view.test.ts (6 tests)`

RED 2 — `loader.test.ts` before `src/loader.ts`:

```
Error: Cannot find module '../src/loader.js' imported from .../packages/router/test/loader.test.ts
 Test Files  1 failed (1)   Tests  no tests
```
GREEN 2 — after implementing `queryLoader`: `✓ |router| packages/router/test/loader.test.ts (12 tests)`
(later grew to 20 with the degenerate-input cases).

RED 3 — `prefetch.test.ts` before `prefetch` existed:

```
 FAIL  |router| ... > deduplicates two concurrent prefetches ... TypeError: prefetch is not a function
 Test Files  1 failed (1)   Tests  6 failed (6)
```
GREEN 3 — `✓ |router| packages/router/test/prefetch.test.ts (6 tests)`

RED 4 — integration/exports through `src/index.ts` while it still held the scaffold:

```
AssertionError: expected [ 'createRouteLoader' ] to deeply equal [ 'DataLoaderPlugin', …(4) ]
TypeError: QueryLoaderError is not a constructor
TypeError: queryLoader is not a function
 Test Files  2 failed (2)   Tests  8 failed (8)
```
GREEN 4 — after rewiring `index.ts`: `✓ exports.test.ts (3 tests)` and
`✓ integration.test.ts (5 tests)`.

## 7. Gate results

`moon run router:lint router:typecheck router:test router:build --force` → 4 completed, 0 failed:

```
router:lint      Found 0 warnings and 0 errors.   (14 files, 229 rules)
router:typecheck (no output, exit 0)
router:test      Test Files 6 passed (6)   Tests 44 passed (44)   Type Errors no errors
                 All files | 100 | 98.3 | 100 | 100   (stmts/branch/funcs/lines; no exclusions)
router:build     (exit 0; dist/{index,loader,view}.{js,d.ts} emitted)
```

Repo-wide `moon run :lint :typecheck :test :build` → `EXIT_CODE=1`, one failed task,
`pokedex:lint` (9 errors + 2 warnings), all in `apps/pokedex`: `src/main.ts:10,19`,
`test/integration.test.ts:84`, `test/components.test.ts:143`, `test/components-query.test.ts:56`,
`test/helpers/app.ts:105,107`, `vite.config.vize.ts:2`, `tsconfig.json:4,8,9` (`baseUrl` removed).
Every other project, including all four `router:` tasks (reported cached, same hashes as the forced
run) and all `runtime:` tasks, passed; `router:lint` reported `Found 0 warnings and 0 errors`.

## 8. Ambiguities and choices

1. **`data` nullability.** Spec §11.1 sketches `defineBasicLoader<ArtifactData<A>>`; I declared
   `QueryLoader<TData> = UseDataLoaderBasic_DefinedData<TData | null>`. §11.2 says the returned value
   is `result.data`, which is nullable, and `enabled: false` / a `CacheOnly` miss has no data. The
   loader's `data.value` is therefore `ArtifactData<A> | null`.
2. **`DataLoaderPlugin` re-export.** §11.1's index list does not name it; re-exporting it (from
   `loader.ts`, so `index.ts` still has no experimental import) keeps apps from importing the
   experimental subpath themselves and preserves the single-import invariant. Additive only.
3. **`enabled: false` semantics.** It skips the request but still seeds the stable view from the
   cache and keeps the subscription, so a disabled route renders cached data and stays live.
4. **Abort rethrow.** `signal.aborted` → throw `signal.reason` exactly, because the guard compares
   `error === signal.reason`; an `AbortError` without an aborted signal is rethrown unchanged; all
   other failures are wrapped. An already-aborted `prefetch` signal rejects with the reason.
5. **Both client error modes.** `throwOnError` (default) rejects with the first `Error` or the error
   list; `throwOnError: false` resolves with errors and no data. Both are translated to
   `QueryLoaderError`; the `CacheMiss` marker is never treated as a failure.
6. **`QueryLoaderError.cause`.** Added via `ErrorOptions` beyond the spec's `errors` field; the
   declared `errors` member matches §11.1.
7. **Prefetch dedupe.** Delegated to the client's §5.6 table rather than a second adapter-level map;
   the test proves two concurrent prefetches produce one wire request and that a `useQuery`-shaped
   `client.query` joins the same request.
8. **View sync granularity.** Top-level key copy into a Vue `reactive` proxy. Cache reads are deeply
   frozen and structurally shared, so a changed subtree always arrives under a new top-level
   reference and re-triggers effects that read the path; nested frozen objects are not deep-reactive.
9. **Loader attachment in tests.** Through a lazy page module exporting the loader (the documented
   `record.mods` path), not through `meta.loaders`.

## 9. Left out / coupling to the in-flight runtime client

- The runtime client had already landed, so the integration test drives the **real** `createClient`
  and the real `Client`/`Cache`/`RequestRegistry`; `FakeClient` subclasses the real `Client` and
  overrides only `query`, keeping the real cache and `readQuery`/`cache.subscribe`. No contract
  symbol was `declare`-only at the time of writing, so nothing was stubbed for the client.
- Out of this slice: SSR payload wiring (`client.serialize()` after render, §11.2/§8.1), a
  `router.onError`-based error view, and any route-generation helper. `onDataLoaderError` does not
  exist in the published API, so no such hook was attempted.
- Nothing blocked. If the concurrently edited `packages/runtime` changes the five value exports or
  the `Client.query`/`readQuery`/`cache.subscribe` signatures above, this adapter is the affected
  surface; the repo-wide gate after those edits is the check.
