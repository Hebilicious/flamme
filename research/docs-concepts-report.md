# Documentation: the concepts, architecture and persisted-query pages

Scope: `docs/index.md`, `docs/getting-started.md`, `docs/limitations.md`, three new pages
(`docs/architecture.md`, `docs/concepts.md`, `docs/persisted-queries.md`), the `PAGES` registration
in `docs/.vitepress/site.mjs`. No file under `packages/**` or `apps/**` was modified. No new figure
was added, so `docs/site/figures.mjs` was not edited.

## What was written, per page

**`docs/architecture.md` (new, 5 tables, 5 existing figures).** The birds-eye view the user asked
for. It leads with the five problems (over-fetching, prop drilling, stale data, waterfalls, untyped
documents) in a problem / symptom / answer table, states the model in four sentences (documents live
next to the component; the compiler turns each into an artifact; the cache is normalized and the
artifact is the read/write plan; a fragment is a dependency, not a query), then walks the compile
leg (extract, validate, IR, emit) and the runtime leg (artifact, client, normalized cache,
composable, component) as tables with the `compile-pipeline` and `runtime-flow` figures. The
fragment section uses `fragment-masking` and `nested-fragments`; the routing section uses
`route-loading` and a page / route / layout / loader table. It ends with the package dependency
edges and an honest "when to use Flamme, and when not to" table: no SSR streaming of patches, no
visible deferral behind a route loader, one cache backend, no editor LSP, packages unpublished, Vue
only, no build step means no Flamme, and the persisted-query server half is yours.

**`docs/concepts.md` (new, 2 tables, 11 highlighted blocks, one syntax-switch group).** The page the
user said was missing, in the requested order: Document (the three surfaces, the `FLM1002`
reachability error and the `FLM1007` unused-variable rule), Fragment (masking, `$key`, the
` $fragments` reference, "no variables of its own"), Page query, Route query, the decision table,
Cache and store, Loader, Layout. The switch demo is one group: `{style=gql}` `+page.gql`,
`{style=ts}` module, `{style=inline}` `.vue`, using `docs/.vitepress/plugins/switch.mjs`, which
exists and documents exactly that authoring form.

**`docs/getting-started.md` (rewritten section).** A new "The whole setup" section after section 2,
with five labelled files in order: (1) `flamme.config.ts`, (2) the document as
`src/pages/species/+page.gql` plus a pointer to the three surfaces, (3) `src/pages/species/[id].vue`
reading it with `usePageQuery()`, (4) `src/main.ts` (client, router, `DataLoaderPlugin`,
`FlammePlugin`), (5) the generated tree as a one-line-purpose table, then a "What just happened"
paragraph: one request during navigation, the page renders from the cache, the fragment child costs
nothing, back and forward cost zero. Existing verified commands and numbering were left alone
(`## 8. Routing and data loading` and its anchor are unchanged, because `docs/site/checks.mjs`
asserts `id="_8-routing-and-data-loading"`). Section 6 now points at
`/concepts#the-three-surfaces`.

**`docs/persisted-queries.md` (new, 1 table, 11 highlighted blocks).** What it buys (smaller
requests, an allowlist, no arbitrary documents, one id), the real manifest excerpt from
`apps/pokedex/.flamme/persisted.json` (Favorites entry in full, ids and the 242-byte body verbatim),
the `manifest.json` `persisted` member and the fact that only `--persisted` writes it, the
`sha256(raw)` rule with the three reasons it is not Apollo's sorted-definition id, `flamme generate
--persisted`, `flamme check --persisted` with the real `FLM1025` output and the `.gitignore`
negation, `createClient({ persistedQueries: true })` and `{ retryOnNotFound: false }`, the APQ wire
shapes for the id-only request, the miss and the retry, and a five-step server contract including
the not-found handshake and the refusal that turns APQ into an allowlist.

**`docs/limitations.md`.** The `@defer`/`@stream` row was replaced: the residual row is now "behind
a route loader, and SSR streaming" (loader awaits the whole stream, so the deferral is invisible in
the app; no SSR patch streaming; nested defers eager; `@stream` scope; `FLM1008` in a fragment;
`FLM1026` duplicate label), and a `@defer`, `@stream` row was added to the Landed table with the
implemented surface (`Artifact.deferred`, the accept header, `hasNext`, `deferred`, `partial`,
`<Deferred>`, `useDeferred`, `is<Label>Ready`, `has<Label>`). The persisted row now says "Shipped,
with a server contract" and names the Vue-plugin forwarding gap. The `<gql>` row links to the
concepts page. Related pages links the three new pages.

**`docs/index.md`.** Hero actions now include Architecture and Core concepts; the quickstart step 2
links the surface comparison; a "How it fits together" section links both new concept pages and
states the page-query vs route-query answer in two lines; a "Not finished yet" section states the
four current truths (client-side `@defer`/`@stream` with server-waits SSR and invisible-behind-a-
loader, the `<gql>` typed-access caveat, persisted queries with an external server contract,
unpublished packages); the "Where to go next" table gained Architecture, Core concepts and
Persisted queries rows.

## The decision table (the page's centrepiece)

`docs/concepts.md`, "Which is it": three columns, one per composable, with rows Composable,
Question, Needs, Request starts, On navigation, Reach for it, Give up.

| | Page query | Route query | Component read |
| --- | --- | --- | --- |
| Composable | `usePageQuery()` | `useRouteQuery(loader)` | `useQuery(artifact, vars)` |
| Question | What is this page's query? | What does this loader own? | What does this document say now? |
| Needs | nothing | the loader value | the document and the variables |
| Request starts | in the navigation guard, before the page mounts | in the guard; a route that omits the loader falls back to the composable's read | on mount, from the component's store |
| On navigation | the guard re-runs the page's loader | the guard re-runs each listed loader | nothing automatic |
| Reach for it | a page with one query of its own | a query that is not a page's own; a hand-written table; a test | a bar, a dialog, a search box, a hover prefetch |
| Give up | one query per page; one `+page.gql` per directory | you maintain the route table and the loader list | no fetch before render |

It was transposed from a composables-as-columns layout after measuring the built page: `th` is
`white-space: nowrap` in the site CSS, so three long composable signatures in header cells forced
the table 35px past the 654px content column. Headers are now the short concept names and the exact
calls sit in wrappable body cells; both tables on the page report zero overflow.

## The syntax comparison

One switch group of three consecutive tagged fences, then a five-row table (Looks like / The
compiler / The import / Choose it when / Trade-off) with one column per surface, then a "three facts
for every surface" list (`graphql` must resolve to the `$flamme` import; the string must be static;
`GraphQL<...>` is `FLM1022`), then the `<gql>` subsection. Prose in the section states what each
surface is for: a document file when the query is the page's contract, a TS module when the document
is composed or reused, inline when it is local to one component.

## Evidence behind the `<gql>` claim

- `apps/pokedex/src/pages/[[id]].vue` declares `query Info` in a top-level `<gql>` block.
- `apps/pokedex/.flamme/routes.ts` (generated) attaches `createPageLoader(client, DocInfo, [{ variable:
  'id', param: 'id', coercion: 'int' }])` to the `[[id]]` record with `meta: { flamme: 'page' }`,
  which only exists because the block was extracted as a document.
- `apps/pokedex/dist/assets/index-CrZibhPB.js` contains `query Info($id: Int! = 1, $first: Int = 1`,
  the compiler's printed document with the pagination cursors, exactly once; the source form
  `query Info($id: Int! = 1) @loading` appears zero times; `</gql>` appears zero times; the only
  occurrence of the string `<gql>` is inside the runtime's `FLM4010` error message.
- Typed access: `validateImports` emits `FLM1018` for a `<gql>` document name never imported from
  `$flamme`. Running `node packages/cli/dist/bin.js check` inside `apps/pokedex` (read-only;
  `check` writes nothing) exits 0 and reports only `FLM1023` for `MoveDisplay`; there is no
  `FLM1018`, because `src/prefetch.ts` and `test/client.test.ts` import `Info` from `$flamme`.

## Build and verification evidence

- `pnpm docs:site` (api-rows check, `vitepress build docs`, `checks.mjs`): **exit 0, ALL CHECKS
  PASSED**, 386 `ok` lines, on the final tree.
- Preview: `npx vitepress preview docs --port 4181 --outDir docs/site/dist` (managed background job,
  job `bash-127`). Port 4179 was already serving another agent's preview, so 4181 was used. `/`,
  `/getting-started`, `/architecture`, `/concepts`, `/persisted-queries`, `/limitations` all return
  200, and the built HTML was inspected directly (architecture: 5 tables, 5 figures, 141 SVG text
  nodes; concepts: 2 tables, 11 code blocks, 1 switch control; persisted-queries: 1 table, 11 code
  blocks).
- Playwright (session `flamme-docs`, 1280x900): the switch control's three tabs are authored
  `gql, ts, inline` with the first panel visible; clicking "TypeScript module" selects that panel and
  stores `flamme-doc-style=ts`. Light theme: paper `rgb(251,250,248)`, GitHub-light token colours
  (`rgb(36,41,46)`). Dark theme (`html.dark`, body `rgb(18,18,18)`): GitHub-dark tokens
  (`rgb(225,228,232)`, `rgb(249,117,131)`), themed figure boxes (`rgb(25,25,25)`) and table cells.
  Table overflow is 0 on every table of `architecture.html`, `concepts.html` and
  `persisted-queries.html`.
- Screenshots: `/tmp/flamme-docs-v5-architecture.png`, `/tmp/flamme-docs-v5-architecture-dark.png`,
  `/tmp/flamme-docs-v5-concepts.png`, `/tmp/flamme-docs-v5-concepts-dark.png`,
  `/tmp/flamme-docs-v5-persisted-queries.png`, `/tmp/flamme-docs-v5-persisted-queries-dark.png`.

## Cross-agent notes and what I could not do

- **Open bug, not mine to fix: every `::: diagram` prints its figure name as body text after the
  frame.** `docs/site/dist/getting-started.html` has `</figure><p>compile-pipeline</p>`,
  `architecture.html` has the same leak for all five figures (`runtime-flow`, `fragment-masking`,
  `nested-fragments`, `route-loading`), and `fragments.html` for its two. It reproduces on pages I
  did not author, so it is in the diagram container, not in the page source:
  `docs/.vitepress/plugins/containers.mjs` renders the whole `<figure>` on the container's `_open`
  token and returns `''` on `_close`, so the container body (the figure-name paragraph) is emitted
  after the closed figure. `docs/.vitepress/**` is the other agent's scope, so it was left alone.
  Direction: hide the container's child tokens (or emit the figure on `_close`). No check in
  `checks.mjs` catches it today.
- Three transient failures came from the other agent's in-flight edits, not from these pages:
  `figures.mjs`'s `TEXT_SCALE` change briefly pushed the `compile-pipeline` and `route-loading`
  captions past their canvases; `switch-demo.md` briefly had more switch groups than `checks.mjs`
  expected; and the new "smallest figure label >= 13" assertion briefly failed on
  `getting-started.html` while `TEXT_SCALE` was 1.25 and the compile-pipeline headers were authored
  at size 10. All three cleared without my touching those files; the final run is green.
- The appearance switch in the nav did not toggle during one Playwright pass (its `title` was empty
  and `localStorage` stayed `auto`), so the dark screenshots and measurements were taken by setting
  `vitepress-theme-appearance` to `dark` and reloading, which is the mechanism the switch itself
  writes. Earlier in the same session the switch did toggle and store `dark`, so this looks like an
  in-flight theme change rather than a page problem.
- `research/defer-report.md` asks for a `docs/defer.md` page. That page is outside this task's
  deliverables and was not written; the current `@defer`/`@stream` truth now lives in
  `docs/limitations.md`, and `docs/directives.md` still has no row for either directive (that file
  is not in my scope).
- The Vue plugin's `FlammeOptions` does not forward `persistedQueries` (`clientConfigOf` lists the
  fields it passes). `docs/persisted-queries.md` documents the working alternatives
  (`createFlamme({ client })` or `createFlamme({ createClient: (config) => createClient({ ...config,
  persistedQueries: true }) })`) and `docs/limitations.md` records the gap.
- `docs/site/figures.mjs` was not modified: no new figure was needed, because the five existing
  figures carry the compile pipeline, the fragment boundary, nested handoffs, the runtime flow and
  the route-loading sequence.
