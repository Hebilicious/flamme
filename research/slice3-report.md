# Slice 3 report — the runtime client (`@houdini-vue/runtime`)

Scope: `packages/runtime/src/**` except `src/cache/**`, all of `packages/runtime/test/**` except
`test/cache/**`, and `packages/runtime/moon.yml`. I committed nothing; a concurrent agent's sweep
commit `ed86838` ("feat(runtime,docs): runtime client, plugins and the documentation set") swept this
work and this report into git while I was finishing, as `f0400dc` did for slice 2. Branch
`slice/contracts`.

I recovered the previous agent's implementation (it compiled but its tests did not), fixed the test
type errors, completed the `@loading` missing-fill read, added the subscription payload channel,
reconciled the `$key` type with the compiler, exported the frame helpers, and verified every
behaviour. The concurrent cache/build agent owns `src/cache/**`, `test/cache/**` and the build
tooling; where its in-flight files showed up in a shared task I say so explicitly.

## 1. Module map

| Module | Lines | Contents |
|---|---|---|
| `src/client.ts` | 588 | `Client`, `createClient`, `TransportFn`, `SubscribeFn`, `SubscriptionHandlers`, `ClientConfig`, page/one-shot helpers, `readFragment`/`subscribeFragment`, `readQuery`/`readConnection`, `serialize`/`hydrate` |
| `src/lifecycle.ts` | 583 | `QueryLifecycle`, `createQueryLifecycle`, `DefaultQueryLifecycle`, request ids, abort, dedupe join, commits, the subscription hooks |
| `src/pipeline.ts` | 265 | `ClientPlugin`, `RequestContext`, `RequestState`, `createRequestContext`, `requestStateOf`, `runPipeline`, `cleanupPlugins` |
| `src/store.ts` | 184 | `DocumentStore` (`subscribe`/`send`/`set`/`cleanup`), `SendOptions` |
| `src/reader.ts` | 237 | `readDocument` (now the `@loading` merge), `writeDocument`, `reportPartial`, `ROOT_RECORD` |
| `src/requests.ts` | 151 | `RequestRegistry`, `requestKey`, `dedupeConfigOf`, `stableStringify`, `resolveCachePolicy` |
| `src/network/transport.ts` | 154 | `createFetchTransport`, `FetchLike`, `FetchTransportOptions` |
| `src/plugins/*.ts` | ~800 | the seven default plugins (`cache`, `fetch`, kind ×4, `throwOnError`) |
| `src/variables.ts` / `src/dev.ts` / `src/disposal.ts` | 34 / 36 / 53 | `marshalInputs`; `devWarn`/`isProduction`; `DisposalStack` |
| `src/index.ts` | 166 | the public barrel; `src/cache.ts` and `src/serialize.ts` stay the cache slice's |

Tests: 14 files, 150 tests under my scope (`test/client/**`, `test/loading`, `test/mask`,
`test/errors`, `test/exports`); the runtime project as a whole is 30 files / 383 tests.

## 2. Public API (additions this slice)

Values: `Client`, `createClient`, `DocumentStore`, `createQueryLifecycle`, `DefaultQueryLifecycle`,
`DisposalStack`, `RequestRegistry`, the seven plugin factories, `defaultPlugins`, `runPipeline`,
`cleanupPlugins`, `createRequestContext`, `requestStateOf`, `REQUEST_STATE`, `marshalInputs`,
`createFetchTransport`, `readDocument`, `writeDocument`, `reportPartial`, `ROOT_RECORD`,
`requestKey`, `dedupeConfigOf`, `stableStringify`, `resolveCachePolicy`, `CACHE_MISS`, `isCacheMiss`,
`requiresNetwork`, `isAbortError`, `applyOperations`, `pluginsFor`, `clientRequests`,
`isClientDisposed`, `devWarn`, `isProduction`, and now `isLoadingFrame`, `markLoadingFrame`,
`LOADING_FRAME`.

Types: `ClientConfig`, `ResolvedClientConfig`, `TransportFn`, `TransportRequest`,
`TransportResponse`, `SubscribeFn`, `SubscriptionHandlers`, `ObserveOptions`, `QueryOptions`,
`MutationOptions`, `QueryLifecycle`, `QueryLifecycleOptions`, `StoreLifecycle`, `RequestOutcome`,
`ClientPlugin`, `PipelineStage`, `RequestContext`, `RequestState`, `DocumentRead`,
`ReadDocumentOptions`, `WriteDocumentOptions`, `DedupeConfig`, `InFlightRequest`, `GraphQLResponseError`,
`FetchLike`, `FetchTransportOptions`, `DefaultPluginsOptions`, `ThrowOnErrorOptions`, `SendOptions`,
`DocumentStoreOptions`.

## 3. The eleven required behaviours

| # | Behaviour | Verdict | Test that proves it |
|---|---|---|---|
| 1 | `observe` + last-unsubscribe teardown | PASS | `test/client/observe.test.ts` — one subscription on first subscriber, removed on last; restart |
| 2 | four policies + precedence | PASS | `test/client/policies.test.ts` (11 tests), `requests.test.ts` `requestKey` |
| 3 | dedupe by hash + variables | PASS | `test/client/requests.test.ts` — 2 stores / same store share one call; different vars do not |
| 4 | monotonic ids drop a superseded response | PASS | `requests.test.ts` "drops the slow response for variables A when B has already landed" |
| 5 | abort on teardown writes no state | PASS | `requests.test.ts` — `mock.aborted === 1`, `data` null, listener not re-notified |
| 6 | `setup: true` installs without a transport call | PASS | `observe.test.ts` (3 tests); `disposal.test.ts` "setup skips the forward pass" |
| 7 | pagination: page cache, next/previous, `pageInfo`, `silenceEcho` | PASS | `test/client/pagination.test.ts` (6 tests) |
| 8 | mutations: payload, `operations`, optimistic layers, rollback | PASS | `test/client/mutations.test.ts` (7 tests) |
| 9 | `@loading` per `count`/`cascade`, plus `continue` | PASS | `test/client/loading.test.ts` (5 tests) |
| 10 | error taxonomy in `QueryResult`, never thrown out of `observe` | PASS | `test/client/errors.test.ts` (13 tests) |
| 11 | `dispose()` LIFO, idempotent, clears subscriptions | PASS | `test/client/disposal.test.ts` (14 tests) |

Behaviour 9 previously covered only the frame *replacing* missing data. The `continue` consequence
("`isPending(species)` false once the composite resolves while `isPending(moves)` is true") was
unreachable, because `cachePlugin.beforeNetwork` committed a whole-selection frame over any stored
value graph. That is item 3b below, now tested.

## 4. Policy and precedence table

`resolveCachePolicy(explicit, artifact, fallback) = explicit ?? artifact.policy ?? fallback`:

| Priority | Source | Where | Note |
|---|---|---|---|
| 1 | `send({ policy })` / `query(artifact, { policy })` | `DocumentStore.send`, `Client.query` | always wins |
| 2 | `artifact.policy` (compiler-baked `@cache(policy:)` / `defaultCachePolicy`) | `Artifact.policy` | wins over config |
| 3 | `config.cachePolicy` | `ClientConfig.cachePolicy`, default `CacheOrNetwork` | fallback only |

Page requests override the resolved policy (`client.fetchPage`): `Infinite` ⇒ `NetworkOnly`;
`SinglePage` ⇒ `artifact.policy ?? config.cachePolicy`.

Policy consequences, all covered by tests: `CacheOnly` never calls the transport and reports a miss
as `partial: true` plus the frozen `CACHE_MISS` marker; `NetworkOnly` skips the cache result and
always fetches; `CacheOrNetwork` fetches on miss / `partial` / `stale`; `CacheAndNetwork` seeds the
cache value first and then keeps updating the same store from the network.

Dedupe (behaviour 3): key is `${artifact.hash}::${stableStringify(variables)}`, or just
`artifact.hash` when `pluginData.dedupe.match === 'all'`. `cancelFirst: true` aborts the older entry
and the newest wins; otherwise a joining store copies the leader's result.

## 5. The five things the Vue layer depends on

**(a) `createClient` is a value export — ALREADY PRESENT.** `src/index.ts` line 70 exports it from
`./client.js` in a value export list; `test/client/exports.test.ts` asserts it is defined.

**(b) read mode that fills only the missing `@loading` fields — ADDED (chosen: merge in the client
read step, not `ReadOptions.loading: 'missing'`).** `ReadOptions`/`cache.read` live in
`src/cache/**`, the concurrent agent's scope, so the merge lives in `src/reader.ts`
(`readDocument`). For any artifact with `enableLoadingState` set, `readDocument` performs the normal
read plus the frame read and fills only keys the normal read could not answer. A container that
ends up holding a placeholder directly is marked as a frame; one whose pending-ness lives only in a
nested field is not (the `continue` consequence). A stored list wins outright over a
`@loading(count: n)` placeholder list, so a resolved connection keeps its real length. Structural
sharing survives: unchanged subtrees keep their identity and the stored container is returned when
the frame adds nothing. `plugins/cache.ts` now commits this merged read instead of clobbering it
with a full frame.

**(c) subscription payload channel — ADDED.** `Client.subscribe` gained an overload that delivers
results. Exact signature (reconcile `useSubscription` against this):

```ts
export interface SubscriptionHandlers<TData = unknown> {
  /** The store's masked result: once synchronously at subscribe, then after every payload or failure. */
  next(result: QueryResult<TData>): void;
  /** The transport accepted the subscription. Fires once. */
  open?(): void;
  /** The transport completed, failed, or the returned unsubscribe ran. Fires exactly once. */
  close?(): void;
}

subscribe<TData>(
  artifact: Artifact<'subscription', TData>,
  options: QueryOptions,
  handlers: SubscriptionHandlers<TData>,
): () => void;
subscribe<TData>(artifact: Artifact<'subscription', TData>, options?: QueryOptions): () => void;
```

The two-argument form is unchanged. `next` runs synchronously with the current (possibly
frame-only) result and again on every payload/transport error, so a composable mirrors
`data`/`errors` without `client.config.subscribe` + `cache.write`; `open`/`close` drive `connected`.
`close` is fired from the `subscriptionPlugin` teardown, so the returned closer is idempotent.
`useSubscription` can replace its `open()` body with
`closeTransport = client.subscribe(document, { variables }, { next: r => { data.value = r.data; errors.value = r.errors; }, open: () => { connected.value = true; }, close: () => { connected.value = false; } })`.

**(d) `$key` must not carry `' $loadingFrame'` — FIXED on the runtime side.**
`packages/core/src/emit.ts` emits `${Name}$key = { readonly " $fragments": { … } }` with no
discriminant. `test/types.test-d.ts` still asserted the old shape (`keyof SpriteInfoKey` included
`' $loadingFrame'`); it now pins `keyof SpriteInfoKey` to `' $fragments'` and asserts the property is
absent. `FragmentReference`/`FragmentRef`/`FragmentMarker` were already discriminant-free.

**(e) `isLoadingFrame` / `markLoadingFrame` — EXPORTED.** They already existed in `src/loading.ts`
(and `plugins/cache.ts` imported `isLoadingFrame` internally); `src/index.ts` now re-exports them
plus `LOADING_FRAME`. Justification: the frame is a public runtime concept (§8.7), the Vue layer's
test double had to redeclare `LOADING_FRAME`/`markLoadingFrame` locally, and `loading.ts` already
documents the predicates as the Vue layer's template half. `Pending`/`PendingValue`/`LOADING_FRAME`
stay one consistent set.

## 6. RED → GREEN evidence

The previous agent's `packages/runtime/test/__red-evidence.txt` covers the slice-0 primitives
(`mask`/`errors`/`loading`/`types`, 59 failing assertions against placeholder shapes). These five
cycles were captured by reverting each fix temporarily.

**Cycle 1 — `surface.test.ts` did not typecheck (the gate the previous agent left red).**
RED (`moon run runtime:typecheck`):
```
test/client/surface.test.ts(22,3): error TS1484: 'QueryLifecycle' is a type and must be imported using a type-only import …
test/client/surface.test.ts(22,21): error TS6133: 'QueryLifecycleContract' is declared but its value is never read.
test/client/surface.test.ts(50,6): error TS2693: 'QueryLifecycleContract' only refers to a type, but is being used as a value here.
test/client/surface.test.ts(143,5): error TS2322: Type '(input: string) => Promise<Response>' is not assignable …
test/client/surface.test.ts(341,64): error TS2345: Argument of type '{ parent: string; }' is not assignable to parameter of type 'FragmentReference'.
test/client/surface.test.ts(464,22): error TS2591: Cannot find name 'process'.
```
Fixes: drop the value import; type the `fetch` wrapper `RequestInfo | URL`; cast the deliberately
malformed reference in the test that exercises `isFragmentRef`; replace `process` with
`vi.stubEnv('NODE_ENV', 'production')` + `vi.unstubAllEnvs()` (no `@types/node` added).
GREEN: `runtime:typecheck` — `Tasks: 1 completed`.

**Cycle 2 — `@loading` missing-fill (3b, and the behaviour-9 `continue` case).**
RED (merge disabled):
```
FAIL  |runtime| packages/runtime/test/client/loading.test.ts > behaviour 9 — @loading frames >
fills only the missing @loading fields once the parent composite resolves (continue, §7.1)
AssertionError: expected false to be true
 ❯ packages/runtime/test/client/loading.test.ts:116:57
    116|     expect(isPending(store.state.data?.species?.moves)).toBe(true);
```
GREEN: `loading.test.ts` 5 passed.

**Cycle 3 — subscription payload channel (3c).**
RED (`next` delivery removed):
```
FAIL  |runtime| packages/runtime/test/client/surface.test.ts > the Client.subscribe payload channel (§8.6) >
delivers results and fires open/close exactly once through the handlers object
AssertionError: expected false to be true
 ❯ packages/runtime/test/client/surface.test.ts:569:51
    569|     expect(isPending(seen.at(-1)?.data?.species)).toBe(true);
```
GREEN: `surface.test.ts` 25 passed.

**Cycle 4 — frame helpers not exported (3e).**
RED:
```
FAIL  |runtime| packages/runtime/test/client/exports.test.ts > the client slice exports every value the spec names > exports them defined
AssertionError: missing export: isLoadingFrame: expected undefined to be defined
 ❯ packages/runtime/test/client/exports.test.ts:37:48
```
GREEN: `exports.test.ts` 4 passed.

**Cycle 5 — `$key` discriminant (3d).**
RED (old assertion restored against the compiler's `$key`):
```
FAIL  |runtime| packages/runtime/test/types.test-d.ts:115 > the marker key is ` $fragments`, with its leading space
TypeCheckError: Type '" $fragments" | " $loadingFrame"' does not satisfy the constraint
'"Expected literal string  $fragments, Actual never" | "Expected literal string  $loadingFrame, Actual never"'.
```
GREEN: `types.test-d.ts` 19 passed.

## 7. Gate results

`packages/runtime/moon.yml` now sets `options: { mergeArgs: 'replace' }` and repeats the four
coverage-threshold flags: the inherited `.moon/tasks/all.yml` `test` task appends its own copy, and
the project scopes the run with `--project runtime`, so the explicit replace is what keeps the
command unambiguous and the gate enforced.

Runtime gate, `moon run runtime:lint runtime:typecheck runtime:test runtime:build --force` — **green**
(`Tasks: 4 completed`, exit 0):

```
▮▮▮▮ runtime:lint (…)      Found 0 warnings and 0 errors.
▮▮▮▮ runtime:typecheck (…) Tasks: 1 completed
▮▮▮▮ runtime:build (…)     Tasks: 1 completed
▮▮▮▮ runtime:test (4s 51ms)
     Test Files  30 passed (30)
          Tests  383 passed (383)
     Type Errors  no errors
     All files          |   94.42 |    86.55 |   96.67 |   94.34 |
Tasks: 4 completed
```

* Coverage is `94.42 stmts / 86.55 branch / 96.67 funcs / 94.34 lines`, all above the enforced
  90/85/90/90 gate. No `coverage.exclude` entry was added.
* Vitest reports **0 unhandled errors** across the suite (checked over 3 consecutive full runs). The
  `mutations.test.ts` behaviour-8 unhandled errors seen before the cache fixes landed were the
  cache-flush throwing-listener path, not a client-side rejection.
* `runtime:lint` is fully clean. The last two project-wide errors were in
  `test/cache/listener-isolation.test.ts:68`; with the orchestrator's explicit, bounded authorisation
  I fixed that one line only (bind `errors[0]`, assert defined, `instanceof Error` before reading
  `.message`), without weakening the assertion and without touching the rest of the cache scope.

Repo-wide `moon run :lint :typecheck :test :build --force`: every task ran; the only failure is
`pokedex:lint` (`apps/pokedex/src/client.ts:44`, `typescript/no-unsafe-type-assertion`), which is
outside runtime and outside my scope. `runtime:*`, `core:*`, `vite:*`, `cli:*`, `vue:*`, `router:*`
and `pokedex:typecheck-server`/`test` all completed.

## 8. Ambiguities and choices

* **`ReadOptions.loading: 'missing'` vs a client-side merge.** Chose the client read step
  (`reader.readDocument`) because `src/cache/**` is out of scope and the cache's own `loading: true`
  already exposes the frame the merge needs. The public field `readDocument` option stays
  `loading?: boolean`; the "missing" mode is implicit for `enableLoadingState` artifacts.
* **How a stored list interacts with `@loading(count: n)`.** A list the cache answered wins outright
  and is never extended with placeholders; this is required by the existing pagination and loading
  tests (edges length 1 after the network lands, not 3).
* **`next` fires immediately at subscribe.** It mirrors `DocumentStore.subscribe` (the listener runs
  with the current state), so `useSubscription` gets a defined `data` before the first payload.
* **`close` hook ownership.** Fired by `subscriptionPlugin.cleanup`/`error`/`complete`, guarded by a
  per-request flag, so it never fires twice; `Client.subscribe`'s closer only disposes.
* **`process` in tests.** Used `vi.stubEnv` rather than adding `@types/node` to the package.
* **`$key` vs `$data`.** The discriminant stays on the `$data` loading variant (still tested); only
  the `$key` alias lost it.
* **`moon.yml` args.** Used `options: { mergeArgs: 'replace' }` plus the repeated gate flags rather
  than relying on moon's default append, which left a stray inherited `run --root ../..` sequence in
  the command.
* **Cache listener-error hook.** The cache now reports a throwing listener through a listener-error
  hook; the client exposes no error surface of its own for it (the hook belongs to `cache.subscribe`
  callers), so nothing was wired. Flagged for the orchestrator.

## 9. Left out

* Nothing in scope is knowingly unimplemented. `test/cache/**`, `src/cache/**`, the repo-wide build
  tooling and `packages/vue` were not touched, with one bounded exception explicitly authorised by
  the orchestrator: the single lint-failing expression at `test/cache/listener-isolation.test.ts:68`.
* Repo-wide the only remaining failure is `pokedex:lint` (`apps/pokedex/src/client.ts:44`), outside
  runtime and outside my scope.
* `packages/runtime/test/__red-evidence.txt` (the previous agent's capture) is left in place; it is
  test data, not a report, and is unreferenced by the suite.
