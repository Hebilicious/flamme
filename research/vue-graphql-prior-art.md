# Vue GraphQL prior art: a hard-nosed survey

Research date: **2026-09-12** (all versions, dates, star/issue counts and sizes are as of this date).
Method: shallow clones of each project at its default-branch head, read directly; published packages
downloaded from the npm registry and unpacked; docs read from the same clones; sizes measured with
esbuild + gzip (not third-party size sites) and cross-checked against `npm view`. Every claim below
carries a file path, a package version, or a URL. Claims I could not verify are marked **UNVERIFIED**.
Nothing here is taken from marketing copy.

Clone heads (default branch, `git log -1`):

| Repo | Head commit date | Head subject |
|---|---|---|
| `vuejs/apollo` | 2026-08-06 | `v5.0.0-alpha.4` |
| `apollographql/apollo-client` | 2026-09-11 | `Version Packages (#13461)` → `@apollo/client@4.3.0` |
| `urql-graphql/urql` | 2026-08-21 | `Version Packages (#3899)` → `@urql/core@6.0.3` |
| `logaretm/villus` | 2025-01-20 | `chore: workspace version` (`villus@3.5.2`) |
| `facebook/relay` | 2026-09-11 | `Improve @throwOnFieldError error on mutations to suggest @catch (#5203)` |
| `AlecAivazis/houdini` (→ `HoudiniGraphql/houdini`) | 2026-09-08 | `Multiple fixes from Discord (#1747)` |
| `jycouet/kitql` | 2026-05-23 | `:package: RELEASE: new version (#1287)` |
| `devunt/mearie` | 2026-08-05 | `chore(release): version packages (#158)` |

---

# A. Per-client deep dive

## A1. Apollo Client 4.x + `@vue/apollo-composable`

### Architecture

Three layers, each its own package entry point:

- **Link chain** (`src/link/`) — composable request middleware: `ApolloLink`, `HttpLink`,
  `split`, `concat`, `retry`, `persisted-queries`, `removeTypenameFromVariables`, etc. Closest
  analogue to urql's exchanges, but it only sees the *request*, not the cache, and each link is a
  class or a function returning an `Observable`, not a stream transformer with teardown semantics.
- **`QueryManager`** (`src/core/QueryManager.ts`) — owns the link, the cache, dedup, polling,
  mutations, subscriptions, optimistic transaction bookkeeping and the incremental (`@defer`)
  handler.
- **`ObservableQuery`** (`src/core/ObservableQuery.ts`) — one per `watchQuery()` call; holds the
  `cache.watch` registration and re-emits `{data, loading, networkStatus, ...}`.

The Vue package is a thin binding: every composable is a `watch()` over an `ObservableQuery`
(re)created from reactive options, plus an rxjs `subscribe`. `useQuery.ts` (1595 lines in the v5
alpha) is essentially option-normalisation + subscription lifecycle; the alpha switched the public
state to a discriminated `current` object (`resultState: 'empty' | 'complete' | 'streaming' |
'partial'`), see `packages/vue-apollo-composable/src/useQuery.ts:672`.

### Cache model

Normalized, entity-graph, `__typename`-driven, with `optimism`-backed dependency tracking.

- Entity identity: `cache.identify()` → `__typename:id` by default; only objects with `__typename`
  **and** an `id`-like key are normalized into the graph. Everything else is embedded in its parent
  record (`src/cache/inmemory/policies.ts`).
- Union/interface reads require a **`possibleTypes` map** supplied by the user; the docs point at
  graphql-code-generator's `fragment-matcher` plugin (`docs/source/data/fragments.mdx:464`). Get it
  wrong and fragments on those types silently return nothing.
- Optimistic data is a linked list of `EntityStore.Layer`s terminating at the root store's stump
  (`src/cache/inmemory/inMemoryCache.ts:152-157`), removed by `removeLayer` (`:676`); a layer must be
  produced synchronously by the `optimisticResponse`/`update` callback.
- Reactivity: `broadcastWatches()` iterates **every** registered watch
  (`src/cache/inmemory/inMemoryCache.ts:820-833`) and relies on the memoised
  `maybeBroadcastWatch` (an `optimism` `wrap`) keyed on
  `store.makeCacheKey(query, callback, canonicalStringify({optimistic, id, variables}))`
  (`:177-205`) to skip watches whose dependencies did not change. Broadcasts are suppressed while
  `txCount > 0` (i.e. inside `cache.batch`/`performTransaction`).
- `cache.modify` is the sanctioned write path; returning `false` from a modifier deletes the field
  (`src/cache/inmemory/inMemoryCache.ts:481-492`).

### Request deduplication (verified in code)

`QueryManager.getObservableFromLink` keys in-flight requests into
`inFlightLinkObservables = new Trie<...>` by **`print(serverQuery)` + `canonicalStringify(variables)`**
and removes the entry in `finalize()` (`src/core/QueryManager.ts:883-980`). Consequences:

- dedup is **in-flight only**; there is no TTL cache, so a remount after completion re-requests;
- the key is the *printed document*, so a document that differs by field order, whitespace, comments
  or fragment-inlining does not dedup (mitigated only by Apollo's `documentTransform`/`AddTypename`
  normalisation, which canonicalises `__typename` but not arbitrary formatting).

### API surface (`@vue/apollo-composable`)

`@vue/apollo-composable@4.2.2` (npm `latest`, published 2026-08-06) exports exactly:
`ApolloClients`, `DefaultApolloClient`, `provideApolloClient`, `provideApolloClients`,
`useApolloClient`, `useLazyQuery`, `useMutation`, `useQuery`, `useSubscription`, `useResult`,
`useLoading`/`useQueryLoading`/`useMutationLoading`/`useSubscriptionLoading` and
`useGlobalQueryLoading`/`useGlobalMutationLoading`/`useGlobalSubscriptionLoading`
(verified by unpacking the published tarball and listing `dist/index.d.ts`).

**`useFragment` does not exist in the published stable line.** The string `useFragment` occurs 0
times in `@vue/apollo-composable@4.2.2`'s `dist/index.d.ts`; it first appears in
`5.0.0-alpha.4` (`dist/index.d.ts:2`, `c as useFragment`). `4.2.2` also declares
`peerDependencies: { "@apollo/client": "^3.4.13" }`, i.e. the stable Vue composables **cannot** be
used with Apollo Client 4 — the whole masking story is alpha-only for Vue today.

`useQuery` returns: reactive `variables`, `result`, `loading`, `error`, `networkStatus`,
`onResult`/`onCompleteResult`/`onPartialResult`/`onStreamingResult` event hooks, `start`/`stop`/
`restart`, `refetch`, `fetchMore`, `subscribeToMore`, `onError`, `onNextResult`, `then()` (for
top-level `await`), plus `onServerPrefetch` registration
(`packages/vue-apollo-composable/src/useQuery.ts:1489-1500`). Internal state uses `shallowRef`
throughout (`:1137-1147`), so GraphQL results are deliberately kept out of Vue's deep reactivity.

### Fragment support and masking

Apollo Client 4.3.0 *does* implement runtime masking — this is newer than most published comparisons
assume:

- `maskFragment` / `maskOperation` (`src/masking/maskFragment.ts`, `maskOperation.ts`) walk the
  compiled definition and drop fields not requested by that fragment/operation.
- It is **opt-in**: `new ApolloClient({ dataMasking: true })`
  (`docs/source/data/fragments.mdx:896-907`; the flag is threaded through
  `src/core/ApolloClient.ts:1121,1158` and `src/core/QueryManager.ts:224`).
- Cache APIs are never masked: "Cache APIs, such as `cache.readQuery` and `cache.readFragment` are
  never masked" (`docs/source/data/fragments.mdx:909`).
- `@unmask` on a fragment spread is the documented escape hatch
  (`docs/source/data/fragments.mdx:1239-1266`).

The Vue binding for masking is `useFragment({fragment, from})`, which is a **cache-ID read**: it
resolves `from` through `cache.identify()` and calls `client.watchFragment()`
(`packages/vue-apollo-composable/src/useFragment.ts:275-285,370-374`). The docs repeat the
constraint: "This only works for data that can be identified by the cache via `cache.identify()`"
(`:452-457`). A fragment read is therefore impossible for entities without a cache ID, and it never
triggers a network request (`docs/source/data/fragments.mdx:474`).

**Type-level masking is not self-contained.** Apollo's masking types are oriented around
graphql-code-generator's `FragmentType` output; the docs state: "If you aren't using GraphQL Codegen
to generate your types, or your types are generated in a different format, the type implementations
built into Apollo Client might be incompatible which results in inaccurate types"
(`docs/source/data/fragments.mdx:1668`). Enabling masked *types* takes three manual steps: run
`@graphql-codegen/client-preset`, turn **off** the preset's own fragment masking, and add a global
augmentation `declare module '@apollo/client' { interface TypeOverrides extends
GraphQLCodegenDataMasking.TypeOverrides {} }` (`packages/docs/data/typescript.md:239-251`;
`docs/source/data/fragments.mdx:1360-1373`). The preset's masking and Apollo's masking are mutually
exclusive by construction ("You can't use the client-preset Fragment Masking and Apollo Client's data
masking features simultaneously", `docs/source/data/fragments.mdx:1364`).

### Pagination

`fetchMore` exists on both `ObservableQuery` and the composable, but merging is **not automatic**:
"the cache *doesn't know yet* that it should merge our followup query's result with the *original*
query's result. Instead, it will store the two results as two completely separate lists"
(`docs/source/pagination/core-api.mdx:69`). The user must configure a field policy with `keyArgs`
plus `merge` (`:75-162`) or import the `relayStylePagination` helper
(`src/utilities/policies/pagination.ts:111`). `keyArgs` and `merge` are per-field configuration that
must be repeated for every paginated field.

### Subscriptions, SSR, `@defer`

- Subscriptions: `useSubscription` + a `split()` link; the alpha switched to rxjs (`rxjs: ^7.3.0`
  peer) — see `peerDependencies` of `5.0.0-alpha.4`.
- SSR: composables register `onServerPrefetch` automatically (`useQuery.ts:1489-1500`), and the docs
  describe serializing cache state into the payload and restoring it client-side
  (`packages/docs/ssr/overview.md`). Nuxt users get `@nuxtjs/apollo`'s `useAsyncQuery`, which does
  **not** use that mechanism (see §A8).
- `@defer`/`@stream`: real support exists via `src/incremental/` + the
  `hasIncrementalDirective` branch in `QueryManager.getObservableFromLink`
  (`src/core/QueryManager.ts:900-955`), surfaced in Vue as `resultState: 'streaming'`. But SSR
  cannot stream it: `awaitComplete: true` is required on the server and the docs admit it "negates
  the performance benefit of `@defer`" (`packages/docs/ssr/overview.md`, `awaitComplete` section).
- Persisted queries: `PersistedQueryLink` requires the *user* to supply a `sha256` function and
  prints + hashes at runtime (`src/link/persisted-queries/index.ts:36-66,148-159`). No build-time
  hashing.
- Bundle: see the matrix in §B for measured min+gzip.

### Maintenance

The Vue binding's release cadence is the weakest signal in this survey. `@vue/apollo-composable`
`latest` is **4.2.2, published 2025-03-11** (verified from the registry's per-version `time` map);
`time.modified` shows 2026-08-06 only because the `next` tag was updated that day with
`5.0.0-alpha.4`. So the stable Vue composables have not shipped in ~18 months, they peer on
`@apollo/client ^3.4.13`, and the only line compatible with Apollo Client 4 is an alpha. 508,317
monthly downloads (`api.npmjs.org`, 2026-08-12→2026-09-10) against a stale stable release is a
maintenance gap, not a demand gap.

Repo: 6,031 stars, 276 open issues (including PRs, `gh api`), default branch `v5`, last pushed
2026-08-06. The v5 tree contains only `vue-apollo-composable`, `vue-apollo-components` and `docs`;
`@vue/apollo-ssr@4.2.3` (2026-07-06), `@vue/apollo-option@4.2.2` and `@vue/apollo-util@4.2.2` are
still published but no longer exist on the default branch (verified by listing `packages/*/package.json`
in the clone of `v5` and cross-checking the default-branch head with `gh api`, which reports the same
commit `20a63d4`).

### What is good

1. Runtime masking exists and is enforced, not advisory, once `dataMasking: true` is set
   (`src/masking/maskFragment.ts`).
2. Request-level dedup is built into the core, keyed on document + canonicalised variables
   (`src/core/QueryManager.ts:959-963`).
3. Cache reactivity is dependency-tracked, so an unrelated write does not cost a full re-read of
   every watch (`inMemoryCache.ts:177-205`).
4. The Vue binding's `useQuery` surface is unusually complete: partial/streaming result states,
   `then()` for Suspense, `onServerPrefetch`, per-event hooks.
5. `shallowRef` for result state avoids deep-proxying the entire result tree
   (`useQuery.ts:1137-1147`).

### What is painful

1. **The stable Vue line has no fragments and cannot use Apollo 4.** Fragment reads and masking are
   alpha-only (`5.0.0-alpha.4`), and `4.2.2` peers on `@apollo/client ^3.4.13`.
2. Masked types need an external code generator plus a global type augmentation plus a
   mutually-exclusive codegen flag (`docs/source/data/fragments.mdx:1364,1668`). A compiler-first
   library would emit all of that itself.
3. Fragment reads are cache-ID reads. Any fragment on a type without `id` is unreadable
   (`useFragment.ts:452-457`), and the fragment cannot be re-fetched on its own: "`useFragment`
   never triggers network requests of its own" (`docs/source/data/fragments.mdx:474`).
4. Unions/interfaces need user-maintained `possibleTypes` or codegen
   (`docs/source/data/fragments.mdx:464`).
5. Pagination requires per-field `keyArgs`/`merge` policy boilerplate, and getting it wrong silently
   duplicates lists (`docs/source/pagination/core-api.mdx:69`).
6. Dedup is in-flight only and keyed on the printed document
   (`src/core/QueryManager.ts:959-963`) — no build-time query identity.
7. Install cost: the client pulls `graphql-tag`, `optimism`, `@wry/*`, `tslib`
   (`@apollo/client@4.3.0` `dependencies`), and the Vue alpha adds six peer deps including `rxjs`
   and `@vueuse/core`.

## A2. urql (`@urql/core` 6.0.3) + `@urql/vue` 2.1.1 + `@urql/exchange-graphcache` 9.0.1

Clone head `1eb11fcd` (2026-08-21, "Version Packages (#3899)"), shallow. Three of the premises in
the original brief do not hold at this revision and are corrected here: there is **no**
`dedupExchange` (removed in `@urql/core` 5.0.0, `packages/core/CHANGELOG.md:143`; the behaviour
moved into the client's operation queue, `client.ts:702-732`), **no `useFragment`** anywhere in
`@urql/vue`, and **no graphcache code generator** and no `schemaPredicates` option.

### The exchange pipeline (the part worth studying)

```ts
export type Exchange = (input: ExchangeInput) => ExchangeIO
export type ExchangeIO = (ops$: Source<Operation>) => Source<OperationResult>
```

(`packages/core/src/types.ts:792-809`). `ExchangeInput` carries `client`, `forward`, `dispatchDebug`.
`Operation` extends `GraphQLRequest` (`key`, `query`, `variables`) with `kind: 'subscription' |
'query' | 'mutation' | 'teardown'` and a `context: OperationContext`
(`types.ts:272,500-644`). `OperationResult` requires `stale` and `hasNext` in addition to
`data`/`error`/`extensions` (`types.ts:656-717`). `makeOperation` is the copy primitive and merges
context rather than replacing it (`packages/core/src/utils/operation.ts:48-61`).

`composeExchanges` is the whole mechanism and is 25 lines
(`packages/core/src/exchanges/compose.ts:23-48`, spot-checked):

```ts
exchanges.reduceRight((forward, exchange) => {
  let forwarded = false
  return exchange({
    client,
    forward(operations$) {
      if (process.env.NODE_ENV !== 'production') {
        if (forwarded) throw new Error('forward() must only be called once in each Exchange.')
        forwarded = true
      }
      return share(forward(share(operations$)))
    },
    dispatchDebug(event) { ... },
  })
}, forward)
```

Properties that follow: `reduceRight` means the first array element is outermost; `forward` may be
called once per exchange, enforced only in development; `share` on both sides lets an exchange
observe its own operations while forwarding them without duplicating subscriptions; a
`fallbackExchange` is appended automatically and warns for every non-teardown operation that fell
through (`exchanges/fallback.ts`). The composed stream is subscribed once and published so component
cancellations cannot close the pipeline (`client.ts:859-871`).

**`ClientOptions.exchanges` is required; there is no default pipeline** (`client.ts:127`). Users write
`[cacheExchange, fetchExchange]` explicitly (`docs/advanced/authoring-exchanges.md:220`).

**Teardown is data, not control flow.** It is an `Operation` with `kind: 'teardown'` and the same
`key`, dispatched when a result stream ends (`client.ts:668-682`). `fetchExchange` aborts its
`AbortController` with
`takeUntil(pipe(ops$, filter(op => op.kind === 'teardown' && op.key === operation.key)))`
(`exchanges/fetch.ts:56-71`). Consequence: an exchange that swallows teardowns silently breaks
downstream cancellation.

First-party exchanges (each verified at the cited path):

- `cacheExchange` (`exchanges/cache.ts`) — document-level cache keyed by `operation.key` (djb2 over
  document + variables), rewriting documents to inject `__typename`; invalidates by walking
  `__typename`s in mutation/subscription results and reexecuting matching operations with
  `requestPolicy: 'network-only'` (`cache.ts:172-183`). Documented hole: an empty list carries no
  `__typename`, so creating the first item of a type invalidates nothing unless the caller passes
  `context.additionalTypenames` (`docs/basics/document-caching.md:69-101`).
- `fetchExchange` (`exchanges/fetch.ts`) — GET only for queries with `context.preferGetMethod`, 2047
  char cutoff unless `'force'`; the fallback **mutates the shared operation context**
  (`internal/fetchOptions.ts:70-88`). Parses multipart, SSE and JSON and merges incremental patches
  including `incremental[].items` (`@stream`) in `utils/result.ts:96-207`. Batching is explicitly out
  of scope.
- `ssrExchange` (`exchanges/ssr.ts`) — string-keyed result cache with `isClient` defaulting to
  `!client.suspense`; stores `data` pre-stringified; on the client deletes replayed entries through a
  microtask-batched `invalidateQueue` (`:200-215`). `staleWhileRevalidate` uses a **module-level**
  `Set` shared across exchange instances.
- `subscriptionExchange` — ships no transport; requires a user `forwardSubscription`.
- `retryExchange` 2.0.0 — `initialDelayMs` 1000, `maxDelayMs` 15000, `randomDelay` true,
  `maxNumberAttempts` 2; defaults applied with `||` so `0` is ignored; backoff factor hardcoded
  (`Math.random() + 1.5`); only `error.networkError` retries by default. State lives on
  `operation.context.retry`, untyped.
- `persistedExchange` 5.0.1 — SHA-256 over `stringifyDocument(operation.query)` computed **per
  operation with no cache** (`exchanges/persisted/src/sha256.ts`); miss detection is exact string
  comparison against `'PersistedQueryNotFound'`/`'PersistedQueryNotSupported'`; if no crypto API
  exists the hash is `''` and persistence is skipped without warning.
- `mapExchange`/`errorExchange`, `debugExchange`, `requestPolicyExchange` (rewrites `cache-first` to
  `cache-and-network`, not `network-only`, after a 300 s TTL), `authExchange` 3.0.0 (no HTTP-status
  inspection; delegates to `didAuthError`; `retryQueue` keyed by `operation.key` so same-key
  operations collapse), `contextExchange`, `populateExchange`, `throwOnErrorExchange` (mutates
  `result.data` in place), `refocusExchange` (browser-only), `executeExchange`.

Authoring contract (`docs/advanced/authoring-exchanges.md:215-232`): forward everything you do not
handle including teardowns, call `forward` once, and order synchronous exchanges before asynchronous
ones because the Vue bindings rely on synchronous cache results for first render and Suspense. There
is no registration API, no priority system, and no inter-exchange state visibility beyond injecting
another exchange.

Critical read: the good part is type invariance — one `Operation` in, a stream of `OperationResult`
out, with `stale`/`hasNext` required, which lets cache/retry/auth/persisted each fit in under 300
lines. The costs are real: every exchange filters the full stream, Wonka becomes part of the public
contract, ordering is undocumented global state, `context.*` flags are untyped, and the abstraction
granularity is whole documents — exactly the granularity a compiler exists to refine.
`additionalTypenames` is the receipt for that.

### `@urql/vue` 2.1.1

Full export surface (`packages/vue-urql/src/index.ts`): everything from `@urql/core`, plus
`useQuery`, `useSubscription`, `useMutation`, `useClient`, `useClientHandle`, `provideClient`,
`install` (also default export) — spot-checked. **There is no `useFragment` and no fragment concept**:
`grep -rn useFragment packages/vue-urql/src/` returns nothing, and the only `useFragment` in the repo
is in a React example in the docs (`docs/basics/typescript-integration.md:192`), imported from
graphql-code-generator's `./gql/fragment-masking`. urql's own comparison table marks schema-based safe
partial results `🛑` (`docs/comparison.md:110`).

`useQuery` composes `useRequestState` (refs; `data` is a `shallowRef`) and `useClientState`:

```ts
const teardown = watchEffect(() => {
  source.value = !isPaused.value ? executeRaw() : undefined
})
```

(`utils.ts:66-130`) — a `watchEffect`, deliberately not `watch`, so reactive reads inside `executeRaw`
become dependencies. Suspense is hand-rolled by watching `[fetching, stale]` and resolving when both
settle (`useQuery.ts`, `then`), with an early return to avoid a redundant request during SSR
hydration (comment cites issue #3722; covered by `packages/vue-urql/src/ssr-hydration.test.ts`).

Verified pitfalls: `data` being a `shallowRef` makes any exchange that mutates `result.data` in place
invisible to Vue; the returned object is **thenable**, so returning it from `setup()` makes the
component async (destructure instead); `useMutation` shares one set of refs across overlapping
`executeMutation` calls, so concurrent mutations race; `pause()`/`resume()` silently no-op when the
caller supplied their own readonly ref.

Types: `useQuery<T, V>` has no constraint tying `T`/`V` to the document and `query` accepts
`DocumentInput<Data, Variables>`, a union including plain `DocumentNode`, so inference from a
`TypedDocumentNode` is unreliable. There is no discriminated loading/partial/complete state:
`data: Ref<T | undefined>` plus separate `stale`/`fetching` booleans
(`packages/vue-urql/src/useQuery.ts:115`), so partial data is not expressible in the type.

### Graphcache 9.0.1

Normalized store: `InMemoryData` (`src/store/data.ts:33-64`) holds parallel `records` and `links`
maps, each split into `optimistic` and `base`. Key resolution is `Store.keyOfEntity`
(`src/store/store.ts:130-158`): a `keys` entry wins, else `id`, else `_id`; a falsy/missing
`__typename` yields `null`, which means "embedded in parent" rather than normalized
(`src/operations/write.ts:480-482`). Field keys embed serialized arguments
(`keyOfField`, `src/store/keys.ts`), which is what makes connection pagination addressable.

Change detection is dependency tracking, not diffing: `updateDependencies` records the entity key for
everything except the Query root (`data.ts:442-448`), `cacheExchange.ts:87` inverts that into
`DependentOperations`, and `collectPendingOperations` turns it into reexecuted queries.
`collectMetrics`/`healResult` do not exist; a read-time assembly nulls an uncached field and sets
`ctx.partial = true` only when the field is schema-optional, otherwise it aborts the read
(`src/operations/query.ts:531-543`).

Schema awareness is **an introspection blob at runtime, not generated predicates**:
`schema?: IntrospectionData` parsed by an in-repo `buildClientSchema`
(`src/ast/schema.ts:42-46`), `isInterfaceOfType` deferring to `schema.isSubType`
(`src/ast/schemaPredicates.ts:53-72`). `@urql/introspection` 1.2.1 only provides
`getIntrospectedSchema` + `minifyIntrospectionQuery`, and the latter still returns an
`IntrospectionQuery`, not `{schema, schemaPredicates, scalars}`. `@graphcache/codegen` returns 404 on
npm. The docs point at the third-party `@graphql-codegen/introspection` purely to emit `schema.json`
(`docs/graphcache/schema-awareness.md:118`). Without a schema, fragment matching degrades to a
heuristic that warns (code 16) and answers "all fragment fields are cached"
(`src/ast/shared.ts:131-162`); on the write path every fragment is written when no schema exists
(`shared.ts:255-257`), which can overwrite data.

Updaters: `updates[typename][field](parent, args, cache, info)` (`src/types.ts:834-838`) run during
the write, with the raw result object mutated in place immediately before the call
(`src/operations/write.ts:364-377`), and they also run for optimistic writes. Defining an updater
disables the default typename invalidation for that field (`write.ts:378`).

Optimistic layers are keyed by numeric `operation.key` (`reserveLayer`/`createLayer`/`squashLayer`/
`clearLayer`/`deleteLayer`, `data.ts:558-665`). The resolver type `MakeFunctional<Result>` maps nested
objects to functions and never to promises, so a synchronous return is structurally enforced by the
un-awaited `ensureData(resolver(...))` (`write.ts:303`) rather than documented — "synchronous" does
not appear in `docs/graphcache` or the package source.

Pagination lives in `exchanges/graphcache/src/extras/` (`relayPagination`, `simplePagination`); both
discover pages via `cache.inspectFields`, dedupe edges by resolved node key rather than cursor, and
return `undefined` on a cache miss unless a schema exists.

Documented/verified limits: no `@stream` handling in Graphcache (core parses it; `docs/comparison.md:54`
nevertheless claims `✅`); `@defer` reduces to skip-plus-`hasNext` (`src/operations/query.ts:571`);
partial results require a schema (`docs/graphcache/schema-awareness.md:63`); `additionalTypenames` is
never read by Graphcache; stable `id`/`_id` or a `keys` generator is required or entities stay
embedded (warning 15, `write.ts:418`).

Registry state (`npm view`, live): `@urql/core` 6.0.3, `@urql/vue` 2.1.1,
`@urql/exchange-graphcache` 9.0.1, all `time.modified = 2026-07-23` — which **predates** the checked
out release commit (2026-08-21), so the working tree holds an unreleased changesets bump. Repo: 8,974
stars, **16 open issues / 15 open PRs** (2026-09-12) — by far the lowest issue backlog of any client
surveyed here.

## A3. villus (3.5.2)

1,108 lines of TypeScript in `packages/villus/src` (excluding tests), zero runtime `dependencies`,
peers `graphql` + `vue` only. Head commit 2025-01-20; 810 stars, 18 open issues, 1 open PR.

### Architecture

A `Client` (`client.ts`, 251 lines) with an ordered **plugin array** and a small hook protocol. A
plugin is `(ctx: ClientPluginContext) => void` and may call `ctx.useResult(result, terminate)`,
`ctx.afterQuery(cb)`, and mutate `ctx.operation`. `execute()` builds the operation, runs
`beforeQuery` hooks, calls `fetch`, then `afterQuery` hooks
(`packages/villus/src/client.ts:101-165`). Default plugins are `cache()` and `dedup()`.

The plugin protocol is a strictly weaker version of urql's exchange pipeline: plugins cannot wrap the
result stream or short-circuit asynchronously except by calling `useResult(..., true)`; there is no
teardown/`OperationResult` type beyond `{data, error}`; and subscriptions bypass the pipeline
entirely (`handleSubscriptions.ts` wires `graphql-ws` directly).

### Cache

`packages/villus/src/cache.ts` (83 lines) is a **document-level result map**, not a normalised
cache: `resultCache[key] = { result, tags }`, with `cachePolicy` ∈
`'cache-and-network' | 'network-only' | 'cache-first' | 'cache-only'`
(`src/types.ts:11`). Invalidation is by user-supplied string **tags** (`clearCache(tags)`); mutations
may pass `clearCacheTags`. There is no entity identity, no field-level granularity, no optimistic
layers, and no fragments — the string `fragment` does not occur anywhere in the villus source.

Cache/dedup keys are a **32-bit djb2 hash** of the normalised query string plus
`fast-json-stable-stringify(variables)`:

```ts
export function hash(x: string) { for (h = 5381|0, i = 0, l = x.length|0; i < l; i++) h = (h << 5) + h + x.charCodeAt(i); return h >>> 0 }
export function getQueryKey(operation, ...components) {
  const variables = operation.variables ? stringify(operation.variables) : ''
  const query = normalizeQuery(operation.query)
  return hash(`${query}${variables}${components.join('')}`)
}
```

(`packages/villus/src/utils/query.ts:4-18`). Two consequences: the key depends on the *printed*
document, and hash collisions are possible in principle (32-bit space). `dedup()` keeps a
`pendingLookup` of in-flight promises per key and re-routes the second caller to the first
(`src/dedup.ts`). `normalizeQuery` imports `print` from `graphql`
(`packages/shared/src/utils.ts:1`), so `graphql` is still required at runtime when a
`DocumentNode` is passed, despite the "tiny" positioning.

### API surface and TS inference

`useQuery` (`src/useQuery.ts`) options: `query` (ref/getter/string/DocumentNode), `variables`,
`context`, `cachePolicy`, `fetchOnMount`, `client`, `paused`, `skip`, `tags`, `onData`, `onError`.
Returns `{ data, isFetching, isDone, error, execute, onData, onError, then }` — a `then()` makes it
awaitable in `<script setup>`.

Types are weak by default:

```ts
function useQuery<TData = any, TVars = QueryVariables, TMappedData = TData | null>(
  opts: QueryCompositeOptions<TData, TVars>, mapData = defaultMapper ...
)
```

(`src/useQuery.ts:54-57`). `TData` defaults to `any`, and there is no type test or
`TypedDocumentNode` usage anywhere in the repo: `grep -rn "TypedDocumentNode" --include='*.ts'` over
the villus checkout returns nothing. `DocumentDecoration` with an optional
`__apiType?: (variables: Variables) => Result` (`packages/shared/src/types.ts:3-17`) is the structural
hook that *should* let a `TypedDocumentNode` infer `TData`/`TVars`; **UNVERIFIED** — I could not find
a test or a bundler-free way to confirm inference resolves through the
`string | DocumentNode | DocumentDecoration<TData,TVars>` union, and the `any` default hides a failed
inference.

Also absent: fragment API, normalized cache, optimistic updates, pagination helper, persisted
queries, `@defer`. Present: `useMutation`, `useSubscription` (via `graphql-ws` + a reducer),
file-upload and batching packages, typed plugin system.

### Verdict on villus

Honest positioning from its own README: "This library is meant to be a tiny client without all the
bells and whistles attached to Apollo and its ecosystem". It is a good fetch wrapper with a
document cache. It solves none of the problems a compiler-first fragment client exists to solve, and
its last commit is 20 months old.

## A4. Relay 21 (`relay-runtime` 21.0.1)

Clone head `685744a` (2026-09-11). Relay is the reference implementation for fragment masking, and
the first thing to report is a correction to the usual description of it: **there is no JavaScript
compiler any more.** `packages/relay-compiler/` contains `cli.js`, `index.js`, `README.md` and
`package.json`; `index.js` resolves a prebuilt Rust binary per platform
(`linux-x64/relay`, `macos-x64/relay`, `win-x64/relay.exe`), and the same wrapper shipped as far back
as `relay-compiler@15`. The real compiler source is `compiler/crates/` (47 crates: `relay-transforms`,
`relay-codegen`, `relay-typegen`, …), driven by an explicit ordered transform pipeline in
`compiler/crates/relay-transforms/src/apply_transforms.rs` (~60 stages: extract, IR, validate, mask,
`transform_defer_stream`, `transform_refetchable_fragment`, `required_directive`, `catch_directive`,
flatten, codegen).

### What the compiler emits

A generated artifact carries three payloads in one file (verified from the checked-in Flow fixture
`packages/relay-runtime/mutations/__tests__/__generated__/commitMutationTest1Fragment.graphql.js`):
the **reader AST** (`{"kind":"Fragment","selections":[…],"argumentDefinitions":[],"metadata":null,
"type":"Comment","abstractKey":null}` with `storageKey` on every selection), the **generated types**
(`$data` with only the fragment's own selections, an opaque `$fragmentType` brand, and a `$key` type),
and a `SignedSource` docblock hash to detect hand-edited files. Operations additionally carry the
writer/normalization AST and metadata. TypeScript output is produced by `relay-typegen`; the checked-in
TS fixtures use deliberately un-typeable keys with a leading space:

```ts
export type InlineFragmentKitchenSink$key = {
  readonly " $data"?: InlineFragmentKitchenSink$data;
  readonly " $fragmentSpreads": FragmentRefs<"InlineFragmentKitchenSink">;
};
```

(`compiler/crates/relay-typegen/tests/generate_typescript/fixtures/inline-fragment.expected:107-110`,
verified.)

### How masking is enforced

**Type level.** At a masked spread site the parent's `$data` contains a fragment *reference*, not the
child's fields: `_RefType<Ref>` exposes only `' $fragmentType'`, `_FragmentRefs<Refs>` exposes
`' $fragmentSpreads': FragmentRefs<Refs>` (`packages/relay-runtime/index.d.ts:261-275`). The flow type
is `opaque`; the TypeScript form is structural, relying on the leading-space keys being practically
impossible to type by hand. The hook declares the requirement:

```js
type HasSpread<TFragmentType> = { readonly $fragmentSpreads: TFragmentType, ... }
declare hook useFragment<TFragmentType extends FragmentType, TData>(
  fragment: Fragment<TFragmentType, TData>, key: HasSpread<TFragmentType>,
): TData
```

(`packages/react-relay/relay-hooks/useFragment.js:21-36`).

**Runtime.** Nothing is stripped; masking is a *projection*. A masked spread reads into
`{__id, __fragments: {FragmentName: args}, __fragmentOwner}`; `getSingularSelector` destructures
exactly those keys and builds a selector whose `fragment` node is the **child's** reader AST
(`packages/relay-runtime/store/RelayModernSelector.js:67-116`, verified). The data is then produced by
`RelayReader._traverse`, which starts from the store record and allocates a fresh object
(`packages/relay-runtime/store/RelayReader.js:307-340`, verified): the parent's result object is never
consulted, which is why masking survives refetches, pagination and optimistic replay. If the parent
never spread the fragment, the ref is absent and the runtime returns `null` after a development
warning (`RelayModernSelector.js:124-132`).

`useFragment` (four overloads, `useFragment.d.ts:18-36`) reads via `environment.lookup(selector)` and
re-subscribes with `environment.subscribe(snapshot, cb)`, with a `handleMissedUpdates` path for
updates that land between render and subscribe (`useFragmentInternal_CURRENT.js:246-255,603-637`). It
does **not** return `isMissingData`; missing data suspends (`throw pendingOperationsResult.promise`,
`:563-591`) or surfaces `@required` errors (`:596`).

### Directives that a Vue compiler would need to reproduce

| Directive | Compiler stage (`compiler/crates/relay-transforms/src/`) | Artifact effect | Runtime counterpart |
|---|---|---|---|
| `@argumentDefinitions`/`@arguments` | `apply_fragment_arguments.rs` | `argumentDefinitions`; spread args folded into child variables | `getFragmentVariables`, `RelayConcreteVariables.js` |
| `@refetchable` | `refetchable_fragment.rs` | `metadata.refetch` (`fragmentPathInResult`, generated `node(id:)` operation, `identifierInfo`) | `useRefetchableFragment`, `usePaginationFragment`, `useLoadMoreFunction` |
| `@connection(key:, filters:)` | `transform_connections.rs`, `connections/connection_util.rs` | field rewritten to a handle field; `edges`/`pageInfo` inlined | `ConnectionHandler.getConnection(record, key, filters)`; different `filters` = different connection record |
| `@required(action:)` | `required_directive.rs` | `ReaderRequiredField` carrying `action` | `RelayReader._maybeReportUnexpectedNull`; `handlePotentialSnapshotErrors` |
| `@defer`/`@stream` | `defer_stream.rs` | selections split into deferred/incremental fragments | incremental reads in `RelayReader` |
| `@inline` (`@relay(mask: false)`) | `mask.rs` | spread replaced by an inline fragment with the child's selections | none needed |
| `@alias` on a spread | `fragment_alias_directive.rs` | ref namespaced under the alias | none |

`@refetchable`'s generated metadata is worth seeing because it is the pattern a compiler must emit for
pagination:

```js
"metadata": { "refetch": {
  "connection": null,
  "fragmentPathInResult": ["node"],
  "operation": require('./ClientEdgeQuery_..._node.graphql'),
  "identifierInfo": { "identifierField": "id", "identifierQueryVariableName": "id" } } }
```

(verified in `packages/react-relay/__tests__/__generated__/RefetchableClientEdgeQuery_*_node.graphql.js:39-47`).

Store and GC: `RelayModernStore.js` (there is no `RelayStore.js`), refcounted roots
(`retain(operation)` → disposable), mark-and-sweep collection that restarts if the store was written
during marking (`:888`), and an experimental TTL mode keyed on `fetchTime`. Optimistic updates are a
revert-and-replay model: every rebase builds a fresh sink from the base source and re-executes **all**
applied updaters before publishing (`RelayPublishQueue.js:474-538`), with the documented caveat that a
surviving update after a rollback is not recalculated
(`website/docs/guided-tour/updating-data/imperatively-modifying-store-data.mdx:39-51`). Client-only
state is expressed through schema extensions and Relay Resolvers; the compiler's residue is
`skip_client_directives.rs`, and `@client` no longer appears in the docs.

### What a Vue equivalent would need

1. A compiler-emitted brand at spread positions (`FragmentRefs<'X'>` equivalent).
2. A compiler-emitted **concrete** `$key` alias per fragment. The usual claim that Vue "rejects"
   conditional types is only half right, and this survey measured it with
   `@vue/compiler-sfc@3.5.42`: `defineProps<FragmentType<X>>()` (conditional type as the whole props
   type) throws `Unresolvable type: TSConditionalType`, but
   `defineProps<{ film: FragmentType<X> }>()` compiles, soft-failing to
   `film: { type: null, required: true }`. A generated object alias compiles to
   `film: { type: Object, required: true }`. Emit the alias: it is the only form that gives Vue a real
   runtime prop declaration, and it is exactly what Mearie ships
   (`defineProps<{ user: UserCard_user$key }>()`, §A7).
3. A composable taking a getter and returning `Readonly<Ref<TData | null>>` plus an explicit
   missing-data signal, since Vue has no `throw promise` mount-time suspension.
4. Reader ASTs plus compile-time `storageKey`s so the composable can project from the store without
   parsing documents at runtime.
5. A store-owner marker on the parent value (`__id`/`__fragments` equivalents) carried through props;
   Vue does not strip undeclared keys, so this works, but it means the parent's public value type and
   its runtime shape differ, which the compiler must own.

## A5. gql.tada, graphql-request, typed-document-node, and GraphQL Code Generator

### gql.tada 1.11.3

Inference is entirely type-level: a template-literal tokenizer (`src/tokenizer.ts`) and parser
(`src/parser.ts:405 parseDocument<In>`) feed selection typing (`src/selection.ts:165,270`) and variable
inference (`src/variables.ts:113`), producing a `TadaDocumentNode` (`src/api.ts:427`). The schema
enters the type system as an introspection JSON *type* merged into the `setupSchema` interface
(`src/api.ts:83-85`), with the root tag declared as `const graphql: initGraphQLTada<setupSchema> =
initGraphQLTada()` (`src/api.ts:640`) — there is no `setupSchema()` function.

Masking exists and is on by default **at the type level only**:

```ts
type makeFragmentRef<Document> =
  Document extends FragmentShape<infer Definition, infer Result>
    ? Definition['masked'] extends false ? Result
      : { [$tada.fragmentRefs]: { [Name in Definition['fragment']]: Definition['on'] } }
    : never
```

(`src/namespace.ts:82-91`), with `readFragment` (`src/api.ts:563-638`) and `maskFragments`
(`src/testing.ts:162-196`) implemented as runtime identity functions — `maskFragments` is literally
`return data`. Data is never stripped.

Costs, from its own repo: the language-service plugin is load-bearing (the CLI's type check imports
`getGraphQLDiagnostics` from `@0no-co/graphqlsp/api`, `packages/cli-utils/src/commands/check/thread.ts:6`),
argument-level validation is not in the type machinery at all, and the docs concede type checking
"will get slower and slower as your codebase grows" (`website/get-started/workflows.md:227-243`) while
recommending `.d.ts` output over `.ts` "to increase TypeScript inference performance"
(`website/reference/config-format.md:224-227`). There is no build-time document optimization: no
persisted-query hashing, no field dedup, no precompiled documents. 2,972 stars; 17 open issues;
`gql.tada` 1.11.3 published 2026-07-25 with 3.59 M monthly downloads; 2,639 B gzip for the runtime
package, 54,459 B gzip for `@0no-co/graphqlsp`.

### graphql-request 7.4.0

A fetch wrapper, no cache: a grep over all 35 `src/` files for `normaliz|entitystore|queryCache|
dataStore|cache` finds only hits about coercing boxed `String` documents. `GraphQLClient` holds a URL
and request config (`src/legacy/classes/GraphQLClient.ts:25-29`), the transport is
`params.fetch ?? fetch` (`runRequest.ts:220-221`), and the API is `request`, `rawRequest`,
`batchRequests`. Errors: `ClientError extends Error`, thrown for non-2xx and for 2xx bodies containing
`errors` when `errorPolicy === 'none'`; partial data survives on `err.response.data`. 6,117 stars,
59 open issues, repo renamed to `graffle-js/graffle` (v8 is a different, larger project).
2,824 B gzip. Note: the local clone at `/tmp/hv-research/graphql-request` tracks the renamed repo and
its `bundle-sizes/` directory belongs to graffle v8, not to graphql-request v7 — v7 source was read
from unpkg by the source survey.

### `@graphql-typed-document-node/core` 3.2.0

Types only: `DocumentTypeDecoration` with a phantom `__apiType?: (variables: TVariables) => TResult`,
`TypedDocumentNode`, `ResultOf`, `VariablesOf`. No masking, no cache, no runtime. Last published
2023-03-20, yet 65.4 M monthly downloads — it is the de-facto type contract every codegen path emits
against, which is why a new client should accept `TypedDocumentNode`-shaped documents even when it
emits its own artifacts.

### GraphQL Code Generator: the Vue generators and the masking precedent

- `@graphql-codegen/typescript-vue-apollo` 5.0.1 (2026-04-19, 137 k/month) emits per-operation
  `useXQuery` wrappers, i.e. reactive boilerplate generated to compensate for a runtime-first client.
  `@graphql-codegen/typescript-vue-urql` 4.0.1 (22 k/month) does the same for urql. Both are alive and
  both generate *runtime* wrappers rather than artifacts.
- The `client-preset` 6.1.3 (25.8 M/month) **does** mask by default (`fragmentMasking !== false`,
  `packages/presets/client/src/index.ts:162`) using `' $fragmentName'` / `' $fragmentRefs'` markers
  (`fragment-masking-plugin.ts:4-13`), and its generated `useFragment` is a runtime no-op
  (`return fragmentType as any`). Its masked output shape is

```ts
masked: ( { id: string } & { ' $fragmentRefs'?: { 'User_MeFragment': User_MeFragment } } )
```

  (`packages/presets/client/tests/client-preset.spec.ts:558-561`). Fields under
  `... on X @skip(if: $skip)` become optional (`client-preset.fragment-masking.spec.ts:850`), and the
  generated `__typename`-discriminated unions come with no narrowing helper. The bare
  `typed-document-node` plugin emits no masking at all.
- This is the precedent to beat: the ecosystem's most-used codegen already does type-level masking,
  which is exactly why a Vue client must do **runtime** masking to be worth adopting.

## A6. Houdini 2.0.10 (Svelte/React, compiler-first) and KitQL (dead as a GraphQL client)

### Houdini: the closest thing to the target design, and it is not TypeScript any more

Clone head `00402734` (2026-09-08, repo `HoudiniGraphql/houdini`; `AlecAivazis/houdini` 301-redirects).
`packages/houdini/src/codegen/` **does not exist**; the compiler is Go under
`packages/houdini-core/plugin/` (121 `.go` files). It runs as **separate OS processes sharing a SQLite
file**, spawned by `packages/houdini/src/lib/codegen.ts:531` with `--database db_file`; plugins may be
native binaries, Node scripts, or `.wasm`. Extraction is textual: regexes over file contents
(`plugin/documents/processFile.go:176-183`), with `.graphql`/`.gql` files taken whole. The Svelte vite
plugin then rewrites each `graphql()` tag into a store constructor
(`packages/houdini-svelte/package/vite/transform/tags.ts`).

**What an artifact contains** (`plugin/documents/artifacts/selection.go:479-521`, verified; a real
fixture is asserted in `selection_lists_test.go`):

```js
const artifact = {
  "name": "TestQuery", "kind": "HoudiniQuery",
  "hash": "dc502dd533f31553a3c311a7aaa782d82f81d7f7a8816d5095f96584a7600004",
  "raw": `query TestQuery($value: String!) { users(...) { firstName __typename id } }`,
  "rootType": "Query", "stripVariables": [] as Array<string>,
  "selection": { "fields": { "users": { "type": "User", "keyRaw": "users(...)",
      "list": {...}, "selection": { "fields": {
        "__typename": {...}, "firstName": {..., "visible": true}, "id": {...} } },
      "filters": {...} } } },
  "pluginData": {},
} as const
export default artifact
```

`kind` ∈ `HoudiniQuery | HoudiniFragment | HoudiniMutation | HoudiniSubscription`. Optional blocks
include `refetch`, `operations`, `dedupe`, `plural`, `endpoint`, `session`, `input`, `policy`,
`partial`, `optimisticKeys`, then the generated TypeScript. `hash` is a **precomputed sha256 of the
printed document** (`artifacts/print.go:439`,
`fmt.Sprintf("%x", sha256.Sum256([]byte(content)))`), also appended as `HoudiniHash=<hash>`.
`selection` is a declarative tree interpreted at runtime (`CacheInternal.writeSelection`,
`getSelection`) — **there is no reader/writer AST**, unlike Relay.

**Masking is on by default and enforced in both places** (this is the key finding for our design):

- Config: `defaultFragmentMasking` defaults to `"enable"` (`docs/shared/01-core/01-config.mdx:48`);
  per-spread `@mask_enable`/`@mask_disable` (`plugins/graphql/conventions.go:37-39`), resolved by
  `spreadDisablesMasking` (`artifacts/typescript/documents.go:45-56`).
- Types: masked spreads contribute only a phantom marker,
  `readonly " $fragments": { MaskUserInfo: {} }` (`artifacts/typescript/masking_test.go`), with
  `export const fragmentKey = ' $fragments'` as a real runtime property
  (`packages/houdini/src/runtime/types.ts:377`) carrying `{values, parent, loading}`.
- Runtime read: `getSelection` skips invisible fields —
  `if (!visible && !ignoreMasking && !fullCheck) { continue }`
  (`packages/houdini/src/runtime/cache/index.ts:1251`) — and withholds them from the result
  (`const fieldTarget = visible || ignoreMasking ? target : {}`).
- The fragment store re-reads from the cache specifically to apply masking, which is the single most
  transferable mechanism in this survey (verified first-hand,
  `packages/houdini-svelte/runtime/stores/fragment.ts:129-137`):

```ts
// on the client, we want to ensure that we apply masking to the initial value by
// loading the value from cache
if (loading || (initialValue && parent && isBrowser)) {
  data = cache.read({ selection: this.artifact.selection, parent, variables, loading }).data as _Data
}
```

**Cache**: normalized records keyed `${type}:${id}` with root `_ROOT_`; field keys from
`runtime/key.ts` (`computeKey` sorts args), variables interpolated by `evaluateKey`; embedded objects
stay inline. Public API: `write`, `read`, `subscribe`, `unsubscribe`, `list`, `delete`,
`markTypeStale`, `markRecordStale`, `refresh`, `refreshAll`, `serialize`, `hydrate`, `clearLayer`,
`reset`. There is **no `cache.modify`**; list mutation is `cache.list(name, parentID)` returning a
`ListCollection` (`cache/lists.ts:652-701`). Subscriptions are
`Map<recordID, Map<fieldKey, {selections, referenceCounts, maskedParentSelections, ...}>>`
(`cache/subscription.ts`), built by walking the artifact selection; masked fields register in a
**non-notifying** masked-parent bucket that still participates in containment lookups, feeding
`cache.refresh(id | ids)` (`cache/index.ts:200-235`). Optimistic layers live in `cache/storage.ts`
(`class Layer` with an `optimistic` flag, `createLayer`, `clearLayer`); optimistic layers are never
written through to base.

**Directives** (complete list from `plugins/graphql/conventions.go`): `list`, `paginate`, `prepend`,
`append`, `dedupe`, `optimisticKey`, `allLists`, `parentID`, `includeListID`, `listID`, `when`,
`when_not`, `arguments`, `with`, `cache`, `mask_enable`, `mask_disable`, `loading`, `required`,
`refetch`, `plural`, `refetchable`, `endpoint`, `session`, `componentField`,
`__houdini__runtimeScalar`, plus GraphQL's `include`/`skip`. List operations generate suffixed
documents (`_insert`, `_remove`, `_toggle`, `_delete`, `_upsert`, `_update`) in `plugin/lists/`.
`@required` is a type-level device: it emits the sentinel
`__typename: "@required field missing; don't match this"` (`cache/index.ts:1477`) so impossible
variants cannot be narrowed into.

**Pagination**: `@paginate` on a field or `@refetchable` on a fragment makes the compiler synthesise
`<Name>_Pagination_Query` / `<Fragment>_Refetch_Query` (`plugin/lists/paginationDocuments.go`,
`refetchableDocuments.go`) and attach `refetch: {path, method: cursor|offset, pageSize, embedded,
targetType, paginated, direction, mode}` to the artifact (`selection.go:1861-1875`); the runtime has
`cursorHandlers`/`offsetHandlers` and `extractPageInfo(data, path)` (`runtime/pageInfo.ts`).

**SSR and streaming**: SvelteKit SSR goes through SvelteKit's own `load` (`store.fetch({event})` in
`+page.ts`), not through cache serialisation; `cache.serialize()`/`hydrate()` is wired up **only on the
React side** (`packages/houdini-react/runtime/hooks/useQueryHandle.ts:204-213`) and no matching call
exists under `houdini-svelte`. **`@defer` is not supported at all**: `grep -rn "@defer"` across
`.ts`/`.go`/`.md`/`.mdx`/`.svelte` returns zero results.

**Types**: appended to the artifact file by `artifacts/typescript/documents.go` (59 KB), emitting
`<Name>$input`, `<Name>$result`, `<Name>$optimistic` and a wrapper
`export type <Name> = { readonly "result": <Name>$result | undefined }`; typed store classes are
generated per document in `packages/houdini-svelte/plugin/generate/stores.go` and re-exported from
`$houdini`. Version skew worth noting: `houdini@2.0.10` and `houdini-svelte@3.0.5` ship together while
`houdini-core@2.0.8` is the compiler workspace package. 985 stars, 6 open issues, last push
2026-09-11, 20,751 monthly downloads for `houdini` (bundlephobia returned HTTP 422 / `bun:sqlite`
BuildError, so no gzip figure; `houdini-core` unpacked is 106,832 B).

### KitQL: not a GraphQL data layer any more

KitQL's GraphQL client and codegen were **deleted in commit `fe5cab9b` (2022-07-20, "rmv client /
codegen")**; the npm packages `@kitql/client` 0.5.12 and `@kitql/graphql-codegen` 0.5.4 were last
published 2022-07-04 and carry `deprecated: 'check @kitql/all-in'`. `packages/all-in/README.md:10` says
"`@kitql/all-in` is DEPRECATED", and the monorepo's 2022 migration post says to use Houdini
(`the-guild.dev/graphql/hive/blog/houdini-and-kitql`). The package `kitql` does not exist on npm (404).
Current published packages are Vite plugins and helpers (`vite-plugin-kit-routes@1.0.6`,
`@kitql/helpers@0.8.15`, …). Its old cache was never normalized: the deleted
`packages/client/src/lib/toExport/cache/InMemoryCache.ts` keyed on operation name plus serialized
variables. Treat KitQL as a negative data point, not prior art.



## A7. Mearie (`@mearie/vue` 0.5.1) — the design we were about to build already exists

`devunt/mearie` (clone head `1a6ab4d`, 2026-08-05). This is the most important prior-art finding in the
survey: Mearie is a **compiler-first, fragment-first, runtime-masking** client for Vue/React/Svelte/Solid
whose architecture matches the target design almost point for point. It is also 0.5.x with 29 stars and
348 monthly downloads of `@mearie/vue`.

**Compiler.** Rust, not TypeScript: `crates/native` (`mearie-native`, `crate-type = ["cdylib","rlib"]`,
`napi` v3) does lexing, parsing, validation, transformation and typegen (`crates/native/src/`:
`graphql/{lexer,parser,ast}`, `validation`, `transformation`, `codegen/generators/{types,runtime,module}.rs`
= 1582 + 1171 + 1413 lines). The JS side only globs files, extracts SFC `<script>` blocks and writes
output (`packages/codegen/src/{parsers,glob,writer}.ts`). Exactly three napi functions
(`crates/native/src/ffi/napi.rs:36-96`): `extractGraphQLSources`, `extractGraphQLSourcesFromDocuments`,
`generateCode`, with the entire codegen config being `{ scalars?: Record<string,string> }`. Five platform
binaries are published (`@mearie/native-darwin-arm64` 2.24 MB unpacked, `-linux-x64-gnu` 2.56 MB,
`-win32-x64-msvc` 1.95 MB, …); there is **no wasm and no musl target**, so codegen is native-only with no
fallback for Alpine or glibc-less CI.

**What it emits** into `.mearie/` (`graphql.js`, `graphql.d.ts`, `types.d.ts`), served to apps as the
`$mearie` Vite virtual module. Real snapshot output (`crates/native/src/pipeline/snapshots/
…fragment_basic_types.snap`):

```ts
export type UserInfo$data = { email?: $Nullable<$Scalars["String"]>; name: $Scalars["String"]; };
export type UserInfo$key = $FragmentRefs<"UserInfo">;
export type GetUser$data = { user?: $Nullable<{ id: $Scalars["ID"]; } & $FragmentRefs<"UserInfo">>; };
export type $Schema = $SchemaMeta<{ scalars: {}; entities: { User: { keyFields: { id: $Scalars["ID"] }; … } }; queryFields: "user"; }>;
```

So the parent's type at a spread position carries `$FragmentRefs<"UserInfo">`
(`packages/shared/src/types.ts`, a phantom `' $fragmentRefs': Record<T,true>`) and the child prop is a
concrete `UserInfo$key` alias — exactly the pattern §A4 says Vue needs. Entity key fields are emitted
into `$Schema` and drive normalization at runtime.

The runtime artifact is the reader **and** writer AST plus the precomputed printed string:

```js
export const $GetUser = { name: "GetUser", body: "query GetUser { user { __typename id ...UserInfo } }…",
  kind: "query", selections: [{ kind: "Field", name: "user", type: "User", nullable: true,
    selections: [{kind:"Field",name:"__typename"},{kind:"Field",name:"id",type:"ID"},
      { kind: "FragmentSpread", name: "UserInfo", selections: [/* inlined */] }] }] };
export const artifactMap = { "\n            query GetUser {\n …": $GetUser, … };
export const graphql = (artifact) => artifactMap[artifact];
```

**No hashes, no storage keys and no persisted-query ids are emitted.** Field and entity keys are computed
at runtime (`makeEntityKey` = `` `${typename}:${keyValues.join(':')}` ``,
`packages/core/src/cache/utils.ts:13`), and `artifactMap` is keyed by the **raw template-literal text,
whitespace included** — fragile as an identity, though safe in practice because the Vite plugin rewrites
the tags itself.

**Runtime masking: enforced, not just typed** (verified in source). `useFragment`
(`packages/vue/src/use-fragment.ts:78-90`) reads through `client.executeFragment(fragment, refValue)`,
which stashes the prop object as `metadata.fragment.ref` (`packages/core/src/client.ts:180-198`); the cache
exchange projects from the store (`packages/core/src/exchanges/cache.ts:133-159`) via
`cache.subscribeFragment(artifact, ref, listener)` (`cache/cache.ts:245`). Crucially, when denormalizing the
*parent*, the spread's inner projection is computed **only to register dependencies and its data is
discarded**:

```ts
} else if (selection.kind === 'FragmentSpread') {
  if (storageKey !== null && storageKey !== RootFieldKey) {
    fields[FragmentRefKey] = storageKey;
    fields[FragmentVarsKey] = { ...existing, [selection.name]: merged };
    if (accessor) {
      const inner = denormalize(selection.selections, storage, { [__ref]: storageKey }, variables,
        options?.trackFragmentDeps === false ? undefined : accessor, options);
```

(`packages/core/src/cache/denormalize.ts:88-105`). The parent's object therefore contains a
`__fragmentRef` storage key, never the child's fields. Two verified-by-code exceptions: composite objects
with no entity key stay inline and are returned verbatim (`if (!isFragmentRef(fragmentRef))` short-circuits,
`exchanges/cache.ts:148-150`), so **keyless objects are not masked**; and without `cacheExchange` the
fallback `fragmentExchange` hands the raw `{__fragmentRef, __fragmentVars}` object to the component,
contradicting the docs' "cache is completely optional".

**Cache.** Normalized storage typed `Record<StorageKey, Fields>` with `StorageKey = EntityKey | '__root'`
and `EntityKey = \`${string}:${string}\``, plus `EntityLinkKey = '__ref'`, `FragmentRefKey = '__fragmentRef'`
and `FragmentVarsKey = '__fragmentVars'` (`cache/types.ts`, `cache/constants.ts`). Entity identity comes
from schema metadata
(`normalize.ts:47-59` reads `entityMeta.keyFields`), not from an id heuristic, and links are
`{ __ref: entityKey }`. Optimistic writes are a copy-on-write per-field stack with rollback
(`cache/optimistic.ts` `OptimisticStack.push(key, changes)`). Also present: typed invalidation targets,
entity/field invalidation, `extract()`/`hydrate()` for snapshots, and field-level dependency cursors
driving `set`/`splice`/`swap` patch notifications. There is **no `cache.modify`**.

**Exchanges** are explicitly derived from urql — `ACKNOWLEDGMENTS.md` says the stream system and core "are
derived from urql and its underlying stream library Wonka", and the stream layer is a re-implementation
(no `wonka` dependency). The type differs from urql's: an exchange returns a *named* result object that can
carry a typed `extension`, which is how `client.extension('cache')` works:

```ts
export type ExchangeResult<TName…> = { name: TName; io: ExchangeIO } &
  (TName extends keyof ExchangeExtensionMap<TMeta> ? { extension: ExchangeExtensionMap<TMeta>[TName] } : {});
export type ExchangeIO = (operations: Source<Operation>) => Source<OperationResult>;
```

Composition is `reduceRight` with `share()` on both sides (`packages/core/src/compose.ts`), and the client
wraps the user array as
`[requiredExchange(), scalarExchange(), ...config.exchanges, fragmentExchange(), terminalExchange()]`
(`client.ts:84-89`). The named-extension idea is a genuine improvement on urql's anonymous array, and it is
the only place in this survey where an exchange can expose typed state to the rest of the app.

**Vue bindings.** `useQuery`/`useSubscription` return `Ref`s with `previousData` (the last result from a
*different* variable set, `observer.ts:70-76`); `useMutation` returns a **tuple**
`[execute, {data, loading, error, metadata}]`; `useFragment` returns a **getter object**
(`{ get data() {...} }`), so destructuring silently loses reactivity and the same component mixes
`movie.data.title` with `query.data.value?.x`. Query data is wrapped in Vue `reactive()` and cache patches
are applied mutably, i.e. deep proxying of result trees, in contrast to the `shallowRef` choice made by
`@vue/apollo-composable` and `@urql/vue`. A missing fragment read throws a bare
`Error('Fragment data not found')` from inside a getter rather than surfacing a typed error.

**What Mearie does not have**: no SSR of any kind in `packages/vue/src` (grep for
`ssr|Suspense|onServerPrefetch|async setup|useSSRContext` returns 0 hits; `examples/vue` is a Nuxt app that
merely installs the plugin), no pagination/list merging or `@connection` equivalent (its docs concede
"Loading more results creates a new cache entry instead of appending"), no `@defer`/`@stream`, no persisted
queries, no React Suspense despite the docs claiming it, and several doc claims the code contradicts
(cache-only "throws" when it returns `data: null`; `graphql.d.ts` emits a type-only builder API that
`graphql.js` does not implement). 69 Vitest files (core 49, vue 5; codegen 0) plus 502 Rust tests and 159
`insta` snapshots; the cache/normalizer is the best-covered area (`cache.test.ts` 246 KB,
`denormalize.test.ts` 174 KB). 29 stars, 1 open issue, 283 commits; version skew across exact-pinned 0.x
lines (`mearie@0.1.8`, `@mearie/core@0.8.1`, `@mearie/vue@0.5.1`). Measured bundle: **39,631 B raw /
13,001 B gzip** for core plus all four Vue composables with `vue` external (esbuild, this survey's method),
excluding the native compiler. Its own docs say: "Is Mearie production-ready? No. … Use it for side projects
and experimentation, but not for production applications yet."

## A8. Others worth knowing

### `@nuxtjs/apollo` 5.0.0-alpha.16 (2026-01-09)

987 stars, 142 open issues, 36 open PRs. The SSR integration is **not** Apollo's cache serialisation:
`useAsyncQuery` wraps Nuxt's `useAsyncData` under a key derived from the printed document, variables
and client id:

```ts
const key: string = args?.[0]?.key || hash({ query: print(query), variables: unref(variables), clientId })
const fn = () => clients![clientId!]?.query<T>({ query, variables: unref(variables), ...(cache && { fetchPolicy: 'cache-first' }), context }).then(r => r.data)
```

(`src/runtime/composables.ts:170-179`). Two lessons: (a) SSR data transfer reuses the framework's
payload mechanism (Nuxt payload) rather than a bespoke serializer, keyed by document + variables;
(b) `useAsyncQuery` returns `r.data` only and discards the Apollo cache — the Apollo normalized cache
is bypassed for SSR-fetched route data. Still alpha after years; the module's own issue count (142)
is larger than urql's entire repo.

### `rstore` 0.8.4 (`Akryum/rstore`) — not a GraphQL client, but relevant

449 stars, active (head commit 2026-09-10). A local-first Vue/Nuxt store with a **normalized
reactive cache** (`packages/core/src/store.ts`, `collection.ts`, `cache.ts`, `tombstone.ts`,
`sync.ts`), a plugin protocol (`packages/core/src/plugin.ts`) and a Nuxt DevTools integration
(`packages/devtools`). It has no GraphQL plugin: `find . -type f -name '*graphql*'` returns nothing,
and its data sources are `directus`, `drizzle`, `monospace`. It matters for two reasons: it proves a
normalized, reactive, framework-native cache for Vue is practical and shippable in ~1.2k lines of
core code, and it shows the DevTools integration path (a Vite plugin + a devtools package) that a new
Vue GraphQL client would be expected to provide.

### `vue-apollo` v3 (legacy)

Still 286,621 downloads/month on npm despite being the Vue 2 / Apollo 2-era option API. Nothing in
this survey should be designed for it.

### `@vue/apollo-option`, `@vue/apollo-util` (4.2.2, 2025-03-11), `@vue/apollo-ssr` (4.2.3, 2026-07-06)

Published but absent from the current repo tree; `@vue/apollo-ssr` has 5,804 downloads/month, i.e.
SSR with Vue + Apollo is a niche-within-a-niche. The SSR package is 8.9 kB unpacked.

---

# B. Capability matrix

Legend: **Y** = supported and verified in source, **P** = partial/caveated (see note), **N** = absent,
**T** = types only, no runtime enforcement. Sizes are minified + gzip for a *realistic entry point*,
measured in this survey with esbuild 0.28.2 (`--bundle --minify --format=esm --target=es2022`,
`vue`/`graphql` external) so they answer "what does the app ship", not "what is the package's default
entry" — the bundlephobia whole-package numbers are in the appendix.

| Client | Normalized cache | Masking (type / runtime) | Compiler or codegen | Pagination | Optimistic | Subscriptions | SSR | Zero-config TS | Measured gzip | `@defer`/`@stream` incl. SSR | Extension points |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **Apollo Client 4.3 + `@vue/apollo-composable` 5.0.0-alpha.4** | Y, `__typename:id`, `possibleTypes` hand-supplied | Y / Y **only with `dataMasking: true`**, and `useFragment` is alpha-only | N (external graphql-code-generator + manual `TypeOverrides` augmentation) | P: `fetchMore` + per-field `keyArgs`/`merge` policy, silent list duplication if missed | Y (layer stack, synchronous response) | Y (`useSubscription` + `split` link) | Y (`onServerPrefetch`, cache payload); Nuxt path bypasses the cache | P: codegen required for usable types | **61,096** (client + cache + HttpLink + `useQuery`) | P: `@defer` works; SSR needs `awaitComplete`, which the docs say negates the benefit | Link chain (classes/functions, request-only); cache `typePolicies`; alpha exposes six peers incl. `rxjs` |
| **urql 6.0.3 + `@urql/vue` 2.1.1** | Y via graphcache 9.0.1 (separate package); document cache has no entity model | N / N (no `useFragment` anywhere) | N; schema awareness is a runtime introspection blob (`schema?`), `@graphcache/codegen` does not exist | P: `relayPagination`/`simplePagination` extras; edge dedup by node key, `undefined` on cache miss without schema | Y (numeric-keyed layers; resolver must be synchronous, undocumented) | Y (`useSubscription` + a user-supplied transport) | Y (`ssrExchange`, string-keyed result cache, microtask-batched replay) | N: `data: Ref<T\|undefined>`, inference from `TypedDocumentNode` unreliable | **10,683** core+vue; **17,986** with graphcache | N in graphcache (`@stream` unhandled, `@defer` = skip + `hasNext`) despite the docs' `✅` | Exchanges: `(input) => (ops$) => results$`, `reduceRight`, teardown as data; ordering is convention, context flags untyped |
| **villus 3.5.2** | N: document-level result map + string tags | N / N | N | N | N | Y (`graphql-ws` + reducer) | N | N: `TData = any` by default; no `TypedDocumentNode` usage or type test in the repo | **4,071** | N | Plugins with `useResult`/`afterQuery` hooks (cannot wrap streams); `fetch` layer replaceable |
| **Relay 21** | Y, refcounted roots + mark/sweep GC | Y (opaque Flow brand / structural TS keys) / Y (projection read) | Y: Rust compiler ships reader + writer ASTs, `storageKey`s, `metadata.refetch`, typegen | Y: `@connection(key, filters)` + `usePaginationFragment` | Y (revert-and-replay; updaters must be idempotent) | Y | Y (React-oriented) | Y once compiled, but you must run the compiler and the Babel plugin | **50,419** relay-runtime | Y: `@defer`/`@stream` compiled into incremental fragments | Compiler transforms are the extension point; store writes go through `@updatable`/`commitLocalUpdate` |
| **Houdini 2.0.10 (Svelte/React)** | Y, `${type}:${id}`, artifact-driven subscriptions per `(recordID, fieldKey)` | Y (`$fragments` marker) / **Y** (`getSelection` skips `visible: false`; `FragmentStore` re-reads from cache) | Y: Go compiler (napi-free, SQLite pipeline) emits artifact `{name,kind,hash,raw,selection,refetch,…}` + TS | Y: `@paginate`/`@refetchable` synthesise `_Pagination_Query`/`_Refetch_Query` | Y (storage layers, `optimisticKeys`) | Y (`SubscriptionStore` + websocket plugin) | P: SvelteKit `load` + `initialValue`; `serialize()`/`hydrate()` wired only on React | Y: artifact types emitted, no codegen config to hand-write | **UNVERIFIED** (`bun:sqlite` breaks bundlephobia; `houdini-core` unpacked 106,832 B) | **N: zero `@defer` references in the repo** | Compiler plugins as executables/wasm; `cache.list` collections; no `cache.modify` |
| **Mearie 0.5.1 (`@mearie/vue`)** | Y, schema-driven `keyFields`, `__ref` links, CoW optimistic stack, `extract`/`hydrate` | Y (`$FragmentRefs<"X">` markers, `X$key` alias) / **Y** (`__fragmentRef` + `subscribeFragment` projection) | Y: Rust + napi compiler (`generateCode`) emits `types.d.ts`/`graphql.d.ts`/`graphql.js` with a shared reader/writer selection IR | N; its docs admit lists do not merge and pagination creates a new entry | P: metadata-only, you must supply the full `optimisticResponse` | Y (pluggable `SubscriptionClient`, no built-in transport) | N: zero SSR/Suspense hits in `packages/vue/src` | Y for data/variables once generated; `$key` props are phantom-typed | **13,001** (core + 4 composables) | N | urql-derived exchanges with a **named, typed `extension`** per exchange (the best extension design in the survey) |
| **gql.tada 1.11.3** | N | Y / N (`maskFragments` is `return data`) | N (TS language-service plugin + CLI, no artifacts) | N | N | N | N | Y: full inference with zero codegen, at the cost of editor plugin + slower `tsc` | **2,639** runtime; 54,459 for GraphQLSP | N | `TadaDocumentNode` is accepted by other clients; no runtime extension point |
| **graphql-request 7.4.0** | N | N / N | N | N | N | N | N | Y via `TypedDocumentNode` only | **2,689** | N | `fetch` override only |
| **`@graphql-codegen/client-preset` 6.1.3** (not a client) | n/a | Y / N (generated `useFragment` is `return fragmentType as any`) | Y (codegen, per-project config) | N | N | N | N | Y with a codegen step | build-time only (`@graphql-codegen/cli` 501,156 gzip) | n/a | Plugin/preset system |
| **`@nuxtjs/apollo` 5.0.0-alpha.16** (integration, not a client) | inherits Apollo | inherits Apollo | N | inherits | inherits | inherits | Y: `useAsyncData` keyed on `hash(print(query), variables, clientId)`; returns `r.data`, bypassing Apollo's cache | P | n/a | N | Nuxt hooks (`apollo:auth`, `apollo:error`) |
| **rstore 0.8.4** (no GraphQL) | Y, normalized, reactive, with tombstones/offline/sync | n/a | N | P (collection queries) | Y (local-first mutations) | P (realtime plugins) | Y (Nuxt) | Y | UNVERIFIED | n/a | Plugin protocol + Vue DevTools package |

Cross-cutting facts that belong in the matrix but not in a cell:

- **Nobody in Vue ships `possibleTypes`/abstract-type maps generated from the schema.** Apollo requires
  a hand-written map or the `fragment-matcher` codegen (`docs/source/data/fragments.mdx:464`); graphcache
  degrades to a heuristic without introspection (`src/ast/shared.ts:131-162`); Relay and Mearie generate
  entity metadata (`keyFields`, interface/union resolution) from the schema. Mearie emits
  `$Schema.entities[].keyFields`; that is the pattern to copy.
- **Nobody in Vue precomputes document hashes.** Houdini embeds a sha256 per artifact; Relay embeds
  `storageKey`s; Apollo/urql/villus/Mearie all compute identity at runtime (Apollo from
  `print(serverQuery)`, urql/villus from a djb2 hash, Mearie from the raw template-literal text and
  `name:variables`).
- **Only Mearie and Mearie-style designs make `$key` props real:** in Apollo/graphql-codegen the masked
  ref is a type-only phantom, so passing the wrong entity is a compile-time non-event and a runtime
  surprise.

---

# C. UNSOLVED PROBLEMS

Ranked by (1) how badly the Vue ecosystem lacks it, (2) whether a compiler-first library is the
right owner, (3) strength of the evidence. The top five are the ones to build on.

### C1. Runtime-enforced fragment masking does not exist in any mainstream Vue client

Everything except Relay and Houdini hides fields in *types only*; the data still flows through the
parent's result object, so nothing stops a team from reading a sibling fragment's field, and nothing
survives a refetch, a pagination append or an optimistic replay.

- Apollo Vue's `useFragment` never reads a fragment selection; it resolves an entity through
  `cache.identify()` and calls `client.watchFragment()`
  (`packages/vue-apollo-composable/src/useFragment.ts:275-285,370-374`), and it only exists in
  `5.0.0-alpha.4`. Stable `4.2.2` has no fragment API at all and peers on Apollo 3.
- `@urql/vue` has no `useFragment` and urql has no fragment-ref concept
  (`grep -rn useFragment packages/vue-urql/src/` → nothing; `docs/comparison.md:110` marks the
  capability `🛑`).
- villus has no fragment concept (`grep -rn fragment packages/*/src` → nothing).
- gql.tada's masking is types-only by construction: `maskFragments` and `readFragment` are identity
  functions (`src/testing.ts:162-196`, `src/api.ts:563-638`), and graphql-code-generator's client
  preset generates `useFragment` as `return fragmentType as any`.
- The two real implementations both do a **projection read**: Relay's
  `RelayModernSelector.getSingularSelector` turns `{__id, __fragments, __fragmentOwner}` into a
  selector carrying the child's reader AST and `RelayReader._traverse` reads a fresh object from the
  store (`packages/relay-runtime/store/RelayReader.js:307-340`); Houdini does the same thing outside
  React, in a Svelte store (verified first-hand):

```ts
// packages/houdini-svelte/runtime/stores/fragment.ts:129-137
// on the client, we want to ensure that we apply masking to the initial value by
// loading the value from cache
if (loading || (initialValue && parent && isBrowser)) {
  data = cache.read({ selection: this.artifact.selection, parent, variables, loading }).data as _Data
}
```

Houdini's compiler emits the `selection`; the runtime reads only those fields out of the normalized
cache and subscribes the store to that selection. **No mainstream Vue client does this.** Mearie does
(verified in §A7: `denormalize` writes `__fragmentRef` and discards the child projection), and it is
0.5.x with 29 stars and 348 monthly downloads of `@mearie/vue`. So the gap is not "nobody has the
design"; it is "nobody has a maintained, framework-integrated, adopted implementation".

### C2. Type-level masking requires an external codegen plus manual wiring in Apollo, and the two masking systems are mutually exclusive

Apollo Client 4 added runtime masking, but masked *types* depend on graphql-code-generator's
`FragmentType` format: "If you aren't using GraphQL Codegen to generate your types, or your types are
generated in a different format, the type implementations built into Apollo Client might be
incompatible which results in inaccurate types" (`docs/source/data/fragments.mdx:1668`). Setup is
three manual steps: run `@graphql-codegen/client-preset`, disable the preset's own masking, and add
`declare module '@apollo/client' { interface TypeOverrides extends GraphQLCodegenDataMasking.TypeOverrides {} }`
(`packages/docs/data/typescript.md:239-251`); the preset's masking and Apollo's masking "can't" be
used simultaneously (`docs/source/data/fragments.mdx:1364`). A compiler that emits runtime and types
from one source removes this class of problem entirely.

### C3. Query identity is computed at runtime from printed documents, so nothing is stable across builds

- Apollo dedups on `print(serverQuery)` + `canonicalStringify(variables)`, in-flight only
  (`src/core/QueryManager.ts:959-980`).
- Apollo's persisted queries require the *user* to supply a `sha256` function and print at runtime
  (`src/link/persisted-queries/index.ts:36-66,148-159`).
- urql's persisted exchange SHA-256s `stringifyDocument(operation.query)` per operation with no cache
  (`exchanges/persisted/src/sha256.ts`), and its document cache edges are keyed by a djb2 hash of
  document + variables; villus does the same with a 32-bit djb2 of the printed query
  (`packages/villus/src/utils/query.ts:4-18`).
- Houdini proves the fix is available to a compiler: every artifact carries a 64-hex `hash`
  (`packages/houdini-core/plugin/documents/artifacts/print.go:121`,
  `selection.go:484`, and the `"hash": "7f8c1bb…"` fixtures in
  `artifacts/selection_abstract_typemap_test.go:72`). No Vue tool does this.

Consequences a compiler-first client can eliminate: two identical queries written in different field
order do not dedup; a persisted-query manifest cannot be generated at build time; and a remount after
completion always re-requests.

### C4. Partial, stale and streaming results are untypable in every Vue binding

- `@urql/vue`: `data: Ref<T | undefined>` plus separate `stale`/`fetching` booleans
  (`packages/vue-urql/src/useQuery.ts:115`); partial data is not expressible.
- villus: `data`, `isFetching`, `isDone`, `error` as independent refs (`src/useQuery.ts:32-42`).
- Apollo Vue alpha has the best story (`resultState: 'empty' | 'complete' | 'streaming' | 'partial'`,
  `useQuery.ts:672`) but partial *typing* again depends on codegen output plus the manual
  augmentation, and the alpha is not stable.
- graphcache computes `ctx.partial` only when a schema blob is supplied
  (`src/operations/query.ts:531-543`).

A compiler knows which fields are nullable, which are deferred and which are optional by schema; it
can emit a discriminated result type (`loading | partial | complete | streaming`) with the field-level
nullability that makes it useful. Nobody does.

### C5. Fragments on abstract types, and on entities without an id, are unreadable or silently wrong

- Apollo requires a hand-maintained `possibleTypes` map or the `fragment-matcher` codegen plugin, or
  fragments on interfaces/unions return nothing (`docs/source/data/fragments.mdx:464`).
- `useFragment` only works on entities `cache.identify()` can identify, i.e. no `id` means no
  fragment read (`packages/vue-apollo-composable/src/useFragment.ts:452-457`).
- graphcache without an introspection blob degrades fragment matching to a heuristic that answers
  "all fragment fields are cached" and warns (code 16), and on the **write** path writes every
  fragment, which can overwrite (`src/ast/shared.ts:131-162,255-257`).
- Relay generates total `__typename`-discriminated unions with an explicit `"%other"` fallback branch
  (`compiler/crates/relay-typegen/tests/generate_typescript/fixtures/inline-fragment.expected:92-105`).

A compiler runs with the schema in hand: it can emit `possibleTypes`, total unions, and a
normalization policy per type (id-keyed, embedded, or connection) at build time. No Vue client does.

### C6. SSR cannot stream deferred data, and the Nuxt path bypasses the normalized cache

- Apollo's own docs concede that streaming a `@defer` query server-side requires
  `awaitComplete: true`, which "negates the performance benefit of `@defer`"
  (`packages/docs/ssr/overview.md`).
- urql's `ssrExchange` is a string-keyed result cache that deletes replayed entries through a
  microtask-batched queue (`exchanges/ssr.ts:200-215`), and graphcache has no `@stream` support at all.
- `@nuxtjs/apollo` does not transfer Apollo's cache: `useAsyncQuery` wraps `useAsyncData` under
  `hash({query: print(query), variables, clientId})` and returns `r.data`
  (`src/runtime/composables.ts:170-179`), so Apollo's normalized cache is bypassed for route data.
- `@nuxtjs/apollo`'s `latest` tag is still `4.0.1-rc.5`, published 2020-11-13; the v5 line is
  `5.0.0-alpha.16`, published 2026-01-09, and its repo has 178 open issues.

The opportunity: emit per-fragment payload keys, stream deferred fragment payloads into the SSR HTML
stream, and hydrate the normalized cache so no query refires.

### C7. Optimistic updates at fragment granularity remain a footgun

- graphcache's optimistic resolvers are structurally synchronous (`MakeFunctional<Result>`, un-awaited
  `ensureData(resolver(...))` in `src/operations/write.ts:303`) but the rule is not documented; an
  `async` resolver writes a Promise into the cache.
- Relay rebuilds a fresh sink and replays **all** applied updaters on every rebase
  (`RelayPublishQueue.js:474-538`), and the docs warn that when two optimistic responses touch a value
  and the first is rolled back, the second "is **not recalculated**"
  (`website/docs/guided-tour/updating-data/imperatively-modifying-store-data.mdx:39-51`).
- Apollo layers are a linked list of `EntityStore.Layer`s and the response must be produced
  synchronously (`src/cache/inmemory/inMemoryCache.ts:152-157,676`).

None of this is exposed as a typed, fragment-scoped optimistic API in Vue.

### C8. No fragment-subscription-aware DevTools for Vue

rstore demonstrates the integration path (a `vite.ts` plugin plus a `@rstore/devtools` package that
registers with Vue DevTools), and relay's reader AST plus `seenRecords` make "which fragment is
subscribed to which record" a first-class query. No Vue GraphQL client answers that question; Apollo
and urql rely on browser-extension devtools that have no view of Vue component ownership. This is a
differentiator available to a library that owns both the compiler and the store.

---

# D. DESIGN LESSONS

Ten concrete rules, each with the evidence behind it.

1. **DO make a fragment read a projection over the normalized store; DON'T ship type-only masking.**
   Relay's runtime is a projection, not a filter: `getSingularSelector` reads
   `{__id, __fragments, __fragmentOwner}` and `RelayReader._traverse` walks the child's reader AST
   against the store record (`packages/relay-runtime/store/RelayModernSelector.js:67-116`,
   `RelayReader.js:307-340`). Houdini does the equivalent in Svelte
   (`packages/houdini-svelte/runtime/stores/fragment.ts:129-137`). By contrast gql.tada's
   `maskFragments` is `return data` and graphql-code-generator's generated `useFragment` is
   `return fragmentType as any` — zero runtime protection.

2. **DON'T put HKT/conditional types in `defineProps`; DO emit a concrete `$key` alias per fragment.**
   Measured with `@vue/compiler-sfc@3.5.42` in this survey: a conditional type as the *whole* props type
   fails hard (`defineProps<FragmentType<FilmFragment>>()` → `Unresolvable type: TSConditionalType`), while
   a conditional type as a *nested* property compiles by soft-failing to
   `film: { type: null, required: true }` (`resolveRuntimePropsFromType` maps `UNKNOWN_TYPE` to `['null']`,
   `packages/compiler-sfc/src/script/defineProps.ts:216-232`; `validateProp` skips the check when
   `type == null`, `packages/runtime-core/src/componentProps.ts:691`). A generated concrete object alias
   compiles to `film: { type: Object, required: true }`. Both forms type-check masking; only the generated
   alias gives Vue a usable runtime prop declaration, which is what Mearie emits
   (`UserInfo$key = $FragmentRefs<"UserInfo">`, §A7).

3. **DO precompute hashes, storage keys and reader selections at build time; DON'T print and hash
   documents in the browser.** Relay embeds `storageKey` in every reader selection; Houdini embeds a
   64-hex `hash` per artifact (`artifacts/print.go:121`). Apollo instead requires a user-supplied
   sha256 and prints at runtime (`src/link/persisted-queries/index.ts:36-66`), and urql re-hashes per
   operation with no cache. Measured cost of the alternative: bundling `parse`+`print` from `graphql`
   alone is 42,694 B minified / 10,917 B gzip (this survey, esbuild 0.28.2).

4. **DON'T let cache and dedup keys depend on the printed document.** Apollo:
   `print(serverQuery)` + `canonicalStringify(variables)`, in-flight only
   (`src/core/QueryManager.ts:959-980`). urql and villus: djb2 over document + variables, 32-bit
   (`packages/villus/src/utils/query.ts:4-18`). Emit a compiler-owned document id instead.

5. **DO make teardown first-class data; DON'T invent a null-result protocol.** urql dispatches an
   `Operation` with `kind: 'teardown'` and the same `key`, and `fetchExchange` aborts with
   `takeUntil(... teardown && op.key === operation.key)` (`exchanges/fetch.ts:56-71`); a literal
   `null` is only a local map-then-filter convention (`persistedExchange.ts:257-262`). An exchange
   that swallows teardowns silently breaks downstream cancellation, so document the rule.

6. **DO keep results out of Vue's deep reactivity; DON'T rely on that alone for fine-grained
   updates.** Both `@vue/apollo-composable` and `@urql/vue` use `shallowRef` for result state
   (`useQuery.ts:1137-1147`; `packages/vue-urql/src/utils.ts`), which means any store that mutates a
   result object in place is invisible to Vue. Pair `shallowRef` with per-selection store
   subscriptions (Houdini's `BaseStore` + `observer.send({stuff: {parentID}})`,
   `packages/houdini-svelte/runtime/stores/base.ts`) so re-render is driven by the fragment, not by
   object identity.

7. **DO dependency-track broadcasts; DON'T re-diff every watcher on every write.** Apollo memoises
   `maybeBroadcastWatch` on `store.makeCacheKey(query, callback, canonicalStringify({optimistic, id,
   variables}))` and suppresses broadcasts inside a transaction (`inMemoryCache.ts:177-205,820-833`);
   graphcache records the entity key per read in `updateDependencies` and inverts it into the set of
   operations to reexecute (`src/store/data.ts:442-448`, `cacheExchange.ts:87`).

8. **DO generate `possibleTypes` and total abstract-type unions from the schema; DON'T ask users to
   maintain them.** Apollo needs a user-supplied `possibleTypes` or the `fragment-matcher` plugin
   (`docs/source/data/fragments.mdx:464`); graphcache without introspection writes every fragment and
   warns (`src/ast/shared.ts:131-162,255-257`); Relay's typegen emits `"%other"` fallback branches so
   the union is total (`inline-fragment.expected:92-105`).

9. **DO make optimistic updates a rebuildable layer stack and document idempotency; DON'T let an
   async resolver reach the cache.** Relay rebuilds a sink and replays every applied updater on each
   rebase (`RelayPublishQueue.js:474-538`) and warns that a surviving update is not recalculated after
   a rollback (`imperatively-modifying-store-data.mdx:39-51`); graphcache's un-awaited
   `ensureData(resolver(...))` (`src/operations/write.ts:303`) turns a stray `async` into a Promise
   stored as a scalar.

10. **DO integrate SSR with the framework payload and hydrate the cache; DON'T make deferred data wait
    for completion.** `@nuxtjs/apollo` keys `useAsyncData` on `hash({query: print(query), variables,
    clientId})` and returns `r.data`, bypassing the cache
    (`src/runtime/composables.ts:170-179`); Apollo requires `awaitComplete` for `@defer` on the
    server and admits it "negates the performance benefit" (`packages/docs/ssr/overview.md`); urql's
    `ssrExchange` deletes replayed entries in a microtask so concurrent hydration queries do not
    clobber each other (`exchanges/ssr.ts:200-215`). A compiler-first client can key payload entries
    by fragment and stream deferred chunks into the HTML response.



---

# E. Closest existing client, and build vs extend

## E1. Who is actually closest

Three candidates, for three different reasons.

1. **Mearie (`@mearie/vue` 0.5.1) is the closest by architecture, and it is not close by maturity.**
   It already does what this project intends: a Rust compiler that emits per-document artifacts with a
   reader/writer selection IR, generated `$data`/`$vars`/`$key` types with masked-spread markers,
   schema-driven entity keys, a normalized cache with field-level dependency tracking, CoW optimistic
   rollback, `extract`/`hydrate`, urql-derived exchanges, and a `useFragment` whose values are projected
   from the store rather than read off the parent prop. Against it: 29 stars, 1 open issue, 283 commits,
   348 monthly downloads for `@mearie/vue`, self-declared "not production-ready", exact-pinned 0.x package
   versions, a Rust/napi build path with five binaries and no wasm, no SSR/Suspense/Nuxt integration at
   all, no pagination or list merging, no `@defer`/`@stream`, no persisted queries, and docs that claim
   features the code does not have (cache-only throwing, React Suspense, fragments having no runtime
   cost).

2. **Houdini is the closest by runtime contract, and it is not a Vue project.** Its artifact shape
   (`{name, kind, hash, raw, selection, refetch, …}`), its `visible` masking bit enforced inside the cache
   read, its `(recordID, fieldKey)` subscription map, and its pagination-document synthesis are the most
   directly transferable set of decisions in the survey. But the compiler is Go processes over SQLite, the
   bindings are Svelte stores, there is no Vue adapter, `@defer` is entirely absent, and its SSR cache
   snapshot is React-only.

3. **urql is the closest by ecosystem health, and the furthest by feature fit.** 8,974 stars, 16 open
   issues, releases within three months, an exchange contract that is genuinely good, and a normalized
   cache that works. It has no fragment concept whatsoever in its Vue bindings, no compiler, no
   type-level or runtime masking, and a schema story that is a runtime introspection blob rather than
   generated metadata.

## E2. Extend urql + graphcache? Quantified

Work breakdown for the library as specified (compiler + IR + typegen + cache + runtime + Vue bindings +
vite plugin + SSR), with what an urql-based build would actually reuse:

| Area | Share of total effort | Reusable from urql + graphcache | Why / why not |
|---|---|---|---|
| Compiler: extraction, IR, artifacts, typegen, schema-driven key metadata | ~35% | **0%** | urql has no compiler. Mearie's Rust generator and Houdini's `selection`/`visible`/`$fragments` design are the references. This is the differentiator and it is entirely new work. |
| Cache: normalization, key maker, fragment-ref projection, subscriptions, optimistic layers, GC | ~25% | **~30-40%** | graphcache's store (records/links, dependency tracking, layers) is real and tested, but its read API is `readFragment(document, entityKey)` and its invalidation unit is the whole document/typename set. A fragment-ref projection read, masked field skipping and per-fragment subscriptions would be new code on top of, or beside, its internals. Its schema story is a runtime introspection blob, not generated metadata. |
| Network/exchanges: HTTP, dedup, retry, auth, persisted queries, subscriptions, SSR exchange | ~15% | **~60%** | This is where urql genuinely pays: `fetchExchange` (multipart/SSE parsing, cancellation), `ssrExchange`, `retryExchange`, `subscriptionExchange`, `persistedExchange` are all reusable, with the caveat that identities are runtime djb2 hashes and `OperationContext` extension flags are untyped. |
| Vue bindings: `useQuery`/`useFragment`/`useMutation`/`useSubscription`, typed states, Suspense | ~15% | **~10%** | `@urql/vue` exists but its types are not usable as-is (`data: Ref<T\|undefined>`, unreliable `TypedDocumentNode` inference, thenable return value, shared mutation refs). A typed `loading \| partial \| complete \| streaming` surface plus a store-projection `useFragment` means rewriting the composables. |
| Vite/SFC plugin, HMR, devtools, Nuxt module, router loaders | ~10% | **0%** | Nothing to reuse. |

Net: extending urql + graphcache saves roughly the network/exchange layer, call it **8-12% of total
effort**, and the parts it does not save are exactly the parts that make the library worth building. It
also imports constraints that fight the goal: document-granularity invalidation with manual
`additionalTypenames` hints, Wonka in the public contract, untyped cross-exchange context, an
introspection blob instead of generated schema metadata, and a second release cycle (and a 9.7 kB gzip
graphcache) you do not control. **"urql + graphcache gets us 90% for 10% of the effort" is false here;
it is closer to 10% for 10%, and it forecloses the fragment layer.**

## E3. Extend or fork Mearie? Quantified

Mearie inverts the tradeoff: it saves the *differentiating* work and costs you the product.

- Reusable directly: ~35% (compiler + IR + typegen) and ~25% (cache, incl. ~40k lines of tests around
  the normalizer) and ~15% (exchanges, re-implemented from urql) — call it **50-60% of total effort**.
- Cost of depending on it: a 0.x exact-pinned dependency graph (`@mearie/vue` pins `@mearie/core@0.8.1`
  exactly), a Rust/napi toolchain in every consumer's install (five platform binaries, ~2 MB each, no
  wasm/musl), no SSR/Suspense/Nuxt, no pagination, no `@defer`, no persisted queries, docs that
  contradict the code, and a bus factor of one (29 stars, 1 open issue).
- Cost of *forking* it: you own the Rust compiler, the napi matrix, and the artifact contract, and you
  still have to add every Vue-specific piece plus pagination, streaming and persisted queries. At that
  point the only thing you have avoided is writing the cache and the type generator, both of which are
  MIT-licensed and readable, so **copying the design is strictly cheaper than forking the code**.

## E4. Verdict

**Build new, but do not invent the architecture.** The honest position after this survey:

1. **The gap is narrower than the brief assumed.** "Compiler-first, fragment-first Vue GraphQL client"
   is no longer an empty category: Mearie occupies it with runtime-enforced masking, and Apollo Vue's
   5.0 alpha plus graphql-codegen's client preset cover the type-level half for the Apollo crowd. A new
   library needs a reason to exist beyond that sentence.
2. **The defensible reasons are the Vue-native ones**, none of which Mearie, urql, Apollo or villus
   have: a Volar/`vue-tsc`-integrated SFC pass that produces real `defineProps` `$key` typing and
   compile-time masking errors; Nuxt/SSR integration with a per-request cache that hydrates without
   refetching and can stream deferred fragment payloads; router-loader integration; Vue DevTools
   inspection of the fragment subscription graph; and generated `possibleTypes`/hashes/entity metadata
   from the schema instead of runtime heuristics. Verified experiments in this survey fix two concrete
   constraints for that work: a conditional type as a *nested* prop compiles to `{ type: null }`
   (`@vue/compiler-sfc@3.5.42`, reproducible in §A4), while a compiler-generated `$key` object alias
   compiles to `{ type: Object }`; and a conditional type as the *whole* props type fails with
   `Unresolvable type: TSConditionalType`. Emit concrete `$key` aliases.
3. **Copy three things, adopt nothing wholesale.** The exchange contract from urql, with Mearie's
   improvement of a named exchange that exposes a typed `extension`; the artifact contract from Houdini
   (`{name, kind, hash, selection, raw, refetch}` with a `visible` bit enforced in the cache read and
   masked-parent subscriptions that feed `refresh`); and the cache architecture from Mearie
   (schema-driven `keyFields`, `__ref` links, dependency cursors, CoW optimistic stack,
   `extract`/`hydrate`), all MIT and all already crediting urql/Wonka upstream.
4. **Do not repeat these four mistakes**, each verified above: type-only masking (graphql-codegen's
   `useFragment` is `return fragmentType as any`); runtime document identity (Apollo's
   `print(serverQuery)` dedup key, urql/villus djb2, Mearie's whitespace-keyed `artifactMap`); a
   middleware layer that leaks its granularity to users (urql's `additionalTypenames`); and shipping a
   document parser to the browser (measured: `parse` + `print` from `graphql` is 10,917 B gzip alone;
   Apollo client + `useQuery` measured 61,096 B gzip versus measured 10,683 B for urql core + Vue and
   13,001 B for Mearie core + all four Vue composables).
5. **Budget the risk accordingly.** The parts that will consume the schedule are the compiler and its
   type emission (35%), and the cache's fragment projection and subscription scoping (25%). Both have a
   working, readable reference: Houdini for the first, Mearie for the second. Nothing in this survey
   suggests the runtime is the hard part; the SFC/type-level integration and SSR are.

---

# Appendix 1. Verified release, size and health metrics (2026-09-12)

Bundle sizes below are **bundlephobia whole-package** figures collected with a browser User-Agent
(plain `curl` returns 429). They measure the package's default entry point, not a realistic app entry,
which is why the matrix uses this survey's esbuild measurements instead. Both are reported because the
discrepancy is large: `@apollo/client` is 39,075 B gzip by bundlephobia and 49,412 B gzip when bundled
with `InMemoryCache` + `HttpLink` and 61,096 B with `@vue/apollo-composable`'s `useQuery`.

| Package | Latest | Published | Monthly downloads | gzip (bundlephobia) |
|---|---|---|---|---|
| `@apollo/client` | 4.3.0 | 2026-09-11 | 24,733,301 | 39,075 |
| `@vue/apollo-composable` | 4.2.2 (`next` 5.0.0-alpha.4) | 2025-03-11 (alpha 2026-08-06) | 508,317 | 4,334 |
| `@vue/apollo-ssr` | 4.2.3 | 2026-07-06 | 5,804 | — |
| `@vue/apollo-option` | 4.2.2 | 2025-03-11 | 319,252 | — |
| `@urql/core` | 6.0.3 | 2026-06-22 | 23,225,417 | 10,313 |
| `@urql/vue` | 2.1.1 | 2026-06-15 | 123,198 | 1,753 |
| `@urql/exchange-graphcache` | 9.0.1 | 2026-06-15 | 1,119,531 | 9,690 |
| `villus` | 3.5.2 | 2025-01-20 | 24,783 | 4,566 |
| `relay-runtime` | 21.0.1 | 2026-05-27 | 17,854,104 | 50,419 |
| `react-relay` | 21.0.1 | 2026-05-27 | 1,682,145 | 70,453 |
| `gql.tada` | 1.11.3 | 2026-07-25 | 3,592,845 | 2,639 |
| `graphql-request` | 7.4.0 | 2025-12-12 | 36,385,718 | 2,824 |
| `houdini` | 2.0.10 | 2026-08-27 | 20,751 | UNVERIFIED (422 `bun:sqlite`); tarball 128,452 B |
| `@mearie/vue` | 0.5.1 | 2026-08-05 | 348 | — |
| `@mearie/core` | 0.8.1 | 2026-08-05 | 600 | — |
| `@graphql-codegen/client-preset` | 6.1.3 | 2026-08-12 | 25,813,518 | — |
| `@graphql-codegen/typescript-vue-apollo` | 5.0.1 | 2026-04-19 | 137,433 | — |
| `@graphql-codegen/typescript-vue-urql` | 4.0.1 | 2026-04-19 | 22,274 | — |
| `@nuxtjs/apollo` | 4.0.1-rc.5 (`next` 5.0.0-alpha.16) | 2020-11-13 (alpha 2026-01-09) | 80,565 | — |

Health, via authenticated `gh api` on 2026-09-12 (`open_issues` includes pull requests):

| Repo | Stars | Open issues+PRs | Last push | Archived |
|---|---|---|---|---|
| `apollographql/apollo-client` | 19,804 | 409 | 2026-09-11 | no |
| `facebook/relay` | 18,961 | 861 | 2026-09-11 | no |
| `dotansimha/graphql-code-generator` | 11,262 | 559 | 2026-09-12 | no |
| `urql-graphql/urql` | 8,974 | 31 | 2026-09-09 | no |
| `jasonkuhrt/graphql-request` → `graffle-js/graffle` | 6,117 | 59 | 2026-05-11 | no |
| `vuejs/apollo` | 6,031 | 276 | 2026-08-06 | no |
| `0no-co/gql.tada` | 2,972 | 17 | 2026-09-10 | no |
| `nuxt-modules/apollo` | 987 | 178 | 2026-09-11 | no |
| `AlecAivazis/houdini` → `HoudiniGraphql/houdini` | 985 | 6 | 2026-09-11 | no |
| `logaretm/villus` | 810 | 19 | 2025-01-20 | no |
| `jycouet/kitql` | 455 | 14 | 2026-09-10 (GraphQL packages dead since 2022) | no |
| `devunt/mearie` | 29 | 1 | UNVERIFIED (rate-limited; 283 commits scraped) | no |

Stalled or dead, with the distinguishing evidence: **villus** (last commit and release 2025-01-20);
**KitQL's GraphQL client/codegen** (deleted 2022-07-20, packages deprecated on npm); **`@graphql-typed-document-node/core`**
(no release since 2023-03-20 despite 65.4 M monthly downloads); **`@nuxtjs/apollo` stable**
(4.0.1-rc.5 from 2020-11-13, v5 in alpha since 2026-01-09); **`@vue/apollo-composable` stable**
(4.2.2 from 2025-03-11, Apollo 4 support alpha-only).

# Appendix 2. What is verified, measured, and unverified

- **Verified in source at a pinned commit:** every file path and code quote in §A. All clones were
  shallow (one commit each); the head hashes and dates are in the opening table, and the clone heads were
  cross-checked against the remote default-branch heads with `gh api` by the metrics pass.
- **Measured in this survey:** esbuild bundle sizes (esbuild 0.28.2, `--bundle --minify --format=esm
  --target=es2022`, `vue` and `graphql` external), and the `@vue/compiler-sfc@3.5.42` experiment on
  conditional-type props (both reproducible from the commands described in §A4/D2).
- **UNVERIFIED:** Houdini's gzip size (bundlephobia HTTP 422 `BuildError` on `bun:sqlite`; only the
  128,452 B tarball and 106,832 B unpacked `houdini-core` are known); Relay's exact crate count
  (47 directories under `compiler/crates`); `pushed_at` for `devunt/mearie` (GitHub API rate-limited,
  HTML scrape had no timestamp); whether a public `schemaPredicates`/codegen option ever existed in an
  earlier urql major (the clone is shallow; `dedupExchange`'s removal in core 5.0.0 is stated in the
  in-repo `packages/core/CHANGELOG.md:143`); whether villus infers `TData` through a `TypedDocumentNode`
  argument (no test or type test exists in that repo, and `TData = any` hides a failed inference).
