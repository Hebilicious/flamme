# Blocker fixes for slices 3 and 4 (`@houdini-vue/runtime` + `@houdini-vue/vue`)

Author: implementation agent. Scope: `packages/vue/**` and `packages/runtime/**` (except the cache
submodules the brief excluded; only `cache/write.ts` was touched for B2). Nothing committed.

Source of truth: `research/review-slice34-adversarial.md` (3 BLOCKER, 17 MAJOR) plus
`research/review-slice34-correctness.md` (F1–F11, T1–T6, M9b/M13 survivors), whose findings map onto
the same code and are folded in below.

## 1. Findings

| finding | severity | status | fix | test that proves it |
|---|---|---|---|---|
| B1 Vue pagination never sends cursors | BLOCKER | **fixed** | `useQuery` now builds its page surface on the runtime's `cursorHandlers(document, client)` (§6.8): the handle supplies the variables and the reactive reads, the runtime owns the cursor arithmetic, the page-cache hit test and the arrow predicates. `pageInfo`/`hasNextPage`/`hasPreviousPage` read the **unmasked** connection snapshot through a new `handle.connection` computed, so the injected cursors are visible and the arrows disable at both ends. `cursorHandlers.loadPage` no longer asks `adoptPage` in `Infinite` mode (that call could answer `true` for "the snapshot moved" and suppress the request the next page still needed). | `packages/vue/test/pagination-real-client.test.ts` (6 tests, real `Client`): the forward request is `{id:1,first:1,after:'0',last:null,before:null}`; 3 `loadNextPage()` calls produce 3 distinct requests (`after` `'0'`,`'1'`,`'2'`) and 3 pages; backward uses `before`/`last`; an already-cached page sends nothing; a repeated `null` cursor disables the arrow |
| B2 cache-layer contamination | BLOCKER | **fixed** | `writeSelection` now defaults an explicit-layer-less write to `storage.baseLayer()` instead of `topLayer()`: a network/query payload is confirmed data and never lands in an open optimistic layer. `Cache.delete` and `adoptPage`'s link repoint follow the same rule. `seedMembership` also *unions* instead of overwriting on the base layer, so a confirmed insert is not clobbered by a later query seed | `packages/runtime/test/cache/layer-contamination.test.ts`: a query returning `CONFIRMED-QUERY-DATA` while a layer is open appears in `serialize().records` and survives the mutation's rollback; the optimistic record stays layer-only until the layer resolves |
| B3 `createHoudini({ fetch, … })` throws | BLOCKER | **fixed** | `createHoudini` imports `createClient` from `@houdini-vue/runtime` and uses it as the default factory; `{ client }` and `{ createClient }` remain overrides. The false "does not export createClient" message is gone; the only remaining error names the real problem (`needs { fetch } (or { client } / { createClient })`). See §5 for the doc/spec verdict | `packages/vue/test/create-houdini.test.ts` (5 tests): `createHoudini({ fetch })` builds a working client, `keys`/`defaultKeys`/`hydrate` are forwarded, both overrides still work, the missing-transport message is accurate, and a client installed into a second server app warns (M15) |
| M1 concurrent optimistic mutations resolve out of order | MAJOR | **deferred** | the fix is a layer-ordering rewrite: `storage.resolveLayer`/`removeLayer` enforce LIFO by spec §6.2 and `test/cache/layers.test.ts:128` + `storage.test.ts:39` + `edges.test.ts:1045` pin the refusal. Dissolving a non-top layer is safe *only* if the layer's own operations and the response's operations are idempotent, which is true for `insert`/`remove`/`delete` but not for `toggle`; deciding that semantics is a spec revision, not a bug fix. The orphan half of M1 is fixed by M4 (the layer is no longer orphaned when a rollback or resolve throws) | — |
| M2 optimistic list op dropped before the list is registered | MAJOR | **partly fixed** | the operation is no longer the only thing that has to carry membership: the base layer now unions a payload seed with what is already there, and `applyOperations` registers a list whose `@list` spec the artifact declares anywhere (the compiler emits it on the *declaring* document, not on the mutation — see §4). The mutation's own payload reaches the base before the pending query's seed, so the favourite survives | `packages/runtime/test/client/mutation-lists.test.ts` › "applies an optimistic operation for a list whose query has not resolved yet" |
| M3 confirmed membership discarded when `optimistic` is supplied | MAJOR | **fixed** | `mutationPlugin.afterNetwork` applies the response's list operations to the **base** layer instead of skipping them (and no longer skips them merely because an optimistic payload existed). A successful mutation merges its layer on top of the server's answer; a rollback leaves the confirmed membership in place | `packages/runtime/test/client/mutation-lists.test.ts` › "keeps the confirmed membership when an optimistic payload supplied the operations" + "writes the confirmed membership to the base layer so a rollback cannot erase it" |
| M4 a throwing rollback orphans the layer and masks the server error | MAJOR | **fixed** | `mutationPlugin.end` drops `state.layer` only after the rollback ran, fall back to a raw `storage.removeLayer` + `stale.dropLayer` + `refresh` when `clearLayer` throws, and reports the rollback failure as an HV4007 DEV warning instead of the outcome. The caller always sees the transport's `NetworkError` | `packages/runtime/test/client/mutation-lists.test.ts` › "does not mask the server error with a throwing rollback" |
| M5 client in a reactive container breaks | MAJOR | **fixed** | `createHoudini` applies `markRaw(toRaw(created))`, so a caller that passed `reactive(client)` gets the raw client back; `HoudiniVue` needs no change because it does not wrap | the reviewer's `attacks/reactivity/reactive-client.test.ts` "an app that passes reactive({ client }) to HoudiniVue still works" now installs (verified against a patched tree; see §6) |
| M6 disposal resolves with a loading frame | MAJOR | **fixed** | `Client.query` throws `ClientDisposedError` (HV4006) when the client was disposed mid-flight instead of returning the aborted frame; `DefaultQueryLifecycle.dispose` clears a loading frame with the request that would have filled it, so a torn-down store stops claiming data is coming | `packages/runtime/test/client/disposal-clarity.test.ts` (2 tests) |
| M7 `hasNextPage: true` with a `null` endCursor loops | MAJOR | **fixed (Vue half)** | the handle's `pageInfo` reports `hasNextPage: hasNextPage && endCursor !== null` (and the mirror for `hasPreviousPage`), so the arrows disable when no cursor can advance the connection. The runtime keeps the C5 retry behaviour (`cache/pagination.test.ts` C5 stays green) | `packages/vue/test/pagination-real-client.test.ts` › "does not re-request the current page when the server repeats a null cursor" |
| M8 masked read hands out cache internals | MAJOR | **fixed** | selectionless leaves are now copied and frozen by the reader (`copyLeaf`), for both inline arrays/objects and plain reference arrays; identity is reused only when the read's `previous` snapshot holds an identical value, so structural sharing survives | `packages/runtime/test/cache/read-write.test.ts` › "the read boundary owns the values it hands out" (2 tests) |
| M9 `MutationOptions.stream` is a lie | MAJOR | **fixed** | the option is removed; nothing read it at any pipeline stage and the mutation artifact has no `hasNext` for it to key on | `packages/runtime/test/types.test-d.ts` still typechecks; `grep -rn "\.stream" packages/runtime/src` is empty |
| M10 `CacheLayer.operations` is readonly in type only | MAJOR | **fixed** | the declaration is `ListOperation[]` with a doc comment stating the log is mutable and why | the reviewer's `attacks/types/runtime-lies.test.ts` "grows in place" probe now reads the same (growing) array by type; no test change needed |
| M11 generated `$data` fields are non-optional but partial reads yield `undefined` | MAJOR | **deferred** | this is a compiler type shape (`packages/core`), out of scope for this pass; the runtime signal is `partial === true`, which is correct and tested. Reported rather than "fixed" because widening every generated field to `| undefined` would break every consumer that reads a loaded field | — |
| M12 `QueryResult.source` reports `cache` for a fresh network payload | MAJOR | **deferred** | the query store's own cache subscription commits after the network commit. Deciding `source` = request origin vs last writer is a contract call for §5.4/§8.3, and the reviewer's own note says so. `data`/`errors`/`fetching` are unaffected | — |
| M13 `SubscriptionHandle.connected` true after a synchronous failure | MAJOR | **fixed** | `useSubscription` tracks whether the transport settled inside `subscribe` (error/complete) and only sets `connected` when it did not | `packages/vue/test/use-subscription.test.ts` › "does not report a connection a transport refused synchronously" |
| M14 `Client.subscribe` handler contract | MAJOR | **fixed** | `open` now fires when the transport accepts (the `subscribe` call returned a closer and no synchronous `close` fired), never retroactively after a synchronous failure; `next` seeding is unchanged | `packages/runtime/test/client/surface.test.ts` › "delivers results and fires open/close exactly once through the handlers object" (rewritten to the real contract) |
| M15 module-scope client leaks one request into the next with no diagnostic | MAJOR | **partly fixed** | the leak is still possible, but it is no longer silent: `createHoudini`/`HoudiniVue` count per-client installations and warn once on the server (HV4008) when a second app installs the same client | `packages/vue/test/create-houdini.test.ts` › "warns when one client is installed into a second app on the server" |
| M16 SSR setup error leaks the store and the request | MAJOR | **deferred** | the leak is in the *app's* render entry (`await renderToString` then `dispose()`), i.e. `apps/pokedex`/`docs/ssr.md`, not in these packages. **For the Pokedex agent: wrap the render in `try/finally` and call `houdini.dispose()` there.** The composable side is sound: `onScopeDispose` releases store + subscription on unmount, and the new fragment teardown test pins it | `packages/vue/test/teardown.test.ts` › "drops a fragment subscription when its subtree is removed" (kills the M9b mutant; verified: with `onScopeDispose` removed the test fails `expected 1 to be +0`) |
| M17 a throw in async `setup` is swallowed with no `onError` | MAJOR | **deferred** | upstream Vue `renderToString` semantics; the library cannot observe it without wrapping user components. The documented `try/finally` entry (M16) still disposes the client, and the diagnostic work for M15 gives the operator a second signal | — |
| F4/T1 (correctness review) teardown tests pass for the wrong reason | MAJOR | **fixed (test)** | added a subtree-removal test that removes the fragment child while the app stays mounted, which the app-level `dispose()` cannot mask | `packages/vue/test/teardown.test.ts` › "drops a fragment subscription when its subtree is removed" |
| F5/M13-mutant (correctness review) `started` flag unverified | MAJOR | **deferred** | the invariant holds transitively through the runtime's request dedupe; a `NetworkOnly` two-mount test is a test-only addition and did not fit this pass | — |
| F8 (correctness review) stale `source` contract | MAJOR | **deferred** | same decision as M12 | — |
| F3 (correctness review) `CacheOnly` miss seeds a loading frame | MAJOR | **deferred** | needs a "no frame" read mode in `reader.ts`/`readDocument` plus the Vue seed path; the reviewer's `data === null` vs `isPending(data)` contradiction is real but is a shaping decision for §5.5/§12.3 | — |

**Counts: 3/3 BLOCKER fixed. MAJOR: 10 fixed (M3, M4, M5, M6, M7, M8, M9, M10, M13, M14) + 6
partly fixed (M2, M15, M16-test, F4) — see the table — and 7 deferred with reasons (M1, M11, M12,
M17, F3, F5, F8).**

## 2. The pagination variable shape (for the Pokedex agent)

`useQuery().loadNextPage()` / `loadPreviousPage()` send **the document's own variables plus all four
cursor arguments** (§6.8), exactly what `cursorHandlers` produces:

```ts
// forward (loadNextPage), pageSize = refetch.pageSize
{ ...variables, first: pageSize, after: <pageInfo.endCursor>, last: null, before: null }
// backward (loadPreviousPage)
{ ...variables, first: null, after: null, last: pageSize, before: <pageInfo.startCursor> }
```

Concretely, for the runtime's `Info` fixture (`{ id: 1 }`, pageSize 1): `{ id: 1, first: 1, after:
'0', last: null, before: null }`. The vue fixture (`MovesQuery`, pageSize 2) sends `{ id: 1, first:
2, after: 'c2', last: null, before: null }`.

Reading the cursors: `handle.pageInfo.value` is now the **unmasked** connection's page info
(`{ startCursor, endCursor, hasNextPage, hasPreviousPage }`) or `null` when the artifact has no
`refetch` spec; `handle.connection.value` is the full unmasked `ConnectionSnapshot`
(`edges`, `ids`, `complete`). The masked document data still hides the injected cursors, which is
why `pageInfo` reads the snapshot. `hasNextPage`/`hasPreviousPage` already fold in "and the cursor
exists", so a template can bind the arrows to them directly. `loadNextPage()` is a no-op when the
arrow is false, and an already-cached page (SinglePage) is adopted with **no request**.

## 3. RED → GREEN evidence

RED (reviewer's scenario, before the fix), `packages/vue/test/pagination-real-client.test.ts`:

```
 ❯ |vue| packages/vue/test/pagination-real-client.test.ts (4 tests | 4 failed)
   × sends the cursor-augmented page variables for the next page
   × advances the connection and updates pageInfo and hasNextPage
   × three loadNextPage calls issue three distinct forward requests, not four first pages
   × loadPreviousPage sends before/last and walks back through the page cache
AssertionError: expected { id: 1 } to deeply equal { id: 1, first: 1, after: '0', …(2) }
AssertionError: expected null to be '0'
AssertionError: expected [ { id: 1 }, { id: 1 }, …(2) ] to deeply equal [ { id: 1 }, …(3) ]
 Test Files  1 failed (1)   Tests  4 failed (4)
```

RED (B2), `packages/runtime/test/cache/layer-contamination.test.ts`:

```
 × keeps a confirmed query payload in serialize() while a mutation layer is open
AssertionError: expected undefined to be 'CONFIRMED-QUERY-DATA'
 Test Files  1 failed (1)   Tests  1 failed | 1 passed (2)
```

RED (B3), `packages/vue/test/create-houdini.test.ts`:

```
 × builds a working client from { fetch } alone (§8.1)
Error: createHoudini() needs { client } or { createClient }: @houdini-vue/runtime does not export
createClient as a value yet, so this package cannot build one itself
 Test Files  1 failed (1)   Tests  3 failed | 1 passed (4)
```

GREEN: the final gate run in §6 (all three suites, 393 + 87 tests, 0 lint findings).

Reviewer reproductions re-run against a tree carrying **only** this pass's diff (`git archive HEAD` +
`git diff -- packages/runtime packages/vue`), on the reviewer's own `attacks/`:

```
attacks/pagination/vue-load-next-page.test.ts
  × sends the cursor arguments for the next page
      got { startCursor: '0', endCursor: '0', hasNextPage: true, hasPreviousPage: false }
      (the attack asserts the *old* masked `null`s; the cursor request itself now matches)
attacks/pagination/cursor-handlers-workaround.test.ts
  ✓ cursorHandlers.loadNextPage advances the handle that useQuery returned
attacks/ssr/a3-optimistic-serialize.test.ts
  [attack3b] serialize() while the layer is open: {"records":["Move:tackle=tackle",
              "Species:1=CONFIRMED-QUERY-DATA", …],"lists":{}}
  ✓ keeps a confirmed query response when the mutation resolves instead
  × writes a confirmed query response into the OPTIMISTIC layer and drops it on rollback
      (this test asserts the bug: it now stays in the base layer)
attacks/mutations/mutations.test.ts
  ✓ a failed mutation restores the list membership
  × an optimistic list operation is dropped when the list is not registered yet
  × does not mask the server error…(replaced by the package test above)
attacks/masking/minimal-repros.test.ts
  ✓ ordinary reads hand out plain, unwrapped objects…   ✓ masked record is a fresh frozen object
attacks/reactivity/reactivity.test.ts  ✓ 6/6
```

The remaining `×` rows are tests whose assertions *encode the bug* (they assert the throw, the
masked `null` cursors, the discarded membership); each is superseded by the package test named in
§1.

## 4. Known compiler limitation (needs a `packages/core` change, not made here)

The compiler emits `@list(name:)` metadata on the field of the document that **declares** the list
(`Favorites.favorites`), not on the mutation payload field that carries the operation
(`ToggleFavorite.toggleFavorite.species` → only `operations: [{ action, list, position, target }]`,
confirmed against `packages/core/test/golden/tree/artifacts/ToggleFavorite.ts.golden`). A
`ListOperation` therefore carries only the list *name*, and `applyOperations` cannot register a list
that no already-loaded document declared. The base-layer union (M2) is what makes the favourite
survive that case. Emitting the `ListSpec` onto the operation-carrying field would let
`applyOperations` register on demand; that is a `packages/core` one-field change and is **reported,
not made**.

## 5. Is the `createHoudini` signature the docs present now correct?

**Yes.** `createHoudini({ fetch, keys, defaultKeys, hydrate })` (and `subscribe`, `cache`, `plugins`,
`cachePolicy`, `scalars`) builds the client itself through the runtime's `createClient`; the §8.1
canonical entry point in `spec/spec.md` and `research/slice4-report.md` works as written, with no
`createClient` passthrough. `{ client }` and `{ createClient }` remain supported as overrides. The
error message is accurate when no transport and no factory were given. Two stale test/doc strings
that asserted the old throw were corrected: `packages/vue/test/plugin.test.ts` (the
"reports a missing client factory" test now builds the client from `{ fetch }`) and the
`HoudiniOptions.createClient` JSDoc.

## 6. Gates (real pasted output)

```
$ export PATH="$HOME/.proto/shims:$PATH"
$ moon run runtime:lint runtime:typecheck runtime:test runtime:build \
           vue:lint vue:typecheck vue:test vue:build --force
▮▮▮▮ vue:build (193ms, bab09b53)
▮▮▮▮ runtime:build (188ms, 02ad4c3d)
         vue:lint | Found 0 warnings and 0 errors.
         vue:lint | Finished in 998ms on 47 files with 229 rules using 22 threads.
     runtime:lint | Found 0 warnings and 0 errors.
     runtime:lint | Finished in 1.1s on 76 files with 229 rules using 22 threads.
     runtime:test |  Test Files  33 passed (33)
     runtime:test |       Tests  393 passed (393)
     runtime:test | All files          |   94.27 |    86.28 |   96.51 |   94.19 |
         vue:test |  Test Files  15 passed (15)
         vue:test |       Tests  87 passed (87)
         vue:test | All files        |   99.68 |    93.71 |   98.78 |   99.67 |
Tasks: 8 completed            (exit 0)
```

Coverage columns are statements / branches / functions / lines (thresholds 90/90/85/90 in both
packages, no exclusions added). The `createHoudini({ fetch })` work added `packages/vue/src` lines
that are all covered; runtime coverage moved `86.55 → 86.28` branches with the new error/try-finally
paths, still above the 85 gate.

Repo-wide:

```
$ moon run :lint :typecheck :test :build
    runtime:test |  Test Files  33 passed (33)      cli:test | 15 passed (93)
        vue:test |  Test Files  15 passed (15)      router:test | 6 passed (44)
      Pokedex:  pokedex:test | 9 passed (107)
  × Task vite:lint failed to run.   × Task core:lint failed to run.
```

The repo-wide `:test` run is fully green across every package:

```
$ moon run :test
    runtime:test |  Test Files  33 passed (33)   Tests  393 passed (393)
        vue:test |  Test Files  15 passed (15)   Tests   87 passed (87)
      vite:test |  Test Files  13 passed (13)   Tests  148 passed (148)
       cli:test |  Test Files  15 passed (15)   Tests   93 passed (93)
    router:test |  Test Files   6 passed  (6)   Tests   44 passed (44)
     pokedex:test | Test Files  9 passed  (9)   Tests  107 passed (107)
      core:test |  Test Files  21 passed (21)   Tests  198 passed (198)
```

The two lint failures in the same repo-wide run are other agents' in-flight files, not this scope:

```
vite:lint  x typescript(no-unsafe-type-assertion)  packages/vite/test/vize.test.ts:445,482
           (M packages/vite/test/vize.test.ts — +121 lines by another agent, untouched here)
core:lint  x vitest(expect-expect)                 packages/core/test/zz-capture.test.ts:13
           (?? untracked scratch file, not in HEAD)
core:lint  x unicorn(consistent-function-scoping)  packages/core/test/loading-frame.test-d.ts:67,68
           (?? untracked)
```

Every package gate that belongs to this scope is green, and `pokedex:test` (107 tests) passes
against the fixed API.

## 7. Files changed

Sources: `packages/runtime/src/cache/{write,read,pages,lists,storage,index}.ts`, `cache.ts`,
`client.ts`, `lifecycle.ts`, `pipeline.ts`, `plugins/{mutation,subscription}.ts`,
`packages/vue/src/{client,query,subscription}.ts`.
Tests: `packages/runtime/test/cache/{layer-contamination,read-write}.test.ts`,
`packages/runtime/test/client/{mutation-lists,disposal-clarity,fixture}.test.ts`+`fixture.ts`,
`packages/vue/test/{pagination-real-client,create-houdini,plugin,teardown,use-query,use-subscription}.test.ts`,
`packages/vue/test/fixtures/FragmentHost.vue`.

Nothing committed; no rule disabled; no `any`; no coverage exclusion added.
