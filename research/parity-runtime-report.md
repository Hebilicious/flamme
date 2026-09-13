# Parity runtime report: the four ranked gaps in `packages/runtime/**`, `packages/vue/**` and the core contracts

Branch `slice/contracts`. Work items 3 (`@optimisticKey`), 4 (subscription transport), 5 (`@append` /
`@listTarget`) and 6 (an awaited `useQuery` for SSR) of `docs/parity.md`'s ranked list. Item 1
(`@defer` behind a loader), item 2 (fragment-level pagination) and item 9 (SSR streaming of deferred
patches) are out of scope for this pass: the first is the incremental path, the second is the
router-shaped companion-document work, and streaming needs a renderer protocol no framework ships.
They were left untouched rather than half-done.

Scope: `packages/core/src/{ir,validate,schema}.ts`, `packages/runtime/**`, `packages/vue/**`. The
emitter (`packages/core/src/emit.ts`) is another agent's file; the one emitted-shape change this work
needs is item 2 below, and it is **reported, not applied**.

---

## 1. `@optimisticKey` (ranked item 3)

### Semantics

The directive goes on the **field that will hold a created record's server id** (`id @optimisticKey`
inside a mutation payload selection), matching Houdini's `directive @optimisticKey on FIELD`. An
optimistic payload that leaves that field absent, `null` or `''` is written under a **generated**
record id (`Species:@@optimistic:1`), so the record, its list membership and every link to it exist
immediately and consistently. When the confirmation arrives with the real id, the temporary record's
fields move to the real id, every reference in the optimistic layer is rewritten (list membership
arrays, link values, and the layer's scalar values that are exactly the temporary id), and the
temporary record is removed. The confirmed values already written under the real id win over the
optimistic ones.

Three outcomes are defined rather than incidental:

- **rollback**: the temporary record and every reference to it live in the mutation layer, so
  `clearLayer(resolve: false)` removes both, and nothing generated survives;
- **the confirmation leaves the key unresolved**: the temporary record stays (deleting data the user
  can see would be worse) and a DEV warning names the document, the payload path and the id;
- **the temporary record is gone when the remap arrives** (a delete landed on the optimistic row, or
  the layer was dropped): the reference rewrite still runs — so no generated id is left in the cache
  — and a DEV warning reports that the fields could not be moved. The list membership keeps the
  delete's effect, which is the intentional edit.

`isOptimisticId(value)` and `OPTIMISTIC_ID_PREFIX` are exported so an app can render "pending" state
between the optimistic write and the confirmation.

### Changes

| File | Change |
| --- | --- |
| `packages/core/src/schema.ts` | `directive @optimisticKey on FIELD` in `SCHEMA_DIRECTIVE_DEFINITIONS`, so `graphql.validate` accepts it. Regenerates `packages/core/test/golden/tree/schema.graphql.golden`. |
| `packages/core/src/validate.ts` | `optimisticKey` moved from `RESERVED_DIRECTIVES` to `SUPPORTED_DIRECTIVES`; `FLM1008` added for the three places it cannot mean anything (a fragment spread, an inline fragment, a definition) with its own message (`OPTIMISTIC_KEY_LOCATION_MESSAGE`). |
| `packages/core/src/ir.ts` | `FieldSpec.optimisticKey = true` on the marked field; `IrDocument.optimisticKeys = true` on the document; `State.optimisticKeys` tracks it. |
| `packages/runtime/src/optimistic.ts` (new) | `stampOptimisticKeys(artifact, data)` (a copy of the payload with a generated id stamped into every unresolved marked field, plus the list of sites), `hasOptimisticKeys`, `valueAtPath`, `optimisticRecordId`, `nextOptimisticId`, `isOptimisticId`, `OPTIMISTIC_ID_PREFIX`. It never mutates the caller's payload and returns the payload unchanged (identity) when the document marks nothing. |
| `packages/runtime/src/cache/index.ts` | `Cache.remapOptimistic(from, to, layer)`: moves the temporary record's fields/links to the real id (existing values win), rewrites every reference in the layer, drops the temporary record, marks both records dirty, and returns whether a temporary record was actually there. |
| `packages/runtime/src/plugins/mutation.ts` | `start` stamps the optimistic payload before writing it (and before applying its list operations); `end`'s success path remaps before the layer resolves; the two unresolved cases raise the DEV warnings above. |
| `packages/runtime/src/pipeline.ts` | `RequestState.optimisticKeySites`, initialised to `[]`. |
| `packages/runtime/src/artifact.ts` | The two "reserved, never true in v1" doc comments replaced with the implemented semantics. |
| `packages/runtime/src/index.ts` | Exports `isOptimisticId`, `OPTIMISTIC_ID_PREFIX`, `OptimisticKeySite`. |

### Emitted-shape change needed from the emitter owner (NOT applied)

`IrDocument.optimisticKeys` and `FieldSpec.optimisticKey` are set by `ir.ts`, but `emit.ts` ignores
them, so a generated artifact does not yet carry `"optimisticKeys": true` / `"optimisticKey": true`.
The runtime works without the artifact flag (`hasOptimisticKeys` also scans the selection), but the
artifact should carry both. Two insertions:

```ts
// fieldLit(), next to the `required`/`abstractHasRequired` entries:
  if (spec.optimisticKey === true) {
    entries.push({ key: 'optimisticKey', value: bool(true) });
  }
```

```ts
// artifactLit(), next to the `deferred` entry:
  if (document.optimisticKeys === true) {
    entries.push({ key: 'optimisticKeys', value: bool(true) });
  }
```

`Artifact.optimisticKeys` and `FieldSpec.optimisticKey` already exist in
`packages/runtime/src/artifact.ts`, so no runtime type changes and no golden regeneration are needed
for the emitter's part beyond the artifact text itself. Until this lands, `docs/parity.md`'s
optimistic row is "the compiler records it and the runtime remaps; the artifact flag is written by
the emitter" rather than a plain Yes.

### Tests

`packages/core/test/optimistic-key.test.ts` (RED→GREEN):

- marks the field (`FieldSpec.optimisticKey`) and the document (`IrDocument.optimisticKeys`) and
  strips the directive from `raw`;
- leaves a document without the directive untouched (`optimisticKeys` undefined);
- rejects the directive on a spread and on a definition with `FLM1008`.

`packages/runtime/test/client/optimistic-key.test.ts` (RED→GREEN), through a real `Client`, a parked
transport and hand-built artifacts shaped exactly as the compiler emits them:

- **readable immediately**: after the optimistic write and before the server answers, the list
  contains a generated id, the record is readable at it, and the parent link points at it;
- **remap**: the confirmed `id: 42` turns the list into `['Species:1','Species:2','Species:42']`, the
  parent link and the record's own fields follow, and `serialize()` holds no generated id;
- **rollback**: a transport failure rejects the mutation and leaves the list, the link and the record
  exactly as they were;
- **missing temporary record**: a delete on the optimistic row before the confirmation produces the
  warning, keeps no generated id anywhere, and still lands the confirmed record under its real id.

`packages/runtime/test/optimistic.test.ts` unit-tests the walk: identity when nothing is marked, the
artifact flag as well as the field flag, an absent / `null` / empty-string key, a list of created
records (one site per element, with indices), an abstract field's branches, a `null` field value, the
id helpers, and `valueAtPath`'s index/missing-step/scalar-root cases.

RED (before the implementation):

```
 ❯ |core| packages/core/test/optimistic-key.test.ts (3 tests | 1 failed)
   × marks the field and the document, and is stripped from raw
   AssertionError: expected [ …(2) ] to deeply equal []
   [ "FLM1007: src/Add.gql:4:7 Unknown directive \"@optimisticKey\".",
     "FLM1008: Directive \"@optimisticKey\" is not supported by flamme 0.x; it is reserved …" ]
 ❯ |runtime| packages/runtime/test/client/optimistic-key.test.ts (4 tests | 4 failed)
   × writes an unresolved key under a generated id that is readable immediately
     AssertionError: expected [ 'Species:1', 'Species:2' ] to have a length of 3 but got 2
```

GREEN: `core:test` 338 passed (37 files); `runtime:test` 526 passed (44 files); coverage
`optimistic.ts` 98.5% statements / 92.6% branches.

---

## 2. `@append` / `@prepend` and `@listTarget` (ranked item 5)

### Semantics

- `@append` sets the generated list operation's position to `'last'` and `@prepend` to `'first'`,
  whatever `defaultListPosition` says; neither present keeps the configured default. Before this
  change `@append` had no branch at all, so under `defaultListPosition: 'first'` it silently behaved
  like `@prepend`.
- `@listTarget(name: "ListName")` on a list-operation spread (`...X_insert`, `...X_remove`,
  `...X_toggle`, `...X_upsert`) pins the operation to the list the directive names instead of the
  list the spread's name implies, and the operation's `target` becomes `'single'` (a named list is
  one list) whatever `defaultListTarget` says.
- The name must be a string literal (`FLM1011`) and must be declared by some document's
  `@list(name:)` (`FLM1016`, whose existing message is the one that means exactly this). Anywhere
  else — a field, an inline fragment, a definition, a plain fragment spread — it is `FLM1008`.

The runtime needed no change: `ListManager.apply` already reads `operation.list`, `operation.position`
and `operation.target`, and the new runtime test pins that the metadata the compiler now emits lands
the record in the named list at the right end.

### Changes

| File | Change |
| --- | --- |
| `packages/core/src/schema.ts` | `directive @listTarget(name: String!) on FRAGMENT_SPREAD`. |
| `packages/core/src/validate.ts` | `listTarget` moved from `RESERVED_DIRECTIVES` to `SUPPORTED_DIRECTIVES`; on a list-operation spread the `name` argument is required and must be a registered list (`FLM1011` / `FLM1016`); `FLM1008` (`LIST_TARGET_LOCATION_MESSAGE`) on a field, an inline fragment, a definition or a plain spread. |
| `packages/core/src/ir.ts` | `listPositionOf` (`@prepend` → `'first'`, `@append` → `'last'`, else `config.defaultListPosition`) and the `@listTarget` name override the operation's `list`/`target`. |

The regenerated `packages/core/test/golden/tree/schema.graphql.golden` carries the new directive
declaration. No emitted artifact shape changes for this item.

### Tests

`packages/core/test/list-position.test.ts` (RED→GREEN):

- `@append` under `defaultListPosition: 'first'` produces `position: 'last'` (the RED case: it
  produced `'first'`);
- `@prepend` under `'last'` produces `'first'`;
- a spread with neither keeps the configured default;
- `@listTarget(name: "Moves")` under `defaultListTarget: 'all'` produces
  `{ action: 'toggle', list: 'Moves', position: 'last', target: 'single' }`;
- an undeclared name is `FLM1016` and the message names `@listTarget`;
- a missing name argument is `FLM1011`, a plain-spread use is `FLM1008`.

`packages/runtime/test/client/list-target.test.ts` pins the runtime half end to end with the exact
emitted metadata: an insert into a list the spread did **not** name, at the end for `@append` and at
the front for `@prepend`, leaving the list the spread implies untouched.

RED:

```
 ❯ |core| packages/core/test/list-position.test.ts (6 tests | 4 failed)
   × @append inserts at the end even when the configured default is first
     - "position": "last"
     + "position": "first"
   × pins the operation to the named list, overriding the configured target
     [FLM1008: Directive "@listTarget" … is reserved, FLM1016: Unknown list fragment …]
```

GREEN: 6/6 core, 2/2 runtime.

---

## 3. A subscription transport (ranked item 4)

### Semantics

`packages/runtime/src/network/websocket.ts` ships `createWebSocketTransport(options)`, a `SubscribeFn`
for `createClient({ subscribe })`, speaking **`graphql-transport-ws`** over the platform `WebSocket`:
`connection_init` → `connection_ack`, `subscribe` → `next` / `error` / `complete`, `ping` → `pong`.
No dependency was added: the socket is a structural interface (`WebSocketLike`) and the default
factory reads `globalThis.WebSocket`, so a Node app or a test passes `createSocket` and the package
still imports nothing.

- **Reconnection**: an unexpected close schedules a reconnect with exponential backoff
  (`initialDelayMs`, doubling per consecutive failure, capped by `maxDelayMs`, full jitter on by
  default) and a completed handshake resets the counter. Every open subscription is re-sent on the
  new socket under its original id, so the store never sees the gap.
- **Queuing**: a subscription started while the socket is down (or before `connection_ack`) is queued
  and opened on the next handshake. It is not sent on an un-acknowledged socket and it is not failed.
- **Error taxonomy**: a socket that closes for good (reconnection disabled, `maxRetries` spent, or
  the handshake refused) reports `NetworkError` (FLM3001) to every open subscription, which the
  subscription plugin wraps as `SubscriptionTransportError` (FLM3004). A subscription started after
  `dispose()` reports `NetworkError` immediately and opens nothing.
- **An operation error is data**: an `error` frame is delivered through `next` as the result's
  `errors`, the socket stays up, and later payloads still arrive. That is the requested behaviour and
  it matches an HTTP GraphQL error.
- **`dispose()`** sends `complete` for every open subscription, completes their handlers, closes the
  socket and cancels a pending reconnect. It is the transport's own lifecycle: `Client` does not call
  it, because one socket can serve several clients and a `Client` per SSR request must not close an
  app-wide socket.

### Changes

| File | Change |
| --- | --- |
| `packages/runtime/src/network/websocket.ts` (new, ~470 lines) | The transport, its options, `SubscriptionTransport` (the seam plus `dispose()`, `disposed`, `connected`, `active`) and the structural `WebSocketLike` / `WebSocketFactory` types. |
| `packages/runtime/src/index.ts` | Exports `createWebSocketTransport` and its types. |

`packages/vue/src/client.ts` already forwards `subscribe` into `createClient` (line 182), so no Vue
change was needed.

### Tests

`packages/runtime/test/network/websocket.test.ts`, 20 tests against a hand-driven `FakeSocket`:

- three payloads in order over one connection, and a `ping` answered while a non-JSON frame is
  ignored;
- an operation `error` surfaces on the result and the socket stays open, with a following payload
  still delivered;
- a close reconnects with **doubling** backoff (100 ms, then 200 ms only after a failure with no
  handshake in between; a completed handshake resets it) and resubscribes under the same id;
- a subscription started while the socket is down is queued, then opened on reconnect, and both
  subscriptions receive their payloads;
- `dispose()` sends `complete`, closes the socket, completes the handlers, is idempotent, and a later
  `subscribe` reports `NetworkError` without opening a socket;
- `connectionInit` as a value and as a function, a per-request `url` function, custom `protocols`,
  `maxRetries`, a throwing `createSocket`, a `connection_error` handshake refusal, jitter, an `error`
  event with no payload, unknown ids and non-frame JSON, an error payload that is not an array, "no
  reconnect once the last subscription completed", dispose while a retry is pending, and the
  "platform has no WebSocket" path.
- Through `createClient({ subscribe })` and the real subscription store: a payload lands on the
  result and in the cache, an operation error joins the result's `errors` without closing the socket,
  and a socket that closes for good surfaces as `FLM3004`.

RED: the whole file failed with `TypeError: createWebSocketTransport is not a function` (9/9).
GREEN: 20/20, coverage `websocket.ts` 95.3% statements / 88.4% branches.

---

## 4. An awaited `useQuery` for SSR (ranked item 6)

### Semantics

`useAwaitedQuery(artifact, variables?, options?)` is `useQuery` plus one behaviour: **on the server**
it waits for the request before `setup` returns, so `renderToString` renders the data instead of the
loading frame; **on the client** it is `useQuery` unchanged, so hydration reads the payload, the
`CacheOrNetwork` read is complete and no request is issued. It is for documents a route loader does
not cover (an explicit `useQuery` on a shared document, `loaders: false`, a component whose page
query is not the route's); with `@flamme/router` the page's own document belongs in a loader.

The server/client decision is the SSR context `@vue/server-renderer` provides, read with `inject`
under `Symbol.for('v-scx')` — the same key `useSSRContext()` reads — because the public reader emits a
DEV warning when there is no SSR context, which is the *normal* case on the client. An awaited
`setup` is an async component, so the component needs a `<Suspense>` boundary (the fixture has one
and both renders go through it).

`QueryHandle.settled?()` is the underlying primitive: it joins the request `useQuery` already started
through the §5.6 in-flight table (it never starts one) and resolves when that request has settled,
success or failure (failures stay on `errors`, which is what a render should show). It is optional on
`QueryHandle` on purpose: every handle `useQuery` builds implements it, while `@flamme/router`'s
`RouteQueryHandle` (which always has a loader) has nothing to await and does not. It stayed optional
after a first cut made it required, which broke `router:typecheck`; see the gates section.

### Changes

| File | Change |
| --- | --- |
| `packages/vue/src/query.ts` | `QueryHandle.settled?()`; the automatic send records the in-flight promise (`inFlight`). |
| `packages/vue/src/ssr.ts` (new) | `useAwaitedQuery`. |
| `packages/vue/src/index.ts` | Exports `useAwaitedQuery`. |

### Tests

`packages/vue/test/ssr-awaited.test.ts` with `packages/vue/test/fixtures/{AwaitedPage,AwaitedRoot}.vue`
and `fixtures/awaited-query.ts`, driven by a **real** `Client` with a counting transport:

- `renderToString` produces `data-testid="awaited-name">Bulbasaur<` — not the fallback — the server
  makes exactly **one** request, and the HTML is the awaited render;
- the client hydrates the payload into a fresh client, makes **zero** requests, and `wrapper.html()`
  equals the server HTML (comments stripped, the convention `ssr.test.ts` established for Vue's
  fragment markers) byte for byte;
- a second test seeds the cache instead of hydrating and shows the awaited read issues no request
  either.

RED: both tests failed — `useAwaitedQuery` did not exist (`[Vue warn]: Unhandled error during
execution of setup function`, HTML `<!---->`), and `client.write` was corrected to `client.cache.write`
while the test was still red. GREEN: 2/2.

`settled` is **optional** on `QueryHandle` on purpose, and that is what kept two existing pins
intact: `packages/vue/test/types.test-d.ts` asserts `useQuery`'s handle with an *exact* type equality
against `QueryHandle<Info$result>`, and `@flamme/router` builds a `RouteQueryHandle` as an explicit
member list. A required `settled` broke both (the router's `src/query.ts` and, transitively,
`router:typecheck`); optional keeps the §8.3 pin exactly as it was and lets a loader-backed handle
simply not implement the await.

---

## Gates

Package gate, exactly as requested (branch `slice/contracts`):

```
moon run core:lint core:typecheck core:test core:build runtime:lint runtime:typecheck runtime:test \
  runtime:build vue:lint vue:typecheck vue:test vue:build --concurrency 1 --force
→ EXIT=0, Tasks: 12 completed
   core:lint    Found 0 warnings and 0 errors.
   core:typecheck ok · core:test 338 passed (37 files) · core:build ok
   runtime:lint Found 0 warnings and 0 errors.
   runtime:typecheck ok · runtime:test 526 passed (44 files) · runtime:build ok (no coverage error)
   vue:lint     Found 0 warnings and 0 errors.
   vue:typecheck ok · vue:test 114 passed (21 files) · vue:build ok
   coverage thresholds (90/90/85/90) met; the new modules report
   optimistic.ts 98.5 stmts / 92.6 branches and websocket.ts 95.3 stmts / 88.4 branches
```

Repo-wide gate:

```
moon run :lint :typecheck :test :build --concurrency 1 --force → EXIT=1
  × router:typecheck — src/loader.ts(310,5) and (363,7): TS2554: Expected 4 arguments, but got 3.
                       test/first-payload.test.ts(190,37) and (193,50): TS2339: Property 'extra' …
  × router:lint     — test/{auto-types.test-d,lazy-components.test,first-payload.test}.ts:
                      expect-expect / no-await-in-loop / always-return / consistent-function-scoping
```

Every failure traces to `packages/router`, which this pass does not own and did not touch: the router
agent's in-flight `requestOptions` gained a fourth `fetch` parameter that two call sites in
`src/loader.ts` do not pass yet, and their new test files fail lint. It cascades outward, because
those sources are in every project's type program: `local:typecheck`, `effect:typecheck` and
`effect:test` also fail with only `../router/src/loader.ts(…): TS2554`, and `router:build` fails with
the same two errors (`vite:build`, `pokedex:*` depend on it).

Unrelated red at the time of writing, in another agent's in-flight work and not in this pass's files:
`vite:test` (`test/routes.test.ts`, the generated route table's include globs and page imports) and,
transiently, a `core:test` `config.test.ts` mismatch over `DEFAULT_INCLUDE` (both `packages/core/src/config.ts`
and its test are modified in the working tree by that agent; it went green again while this report was
being written). `moon` aborts the pipeline at the first failure, so the remaining projects were run
explicitly: everything outside `packages/router` and the route-generation work above is green
(`cli:lint`/`cli:typecheck`/`cli:test` 119 tests, `local:lint`/`local:test` 95 tests, `effect:lint`,
`effect:test` 109 tests, `vite:lint`/`vite:typecheck`).

One router error *was* caused by this work and is already fixed: `router:typecheck` failed with
`Property 'settled' is missing … in type 'RouteQueryHandle<TData>'` while `settled()` was a required
member of `QueryHandle`. It is optional now, `router:typecheck` gets past `src/query.ts`, and the
remaining router errors are the agent's own.

### Golden regeneration

`UPDATE_GOLDENS=1 moon run core:test` regenerated `packages/core/test/golden/tree/**`. Two of the
changed files are this work's (`schema.graphql.golden` gains
`directive @listTarget(name: String!) on FRAGMENT_SPREAD` and `directive @optimisticKey on FIELD`).
The other golden files changed because the emitter agent's in-flight `GENERATED_BANNER` change in
`packages/core/src/emit.ts` is already live and the committed goldens were stale relative to it; the
regeneration is what a run of their own `UPDATE_GOLDENS=1` would produce. Flagging it so it is not
mistaken for this pass's artifact change.

## Deliberately not done

- **`@defer` behind a route loader** (ranked item 1) and **SSR streaming of deferred patches**
  (item 9): the loader still awaits the whole multipart stream. Out of scope for this pass.
- **Fragment-level pagination** (item 2): `@paginate` inside a fragment is still `FLM1008`.
- **A `@listTarget` runtime distinction between `target: 'all'` and `'single'`**: this cache keeps one
  membership array per list name, so there is no second list instance for `'all'` to reach;
  `Cache.remapOptimistic` and `ListManager.apply` read the operation's `list` and `position`, and the
  target is recorded but has nothing to select between. `@allLists` stays reserved.
- **`Client.dispose()` closing the socket**: the transport owns it (see item 3).
- **`@optimisticKey` on a multi-key type**: stamping one marked field cannot complete a
  `keys: ['a','b']` id; the payload is then written exactly as before and the confirmation warns that
  the key is unresolved. A per-key stamping scheme is a follow-up.
- **Connection-level blocking for an unresolved key** (Houdini blocks a second mutation that
  references a pending id): this runtime reports and remaps, it does not queue dependent mutations.
- **Docs**: `docs/**` is another agent's. The rows to change are listed below.

## Docs rows to change (for the docs agent)

Format is the pages' own: the matrix row, the new Flamme cell, and the sentence that moves.

### `docs/parity.md`

| Row | New cell text |
| --- | --- |
| `**Lists and connections**` (line 30) | `Yes: `@list(name:)`, `@paginate`, `_toggle` / `_insert` / `_remove` list fragments, `@append` / `@prepend` positions and `@listTarget(name:)`` |
| `**Optimistic updates and rollback**` (line 32) | `Yes: `useMutation({ optimistic })` writes an optimistic layer and rolls it back on error, and `@optimisticKey` writes an unresolved record under a generated id that the confirmation remaps, list membership and links included` (conditional on the two emitter lines landing; until then, append `; the artifact flag is written by the emitter`) |
| `**Subscriptions**` (line 33) | `Yes: subscription artifacts, `useSubscription`, `client.subscribe`, the kind plugin, and a `graphql-transport-ws` WebSocket transport (`createWebSocketTransport`) with reconnection, resubscription and the §12.1 error taxonomy` |
| `**SSR**` (line 36) | `Yes: one client per request, loaders run in the server navigation, `serialize()` / `hydrate()` carry the cache, and `useAwaitedQuery` awaits a document no loader covers during the server render; deferred patches do not stream` |

The ranked list "Gaps worth closing" loses items 3, 4, 5 and 6 and renumbers 1, 2, 7→3, 8→4, 9→5,
10→6, 11→7, leaving the `@defer`-behind-a-loader and fragment-pagination entries at the top. The
Flamme rows stay `Yes` for lists and subscriptions, `Yes` for SSR, and `Yes` for optimistic updates
once the emitter lines land.

### `docs/limitations.md`

- **Land the "Declared but not wired" rows** (delete each row; the table's intro sentence stays
  true):
  - `@append` (line 58) — now has its own branch.
  - `config.defaultListTarget` (line 59) — `@listTarget` is implemented.
  - `Artifact.optimisticKeys` (line 61) — the IR carries it and the runtime reads it; the artifact
    literal is the emitter's two lines.
  - `FieldSpec.optimisticKey, ListSpec.includeListID` (line 64) — rewrite to `ListSpec.includeListID`
    alone: "Declared and documented as reserved for `@includeListID`, which is `FLM1008`. It is never
    `true` in v1."
- **Add to the "Landed (rows replaced, not carried)" table** (matching its existing rows):
  - `@optimisticKey` | Implemented. | `id @optimisticKey` marks the field that will hold a created
    record's server id; the runtime stamps `@@optimistic:<n>` into an unresolved optimistic payload,
    writes the record, its list membership and its links under it, and on confirmation remaps the
    record and every reference to the server id. A rollback drops the temporary record; a
    confirmation that leaves the key unresolved, or whose temporary record is gone, is reported with
    a DEV warning. `isOptimisticId` detects a pending id. See [directives.md](/directives).
  - `@append`, `@prepend`, `@listTarget` | Implemented. | The spread's own `@append` / `@prepend`
    decides the insert position; `@listTarget(name:)` pins the operation to a named list declared
    somewhere in the project, and `FLM1016` reports a name nothing declares. See
    [directives.md](/directives).
  - Subscription transport | Shipped. | `createWebSocketTransport` speaks `graphql-transport-ws` over
    the platform `WebSocket` with `createClient({ subscribe })`: reconnection with backoff,
    resubscription, queued subscriptions while the socket is down, `NetworkError` (FLM3001) for a
    socket that is gone for good (wrapped as FLM3004 by the plugin), operation errors on the result,
    and `dispose()`. No new dependency.
  - Awaited SSR read | Shipped. | `useAwaitedQuery` awaits a document's request during `setup` on the
    server, so `renderToString` renders the data and the client hydrates from the payload with no
    second request. `QueryHandle.settled()` is the primitive underneath. See [ssr.md](/ssr) /
    [limitations.md](/limitations).
- The section intro "Six rows used to sit here claiming a placeholder router, …, reserved
  `@required`/`@when`" counts rows; with four more landed rows it should read as a count-free
  sentence or be updated to the new number.

### `docs/api-reference.md` (generated by `node docs/site/api-rows.mjs`)

New public exports, so the page and its per-package counts must be regenerated:
`@flamme/runtime` — `createWebSocketTransport`, `isOptimisticId`, `OPTIMISTIC_ID_PREFIX` (values);
`OptimisticKeySite`, `SubscriptionTransport`, `WebSocketEventLike`, `WebSocketFactory`,
`WebSocketLike`, `WebSocketTransportOptions` (types). `@flamme/vue` — `useAwaitedQuery` (value). `QueryHandle`
gains the optional `settled()` member. `docs/directives.md` should move `@optimisticKey` and `@listTarget` out
of the reserved list into the implemented table (with their argument shapes) and drop the "`@append`
has no distinct branch" prose from §"`@prepend` and `@append`"; `docs/errors.md` should note the new
`FLM1016` trigger for `@listTarget` and the two new `FLM1008` location messages.

## Files changed

New: `packages/runtime/src/network/websocket.ts`, `packages/runtime/src/optimistic.ts`,
`packages/vue/src/ssr.ts`, `packages/core/test/list-position.test.ts`,
`packages/core/test/optimistic-key.test.ts`, `packages/runtime/test/client/list-target.test.ts`,
`packages/runtime/test/client/optimistic-key.test.ts`, `packages/runtime/test/optimistic.test.ts`,
`packages/runtime/test/network/websocket.test.ts`, `packages/vue/test/ssr-awaited.test.ts`,
`packages/vue/test/fixtures/{awaited-query.ts,AwaitedPage.vue,AwaitedRoot.vue}`.

Modified: `packages/core/src/{ir,validate,schema}.ts`, `packages/runtime/src/{artifact,cache/index,index,pipeline}.ts`,
`packages/runtime/src/plugins/mutation.ts`, `packages/vue/src/{query,ssr,index}.ts`,
`packages/core/test/golden/tree/**` (regenerated).
