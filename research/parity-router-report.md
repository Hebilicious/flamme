# Parity gaps 1, 7 and 8: the router slice

Scope: `packages/router/**`, `packages/core/src/config.ts`, `apps/pokedex/**`. Items 1, 7 and 8 of
`docs/parity.md`'s ranked list ("Show `@defer` behind a route loader", "Several queries per page",
"Lazy route components"). `packages/runtime` was not edited: the runtime changes item 1 still needs
are listed below, precisely.

## Item 7 — several queries per page

### Conventions implemented

| surface | how a page declares it |
| --- | --- |
| primary | `+page.gql` (or the configured `routing.documentFile`), the `Page` export of `+page.ts`, or an inline query in the page `.vue` — unchanged precedence |
| named | `+page.<handle>.gql`, one per handle |
| layouts | the same two, as `+layout.gql` / `+layout.<handle>.gql` |

- The handle is the infix (`+page.moves.gql` is read as `document: 'moves'`); it is `[A-Za-z0-9_]+`,
  and the pattern follows a configured `documentFile` (`+page.graphql` gives `+page.<handle>.graphql`).
- Every declared query becomes its own loader on the route, ordered primary first, then named
  documents sorted by handle. **Nothing is pruned**: a declared document is always loaded, even when
  no component reads it, so "one request per document, all during navigation" holds for every file.
- A page reads the primary with `usePageQuery()` and any document with
  `usePageQuery({ document: '<handle>' })` (typed from the generated registry) or by index with
  `usePageQuery({ document: 0 })`.
- FLM3004 (two query documents on one page) still fires only for the **primary** surface; named
  documents are handles, not competing primaries. FLM3002 (no artifact) now covers every document.
- Single-document routes are byte-identical: no `handle` is emitted and the new registries are not
  declared (golden test `routes-module.test.ts`, plus a targeted test in `page-documents.test.ts`).
- `packages/core/src/config.ts` adds `src/pages/**/+page.*.gql` and `+layout.*.gql` to the resolved
  `include`, so a narrow project still compiles the named files.

### Generated module excerpt (`page-documents.test.ts` expectations)

```ts
    loaders: [
      {
        load: (client) => createPageLoader(client, DocInfo, []),
      },
      {
        handle: 'evolution',
        load: (client) => createPageLoader(client, DocEvolution, []),
      },
    ],
...
declare module '@flamme/router/auto' {
  interface FlammeGeneratedRoutes {
    readonly species: PageData<typeof DocInfo>
  }

  interface FlammeGeneratedPageDocuments {
    readonly evolution: PageData<typeof DocEvolution>
    readonly moves: PageData<typeof DocMoves>
  }

  interface FlammeGeneratedRouteDocuments {
    readonly species: readonly [PageData<typeof DocInfo>, PageData<typeof DocEvolution>, PageData<typeof DocMoves>]
  }
}
```

`defineFlammeRoutes` materialises each definition once and fills `meta.documents` (handle → the same
loader instance the guard runs) from that pass, so a handled document is never built twice.

### Proofs

- `packages/router/test/page-documents.test.ts` (7 tests): loader order, the directory-named-after
  the page spelling, a configured document name, FLM3004 unchanged, FLM3002 per document, the
  generated handle/registry emission, and the single-document module with no `handle:` and no new
  interfaces. RED first: 6 of 7 failed before implementation.
- `packages/router/test/page-documents-runtime.test.ts` (4 tests, jsdom): a route with two documents
  issues exactly one request per document during navigation (including the document no component
  reads) while the page reads both from the cache with zero component requests; an unknown handle
  throws FLM4013; a single-document record has no `documents` meta.
- `packages/router/test/auto-types.test-d.ts`: the named and indexed reads are typed from the
  generated registries; an undeclared handle is a compile error.
- `apps/pokedex`: the species page declares a second document
  (`src/pages/[[id]]/+page.types.gql`, `query SpeciesTypes`) and renders the type badges through
  `usePageQuery({ document: 'types' })`; the router-loader, route-query, local-first and integration
  expectations were updated from `['Info']` to the route's two documents, preserving each count
  claim. Browser: `types: ["Grass", "Poison"]` rendered from the second document (screenshot
  evidence in the session log).

### Core files owned by others (reported, not edited)

- `packages/core/src/validate.ts`: FLM1010 exempts exact basenames (`+page.gql`, `+layout.gql`). Two
  routes that each declare `+page.moves.gql` share that basename and would be FLM1010 **errors**
  today. `indexProject` needs the exemption to match the convention's pattern
  (`+page.*.<ext>`, `+layout.*.<ext>`), e.g. by taking a predicate instead of a basename list, and
  `validate.ts`'s call site (`indexProject(..., [routingDocumentName(config,'page'), ...])`) must pass
  it.
- `packages/core/src/extract.ts` (FLM1030): unchanged and still correct — `+page.gql` beside
  `+page.ts` is an ambiguity about the *primary* document. A named `.gql` beside `+page.ts` is now a
  handle and must **not** be reported; the current exact-name check already does the right thing, so
  no edit is needed. If the message is edited, it should say that a named document is the escape.

## Item 8 — lazy route components

Emitted `() => import(...)` for page **and** layout components; there is no config switch. Reason:
every route wants its own chunk, the loader factories stay eager (they are data), and a switch would
double the golden surface for an escape hatch a bundler config already provides.

```ts
  {
    name: '[[id]]',
    path: '/:id',
    meta: { flamme: 'page' },
    component: () => import('../src/pages/[[id]].vue'),
```

- `EmittedRoutes.components` is now `absolute path -> specifier` (there is no local binding).
- The typed page registry is unchanged (`pageQueries`, `FlammeGeneratedRoutes` are typed from the
  artifact imports, not from component bindings).
- `defineFlammeRoutes` keeps the raw loader on the record (vue-router resolves it) except when it has
  to compose a layout around a page (`meta.layout`), where it wraps both sides with
  `defineAsyncComponent` **once** and returns a real component object. A bare arrow function there
  would be mistaken by vue-router for one more lazy import, and a fresh `defineAsyncComponent` per
  render would remount the subtree. `routes-plan.test.ts` now asserts the composed record is an
  object; `lazy-components.test.ts` renders it.
- Real build proof (`moon run pokedex:build`, `apps/pokedex/dist`):
  - `dist/assets/index-DrpLejZI.js` 16.96 kB — the entry;
  - `dist/assets/Shimmer-BQAX-Q_J.js` 208.10 kB — the shared/vendor chunk (router, artifacts, route table);
  - `dist/assets/__id__-CFJWK8k5.js` 13.73 kB — **the page component's own chunk**;
  - `grep -c flavor-text dist/assets/__id__-*.js` = 1, `grep -c flavor-text dist/assets/index-*.js` = 0.
- Browser (vite preview): requests show `index-*.js` + `Shimmer-*.js` on load and
  `__id__-CFJWK8k5.js` + `__id__-j-L_S5q1.css` fetched separately, with the page rendered after
  navigation. Request counts are unchanged: the same suite that counts requests passes.
- `pokedex:build-vize` also splits (`__id__.vue-Be0N6Wcg.js`, 18.58 kB).

## Item 1 — `@defer` behind a route loader

### What the router does now

`queryLoader` resolves at the **first payload of its own response**:

- per request it passes `client.query` a transport (`QueryOptions.fetch`) that wraps
  `client.config.fetch` and notes when *this* response answers `hasNext: true`;
- the cache notification raised by that payload's write resolves the loader, which returns the stable
  cache view; `client.query` keeps streaming and every patch re-notifies the view;
- a single-payload response never arms the signal, so non-incremental behaviour is unchanged;
- a foreign document writing records the read can see no longer settles this loader (see the
  precision test), which matters because two documents on one route write the same `id`/`__typename`;
- a failure after the first payload cannot fail the loader any more; it rides on the page's own read,
  which joined the same in-flight request.

A second router bug surfaced while proving this: the loader's cache subscription key was
`_ROOT_::<hash>` **without the variables**, so a second navigation re-used the registry entry whose
`(record, field)` index was built for the first navigation's variable-dependent field keys
(`species(id: 1, …)` vs `species(id: 2, …)`) and no notification ever arrived. The key now includes
`stableStringify(variables)`. This is why the first navigation worked and every later one did not.

### Proofs

- `packages/router/test/first-payload.test.ts` (3 tests, real client + real navigation guard):
  1. a streaming response with a parked patch settles the navigation on the first payload, and the
     patch then fills the same stable object — one transport call;
  2. a single-payload response still makes the loader wait for the request (RED before the change:
     the old loader awaited everything; the new one must not resolve early here);
  3. another document writing `message` (a field this document reads) does not settle this loader,
     even though the cache view follows that write.
- `apps/pokedex/test/deferred.test.ts` (2 tests): the loader path paints the species with the chain
  row unfilled and one request, then the patch fills it; the page-owned (`loaders: false`) path
  still behaves as before.
- `apps/pokedex/test/defer-loader.test.ts` (2 tests, real HTTP): the fixture handler with
  `deferDelayMs` and the app's own transport — one `Info` request, the navigation settled while the
  patch iterable is still open (`streaming('Info') === 1`), first paint unfilled, then filled; and
  the same on a second navigation with a partly warm cache (the case the browser first exposed).
- Browser (`vite preview` of the built app, `POKEDEX_DEFER_DELAY_MS=6000` so the pending state is
  easy to capture). Timeline of one navigation, sampled from the page:

  ```
  t=150ms  path /8  dex 8  links 0  placeholders 3  types ["Water"]
  t=6600ms path /8  dex 8  links 3  placeholders 0
  ```

  Screenshots: with the patch still on the wire the evolution row is three bare placeholders while
  the species, sprite, flavour text and the `Bug`/`Water` badge (the second document) are painted;
  after the patch the row renders the real forms (`Caterpie`, `Metapod`). The requests list shows a
  single `POST /graphql` for that navigation.

### The runtime changes this still needs (not edited: `packages/runtime` is another owner's)

1. **`parseMultipart` cannot emit a part before the next boundary.**
   `packages/runtime/src/network/incremental.ts` yields part *n* only when the delimiter that follows
   it arrives, so the first payload of a two-part body is observable only when the server starts
   writing the patch. Measured against the fixture: the handler wrote the initial part at ~546 ms and
   the transport resolved at ~1418 ms, exactly when the patch's boundary was written. The loader can
   only resolve as early as its transport does. Fix: emit a part when its JSON body is complete
   (balanced-brace/`JSON.parse` on the buffered prefix) rather than when the next delimiter appears.
   Until then the Pokedex fixture writes one empty part after the initial payload
   (`GraphQLHandlerOptions.announceFirstPayload`, off by default, on for the dev/preview server) so
   the demonstration is possible at all.
2. **`deferredPresent` counts a `@loading` frame as a delivered key.**
   `packages/runtime/src/incremental.ts`'s `deferredPresent` reads the target's keys and tests
   `!== undefined`; a missing `@loading(count:)` field reads as a loading frame, so a store created
   after the first payload reports the label `ready` (`{evolutionChain: 'ready'}`, observed in the
   app test). `<Deferred>` then renders its **default** slot, and the `#fallback` slot (and its
   `failed` state) can never render for that page. Fix: treat a frame value as absent in
   `deferredPresent`. This is the one thing that still separates "the skeleton is on screen" from
   "the boundary's fallback slot is on screen".
3. **Stores that join an in-flight request do not see intermediate commits.**
   `DefaultQueryLifecycle.#join` copies the leader's result once, when the leader settles, so a
   joiner's `hasNext`/`deferred` never transition per patch. The parity page already names this
   ("fanning patches out to every store that joined the request"); it is what would let the page's own
   read report `hasNext: true` at first paint instead of learning it after the stream ends.

A cleaner runtime seam for (1)+(3) would be a first-payload signal on `client.query` itself
(`onFirstPayload`, or a `query` that resolves `{ first, done }`), which would let the router drop the
transport wrapper.

## What I did not do

- No edits to `packages/runtime`, `packages/vue`, `packages/vite`, `packages/cli`, `packages/local`,
  `packages/effect`, `packages/core/src/{extract,emit,generate,ir,validate,schema}.ts`, `docs/**` or
  `spec/**`. The FLM1010 exemption and the three runtime changes above are reported, not applied.
- The other parity rows (subscriptions, `@optimisticKey`, list positions, awaited SSR, fragment-level
  pagination, SSR patch streaming, editor tooling) were not attempted.
- One observation left alone: in the **browser** the app shell renders twice (two "Pokédex" headers,
  two favourites bars), because `src/main.ts` mounts `+layout.vue` as the app root while the planner
  also emits a `+layout` record with `redirect: '/1'` for the same component. The suite no longer
  notices (behaviour 5 passes), and it is an app-shell/planner question outside the three items; the
  screenshots in this report were taken with it present. It also explains why the earlier
  `integration.test.ts > behaviour 5` failure appeared and then disappeared while other agents were
  editing `@flamme/local`.

## Gates

Scoped (`moon run router:lint router:typecheck router:test router:build pokedex:lint pokedex:typecheck pokedex:test pokedex:build pokedex:build-vize --concurrency 1 --force`): **exit 0**.

- `router:lint` 0 warnings / 0 errors; `router:typecheck` clean; `router:test` **170 passed / 20
  files**; `router:build` ok.
- `pokedex:lint` 0/0; `pokedex:typecheck` clean (app + server); `pokedex:test` **159 passed / 16
  files**; `pokedex:build` and `pokedex:build-vize` both build, with the layout and page each in
  their own chunk (`_layout-DnEWD4zr.js` 4.21 kB, `__id__-DOLnht-i.js` 13.77 kB, entry
  `index-BwFeYyL2.js` 12.66 kB, shared `routes-P84dajOa.js` 207.12 kB).

Repo-wide (`moon run :lint :typecheck :test :build --concurrency 1 --force`): **exit 0**. core,
runtime, vue, vite, cli, local, effect and pokedex all lint, typecheck, test and build.

One earlier run of the repo gate failed on `pokedex:test` for an infrastructure reason, not a test:
"the coverage report directory ... is already in use by another Vitest process", i.e. another agent
was running that suite concurrently. The sequential re-run is green.

## docs rows to change

`docs/parity.md`

| row | cell today | new cell |
| --- | --- | --- |
| `@defer` / `@stream` | `Partial: implemented end to end client-side (multipart accept, patches merged into the cache, <Deferred>, useDeferred, is<Label>Ready, Incremental<T>); SSR does not stream patches and a route loader awaits the whole stream` | `Partial: implemented end to end client-side (multipart accept, patches merged into the cache, <Deferred>, useDeferred, is<Label>Ready, Incremental<T>); the route loader now resolves at its own first payload, so the deferral is visible during navigation, and SSR does not stream patches` |
| `Router integration` | `Yes: src/pages/** is the route table, generated loaders land in meta.loaders, usePageQuery() reads the page's own, and the explicit API covers the rest` | `Yes: src/pages/** is the route table, generated records lazy-import their components, a directory may declare several documents (one loader each, read by handle or index), and the explicit API covers the rest` |
| ranked gap 1 (`Show @defer behind a route loader`) | cost `one runtime change in the incremental path plus a store join, about three days` | replaced by what landed, with the residual runtime work named: the multipart parser's first-part emission, `deferredPresent` and the store join |
| ranked gap 7 (`Several queries per page`) | open, `about three days` | landed |
| ranked gap 8 (`Lazy route components`) | open, `about three days` | landed |

`docs/limitations.md`

- Row 22 (`@defer`/`@stream` behind a route loader, and SSR streaming): replace "a route loader awaits
  the whole stream, so the deferral is **invisible in the app as shipped** during a navigation, and
  the fallback is visible only when the page owns its read (no loader, or `loaders: false`)" with: the
  loader resolves at its own first payload, the remaining limits are that `parseMultipart` emits a
  part only at the next boundary, that a store created after the first payload reads a `@loading`
  frame as a delivered key (so `<Deferred>`'s `#fallback` slot does not render) and that joined
  stores do not see per-patch commits.
- Row 24 (`One query per page`): replace the row with the new convention — `+page.gql` primary plus
  `+page.<handle>.gql` named documents, one loader each, `usePageQuery({ document })`, FLM3004 for the
  primary surface only; the residual is that the named pattern needs the FLM1010 exemption.
- Row 25 (`No lazy route components`): delete the row (the generated records now lazy-import their
  components; `pokedex:build` proves the page chunk), and move the deleted surface into the "Landed"
  table in the page's own format.
- The `@flamme/router` row in the Landed table should mention the multi-document convention and lazy
  components.
