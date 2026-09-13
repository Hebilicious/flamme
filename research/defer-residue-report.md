# The `@defer` parity residue: four fixes in `packages/runtime` and `packages/core`

Scope: `packages/runtime/**` and `packages/core/src/validate.ts` (item 4 only), plus the three
`apps/pokedex` edits the parent agent explicitly authorised for item 1's fixture verdict and the two
behaviour-3 assertions (listed where they are made). Nothing under `docs/**`, `spec/**`,
`packages/router`, `packages/vue`, `packages/vite`, `packages/cli`, `packages/local` or
`packages/effect` was edited. The four items are the runtime/compiler residues
`research/parity-router-report.md` §"Item 1" measured and left for their owners; all four are closed
here, each with a failing test first (RED captured) and a green run after.

## Item 1 — `parseMultipart` emitted a part only when the *next* boundary arrived

**Root cause.** `packages/runtime/src/network/incremental.ts`'s `parseMultipart` emitted a part when
it found the delimiter that *follows* it (`buffer.indexOf(delimiter)`, then `emit(head)`). A server
that writes the initial payload of a `@defer` response and then parks the patch therefore made the
initial payload invisible until the patch's boundary existed. The client's cache write, and with it
a route loader's resolution, was as late as the first patch.

**Fix.** A part is now emitted as soon as **its own bytes are complete**, from three signals, in this
order (`completePart`):

1. a `content-length` header: the part is emitted the moment exactly that many bytes of body have
   arrived, and never before, even when a shorter prefix already parses;
2. the buffered body (after its header block) parses as JSON: the delimiter that ends it has simply
   not been written yet, which is what a chunk boundary leaves behind;
3. the next delimiter, unchanged: the part is everything before it, which is what a well-formed
   stream always sends.

Early emission only happens once a delimiter has been seen (the parser is inside a part), so the
preamble is never parsed as a payload, and the delimiter path is byte-for-byte the old one. After an
early emission the parser returns to "waiting for a delimiter", which either opens the next part or
terminates the stream, so nothing is emitted twice.

**Tests that prove it** (`packages/runtime/test/incremental.test.ts`, `describe('the multipart parser')`):

- `emits a part as soon as its own JSON body is complete, before the next boundary exists` — writes
  the initial payload and nothing else, and requires the part before a macrotask elapses (RED:
  `AssertionError: expected 'idle' not to be 'idle'`), then writes the patch and the terminating
  boundary and requires the two parts in order.
- `emits a content-length-delimited part exactly when its declared bytes are complete` — a padded part
  whose JSON parses one byte short of its declared length: nothing is emitted at the parseable prefix
  (RED for the JSON-only reading of the fix), the part appears when the declared bytes complete, with
  no boundary on the wire, and the terminating boundary then ends the stream with no extra part.

The existing parser tests (chunk sizes 7/64/whole, the 2024 shape, torn parts, the no-stream
transport, the legacy single-payload form) are unchanged and still pass: they are the multi-part
contract.

**Measured before and after.** Two measurements, neither with the fixture's empty-part workaround in
play.

*Parser, the fixture's own wire timing* (a stub server that writes the initial part at 546 ms and the
patch 872 ms later — the fixture's `delay: 500` plus `deferDelayMs: 600`; temporary harness, three
runs each, since deleted):

| parser | first part observed | patch observed |
| --- | --- | --- |
| before (HEAD) | 1434 ms / 1435 ms / 1432 ms | 1434 ms / 1435 ms / 1432 ms |
| after | 563 ms / 565 ms / 567 ms | 1434 ms / 1437 ms / 1434 ms |

The initial payload is now observable at its own bytes (the fixture's cache write at ~546 ms, which
is the number the parity report measured) instead of at the patch's boundary (the ~1418 ms it
measured). Delta: **~871 ms**.

*App, end to end* (the real fixture handler over real HTTP with `deferDelayMs: 600` and
`announceFirstPayload: false`, the app's own transport, a real `mountApp` navigation; temporary
harness at the repo root, since deleted):

| parser | species painted | boundary fallback on screen | chain links | `Info` requests |
| --- | --- | --- | --- | --- |
| before (HEAD) | 2374 ms | no (the assertion that requires it fails) | at first paint | 1 |
| after | 1358 ms | yes, with the patch iterable still open | 2385 ms | 1 |

So the deferral is visible in the app as shipped: the species paints while the patch is parked, the
boundary shows its `#fallback`, and one request carries both payloads.

**Fixture-workaround verdict: removed.** `GraphQLHandlerOptions.announceFirstPayload` (and the
empty part it wrote) existed only to force a boundary so a boundary-delimited parser could emit the
initial payload — the option's own JSDoc said so. It is not needed: the end-to-end measurement above
ran the handler with it **off** and the first payload was still observable 600 ms before the patch,
and `defer-loader.test.ts` (400 ms delay, the app's transport, real HTTP) passes with the option
gone. Keeping it would also have left a wire shape no real server sends in front of the
demonstration. Removed, with the parent agent's explicit authorisation for these `apps/**` edits:

- `apps/pokedex/server/handler.ts`: the option and its JSDoc, the `announceFirstPayload` field of
  `writeIncremental`'s args, the `if (total > 0 && args.announceFirstPayload) { … }` empty-part write,
  and the call site.
- `apps/pokedex/vite.fixture-api.ts`: `createGraphqlHandler({ deferDelayMs })`, and its JSDoc now says
  the client emits the initial payload as soon as its own bytes are complete, so the skeleton is on
  screen for the whole window without the fixture writing anything extra.
- `apps/pokedex/test/defer-loader.test.ts`: `createGraphqlHandler({ deferDelayMs: 400 })` in the
  `beforeAll` and the `beforeEach`, and the doc comment now notes that the window is the client
  parser's own doing.

`grep -rn announceFirstPayload apps/` is empty.

## Item 2 — `deferredPresent` counted an absent key as delivered

**Root cause.** `packages/runtime/src/incremental.ts`'s `deferredPresent` read the target object's
whole selection with `mask: false` and tested `value[key] !== undefined`. An unmasked read reports a
**missing** field as `null` (it has to: the generated types make the key optional), so
`null !== undefined` was true and a deferred field that had not arrived counted as delivered. Under
`@loading` the same absence is what a frame's placeholders stand for, which is why the report saw it
as "a `@loading` frame counts as a delivered key": a store created after the first payload reported
`ready`, `<Deferred>` rendered its **default** slot, and the `#fallback` slot could never render.

**Fix.** Presence is decided one key at a time (`fieldPresent`): the field's own single-field
selection is read with `mask: false`, and the value counts only when `read.hasData` is true and the
value is not a loading placeholder (`!isPending`). `hasData` is false exactly when the only field in
the selection was absent — which the whole-selection read cannot express — so a delivered `null`
still counts as present while a missing field and a `@loading` frame do not.

**Decision, and the alternative rejected.** The brief's phrasing was "treat a `@loading` frame as
absent". The obvious implementation (read the target with `loading: true`, merge the frame into the
stored read the way `readDocument` does, treat a placeholder as absent) reports a **stored `null`**
as pending, because `mergeLoadingView` replaces a null stored value with the frame. A deferred field
the server legitimately answered with `null` would then stay `pending` for any store that joins after
the first payload. The per-key `hasData` read keeps that case `ready` and still reports a frame as
absent, so it is the semantics the report describes, implemented without the false negative.

**Tests that prove it.**

- `packages/runtime/test/incremental.test.ts` → `the per-label delivery state > does not count a
  loading frame as a delivered key`: with the species record in the cache and the deferred list
  absent, the `@loading(count: 3)` variant of the fixture artifact reads the field as three
  placeholders (`expect(isPending(frame.data?.['evolution_chain'])).toBe(true)`), and
  `cacheDeferredState` reports `{ chain: 'pending' }`; after the list is written it reports
  `{ chain: 'ready' }`. RED against the old predicate: `expected { chain: 'ready' } to deeply equal
  { chain: 'pending' }`.
- `packages/runtime/test/incremental.test.ts` → `a request whose transport streams patches > starts a
  store that joins after the first payload pending, until its patch lands`: the same shape at the
  store level, with a real `Client`, a real in-flight request and a gated patch — the store created
  after the first payload is `pending` at creation, stays `pending` while it joins, and turns `ready`
  when the patch lands. RED against the old predicate with the same message.
- The existing cache tests (`starts a store from the cache: ready when the deferred keys are already
  there`, `treats a stream target as ready from the cache when its list field is there`) still pass,
  which is the other direction: real data is presence.

## Item 3 — joined stores did not see per-patch commits

**Root cause.** `packages/runtime/src/lifecycle.ts`'s `DefaultLifecycle.#join` copied the leader's
result **once**, after `entry.promise` resolved (which is only after the leader's whole pipeline,
patches included). A store that joined an in-flight request therefore saw no intermediate commit: its
`hasNext`/`deferred` never transitioned per patch, and the data a patch wrote did not reach it until
the stream was over.

**Fix.** The in-flight entry gained a commit channel (`RequestJoins<TData>` in `requests.ts`):
`add(listener)` / `publish(patch)`. The leader's request context publishes every commit it **accepts**
(`#commit` now reports whether it wrote, so a superseded request's commits are not fanned out), and
`#join` registers a listener for the duration of the join, unregistering it in the same `finally` that
releases the entry. The joiner's listener applies the patch under the same guard the final copy uses
(`requestId === this.#requestId && generation === this.#generation`), so a superseded or torn-down
joiner writes nothing. `run()` now acquires the entry before building the context so the context can
carry it; `#acquire` has no dependency on the context.

**Test that proves it** (`packages/runtime/test/incremental.test.ts` → `a request whose transport
streams patches > fans every patch commit out to a store that joined the in-flight request`): a
`@stream` document whose two patches are released one at a time. A store created after the initial
payload joins the request; after the first patch (with the stream still open, `hasNext: true`) it must
show the appended item and the leader's `hasNext`/`deferred`. RED with the publish disabled:
`AssertionError: expected [] to deeply equal [ 'tackle', 'ember' ]` (the joiner had no data at all
mid-stream). After the second patch the joiner shows all three items, `hasNext: false` and
`{ moves: 'ready' }`.

The pre-existing join test (`shares the incremental state with a store that joined the in-flight
request`) still passes: the final copy is unchanged and idempotent beside the forwarded commits.

**Note (pre-existing, not a regression).** With `@dedupe(match: 'all')` two stores with *different*
variables can share one entry, and the leader's `data` commits now reach the joiner during the stream
instead of only at the end. The final copy already handed that same data over, so the fan-out widens
*when* it is visible, not *what* is shared.

## Item 4 — `FLM1010` exempted exact basenames, so two routes could not each declare `+page.<handle>.gql`

**Root cause.** `packages/core/src/validate.ts`'s `indexProject` took `exemptBasenames` and compared
basenames exactly (`new Set(exemptBasenames).has(basename)`), with `prepareProject` passing
`+page.gql` and `+layout.gql`. The router's multi-document convention (`+page.<handle>.gql`, whose
pattern `config.ts` already adds to `include`) was not exempt, so two routes that each declared
`+page.types.gql` produced a false `FLM1010`.

**Fix.** The parameter is `exemptDocuments`, and the exemption is the convention's **pattern**
(`isRoutingDocument`): the configured `documentFile` itself, or `<stem>.<handle><extension>` for a
handle matching the same `[A-Za-z0-9_]+` the router's `documentHandle` accepts (`+page.<handle>` when
the name has no extension). A name the pattern does not match is not exempt.

**Tests that prove it** (`packages/core/test/page-module.test.ts` → `describe('two pages with a
colocated document file')`):

- `does not report FLM1010 for two pages declaring the same document handle` — two routes, each with
  `+page.gql` and `+page.types.gql`; `validateProject` reports no diagnostics. RED:
  `expected [ 'FLM1010' ] to deeply equal []`.
- `still reports FLM1010 for two documents a .gql import could not tell apart` (existing, unchanged)
  — two `Info.gql` files still error, which is the "a genuinely duplicated document name still
  errors" direction.
- `does not exempt a name the documentFile pattern does not match` — `+pagefoo.gql` in two routes is
  still `FLM1010`, so the exemption did not become a `+page*` wildcard.

## Gates

Scoped, `moon run runtime:lint runtime:typecheck runtime:test runtime:build core:lint core:typecheck
core:test core:build --concurrency 1 --force`: **exit 0**, 8 tasks. `runtime:lint` 0 warnings / 0
errors, `runtime:typecheck` clean, `runtime:test` **531 passed / 44 files** (baseline 526),
`runtime:build` ok; `core:lint` 0/0, `core:typecheck` clean, `core:test` **340 passed / 37 files**
(baseline 338, verified by running the suite at HEAD), `core:build` ok. Coverage is above the
90/90/85/90 gates in both projects.

Repo-wide, `moon run :lint :typecheck :test :build --concurrency 1 --force`: **exit 0, 38 tasks
completed**, every suite green — core 340, runtime 531, router 170, vue 114, vite 142, effect 109,
local 95, cli 119, pokedex 159; all lint 0/0, all typechecks and builds clean. **1779 tests**, the
baseline 1772 plus the 7 added here.

`moon run pokedex:lint pokedex:typecheck pokedex:test pokedex:build pokedex:build-vize --concurrency
1 --force`: **exit 0, 14 tasks**; `pokedex:lint` 0/0, `pokedex:typecheck` clean, `pokedex:test` **159
passed / 16 files** (unchanged: the two behaviour-3 tests gained a `waitFor`, none was added or
removed), `pokedex:build` and `pokedex:build-vize` both build with the chunks intact (entry 13.45 kB,
`__id__` 13.77 kB, `_layout` 4.21 kB, shared `routes` 207.46 kB).

Two earlier runs of the same commands were killed by the environment (`Process vitest failed: exit
code 143`, i.e. SIGTERM: once at `core:test`, once at the start of `router:test`), with no test
failure reported. The identical commands re-run clean; the verdicts above are from the clean runs.

## What I could not close

**1. The two `apps/pokedex/test/integration.test.ts` assertions — closed with authorisation.** They
asserted the chain *synchronously* after `waitForDex`:

```
test/integration.test.ts:216  expect(…findAll('a')).toHaveLength(3)   -> expected [] to have a length of 3
test/integration.test.ts:228  expect(chain.findAll('a')).toHaveLength(2) -> expected [] to have a length of 2
```

At HEAD they passed only because the parser bug made the loader's first payload indistinguishable
from the end of the stream, so `waitForDex` implicitly waited for the patch. With item 1 fixed the
dex paints at the first payload and the assertion landed while the patch was still on the wire (the
row showed the boundary's fallback, three placeholders, so `findAll('a')` was empty). Proven by
swapping only `packages/runtime/src/network/incremental.ts`: the HEAD parser made both tests pass,
the new one made both fail; the chain does arrive (`defer-loader.test.ts`, which waits, passes either
way). The parent agent authorised the app-side change, so both tests now wait for exactly the
condition they assert, against the app's own client, with no assertion weakened:

```ts
const chain = app.wrapper.find('[data-testid="evolution-chain"]');
await waitFor(() => chain.findAll('a').length === 3, app.client, 'the deferred chain', SLOW);
expect(chain.findAll('a')).toHaveLength(3);
expect(chain.findAll('img')).toHaveLength(3);
// and the two-stage case: length 2, then one [data-testid="species-preview-placeholder"]
```

The `SLOW` budget (8 s) is the file's own for the fixture's 500 ms delay. No third assertion in that
describe depended on a synchronously-complete chain.

**2. Docs and spec rows are not mine to edit.** The rows to change are below.

**3. Left as they were, deliberately.** SSR streaming of HTML patches; a nested `@defer` delivered
eagerly by its parent's patch; `@stream` only for a list whose path does not cross another list;
`@defer`/`@stream` inside a fragment definition (`FLM1008`) and duplicate labels (`FLM1026`). The
cleaner seam the parity report suggested for items 1 and 3 — a first-payload signal on
`client.query` — is not needed: the parser now hands the first payload over when it is complete, and
the router's transport wrapper stays as it is.

**4. One recommendation, not applied: pin the `#fallback` slot in the app suite.** Items 2 and 3 are
pinned in `packages/runtime/test/incremental.test.ts`, and the temporary end-to-end harness proved
the app-level claim (the loader path renders `[data-testid="evolution-chain-fallback"]` at first paint
with the patch parked, and it is gone after the patch). No *permanent* app test asserts which slot
renders: `apps/pokedex/test/deferred.test.ts`'s loader test counts
`[data-testid="species-preview-placeholder"]`, which is 3 for both slots, so it passed before the fix
too. If the parity cell should be pinned at the app level, `apps/pokedex/test/defer-loader.test.ts` is
the place — after `waitFor(() => …dex-number === '1')` and before the existing placeholder assertion:

```ts
expect(app.wrapper.find('[data-testid="evolution-chain-fallback"]').exists()).toBe(true);
expect(app.wrapper.find('[data-testid="evolution-chain-failed"]').exists()).toBe(false);
await waitFor(() => chainLinks(app).length === 3, app.client, 'the deferred chain', 8000);
expect(app.wrapper.find('[data-testid="evolution-chain-fallback"]').exists()).toBe(false);
```

That is a new assertion, outside the two-test authorisation I was given, so it is reported rather
than made.

## Docs rows to change

`docs/parity.md`, the `@defer` / `@stream` row (line 35). The cell today ends "…; the route loader
resolves at its own first payload, so the deferral is visible during a navigation, and SSR does not
stream patches". New cell, same shape:

> Partial: implemented end to end client-side (multipart accept, patches merged into the cache,
> `<Deferred>`, `useDeferred`, `is<Label>Ready`, `Incremental<T>`); a part is emitted as soon as its
> own bytes are complete, the route loader resolves at its own first payload, and a store created
> after that payload starts the boundary `pending`, so `<Deferred>`'s `#fallback` slot renders during
> a navigation while the patches are still on the wire; SSR does not stream patches

`docs/parity.md`, "Gaps worth closing, ranked": item 1 ("Finish the first-payload path in the
runtime") is closed — delete it and renumber the rest (fragment-level pagination becomes 1, and so
on). Item 3 (SSR streaming) keeps its text with one clause changed: "the deferral is now visible
behind a loader, the `#fallback` slot included, but the HTML still waits for the whole response…".

`docs/limitations.md`, row 22 ("The `@defer` first-payload path, and SSR streaming"). The three
runtime residues named there are gone. New row:

> | `@defer`/`@stream` and SSR streaming | The directives are implemented client-side (see the "Landed" table) and the runtime half is complete: a multipart part is emitted as soon as its own bytes are complete (a `content-length`, a JSON body that parses at the end of a chunk, or the next delimiter), a route loader resolves at the first payload of its own response, a store created after that payload starts the boundary `pending` (a `@loading` frame is not a delivered key) so `<Deferred>`'s `#fallback` slot renders behind a loader, and every store that joined the in-flight request follows the leader's per-patch commits. What is left is server-side: no HTML patch streaming, so a server render still waits for the whole response, and a nested `@defer` is delivered eagerly by its parent's patch. `@stream` is emitted for a list whose path does not cross another list, and a streamed list's element type is unchanged. `@defer`/`@stream` inside a fragment definition is `FLM1008` (a fragment has no request of its own), and a duplicate label is `FLM1026`. | SSR streaming of HTML patches would need a server-side store and a renderer protocol no framework ships, which is why the chosen semantics are "server waits, client defers". Nothing else about the client-side path is missing. |

`docs/limitations.md`, row 24 ("A named document's basename must be unique across the project"):
**delete the row.** `indexProject`'s exemption now follows the `documentFile` pattern, so two routes
may each declare `+page.moves.gql`; the remaining rules it mentioned (two primary documents on one
surface are `FLM3004`, `+page.gql` beside `+page.ts` is `FLM1030`) are compile rules, not a
limitation. In the Landed table, extend the "Several documents per page" row with the exemption:

> … Each named document gets its own generated loader, ordered after the primary one, and is read
> with `usePageQuery({ document: '<handle>' })`. The routing convention's own documents are exempt
> from `FLM1010` by pattern (`+page.gql` and `+page.<handle>.gql`, `+layout` likewise), so two routes
> may declare the same handle. See [routing.md](/routing).

`docs/limitations.md`, Landed table, the `@defer`, `@stream` row: replace the closing sentence "the
runtime residue that keeps the `#fallback` slot from rendering is in the table above" with

> and a store that joined the in-flight request follows the leader's per-patch commits, so a page
> behind a loader paints the species, then the boundary's `#fallback`, then the chain.

Optional, outside the two pages the brief names: `docs/errors.md`'s `FLM1010` row could add "A
routing convention's own documents (`+page.gql`, `+page.<handle>.gql`, and the `+layout` pair) are
exempt: they are addressed by their directory, never by path." `spec/spec.md`'s FLM1010 table row
(line 1736) still describes the rule without the exemption; `spec/**` is out of scope.
