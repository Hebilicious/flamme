# Slice 2 report — the normalized cache (`@houdini-vue/runtime`)

Scope: `packages/runtime/src/cache/**`, `packages/runtime/src/cache.ts`, `packages/runtime/src/serialize.ts`
(unchanged), `packages/runtime/test/cache/**`, and the cache re-export lines in
`packages/runtime/src/index.ts`. Nothing else was touched. Nothing committed by me — a concurrent
agent's commit `f0400dc` ("runtime contracts (slice 0) and the core compiler (slice 1)") swept my
working tree into git; `git status` shows only `test/cache/edges.test.ts` newer than that commit.

Branch `slice/contracts`. Runtime gates forced green: lint / typecheck / test / build. Repo-wide
`moon run :lint :typecheck :test :build`: **29 tasks completed, 0 failed**.

## 1. Module map

| Module | Responsibility |
|---|---|
| `src/cache.ts` | The §6 declarations, unchanged; every `declare class`/`declare function` replaced by `export { X } from './cache/…'` |
| `src/cache/keys.ts` | `computeKey`, `evaluateKey`, `computeID`, `keyFieldsForType` + `recordIdFor` (embedded decision), `fnv1a32`, `canonicalJSON` |
| `src/cache/storage.ts` | `InMemoryStorage`: layer stack, joint field/link resolution, deletes, flattened views, `StorageSnapshot`, `typeIndex` |
| `src/cache/read.ts` | The selection walker: masking, embedded inlining, links, lists, `@include`/`@skip`, abstract branches, loading frames, structural sharing, freezing, staleness |
| `src/cache/write.ts` | The payload walker: record ids, links vs inlining, `applyUpdates`, `@list` seeding, scalar unmarshal, the change set |
| `src/cache/subscriptions.ts` | `CacheSubscriptions`: field index, refcounting, last-snapshot slots, microtask coalescing, flush-copy |
| `src/cache/lists.ts` | `ListManager`, `ListHandle`, the six operations, membership under `List:<name>` |
| `src/cache/stale.ts` | `StaleManager`: layered field times, marks, `refresh`, `fetchedAt` |
| `src/cache/gc.ts` | `GarbageCollector`: touch counters, pins, LRU eviction |
| `src/cache/pages.ts` | `extractPageInfo`, `PageKey` grammar, `ConnectionSnapshot` building, `rewriteCursorArgs`, `cursorHandlers` |
| `src/cache/index.ts` | The `Cache` facade wiring storage + registry + lists + stale + GC + pages, and `hydrate` validation |
| `src/cache/internal.ts` | `FieldRef`, `ReadContext`/`WriteContext`, `ReadOutcome`/`WriteOutcome` |

Tests (265 in the runtime project, 15 files): `test/cache/{fixture,fake-client,assert}.ts` plus
`keys` (14), `read-write` (23), `invalidation` (15), `layers` (17), `subscriptions` (9),
`pagination` (14), `serialize` (14), `storage` (15), `edges` (72), `exports` (2).

## 2. Every declared symbol, implemented

| Declared (§6) | Implementation notes |
|---|---|
| `InMemoryStorage` | Layer 0 base, `createLayer`/`resolveLayer`/`removeLayer` (LIFO enforced), per-layer writes shadow lower layers; a field lives in exactly one table per layer; `records()`/`links()` are flattened bottom-up with deletes applied first |
| `Cache` | Facade; owns the page table, fragment registry and all wiring. `epoch` = the registry's flush counter |
| `computeKey` | Argument names sorted; GraphQL literal printing for every `GraphQLValue` kind |
| `evaluateKey` | `$var` interpolation with string state and escape handling; missing variable → `null` |
| `computeID` | Key values joined with `__`; `{ parent, keyRaw }` → `<Type>:<parent>:<keyRaw>`; configured keys with a missing value → HV4001 in dev, `<__typename>-<hash>` in production |
| `keyFieldsForType` | `config.keys[type]` → `config.defaultKeys` → `['id']` |
| `extractPageInfo` | Total walk of the refetch path; null page info when absent |
| `cursorHandlers` | Cursor arithmetic + cache-hit adoption; the fetch goes through `Client.fetchNextPage/fetchPreviousPage` |
| `CacheSubscriptions` | One entry per key: listeners, `(record, field)` index, snapshot slot; both dropped at refcount zero; one microtask flush, copy before iterate |
| `ListManager` | Membership as a link array under `List:<name>.ids`, so every operation is layer-scoped for free; `apply` maps payload operations |
| `StaleManager` | Layered field times (`dropLayer` on rollback), record/field marks, `onRefresh` → record-level dirtying |
| `GarbageCollector` | Integer touch counters, pins (explicit + cache-derived), id tie-break |

### Additive, non-breaking members (the list the brief asked for)

On `Cache`: `storage`, `lists`, `subscriptions`, `stale`, `gc` (read-only accessors);
`registerFragment(name, selection)`; `pageKey(artifact, variables)`; `page(key)`, `pageMode(key)`,
`setPage(key, page, mode, pageVariables?)`, `knownPages(key)`; `connection(artifact, variables)`;
`capturePage(artifact, variables, pageVariables?)`; `adoptPage(artifact, variables, { direction, pageVariables? })`.
Second optional constructor parameter `clock?: () => number` (tests inject a deterministic clock).
On `InMemoryStorage`: `baseLayer()`, `hasRecord()`, `knownRecords()`, `forget()`, `recordOperation()`,
optional `top` argument on `records`/`links`/`resolve`/`get`/`getLink`/`has`/`serialize`.
On `CacheSubscriptions`: optional `{ read, lookup }` constructor argument, `keysForChanges`,
`keysForRecords`, `pinnedRecords`, `flushes`. On `StaleManager`: options object (clock, typeIndex,
onRefresh), `markFieldStale`, `markFresh(recordId, field, layer)`, `dropLayer`, `setSnapshotTime`,
`fetchedAt(baseLayer?)`, `forget`, `clear`. On `GarbageCollector`: options object, `maxRecords`,
`forget`, `clear`. On `ListManager`: `has`, `spec`, `ids`, `seed`, `clear`, options object.
On `CacheSubscriptions`/`pages` internals: `PageCache`, `LocatedConnection`, `NULL_PAGE_INFO`,
`rewriteCursorArgs`, `pageRequestVariables`, `toSerializedPage`, `fromSerializedPage`,
`readConnection`, `listRecordId`, `LIST_IDS_FIELD`. No declared *type* was changed.

## 3. The eight non-negotiable properties

| # | Property | Test |
|---|---|---|
| 1 | Masked read = own visible fields + ` $fragments`; a sibling fragment's fields absent though cached | `read-write.test.ts` → "returns the parent's own visible fields and nothing else", "a sibling fragment's fields are absent even though they are in the cache", "carries the ` $fragments` marker…" |
| 2 | Field-granular notification; an unrelated record does not wake a key | `invalidation.test.ts` → "a write to `favorite` dirties the document key but not the sibling fragment key", "a change to an unrelated record does not wake a subscription", "only the keys whose fields changed are notified…" |
| 3 | Structural sharing; untouched subtrees keep identity | `read-write.test.ts` → "reading the same fragment twice without a write returns reference-identical subtrees", "a write to one field keeps the identity of untouched subtrees", "rebuilds only the path to a changed leaf, reusing nested identities", "an append produces a new array identity…" |
| 4 | Layers: visible to reads, resolve on success, LIFO rollback | `layers.test.ts` → "writes inside a layer are visible…", "resolving a layer merges it down…", "rolling a layer back leaves the cache byte-identical to before (assert on a snapshot)", "two concurrent layers roll back LIFO…". **Correction (adversarial review R2): the "byte-identical snapshot" step is vacuous as layer-purity evidence — `serialize()` reads only the base layer, so it cannot observe an optimistic layer at all; the real pins are "layers are dropped at serialize time (§6.10 rule 6)" and the C1 base-only list/page tests.** |
| 5 | List operations layer-scoped and snapshot-safe | `layers.test.ts` → "insert/remove/toggle/upsert/delete/modify…", "an optimistic toggle rolls back with its layer", "membership survives a serialize → hydrate round-trip" |
| 6 | Cached page = no fetch; `SinglePage` replaces | `pagination.test.ts` → "paging to a cursor already in the page cache performs no fetch and returns that page", "SinglePage replaces the current page rather than appending an edge", "a cached page is adopted and back-navigation is a cache hit" |
| 7 | Serialize/hydrate round-trips both ways; malformed payload → typed error | `serialize.test.ts` → "round-trips records, links, lists and pages in both directions", "the wire form is JSON data only…", the seven `property 7 — hydrate rejects…` tests |
| 8 | No listener leaks; unsubscribe during notification | `subscriptions.test.ts` → "the registry size is the refcount, and it returns to zero", "a write after every listener left reports no dirty keys", "a listener that unsubscribes during notification is not called afterwards", "evicts the last-snapshot slot when the refcount reaches zero" |

Also covered by tests: the key maker (`keys.test.ts`, 14), the rules of §6.12 (rules 1–10 in
`invalidation.test.ts`), the registry design of `research/vue-reactivity-ssr.md` E.1
(microtask coalescing, flush-copy, refcount), embedded vs keyed storage, loading frames (§7.1/§7.2),
`@include`/`@skip`, abstract branches, stale/time behaviour, GC pins, and `hydrate` order.

## 4. RED → GREEN evidence (REQ-1.3)

Tests were written first and run against signature-only stubs (real assertion failures, not import
errors). Original capture: **`Test Files 8 failed | 6 passed (14) · Tests 99 failed | 93 passed (192)`**.
The harness truncated the saved full log, so the per-property pairs below come from a second,
reproducible pass in which each property's implementation was removed in turn and the suite re-run:
**`Test Files 7 failed | 3 passed (10) · Tests 48 failed | 147 passed (195)`**. Both runs are RED for
the same tests; the GREEN side of each pair is the current suite.

**Property 1 — masking** (`read-write.test.ts`)
```
RED  AssertionError: expected [ ' $fragments', '__typename', …(7) ] to deeply equal [ ' $fragments', …(7) ]
       ❯ read-write.test.ts:60  expect(Object.keys(data ?? {}).toSorted()).toEqual([...])
GREEN ✓ |runtime| packages/runtime/test/cache/read-write.test.ts (23 tests)
```

**Property 2 — field-granular dirty set** (`invalidation.test.ts`)
```
RED  AssertionError: expected [] to deeply equal [ 'Species:1::info-hash' ]
       ❯ invalidation.test.ts:57  expect(result.dirty).toEqual([INFO_KEY])
GREEN ✓ property 2 — a write to `favorite` dirties the document key but not the sibling fragment key
```

**Property 3 — structural sharing** (`read-write.test.ts`)
```
RED  AssertionError: expected { __typename: 'Species', id: 1, …(2) } to be { __typename: 'Species', id: 1, …(2) }
       ❯ read-write.test.ts:232  expect(second.data).toBe(first.data)
GREEN ✓ reading the same fragment twice without a write returns reference-identical subtrees
```

**Property 4 — optimistic layers** (`layers.test.ts`)
```
RED  AssertionError: expected false to be true
       ❯ layers.test.ts:104  expect(readFavorite(cache)).toBe(true)      // after clearLayer(layer, {resolve:false})
GREEN ✓ rolling a layer back leaves the cache byte-identical to before (assert on a snapshot)
     correction (adversarial review R2): this snapshot assertion is vacuous for layer purity — serialize()
     reads only the base layer, so it cannot observe an optimistic layer; it is a determinism check only.
```

**Property 5 — list operations** (`layers.test.ts`)
```
RED  AssertionError: expected [] to deeply equal [ 'Species:1', 'Species:2' ]
       ❯ layers.test.ts:189  expect(cache.list('FavoriteSpecies').ids()).toEqual(['Species:1', 'Species:2'])
GREEN ✓ writing the list field seeds membership from the payload ids
```

**Property 6 — pagination** (`pagination.test.ts`)
```
RED  AssertionError: expected [ { direction: 'next', …(1) } ] to have a length of +0 but got 1
       ❯ pagination.test.ts:163  expect(client.fetches).toHaveLength(0)
GREEN ✓ paging to a cursor already in the page cache performs no fetch and returns that page
```

**Property 7 — serialize/hydrate** (`serialize.test.ts`)
```
RED  AssertionError: expected undefined to be an instance of SnapshotVersionMismatchError
       ❯ serialize.test.ts  expectRejected({ v: 2 }, 2)
GREEN ✓ property 7 — hydrate rejects a malformed or foreign payload with a typed error (7 tests)
```

**Property 8 — registry refcount** (`subscriptions.test.ts`)
```
RED  AssertionError: expected +0 to be 3
       ❯ subscriptions.test.ts:40  expect(cache.subscriptions.size).toBe(3)
GREEN ✓ the registry size is the refcount, and it returns to zero
```

**Key maker** (`keys.test.ts`)
```
RED  AssertionError: expected 'species' to be 'species(delay: 500, id: $id)'
       ❯ keys.test.ts:21  expect(computeKey('species', { id: variable('id'), delay: int('500') }))
GREEN ✓ |runtime| packages/runtime/test/cache/keys.test.ts (14 tests)
```

## 5. Gate results (real output)

`moon run --force runtime:lint runtime:typecheck runtime:test runtime:build` → `Tasks: 4 completed`:
```
runtime:lint | Found 0 warnings and 0 errors.  (42 files, 229 rules)
runtime:typecheck | (no output, exit 0)
runtime:test | Test Files  15 passed (15) · Tests 265 passed (265) · Type Errors no errors
runtime:test | All files  | 95.65 | 87.1 | 99.31 | 95.58 |      (stmts/branch/funcs/lines, gate 90/90/90/85)
runtime:build | tsc --build tsconfig.build.json, exit 0
```
Per-module statements/branches (correction, correctness review §10 claim 2: the first column is
Statements, not lines): `lists 100/90.3 · subscriptions 98.6/93.4 · gc 97.8/91.3 · stale 97.1/94.4 ·
write 97.1/86.2 · pages 96.6/90.1 · storage 95.7/83.3 · keys 94.0/84.5 · read 93.7/86.8 ·
index 92.5/81.1`. No coverage exclusions were added; the uncovered lines are the defensive guards for
states the storage constructor makes impossible (`topLayer` with no layers, a resolve with a foreign
layer) and the production-only `MissingRecordError` fallback.

Repo-wide: `moon run :lint :typecheck :test :build` → **`Tasks: 29 completed`**, no failures (core and
the other packages were green in this run; nothing red is attributable to this slice).

## 6. Ambiguities, and what was chosen

1. **§6.3's `computeID` third form vs. its signature.** `computeID(config, type, data)` cannot receive
   a parent id and a key raw in `type`/`data`, so the connection form is expressed as
   `data = { parent, keyRaw }` and returns the *complete* id (`SpeciesMoveConnection:Species:1:moves(…)`);
   the two documented forms return the joined values only. The writer uses the same helper.
2. **"Changed" vs "written" fields (rule 1).** The §6.12 worked example requires that a
   `ToggleFavorite` payload re-stating `id`/`__typename` dirties only the key that selected
   `favorite`; the writer therefore reports a `(record, field)` pair only when the stored value
   actually changed. A no-op write still writes, but reports no dirty keys.
3. **Injected `__typename` never dirtying (rule 4 vs. the worked example).** Only fields a *masked*
   read resolves are indexed, so the injected, invisible `__typename` cannot dirty a masked key;
   a user-visible `__typename` participates like any other field (pinned by a test). The two rules
   can only both hold under this reading.
4. **`ReadOptions.layer`** is treated as the *top* of the resolution stack: a read with a layer sees
   that layer and everything below it, never the layers above.
5. **Fragments on embedded types.** A fragment whose target type is embedded reads from the
   containing record; with only `{ parent, variables }` in the reference there is no path to the
   inlined object, so `MoveDisplay`-style fragments need either a containing-record payload that
   carries their fields or a compiler-provided path. Flagged for the client/vue slices.
6. **Spread fields must be *written*.** `FieldSpec` carries no fragment selection, so `Cache` gained
   `registerFragment(name, selection)`; the client slice must register the generated fragment
   selections once (or pass a merged selection) for spread fields to reach the cache. `write` skips
   an unknown spread silently.
7. **Page-hit rule.** A SinglePage hit is decided by (a) the page record addressed by the rewritten
   cursor arguments, then (b) a neighbour lookup: a page fetched with `after: X` follows the page
   whose `endCursor` is `X`, and precedes the page whose own `after` is its `endCursor`. The cache
   tracks each visited page's cursor arguments; there is no navigation stack in the cache (§6.8.1).
8. **`ListSnapshot.mask`** is accepted and has no effect: a snapshot carries membership ids only.
9. **`ListManager.apply('modify')`** is a no-op: `ListOperation` carries no fields, so `modify` is only
   reachable through `ListHandle.modify`. `connection: true` lists seed membership from
   `edges[].node` ids and read the stored connection (the PoC never lists a connection).
10. **Hydration errors.** The only snapshot-typed error is `SnapshotVersionMismatchError` (HV4005), so
    both a version/compiler-major mismatch and a structurally malformed payload raise it
    (`found = NaN` when the payload has no numeric version). `hydrate` validates everything before it
    writes anything, so a rejected payload leaves the cache byte-identical.
11. **`fetchedAt`** is the newest *base-layer* write time (or the hydrated time, or the clock), so an
    open optimistic layer does not leak into a snapshot and two serialize calls are byte-identical.
12. **`staleTime: number`** needs a clock; the default is `Date.now`, every cache method takes it from
    the injected clock, and no test depends on wall time.
13. **Time-based staleness clears on write** (`markFresh`), record-level marks clear when any field of
    the record is written; rollback re-marks the layer's fields stale and drops its timestamps.
14. **`computeKey`** is used by tests and by callers; the writer/reader use the artifact's `keyRaw` as
    the field key (compiler argument order preserved), and `rewriteCursorArgs` replaces only the four
    cursor arguments in place, appending any that the key lacks.

## 7. Left out, and what the other slices must do

* No compiler, client, store, plugin, Vue or router code — `cursorHandlers` needs only
  `Client.cache` and `Client.fetchNextPage`/`fetchPreviousPage`, and a page document whose connection
  field key is the cursor-argument form.
* The client slice must: register fragment selections (`registerFragment`), call
  `capturePage(artifact, variables, pageVariables?)` after a document write so `pages` reaches the
  wire, honour `refetch.mode` for the page policy (SinglePage = `artifact.policy`, Infinite =
  `NetworkOnly` + `applyUpdates`), and call `cache.lists.apply` for `artifact.operations`.
* The compiler slice should look at two artifact issues found here: **correction (adversarial review
  R1): the first claim was wrong** — a user-selected `pageInfo` is `visible: true` at `4a873c8` (only
  the compiler-injected `pageInfo` is `false`, and that `visible:false` branch is dead code overridden
  by the later `visible: true`), so a masked read keeps `hasNextPage`/`hasPreviousPage` and
  `extractPageInfo(data, path)` does see them; `FragmentSpec` carries no
  selection, which is why the cache needs a fragment registry.
* ~~`packages/runtime/package.json` still lists `@houdini-vue/core` as a dependency (slice 0's note);~~
  **superseded (correction, hardening pass): commit `f0400dc` has no `dependencies` block in that
  manifest at all** (`review-slice01-adversarial.md` A19);
  the cache imports neither `vue` nor `@houdini-vue/core` (grep-verified), and no module-level mutable
  state exists: every cache instance is disposable through `reset()`/`dispose()`.
