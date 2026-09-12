# Independent correctness review — slices 3 and 4

Reviewed commit: `ed86838` (`feat(runtime,docs): runtime client, plugins and the documentation set`),
detached worktree. Author of the code under review: other agents. I did not write any of it.

**Where the work was done.** `/tmp/hv-review-s34` is **not exclusive**: an untracked
`attacks/smoke/smoke.test.ts` + `vitest.attacks.config.ts` appeared in it at 18:36 while I was running
the gates (a second reviewer is mutating the same tree). All mutation results, the cross-layer suite,
the SSR suite and the granularity measurement were therefore produced in
`/tmp/hv-review-s34-c` — a private copy built with `git archive HEAD` from the same commit plus a copy
of `node_modules`. `diff -r` against a fresh `git archive HEAD` shows the private tree differs from the
reviewed commit **only** by the review's own test files (no source mutation left behind):

```
Only in /tmp/hv-review-s34-c/packages/vue/test: cross-layer-ssr.test.ts
Only in /tmp/hv-review-s34-c/packages/vue/test: cross-layer.test.ts
Only in /tmp/hv-review-s34-c/packages/vue/test: crosslayer
```

`/tmp/hv-review-s34` is clean of my edits (`git status --short` shows only the other agent's files).
The shared checkout `/home/heb/GitHub/houdini-vue` was not touched except for this report.

**Environment repair required first.** The worktree's `node_modules/.bin` did not exist, so every moon
task failed instantly (`vue-tsc: command not found`; the eight tasks reported "completed" in 86–94 ms).
I recreated the shims for `vitest`, `vite`, `vue-tsc`, `tsc`, `tsserver`, `oxlint`, `tsgolint`,
`prettier` in both trees. No tracked file was changed by this.

---

## 1. Gates are real

```
$ export PATH="$HOME/.proto/shims:$PATH"
$ moon run runtime:lint runtime:typecheck runtime:test runtime:build \
           vue:lint vue:typecheck vue:test vue:build --force
Tasks: 8 completed        (exit 0)
```

| Task | Result |
|---|---|
| `runtime:lint` | `Found 0 warnings and 0 errors.` (73 files) |
| `vue:lint` | `Found 0 warnings and 0 errors.` (43 files, 229 rules) |
| `runtime:typecheck` | `Tasks: 1 completed` |
| `vue:typecheck` | `Tasks: 1 completed` |
| `runtime:build` / `vue:build` | `Tasks: 1 completed` each |
| `runtime:test` | `Test Files 30 passed (30)` / `Tests 383 passed (383)` / `Type Errors no errors` |
| `vue:test` | `Test Files 13 passed (13)` / `Tests 74 passed (74)` / `Type Errors no errors` |

Coverage, from the same run:

```
runtime: All files | 94.42 | 86.55 | 96.67 | 94.34 |   (thresholds 90/90/85/90)
vue:     All files | 99.66 | 92.74 | 98.73 | 99.65 |   (thresholds 90/90/85/90)
```

`grep -c Unhandled` over the full gate log = **0**. The numbers in both slice reports are exact.
Everything below is measured on top of these gates; the green gate is a genuine gate, and it is also
why the surviving mutants in §4 matter.

---

## 2. Findings

Severity: BLOCKER = breaks a REQ or the documented API at runtime; MAJOR = wrong behaviour or a
missing guarantee, with a workaround; MINOR = drift, dead code, or a test that cannot fail.

| id | severity | file:line | finding | evidence | required fix |
|---|---|---|---|---|---|
| F1 | **BLOCKER** | `packages/vue/src/query.ts:247,255` | `loadNextPage/loadPreviousPage` call `client.fetchNextPage(document, variablesRef.value ?? {})` with the *document* variables. The runtime's `Client.fetchNextPage` does no cursor arithmetic (`packages/runtime/src/client.ts:332` — "`cursorHandlers` owns the cursor arithmetic (§6.8)"), so no `first/after/last/before` is ever sent: the "next page" request is a duplicate first-page request, and in Infinite mode its payload is appended again. REQ-2.7 / §8.3 pagination is broken end-to-end. | `cross-layer.test.ts` "FAILS TO ADVANCE…": `requests[1].variables === { id: 1 }`, edges `2 → 4`, `endCursor` stays `c2`, `hasNextPage` stays `true`. Control test in the same file uses `cursorHandlers(MovesQuery, client).loadNextPage({id:1})` and does send `after: 'c2'` (edges → 3). The vue unit test passes only because `FakeClient` implements the cursor arithmetic itself (`packages/vue/test/fakes/fake-client.ts:730-746`). | Call `cursorHandlers(document, client).loadNextPage(…)` / `.loadPreviousPage(…)` from the handle, or make `Client.fetchNextPage` build the page variables. |
| F2 | **BLOCKER** | `packages/vue/src/client.ts:130-138` | §8.1's canonical construction `createHoudini({ fetch, keys, defaultKeys, hydrate })` throws `createHoudini() needs { client } or { createClient }` because the Vue layer still never imports `createClient` — which slice 3 now exports as a value (`packages/runtime/src/index.ts:70`). Every PoC-shaped entry point (slice 4's own §8.1 example, `apps/pokedex/src/client.ts`) fails at startup. | `cross-layer-ssr.test.ts` "the §8.1 construction path `createHoudini({ fetch })` is rejected" passes (asserts the throw). | `import { createClient } from '@houdini-vue/runtime'`, build inside `scope.run(() => createClient(clientConfigOf(options, fetch)))`, keep `{ client }`/`{ createClient }` as optional overrides. |
| F3 | **MAJOR** | `packages/vue/src/query.ts:117-123`, `packages/runtime/src/reader.ts:74-95` | A `CacheOnly` miss yields a **loading frame** in `useQuery.data` (seeded from `Client.readQuery`, which returns the merged frame unconditionally), while the runtime's own result for the same miss is `data: null` (`client.query(…, { policy: 'CacheOnly' })`). §5.5/§12.3's "Error" row (`data.species === null && errors !== null`) is unreachable for this case: the panel shimmers forever next to a `CacheMiss` error. | `cross-layer.test.ts` "a CacheOnly miss…": `oneShot.data === null` and `isPending(wrapper.vm.data) === true` in the same test, with `partial === true` and `errors[0].message === 'CacheMiss'`. | Make the seed policy-aware (no frame when the request can never arrive), e.g. `readDocument` gains "no frame" mode used by a `CacheOnly` read, or `useQuery` seeds from a `CacheOnly` store send instead of `readQuery`. |
| F4 | **MAJOR** | `packages/vue/src/fragment.ts:137-138` | Removing `onScopeDispose(dispose)` from `useFragment` passes **all 74 vue tests** and the type check (mutant M9b). No vue test asserts that a fragment subscription is dropped when its component goes away; §8.10 row 1 and §13.1's leak test are effectively unverified for fragments. | M9b: `Tests 74 passed (74)`, `Type Errors no errors`. With the subtree-removal test added by this review the same mutant fails: `expected 2 to be +0` (`cross-layer.test.ts` "a query + fragment subtree drops its subscriptions when it is removed"). | Add that test (remove the subtree while the app stays mounted) to `packages/vue/test/teardown.test.ts`. |
| F5 | **MAJOR** | `packages/vue/src/query.ts:157` | Removing `target.started = true` passes **all 74 vue tests** (mutant M13). §8.3's "two components … get one store, one cache subscription and one network request" is currently only satisfied transitively by the runtime's request dedupe, not by the guard the code relies on; with `send({ policy: 'NetworkOnly' })` (or a second mount after the first request settled) each component re-sends. | M13: `Tests 74 passed (74)`. | Assert the invariant where it can fail: two components sharing a store with `policy: 'NetworkOnly'` (or mount the second after the first resolves) must produce one transport call. |
| F6 | MINOR | `packages/runtime/src/plugins/cache.ts:128-141` | The `NetworkError` wrapping in `cachePlugin.afterNetwork` is unreachable: `fetchPlugin` (`packages/runtime/src/plugins/fetch.ts:53-62`) already converts every non-abort, non-`HoudiniRuntimeError` failure into `NetworkError` before the backward pass runs. | M16 (branch deleted): 383 runtime tests pass; the only signals are `TS6133 'NetworkError' is declared but its value is never read` / a cast error. | Delete the branch or cover it with a unit test that injects `state.error` directly. |
| F7 | MINOR | `packages/runtime/src/pipeline.ts:244-251` | The backward pass runs `afterNetwork` (reversed) then `end` (forward); §5.2's table says the backward pass is `end`, `afterNetwork` in reverse array order. The implementation's order is the one that satisfies §5.2's own rationale ("`throwOnError` last, so it sees the final state"), so the table is what is wrong. | Code read + the `runPipeline` doc comment; no test pins either order. | Fix the §5.2 table (spec erratum) or state the order explicitly in both places. |
| F8 | MINOR | `packages/vue/src/query.ts:234-239`, `packages/runtime/src/plugins/cache.ts:175-184`, `packages/runtime/src/plugins/query.ts:35-50` | After a `CacheOrNetwork` network response the query store's own cache subscription re-reads and commits `source: 'cache'`, so a component never observes `source === 'network'` for that request even though §5.5's table says the request settles with `source: 'network'`. | `cross-layer.test.ts` first test: `data-source` is `cache` after `flushPromises()`. | Decide the contract (`source` = last writer vs request origin) and document it in §5.4/§8.3. |
| F9 | MINOR | `packages/vue/src/subscription.ts:82-118` | `useSubscription` drives the raw `ClientConfig.subscribe` and writes payloads into the cache by hand, so the runtime's `Client.subscribe(artifact, options, handlers)` payload channel (`packages/runtime/src/client.ts:222-248`) — delivered by slice 3 specifically for this composable — has **no production consumer**. Slice 4's report §8.4 asks for a channel that now exists and is unused. Behaviour is correct (verified), so this is drift, not breakage. | `cross-layer.test.ts` "useSubscription streams a real payload into the DOM…" passes via the raw `SubscribeFn`; "the runtime payload-channel overload fires next/open/close as documented" passes via `Client.subscribe`. | Switch `useSubscription` to the 3-argument `Client.subscribe`, or delete the overload and record the decision. |
| F10 | MINOR | `packages/vue/test/ssr.test.ts:65,67,68` | Assertions that cannot fail / assert the fixture: `isReactive(client.cache)` and `isReactive(toRaw(client))` are always `false` for objects the test itself created, and line 68 asserts on the `FakeClient` instance, which passes only because `createHoudini`'s `markRaw` mutated that same object. | Probe (temporary test, now removed): `[reactive(asClient(freshFake)) === asClient(freshFake), isReactive(…)]` = `[false, false]`; through `createHoudini` = `[true, false]`. | Assert on `houdini.client` (the product's object) and drop the two tautologies. |
| F11 | MINOR | `packages/vue/test/fakes/fake-client.ts:24-27,57-70` | Stale docstrings: "whose value half lands with the client slice", "the runtime does not export `markLoadingFrame`", "the real `Cache` has no read mode that returns stored values plus placeholders for the missing fields". All three are false now (`packages/runtime/src/index.ts:16`; `packages/runtime/src/reader.ts:74-95`). | Greps; the double re-derives `LOADING_FRAME` at `fake-client.ts:68` and re-implements the merge. | Update the comments; consider having the double use the exported helpers so it cannot drift again. |

### 2.1 Test-theater findings

| id | severity | file:line | finding | evidence |
|---|---|---|---|---|
| T1 | MAJOR | `packages/vue/test/teardown.test.ts:33-52` (also `:54-65`, `:67-92`) | The leak test passes for the wrong reason. Vue Test Utils' `unmount()` unmounts the whole app, which runs `app.onUnmount(() => houdini.dispose())` → `client.dispose()` → `cache.dispose()` → `reset()`, clearing every subscription no matter what the composables did. Removing `DocumentStore`'s last-unsubscribe `cleanup()` (M5) fails **5 runtime tests and 0 vue tests**. | M5: `Test Files 13 passed (13) / Tests 74 passed (74)` on the vue project; the 5 kills are all in `test/client/**`. The substitute test (subtree removed, app alive) is in `cross-layer.test.ts` and does observe the leak. |
| T2 | MAJOR | `packages/vue/test/fakes/fake-client.ts` (whole double; cursor arithmetic at `:730-746`, loading merge, `applyOperations`, read helpers) | The vue suite validates pagination, loading-frame merges and list operations against a **re-implementation** of those features. This is documented ("they cannot catch a contract drift inside `packages/runtime`") and the drift is real: F1 and F3 are exactly what the double hides. | F1's kill: the same test written against the real client fails where the double passes. |
| T3 | MINOR | `packages/vue/test/ssr.test.ts:65-68` | See F10: two assertions cannot fail, one asserts the fixture. | Probe above. |
| T4 | MINOR | `packages/vue/test/teardown.test.ts:42,44`; `packages/vue/test/use-query.test.ts:67` | Implementation assertions rather than behaviour: `client.observeCalls`, `client.pendingCount` and `store.subscriberCount` are bookkeeping of the double/registry; they would pass with any store as long as the counters agree. | Code read. |
| T5 | MINOR | `packages/runtime/test/client/surface.test.ts:444`; `packages/vue/test/options.test.ts:169-170` | Weak assertions: `resolves.toBeTruthy()`, `toBeDefined()` on objects the test just built; they cannot distinguish a correct result from a stub. | Code read. |
| T6 | MINOR | `packages/runtime/test/client/*.test.ts` generally | Coverage is genuine (94.42 % statements with no `exclude` entry beyond the pre-existing `**/main.ts`), but two mutants are killed only by the *type checker* rather than by an assertion: M9 (`onScopeDispose` removed from `useFragment`, `TS6133`) and M16 (dead `NetworkError` branch, `TS6133`). A kill by `tsc` is still a kill, but it hides the fact that no test observes the behaviour. | M9/M16 runs: all tests pass, only `Unhandled Source Error` from the typechecker fails the process. |

---

## 3. Mutation testing

Harness: literal replacement → run the relevant vitest project(s) → restore the original bytes and
verify the SHA of each touched file (`restored=true` for every row). M1–M10 are the ten required mutants; M9b is a
second formulation of M9 and M11–M17 are additional mutants. Full command for a runtime row:
`node_modules/.bin/vitest run --project runtime`; vue rows use `--project vue`. (Note:
`--typecheck.enabled false` does not actually skip vitest 5's typecheck pass, which is why the
useFragment mutant has a second formulation, M9b, that leaves no unused import behind.)

| # | mutant | file | result | killing evidence |
|---|---|---|---|---|
| M1 (a) | dedupe key drops the artifact hash (variables only) | `requests.ts:119-124` | **KILLED** | `surface.test.ts` "match: all dedupes on the document alone…" (`expected '{}' to contain '::'`) |
| M2 (b) | monotonic request-id guard removed (`#commit`) | `lifecycle.ts:466-471` | **KILLED** | `requests.test.ts` "drops the slow response for variables A when B has already landed" |
| M3 (c) | `setup: true` runs the forward pass | `pipeline.ts:231-240` | **KILLED** | 23 failures, incl. `disposal.test.ts` "setup: true skips the forward pass entirely", pagination, dedupe |
| M4 (d) | `CacheOnly` falls through to the network | `plugins/cache.ts:32-40` | **KILLED** | `policies.test.ts` CacheOnly ×2 + `errors.test.ts` "a CacheOnly miss is not thrown as an error" |
| M5 (e) | last-unsubscribe teardown removed | `store.ts:67-69` | **KILLED by runtime only** | 5 runtime failures (`observe` ×2, `disposal` ×2, `requests` ×1); **0 vue failures** → T1 |
| M6 (f) | optimistic rollback resolves instead of clearing | `plugins/mutation.ts:100` | **KILLED** | `mutations.test.ts` "shows the optimistic layer before the response and rolls it back on error" |
| M7 (g) | `silenceEcho` disabled | `lifecycle.ts:180` | **KILLED** | `pagination.test.ts` "silenceEcho suppresses the notification when only an existing page changed" |
| M8 (h) | `useQuery` does not re-subscribe after a variables change | `query.ts:187-188` | **KILLED** | `use-query.test.ts` ×2 ("refetches exactly once…", "hides the previous data…") |
| M9 (i) | `onScopeDispose` teardown removed in `useFragment` (import left unused) | `fragment.ts:137-138` | killed by type check only | 74/74 tests pass; the process fails on `TS6133 'onScopeDispose' is declared but its value is never read` |
| M9b | same mutation, import kept in use (`void onScopeDispose;`) | `fragment.ts:137-138` | **SURVIVED** | `Tests 74 passed (74)`, `Type Errors no errors` → F4 |
| M10 (j) | `createHoudini` becomes a module-level singleton | `vue/src/client.ts:125-170` | **KILLED** | 40 vue failures (leaked client between tests) |
| M11 | `@loading` missing-fill merge disabled | `reader.ts:74-76` | **KILLED** | 4 runtime failures incl. "fills only the missing `@loading` fields once the parent composite resolves (continue, §7.1)" |
| M12 | `Client.subscribe` payload channel never delivers | `client.ts:235` | **KILLED** | `surface.test.ts` "delivers results and fires open/close exactly once through the handlers object" |
| M13 | `useQuery` `started` flag never set | `query.ts:157` | **SURVIVED** | 74/74 pass → F5 |
| M14 | `markRaw` removed in `createHoudini` | `vue/src/client.ts:144` | **KILLED** | `ssr.test.ts` "serializes plain JSON-safe data with `toRaw` applied" |
| M15 | `DisposalStack` FIFO instead of LIFO | `disposal.ts:31-32` | **KILLED** | `disposal.test.ts` ×2 |
| M16 | transport error not classified | `plugins/cache.ts:129-134` | killed by type check only | 383 pass; `TS6133` → F6 |
| M17 | `CacheOrNetwork` always fetches | `plugins/cache.ts:35-37` | **KILLED** | `policies.test.ts` ×2 (5 s timeouts on the parked redundant request) |

**Survived mutants: 2 (M9b, M13).** The required mutant (i) is one of them: in its first formulation it
dies only on a type error (M9), and in its clean formulation it does not die at all (M9b). M5 also
survives every vue test (T1). No mutant survived in the runtime pipeline, dedupe, policy, loading,
disposal or error-taxonomy paths.

---

## 4. Cross-layer integration (real `createClient`, real plugin, real `.vue` components)

New suite: `packages/vue/test/cross-layer.test.ts` (19 tests) + `cross-layer-ssr.test.ts` (5) +
fixtures under `packages/vue/test/crosslayer/`. Run:
`cd /tmp/hv-review-s34-c && node_modules/.bin/vitest run --project vue cross-layer`.

| Check | Result |
|---|---|
| One request from a real store/pipeline; request carries `operationName`, `hash`, marshalled variables | PASS |
| Loading frame on screen before the response (`isPending(rawSpecies) === true`), and the frame carries ` $fragments` so the child reports `pending` | PASS |
| Response renders in the DOM; the masked child resolves `SpriteInfo` (`/bulbasaur.png`) through the real cache | PASS |
| Parent's masked list result does not contain the fragment's `name`; the child reads it | PASS |
| Two components with the same variables → one transport call | PASS |
| Pagination `loadNextPage()` | **FAIL — F1** (duplicate first page; 2 → 4 rows) |
| Same page advance via `cursorHandlers(...).loadNextPage()` | PASS (`after: 'c2'`, 3 rows) → localises F1 to the Vue call site |
| Mutation with a `@list` operation: optimistic update visible in a sibling component before the transport answers | PASS (`Species 1,2` → `Species 1,2,3`) |
| …after the response: value kept, **no extra request** (2 total: query + mutation) | PASS |
| Subtree removal (app alive) drops the query store's and the fragment child's subscriptions | PASS (kills M9b) |
| In-flight transport aborted on unmount | PASS |
| `@loading` `continue`: `isLoaded(species) === true` while `isPending(species.moves) === true` | PASS |
| `useSubscription` streams a payload into the DOM, `connected`, closes once on unmount | PASS |
| `Client.subscribe(artifact, options, handlers)`: `next` at subscribe + after payload, `open` once, `close` once | PASS (slice 3 report §5(c) confirmed) |
| Error surfaces (§12): see §6 | PASS except F3 |

**Contract mismatches found between what slice 4 assumed and what slice 3 does**

1. `Client.fetchNextPage/PreviousPage` do **no** cursor arithmetic, but `useQuery` calls them as if
   they did (F1). `FakeClient` fills the gap.
2. `Client.readQuery` returns a merged loading frame even when nothing can arrive; `useQuery` seeds
   from it (F3). The runtime's own store path does not.
3. `createClient` is a value export (slice 4's report §8.1 says it is not) and `useSubscription` still
   bypasses what it enabled (§8.4 ↔ §5(c)) — both stale assumptions (F2, F9).
4. Anything else: the 2-argument `subscribe`, `observe({ initialValue })`, the ` $fragments` marker on
   a frame, the `CacheMiss` marker, the `NetworkError`/`HttpError` taxonomy and the `@list` operation
   path all agree at runtime.

---

## 5. SSR honesty (real `renderToString`)

| Claim | Result |
|---|---|
| First render (no prior client render) includes the query data | PASS: HTML contains `Bulbasaur`, the dex number and the nested fragment's `/bulbasaur.png` |
| `serialize()` is JSON-safe | PASS: `JSON.parse(JSON.stringify(payload))` deep-equals the payload; a walk over every path finds no function/symbol/`undefined`; no `Pending` instance survives (round-trip identity); `payload.v === 1`; `records['Species:1']` present |
| Hydration issues no request | PASS: a fresh client hydrated before mount records **0** transport calls, reproduces the server HTML in a real `createSSRApp(...).mount(container)` hydration, and logs **no hydration warning** |
| Two concurrent requests cannot leak state | PASS: A seeded by its loader, B not; rendered with `Promise.all`; B's HTML and payload contain no `Species:1` record from A; clients and scopes are distinct; disposing A leaves B usable |
| §8.1 `createHoudini({ fetch })` | **FAIL — F2** (throws instead of building the client) |

---

## 6. Granularity under the real cache

50 `useFragment(ListName)` children over one real list query (`SpeciesList`, 50 rows), one field write
on one record:

```
$ node_modules/.bin/vitest run --project vue packages/vue/test/cross-layer.test.ts
GRANULARITY re-rendered=1 host=0
```

- 50 rows mounted, 50 fragment subscriptions live, 0 re-renders during the initial load (counters
  reset after settle).
- `client.cache.write({ selection: ListName.selection, parent: 'Species:7', data: {…, name: 'Changed'} })`
  + `client.flushNow()` → exactly **1** row re-rendered (row 7, now `Changed`), the other 49 unchanged,
  the host component **0** re-renders.
- The parent's masked list row has no `name` property, confirming field-level masking on the same read.

**Matches the design's promise** (§8.2, REQ-3.2: "a change to one fragment instance must not re-render
unrelated components") and §6.12 rules 1–2, measured through the real cache rather than the double.

---

## 7. Error surfaces (§12)

| Case | Result |
|---|---|
| Transport rejects | `errors[0] instanceof NetworkError` (HV3001), original failure kept as `cause`, `data === null`, component renders the error row, `fetching === false`; `mount` does not throw |
| HTTP error (real `createFetchTransport`, 503) | `errors[0] instanceof HttpError` with `status === 503`, one call to `/graphql`, error state rendered |
| GraphQL `errors` with `data: null` | error view renders the server message verbatim (`No Pokémon found with id 152`) |
| GraphQL `errors` with data | data renders plus the inline error row |
| `CacheOnly` miss | no transport call, `partial === true`, `errors[0].message === 'CacheMiss'` — but `data` is a loading frame (F3) |
| Nothing throws out of `observe`/`readQuery`/composables | PASS; `client.observe` after `dispose()` throws `ClientDisposedError` (HV4006) as documented |

---

## 8. Claims audit

### `research/slice3-report.md`

| Claim | Verdict | Command / evidence |
|---|---|---|
| `client.ts` 588 / `lifecycle.ts` 583 / `pipeline.ts` 265 / `store.ts` 184 / `reader.ts` 237 / `requests.ts` 151 lines | CONFIRMED | file reads |
| 30 files / 383 runtime tests; 150 under this slice's scope | CONFIRMED | `moon run runtime:test`; per-file counts (client 99 + loading 17 + errors 27 + mask 5 + exports 2 = 150) |
| Coverage 94.42 / 86.55 / 96.67 / 94.34 | CONFIRMED (exact) | gate log |
| `runtime:lint` clean | CONFIRMED | `Found 0 warnings and 0 errors.` |
| 0 unhandled errors | CONFIRMED | `grep -c Unhandled` = 0 over the full gate log |
| `createClient` is a value export; `exports.test.ts` asserts it | CONFIRMED | `packages/runtime/src/index.ts:70`; the mutant that removes it is caught |
| `Client.subscribe` payload channel with the printed signature | CONFIRMED | `client.ts:222-248`; two cross-layer tests; M12 killed |
| `isLoadingFrame`/`markLoadingFrame`/`LOADING_FRAME` exported | CONFIRMED | `index.ts:16` |
| `$key` carries no `' $loadingFrame'` | CONFIRMED | `packages/core/test/golden/tree/artifacts/SpriteInfo.ts.golden:95-99` |
| Behaviour 6 (`setup: true` installs without a transport call) | CONFIRMED | `observe.test.ts:106,125,148` (3 tests) + M3 killed by 23 tests |
| Behaviour 3/4 (dedupe by hash+variables, monotonic ids) | CONFIRMED | M1, M2 killed |
| Behaviour 9 including the `continue` consequence | CONFIRMED for coverage | M11 killed 4 tests incl. the named one |
| Behaviour 10 taxonomy never thrown out of `observe` | CONFIRMED | `cross-layer.test.ts` error suite |
| Behaviour 11 LIFO disposal | CONFIRMED | M15 killed |
| `silenceEcho`, pagination page cache, mutations/rollback, page policies | CONFIRMED | M7, M4, M17, M6 killed; cross-layer mutation test |
| The five RED→GREEN captures (§6) | UNSUPPORTED | no captured output is stored in the repo; `test/__red-evidence.txt` covers only the slice-0 primitives |
| "Repo-wide the only remaining failure is `pokedex:lint`" | UNSUPPORTED | not re-run (the eight named gates are the review's scope) |

### `research/slice4-report.md`

| Claim | Verdict | Command / evidence |
|---|---|---|
| 13 files / 74 tests / 1830 lines / 19 fixture components | CONFIRMED | gate log; `wc -l` sum = 1830; `ls test/fixtures/*.vue | wc -l` = 19 |
| Coverage 99.66 / 92.74 / 98.73 / 99.65; lint clean (43 files, 229 rules) | CONFIRMED (exact) | gate log |
| "no `any` in `src/`", "imports no `@houdini-vue/core`", "cache never wrapped in `reactive`/`ref`" | CONFIRMED | greps (only a doc comment mentions `reactive()`) |
| Behaviour 1, 4, 5, 6, 10 (plugin, fragment, types, mutation, loading) | CONFIRMED | cross-layer suite; mutant kills |
| Behaviour 2 (useQuery handle, one refetch, previous data kept) | CONFIRMED | M8 killed; cross-layer test |
| Behaviour 3 (granularity) | CONFIRMED, but the suite's version runs against the double | `GRANULARITY re-rendered=1 host=0` with the real client |
| Behaviour 7 (teardown: `cache.subscriptions.size` back to baseline, in-flight aborted) | **WRONG as a guarantee** | passes for the wrong reason (T1); M5 → 0 vue failures; M9b survives → F4 |
| Behaviour 8 (effectScope awareness) | CONFIRMED for the detached-scope path (`teardown.test.ts:96-109`) | code read + test; the in-scope path is the one that is not covered |
| Behaviour 9 (SSR) | CONFIRMED | §5 above |
| §4 "pagination lives only on the query handle … goes through `Client.fetchNextPage/PreviousPage`" | **WRONG** | F1: the page request has no cursor |
| §4 "one `shallowRef` per composable, seeded synchronously, identity-gated selectors" | CONFIRMED | code read + SSR/`granularity` tests |
| §6.2 "the real `Cache` has no read mode that returns stored values plus placeholders for the missing fields, so `FakeClient` implements the merge" | **WRONG (stale)** | `packages/runtime/src/reader.ts:74-95` does exactly that; `cross-layer.test.ts` continue case passes on the real client |
| §8.1 "`createClient` is not a value export … blocker for the PoC entry point" | **WRONG (stale)** | `packages/runtime/src/index.ts:70`; the blocker now is that the Vue layer never imports it (F2) |
| §8.4 "`Client.subscribe()` has no payload channel" | **WRONG (stale)** | `client.ts:222-248`; two passing cross-layer tests |
| §8.7 "`markLoadingFrame`/`isLoadingFrame`/`LOADING_FRAME` are not exported" | **WRONG (stale)** | `index.ts:16` (the double still re-derives the symbol) |
| §5 SSR wiring claims (`markRaw`, per-request container, dispose idempotent) | CONFIRMED | `cross-layer-ssr.test.ts` |
| §6 RED→GREEN table (10 cycles) | UNSUPPORTED | no captured RED output is stored; two of the cycles were independently re-derived here (loading merge → M11; `markRaw` → M14) |
| §9 "the tests double the client … they cannot catch a contract drift inside `packages/runtime`" | CONFIRMED — and it happened | F1, F3, F5 |

---

## 9. Verdicts

### Slice 3 — the runtime client: **ACCEPT WITH FIXES**

No blocker of its own. The pipeline, dedupe, request-id supersession, abort, policies, `@loading`
merge, mutations with layers and `@list` operations, disposal LIFO, the error taxonomy and the LIFO
subscriber teardown are all real and all killed by mutation. Coverage and gate numbers are exact.
Three minors: the unreachable `NetworkError` branch (F6), the frame returned by a policy-less
`readQuery` (F3's runtime half) and the backward-pass order vs the §5.2 table (F7).

**Single most important fix:** make `Client.fetchNextPage/fetchPreviousPage` either perform the cursor
arithmetic themselves (delegate to `cursorHandlers`) or reject variables that carry no cursor. That
removes the foot-gun slice 4 fell into (F1) and is the only change that makes the two layers agree by
construction rather than by convention.

### Slice 4 — the Vue layer: **REJECT**

The composables, the reactivity bridge, masking, SSR, teardown and the error views are otherwise
faithful and well tested, but two blockers ship an API that cannot work as documented:
`useQuery.loadNextPage()` silently duplicates rows instead of paginating (F1, REQ-2.7), and
`createHoudini({ fetch })` — §8.1's canonical construction, and the shape every app entry point uses —
throws at startup (F2). Both are small, local fixes; the remainder is ACCEPT WITH FIXES material
(F3–F5, F9).

**Single most important fix:** call `cursorHandlers(document, client).loadNextPage/loadPreviousPage`
from `useQuery` (packages/vue/src/query.ts:244-259) and add the real-client pagination test so the
double can never hide it again.

---

## 10. Reproduce

```bash
# gates (after restoring node_modules/.bin, which was missing in the worktree)
export PATH="$HOME/.proto/shims:$PATH"
moon run runtime:lint runtime:typecheck runtime:test runtime:build \
         vue:lint vue:typecheck vue:test vue:build --force

# this review's cross-layer + SSR suites (19 + 5 tests) and the granularity measurement
cd /tmp/hv-review-s34-c
node_modules/.bin/vitest run --project vue cross-layer      # prints GRANULARITY re-rendered=1 host=0
node_modules/.bin/vitest run --project runtime --project vue # 481 passed

# mutation harness (18 mutants, each restored and SHA-verified)
MUT_CWD=/tmp/hv-review-s34-c node /tmp/mutate.mjs /tmp/mutants1.json   # M1-M10
MUT_CWD=/tmp/hv-review-s34-c node /tmp/mutate.mjs /tmp/mutants2.json   # M11-M17
```
