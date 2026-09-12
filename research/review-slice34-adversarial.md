# Adversarial review of slices 3 and 4 (`@houdini-vue/runtime` + `@houdini-vue/vue`)

Reviewer: adversarial agent (did not write this code).
Commit reviewed: `ed86838` (`feat(runtime,docs): runtime client, plugins and the documentation set`).
**All reproductions below were run in the dedicated worktree `/tmp/hv-review-s34-b`** (deps installed with
`pnpm install --config.minimumReleaseAge=0`). No tracked file was modified; every attack lives under
`/tmp/hv-review-s34-b/attacks/**` with the shared config `/tmp/hv-review-s34-b/vitest.attacks.config.ts`.

```sh
cd /tmp/hv-review-s34-b
pnpm exec vitest run --config vitest.attacks.config.ts attacks/<area>   # attacks/concurrency, reactivity,
                                                                        # pagination, mutations, masking,
                                                                        # ssr, types, perf
pnpm exec vitest run --project runtime --project vue                    # shipped suite: 43 files / 457 tests PASS
```

Baseline worth stating first: **the shipped suite is fully green (43 files, 457 tests, no type errors)** while
every BLOCKER below is live. The Vue pagination BLOCKER exists precisely because the Vue suite's `FakeClient`
implements behaviour the real `Client` does not.

Final tally of this review's own suite in `/tmp/hv-review-s34-b`:
`pnpm exec vitest run --config vitest.attacks.config.ts` → **38 files, 138 tests, 132 pass, 6 fail**. The six
failures are the documented bug observations (B1 twice, M5 twice, M6, and the aborted-page MINOR); the
remaining BLOCKER/MAJOR findings are characterised by tests that pass while asserting the observed wrong
behaviour, which is why every finding above carries a `[BLOCKER]`/`[MAJOR]` tag and a named repro rather than
a red test.

## 1. Findings table

`[BLOCKER]` = the Pokedex application cannot work. `[MAJOR]` = wrong data, silent loss, crash or a public
contract contradicted. `[MINOR]` = real but narrow. Counts: **3 BLOCKER, 17 MAJOR, 14 MINOR.**

| # | Sev | Area | Finding | One-line reproduction |
|---|---|---|---|---|
| B1 | **[BLOCKER]** | Vue pagination | `useQuery().loadNextPage()`/`loadPreviousPage()` never send cursor arguments. `packages/vue/src/query.ts:247,255` forwards the document's own variables to `client.fetchNextPage`; the cursor arithmetic lives in `cursorHandlers`, which nothing in `src/` calls (spec §6.8: "the imperative page helpers the Vue layer builds its handle on"). Every call refetches page one; `hasNextPage` never clears. | `attacks/pagination/vue-load-next-page.test.ts` (2 fail): request variables `{id:1}` vs expected `{id:1,first:1,after:'0',last:null,before:null}`; 3 calls → 4 page-one requests, `edges` stays 1 (`cursor-handlers-workaround.test.ts`). |
| B2 | **[BLOCKER]** | Cache layers | `cache/write.ts:32` defaults a write's layer to `storage.topLayer()`, so any request answered while a mutation's optimistic layer is open writes into that layer. `serialize()` (base only) omits the data, and the mutation's rollback destroys net-confirmed data. | `attacks/mutations/layer-contamination.test.ts` and `attacks/ssr/a3-optimistic-serialize.test.ts`: query returns `CONFIRMED-QUERY-DATA`, `serialize().records` has no `Species:1`; failing the mutation → `readQuery(...)` is `null`. |
| B3 | **[BLOCKER]** | Vue wiring | `createHoudini({ fetch, keys, defaultKeys, hydrate })` — the shape `spec/spec.md` §8.1 and `research/slice4-report.md` §8.1 give for the PoC entry point — compiles but throws, with a factually false message (`@houdini-vue/runtime` does export `createClient` as a value, `index.ts:70`). | `attacks/types/verify-create-houdini.test.ts`: `createHoudini({fetch})` throws the "does not export createClient" error; `createHoudini({fetch, createClient})` works (one-line workaround). |
| M1 | [MAJOR] | Mutations | Two concurrent optimistic mutations on one record resolving out of order: the first `mutate()` **rejects** with `Cannot resolve layer 1: optimistic layers are resolved in LIFO order…` although the server accepted, and its layer is orphaned (`end` nulls `state.layer` before `clearLayer` throws, so `cleanup` cannot roll it back) → `serialize()` and live reads disagree forever. | `attacks/mutations/mutations.test.ts` › "two concurrent optimistic mutations…": `firstOutcome` = the LIFO message, `{live:false, serialized:true}`. |
| M2 | [MAJOR] | Mutations / lists | An optimistic list operation is dropped when the list is not registered yet (HV4003 is a DEV warning only) and the response's operation is skipped too (see M3), so a favorite clicked before the favorites query resolves is lost. | `attacks/mutations/mutations.test.ts` › "an optimistic list operation is dropped when the list is not registered yet": final list `['Species:2']`, new favorite absent. |
| M3 | [MAJOR] | Mutations / lists | With an `optimistic` payload the response's list operations are never applied (`plugins/mutation.ts:74`), so the confirmed membership is discarded; a payload naming a different record id leaves the list stale (`Species:7` written but unreachable). | `attacks/mutations/mutations.test.ts` › "a mutation payload whose key field changes…": list `['Species:2']`, expected `['Species:2','Species:7']`. |
| M4 | [MAJOR] | Mutations | A rollback that throws leaves the optimistic layer in the stack: live reads keep showing optimistic values (a favorite stays removed), `serialize()` shows the base, and the rollback error replaces the server error the caller should see. | `attacks/mutations/mutations.test.ts` › "a throwing rollback leaks…": visible list `['Species:2']` vs base `['Species:1','Species:2']`, outcome `rollback failure`. |
| M5 | [MAJOR] | Reactivity | A client that reaches a component through a reactive container breaks: the private symbol property is non-configurable, so the Proxy invariant rejects it. Applies to `HoudiniVue` **and** `createHoudini` (no `toRaw` at the boundary; `markRaw` on a proxy does not help). | `attacks/reactivity/reactive-client.test.ts`: `TypeError: 'get' on proxy: property 'Symbol(houdini-vue.client)' is a read-only and non-configurable data property…`. |
| M6 | [MAJOR] | Disposal | `client.query()`/`store.send()` resolve with an all-`Pending` loading frame when the client is disposed mid-flight instead of rejecting, so a caller (router loader) cannot tell abort from data. | `attacks/concurrency/races.test.ts` › "client.query() mid-flight": `{resolved:true, source:null, speciesIdIsPlaceholder:true}`. |
| M7 | [MAJOR] | Pagination | `hasNextPage: true` with a `null` (or repeated) `endCursor` makes every `loadNextPage()` re-request the document's own first page while `hasNextPage` stays true — an unbounded refetch loop on user clicks. | `attacks/pagination/runtime-pagination.test.ts` › "hasNextPage true with a null endCursor…": request `{id:1,first:1,after:null,…}`, `hasNext` still true. |
| M8 | [MAJOR] | Masking | A masked read returns the cache's own object/array value for a selectionless leaf (`read.ts:190-196`, no clone/freeze; `write` stores by reference), so a component mutating `types`/`base_stats` silently rewrites the cache with no write and no invalidation. | `attacks/masking/minimal-repros.test.ts`: `data.types.push('Fire')` → cache array `['Grass','Fire']`; `data.base_stats.HP = 999` → next read `999`. |
| M9 | [MAJOR] | Types | `MutationOptions.stream` is declared and documented ("streamed into the layer when the response arrives with `hasNext`") and read by nothing. | `attacks/types/runtime-lies.test.ts`: identical stage/cache traces with and without `stream: true`; `grep -rn "\.stream\b" src` → the declaration only. |
| M10 | [MAJOR] | Types | `CacheLayer.operations: readonly ListOperation[]` is appended to in place by `storage.recordOperation`; a plugin holding the array sees it grow (0 → 1) with the same identity. | `attacks/types/runtime-lies.test.ts` (A2 probe). |
| M11 | [MAJOR] | Types | Generated `$data` fields are non-optional (`name: LoadingType \| string`) but a partial masked read yields `undefined`; `partial` is the only signal. | `attacks/types/runtime-lies.test.ts` (A3 probe): `readFragment(...).data.name === undefined`, `partial === true`. |
| M12 | [MAJOR] | Types | `QueryResult.source` reports `'cache'` for data that just came off the wire (the query plugin's cache subscription commits after the network commit), and `'network'` for the identical flow when invalidated first. | `attacks/types/diag.test.ts`: `source=network` then `source=cache`, `transportCalls=1`. |
| M13 | [MAJOR] | Vue subscription | `SubscriptionHandle.connected` is set to `true` unconditionally after `subscribe()` returns, so a transport that fails or completes synchronously inside `subscribe` ends with `connected === true`. | `attacks/types/vue-lies.test.ts`: error handler ran, `connected === true`. |
| M14 | [MAJOR] | Runtime docs | `Client.subscribe`'s documented handler contract does not hold: `close` fires before `open` on a synchronous failure, `open` fires although the transport never accepted, and `next` is a store-commit listener (5 calls for 0 payloads). | `attacks/types/diag-subscribe.test.ts`: `["next",…,"close","open","next"]`. |
| M15 | [MAJOR] | SSR | A module-scope client leaks one request's data into the next with **no diagnostic at all** (`console.warn`/`error` empty); request 2 renders request 1's user with 0 requests, request 3's `serialize()` contains request 1's record. | `attacks/ssr/a2-module-scope.test.ts`: `alice record still in carol's payload: ALICE`, `console.warn during the whole flow: []`. |
| M16 | [MAJOR] | SSR lifecycle | A setup error after `useQuery` leaks the store, its cache subscription and the in-flight request (never aborted); `docs/ssr.md`'s worked entry disposes only after `await renderToString`, so the throw skips `dispose()`. The next render on that container sends no request and serves the failed render's payload. | `attacks/ssr/a5-setup-throw.test.ts`: `subscriptions 1 | parked 1 | aborted 0`, next render shows `NEVER-FETCHED`. |
| M17 | [MAJOR] | SSR | A throw in **async** `setup` (with or without `<Suspense>`) is swallowed: `renderToString` resolves with `<!---->`, `onError` never fires, `console.error` is empty (upstream Vue semantics, but the library documents the await-in-setup pattern with no guard). | `attacks/ssr/a5-setup-throw.test.ts` test 3: `throwing outcome: resolved`, `onError saw: []`. |

MINOR (all with repros in the same tree): `client.observe()` query store is born `fetching: true` with no
request (types A5); `SerializedCache` is readonly in type only (types A9); no `toRaw` anywhere, so a reactive
transport payload or `optimistic` object is stored and handed back as a Vue Proxy (masking F2); a
non-addressable loading frame can be an empty `{}` marked as a frame (masking F3, code-path note only);
`hydrate` keeps the previous cache's stale marks/field times, notifies no live subscriber, accepts dangling
links, and `client.ts:348` says malformed snapshots are "ignored" although they throw HV4005 (SSR F5-F8); a
same-app/same-client double render issues no second request and can return the previous user's data (SSR F9);
an aborted page load resolves as success (mine, `runtime-pagination.test.ts`); a GC overshoot stalls one write
by 7-14 ms per 10 000 evicted records (perf 2D); stopping a scope with an abort-ignoring transport lets the
late payload write into the shared cache and wake live stores (perf 5); the document cache-subscription key is
variable-independent, so a write for one variable set re-reads every store of that document (perf 3, efficiency).

### Report falsification (`research/slice3-report.md`, `research/slice4-report.md`)

7 solid false claims and 3 weak ones; full evidence in `/tmp/hv-findings/types-and-reports.md`.

| Claim | Verdict |
|---|---|
| slice4 §8.1 "`createClient` … re-exported with `export type`" (and slice3 §5(a) nuance) | **FALSE** — `packages/runtime/src/index.ts:70` is a value export. The consequence is still live as B3, for a different reason. |
| slice4 §8.4 "`Client.subscribe()` has no payload channel" | **FALSE** — `client.ts:222-232` implements it; `packages/vue/src/subscription.ts:4-6` still repeats the false premise and bypasses the channel (which is where M13 lives). |
| slice4 §8.7 "`markLoadingFrame`/`isLoadingFrame`/`LOADING_FRAME` are not exported" | **FALSE** — `index.ts:16` exports all three (the FakeClient's re-derivation is unnecessary). |
| slice4 §8.1/§9, slice3 §7 "`apps/pokedex/src/client.ts` calls `createHoudini({ fetch, … })`" / "the only failure is `pokedex:lint` at that file" | **FALSE** — the file does not exist (`apps/pokedex/src` is `App.vue`, `counter.ts`, `main.ts`); the claim also describes the exact shape that throws (B3). |
| slice4 §7 "runtime:lint 3 warnings/3-9 errors; runtime:typecheck failing"; "core:lint 1 error" | **FALSE at this commit** — `oxlint --type-aware --deny-warnings` is 0/0 for runtime, vue and core; `tsc`/`vue-tsc --noEmit` exit 0. |
| slice4 §5/§3 and §8.6 SSR/`@loading` evidence | **weak** — `ssr.test.ts` builds everything on `FakeClient`; the behaviours survive on the real stack (re-verified), but the cited evidence does not support them. |
| slice3 §5(c) `Client.subscribe` `open`/`close`/`next` contract | **partly FALSE** (M14), and its recommendation to move `useSubscription` onto the channel was never applied (contradicts slice4 §8.4). |
| slice4 §2 "every export has a one-line JSDoc" | literally false for barrel re-exports. |
| Survived exactly: test counts (runtime 30/383, slice-3 scope 14/150, vue 13/74), coverage runtime `94.42/86.55/96.67/94.34` and vue `99.66/92.74/98.73/99.65`, lint/typecheck clean, no unhandled errors, `extensions` populated, `stale`/`fetching` flip, real `serialize`↔`hydrate` round-trip, all §2 exports present, `$key` discriminant-free, idempotent subscription closer. slice3 §6 RED→GREEN cycles were not re-verified (would require editing tracked sources). |

## 2. Attacks that failed (the library held)

Evidence for every line is in the named test in `/tmp/hv-review-s34-b`.

**Masking (with real compiler output, generated in-tree by the real `@houdini-vue/core`).** A parent cannot
reach a masked fragment's fields through any route tried: the returned object, `data[' $fragments']`,
`JSON.stringify`/round-trip, `structuredClone`, spread, `Object.assign`, `Object.keys`,
`getOwnPropertyNames`, `Reflect.ownKeys` (symbols included), `getOwnPropertyDescriptors`, `for...in`, a
6-level prototype walk, a recursive scan of own properties including accessors, or a nested `computed` —
every parent-only sentinel (`flavor_text`, `sprites.back`, `evolution_chain`, connection internals) stayed
unreachable. `useFragment` returns `null` (not a partial object) when the spread is absent and recovers for a
late payload, for a different record, and when the spread disappears again. Masked objects are distinct from
cache records, frozen, proxy-free, and a parent-record rewrite reaches the child without un-masking siblings.
`attacks/masking/attack1..attack5` (17 positive tests).

**Concurrency.** Two components with the same artifact and variables in one tick share one store and make one
request. A variable change mid-flight aborts the old request before sending the new one, and the stale
response is never applied. `dispose()` mid-flight aborts the transport. Unmounting during a page request
releases the store and the page promise still settles. Two clients in one process share no store, data or
transport. `refetch()` concurrent with `loadNextPage()` dedupes onto one request.
`attacks/concurrency/races.test.ts` (6 pass).

**Reactivity.** Data handed to a component is never a proxy (`isProxy`/`isReactive` false, `toRaw(x) === x`)
and a nested write re-renders while an unchanged sibling keeps its identity; a byte-identical rewrite does
not change identity or re-render; a write to an unrelated record does not re-render; `@loading` frames are
`isPending`-recognisable; a component's computed selector does not keep its store alive after unmount
(`subscriberCount` 1 → 0). `attacks/reactivity/reactivity.test.ts` (6 pass).

**Mutations.** A list operation on an empty registered list inserts the payload record; a failed mutation
restores list membership and the field; a mutation resolving while a query for the same record is in flight
keeps the optimistic layer authoritative and lands the confirmed value. `attacks/mutations/mutations.test.ts`
(3 pass among the 8). Pagination through the runtime helpers: an empty page reads as an empty connection and
stops forward paging; a page loaded for one root key is not reused after the key changes; the interleave of
`loadNextPage` and `refetch` behaves (the later capture wins); `cursorHandlers.loadNextPage` sends the right
cursor variables and the Vue handle's store does hear the page write — i.e. the runtime write path is sound
and B1 is a Vue-layer defect.

**SSR.** Two concurrent renders with different data stay isolated (each `serialize()` has its own record, two
mounted apps with different hydrated payloads do not bleed). Purely optimistic data never reaches
`serialize()` or a fresh hydration. `hydrate` replaces rather than merges (no phantom fields, no
accumulation over two hydrates), malformed/older snapshots raise HV4005 atomically, and hydration under an
open layer behaves. No render hangs, and a second render of the same app+client does not duplicate requests.
`attacks/ssr/*` plus the "could not break" table in `/tmp/hv-findings/ssr.md`.

**Memory / performance** (10 000-cycle and fan-out measurements, `/tmp/hv-findings/perf.md`):

| Measurement | Result |
|---|---|
| 10 000 `useQuery` mount/unmount cycles, one artifact | 3.0-4.8 s total (0.30-0.48 ms/cycle) vs 0.045-0.12 ms/cycle for a plain Vue control; heap +3.6 MB total (warm-up then ~45 B/cycle drift, 1/400 sampled stores reachable after a yielded WeakRef census); 0 lingering subscribers, 0 cache listeners, ≤1 in-flight entry; last batch never the slowest (ratio 0.26-1.14) → **no quadratic behaviour, no leak** |
| One cache write, raw listeners 1 000 → 10 000 | 75 µs → 181 µs (2.4× for 10×, 0.075 → 0.018 µs/listener) → O(subscribers), falling per-listener cost |
| One write with real stores | 100 stores: 2.5-8.9 ms; 1 000 stores: 26-59 ms (linear; sync flush re-reads every store) |
| One write vs cache size (1 / 10 k / 50 k records) | 22 µs / 31 µs / 44 µs steady (plus a GC overshoot stall of 7-14 ms per 10 k evictions) |
| 1 000 components, one artifact | dedupe: 1 store / 1 request, 103-321 ms; distinct variables: 1 000 stores / 1 000 requests, 329-922 ms; scaling 1.7-2.5× per doubling, same shape as the Vue-only control → linear |
| Setup throw after `useQuery` | store/cache listener released on unmount, fresh store afterwards (no release-path bug) |
| Scope stopped mid-request (abort-honouring transport) | 0 listeners, 0 subscribers, 0 in-flight, signal aborted, late release writes nothing (with an abort-ignoring transport the entry survives until the transport settles and the late payload wakes a live store 3 times → MINOR) |
| 10 000 subscribe/unsubscribe cycles (detached scopes) | 0.078-0.145 ms/cycle, all observable counts flat, heap +0.63 MB, 8/10 000 sampled stores reachable (harness ring) |

## 3. Verdict: is the Pokedex application safe to build on these two slices?

**No, not as specified.** Three fixes are prerequisites, in this order:

1. **Fix B1 (Vue pagination) before any page controls are written.** `useQuery().loadNextPage()` cannot
   advance a connection: it refetches page one forever. Until `packages/vue/src/query.ts` calls
   `cursorHandlers(artifact, client).loadNextPage(variables)` (proven to work end-to-end in
   `attacks/pagination/cursor-handlers-workaround.test.ts`), the Pokedex moves list must be driven by
   `cursorHandlers` directly. Related: `useQuery.pageInfo` reads the *masked* result, so `endCursor`/
   `startCursor` are always `null` there even after the fix; use `client.readConnection(artifact, variables)`
   for cursors.
2. **Fix B2 (layer contamination) before any mutation runs concurrently with a query.** Today a confirmed
   query response that overlaps an in-flight optimistic mutation is missing from `serialize()` and is
   destroyed if that mutation fails. The one-line direction is to give non-mutation writes an explicit base
   layer instead of `storage.topLayer()`.
3. **Fix B3 (entry point) or accept the workaround.** `createHoudini({ fetch, keys, defaultKeys, hydrate })`
   throws; pass `createClient` from `@houdini-vue/runtime`, or have `@houdini-vue/vue` import it (it is a
   value export) and correct the error message.

Also fix before the app ships a "favorite" button: M1 (concurrent optimistic toggles reject with an internal
LIFO error and orphan a layer), M2/M3 (list membership lost when the list is not registered yet, and the
confirmed membership discarded whenever an `optimistic` payload is supplied), M4 (a throwing rollback leaks
optimistic state), M5 (do not put the client in a Pinia/reactive container, or add `toRaw` at the install
boundary), M16 (wrap SSR renders in `try/finally` so a render error disposes the client).

Safe to build on as they stand: masking and `useFragment` (no leak found on any route, `null`-and-recovery
correct), cache reads/re-render granularity and identity preservation, dedupe and request ids, abort on
variable change and dispose, `hydrate`/`serialize` semantics (malformed-snapshot atomicity, replace-not-merge),
optimistic rollback in the happy path, empty-page and back/forward page-cache behaviour, and the memory
profile (no leak and no quadratic behaviour at 10 000 mount cycles, linear write fan-out). The type surface
and the report set need the corrections in the tables above; the tests that pass today should not be trusted
for pagination or subscription `connected` until the fakes stop implementing behaviour the real runtime lacks.

### Reproduction index

| Area | Files (under `/tmp/hv-review-s34-b/attacks/`) | Result |
|---|---|---|
| concurrency | `concurrency/races.test.ts` | 8 tests, 1 failure = M6 |
| reactivity | `reactivity/reactivity.test.ts`, `reactivity/reactive-client.test.ts` | 6 pass; 2 failures = M5 |
| pagination | `pagination/vue-load-next-page.test.ts`, `pagination/cursor-handlers-workaround.test.ts`, `pagination/runtime-pagination.test.ts` | 2 failures = B1; 2 pass = workaround; 1 failure = MINOR abort |
| mutations | `mutations/mutations.test.ts`, `mutations/layer-contamination.test.ts` | 1 failure = B2 confirmation; 8 pass (6 document M1-M4, M7 by asserted observation) |
| masking | `masking/harness.ts`, `masking/generated/*` (verbatim compiler output), `masking/generate-real-artifacts.test.ts`, `masking/attack1..5`, `masking/minimal-repros.test.ts` | 20 pass (17 positive, 3 characterise M8/F2) |
| ssr | `ssr/a1..a6`, `ssr/*.vue`, `ssr/run.log` | 27 pass (M15-M17 characterised) |
| types / reports | `types/runtime-lies.test.ts`, `types/vue-lies.test.ts`, `types/diag*.test.ts`, `types/tsconfig.json` | 23 pass, `tsc --noEmit` exit 0 |
| perf | `perf/00..05*`, `perf/logs/*` (10 files, 28 tests, all pass; forced GC via `v8.setFlagsFromString('--expose-gc')` + `vm.runInNewContext('gc')`, every WeakRef census yields a macrotask first) | raw measurements quoted above |
