# Documentation thesis report

Branch `slice/contracts`, scope `docs/**`. The goal: make fragment-first colocation the spine of the
documentation, document the simplified page-query surfaces exactly, move the syntax switch into the
navbar with two styles, add a parity page against Houdini / urql / graphql-codegen / gql.tada, and
keep `pnpm docs:site` green.

## 1. Pages changed

| Page | What changed |
| --- | --- |
| `docs/index.md` | Rebuilt around the honest first example. The old landing page showed a fragment plus a `usePageQuery()` call with the parent query nowhere. The new first example is four files and five blocks: the page query as `+page.gql` and `+page.ts` (one switch group), `src/components/UserAvatar.vue` and `src/components/UserStats.vue` (each owning its fragment, each taking its generated `$key` as a prop), and `src/pages/user/[id]/[id].vue` (calling `usePageQuery()` with no argument). Three bullets say what each piece owns, and the "adding `email` to `UserAvatar` is one edit to one file" paragraph carries the thesis. The hand-rolled `fetch` + `watch` comparison is gone: the problem section states the three failures in prose instead, and the quickstart is now install / put pages in `src/pages/` / mount the client and router. |
| `docs/fragments.md` | New opening: the owner's thesis in a blockquote, then four consequences (the fragment is the component's contract, the parent query is a list of spreads, adding a field is a local edit, a fragment is not shared between components because components are the unit of reuse). The colocation section's three-style group (document file / module / inline) is replaced by the single inline `graphql()` fragment, because a fragment has one form; the page query that spreads it is now a tagged two-panel group, which is the only thing on the page the switch drives. The masking section's parent example is now the page component with `usePageQuery()`. |
| `docs/concepts.md` | "The three surfaces" and "The `<gql>` block" are replaced by "Where a document is declared": a page query lives in `+page.gql`/`+page.ts` (or `+layout.*`), a fragment is declared inline, a query no route owns lives in a `.gql` file or a module, and an inline query is `FLM1027`. It carries a short table (declarative / programmatic / inline fragment) with one realistic reason each, and states that the compiler still generates a document and an artifact and that hand-writing one is advanced usage. "Page query" is rewritten as the five-step navigation walkthrough (files on disk → generated `routes.ts` with the loader and registry → what runs during navigation → `usePageQuery()` with no argument → why `useQuery`/`useFragment` cost nothing), followed by a "Generated, written, called" table. "When to use which" gains a table for the explicit API (`createRouteLoaders`, `loaders.query`, `queryLoader`, `meta.loaders`, `useRouteQuery`). |
| `docs/routing.md` | The document section is "two ways" (document file, page module) with the page component untagged, because it is identical in both. The conventions table gains `+page.ts`, `+layout.gql` and keeps `+page.gql`. `routing.document` is documented as `'auto' | 'colocated' | 'page-module'`, `FLM1030` covers a directory that declares both, and the intro says the query is declared in the page's directory rather than "in that file". |
| `docs/router.md` | "The query, three ways" becomes "The query, from a document file or a module" (two panels), and the page states that an inline query is `FLM1027` while a fragment belongs in its component. |
| `docs/switch-demo.md` | Rewritten for the navbar control: two styles, one group example, an untagged fragment example that is deliberately in no group, the no-JavaScript note (first panel visible, control hidden by `<noscript>`), the emitted markup (nav control plus one group), keyboard behaviour (`role="group"`, `aria-pressed`, Tab/Enter/Space), and the `localStorage` / pre-paint story. |
| `docs/parity.md` | New page (see §3). Registered in `docs/.vitepress/site.mjs` in the "Start here" group, after Architecture. |
| `docs/errors.md` | `FLM1018` (the removed block surface's warning) is gone. Rows added for `FLM1027` (inline query, with its real message), `FLM1028` (no `Page` export), `FLM1029` (`Page` does not resolve), `FLM1030` (both surfaces in one directory). `FLM1022`'s message now names the `Page` export of `+page.ts`. The Vite-seam paragraph no longer describes the removed block surface. |
| `docs/architecture.md` | The extract stage names the page and layout documents (`+page.gql`, `+page.ts`, `+layout.gql`, `+layout.ts`) and `graphql()` tags in script blocks; the "build fails before the app does" example is an inline operation rather than a block. |
| `docs/getting-started.md` | Step 2 documents both page-query surfaces and the resolution rule; the `graphql()` section states the inline-query rule; the routing conventions bullet names `+page.gql`/`+page.ts`; the plugin section and the `routing` config row are updated. |
| `docs/tutorial-pokedex.md` | The route table names `src/pages/[[id]]/+page.gql` as the page's query and `src/pages/[[id]].vue` as the component; the `Info` document is shown as the document file; the `ToggleFavorite` mutation stays inline in the page component, with a note that a query would be `FLM1027` and a mutation is fine. |
| `docs/ssr.md` | The Pokedex's document is `src/pages/[[id]]/+page.gql`. |
| `docs/limitations.md` | The removed-surface row is replaced by a "Landed" row for the inline-document rule; the one-query-per-page row lists the new surfaces and `FLM1030`; the Pokedex and filesystem-routing rows are updated. |
| `docs/README.md` | Stale, unrendered duplicate of the landing page. Its one removed-surface mention was corrected so the repository contains no stale example, but the file is still a duplicate and should probably be deleted (it is `srcExclude`d). |

No page mentions the removed block surface: a check asserts it for every built page.

## 2. The surfaces as documented

| Surface | Form | Declares | Notes in the docs |
| --- | --- | --- | --- |
| Document file | `+page.gql` / `+layout.gql` | a page or layout query | declarative and canonical; `routing.document: 'auto'` prefers it; a directory with both surfaces is `FLM1030` |
| Page module | `+page.ts` / `+layout.ts` exporting `Page` | the same query in TypeScript | `export const Page = graphql(…)`, an alias, or `export { X as Page }` from a shared module; `FLM1028` with no `Page`, `FLM1029` when it does not resolve |
| Inline fragment | `graphql()` in `<script setup>` | a fragment | the only form a fragment takes, so it carries no switch tag |
| Inline query | not a surface | – | `FLM1027`: "… declares the query "X" … in a component; move it to a colocated "+page.gql" document or a "+page.ts" Page export." |
| Inline mutation / subscription | `graphql()` in a component | a mutation or subscription | allowed: no route owns it. The code states this in `packages/core/src/extract.ts` next to `inlineQueryDiagnostic` |
| Any other document | a `.gql` file or a `graphql()` tag in a `.ts` module | a document that no route owns | imported by the component or module that needs it |

Verified against the code after the other agents landed their changes:
`packages/core/src/page-module.ts` (`PAGE_MODULE_FILE`, `PAGE_EXPORT_NAME = 'Page'`, `FLM1028`,
`FLM1029`), `packages/core/src/extract.ts` (`DocumentSurface = 'file' | 'tag' | 'script'`, `FLM1027`,
`FLM1030`), `packages/router/src/routes-plan.ts` (`documentFiles.get(named) ?? documentFiles.get(insideDir)`,
then `pageModules.get(named) ?? pageModules.get(insideDir)`), `packages/core/src/config.ts`
(`document?: 'auto' | 'colocated' | 'page-module'`).

The brief said fragments are the only inline surface. The landed code is more precise: only an
inline **query** is a diagnostic; mutations and subscriptions may stay inline. The docs follow the
code, and the departure from the brief is recorded here.

## 3. usePageQuery against useRouteQuery

Answered as a walkthrough in `docs/concepts.md#page-query` over the existing `route-loading` figure:

1. **On disk**: `src/pages/species/[id]/+page.gql` and the page component, which names neither the
   document nor the client.
2. **Generated**: `.flamme/routes.ts` with one record per page and layout, the loader factory
   (`createPageLoader(client, DocInfo, [{ variable: 'id', param: 'id', coercion: 'int' }])`),
   `meta.flamme`, `pages` and `pageQueries`, and the `FlammeGeneratedRoutes` augmentation that types
   the call site.
3. **During navigation**: `createFlammeRouter()` materialises the factory against the client and
   fills `meta.loaders`; the guard resolves params to variables by name and coercion, calls
   `client.query`, and the response is written into the normalized cache before the page renders.
4. **Called**: `usePageQuery()`, no argument. It walks `route.matched` in reverse for the first
   `meta.flamme === 'page'` record and returns that loader's read; layout records are skipped.
5. **Then**: the children's `useFragment` reads cost nothing because the page's one request already
   wrote their fields, and a component `useQuery` for the same `(artifact, variables)` joins the
   loader's cache entry.

The explicit API is the next section: `createRouteLoaders(client)` → `loaders.query({ artifact,
variables })`, `queryLoader({ client, artifact, variables })`, `meta.loaders`,
`useRouteQuery(loader)`, each with the case it is right for, plus the existing page query / route
query / component read comparison table.

## 4. The parity page

`docs/parity.md`, "Comparison". A six-column matrix (capability, Flamme, Houdini, urql,
graphql-codegen client preset, gql.tada) with 18 rows: compiler/codegen model, fragment masking,
colocation and reachability diagnostics, normalized cache, key configuration, lists and connections,
cursor and offset pagination, optimistic updates and rollback, subscriptions, `@defer`/`@stream`,
persisted queries, SSR, router integration, framework support, editor tooling, type inference
source and client bundle size. Cells are `Yes` / `Partial` / `No` / `Unverified`, and every partial
Flamme cell links to the limitation that explains it. Sources: `research/houdini-architecture.md`,
`research/vue-graphql-prior-art.md`, `research/fragments-first-class.md`, `research/defer-report.md`,
the current `docs/limitations.md`, and the code.

The **bundle size** row is a measurement made for this page, not a quoted figure:
`esbuild --bundle --minify --format=esm` over an entry re-exporting `@flamme/runtime`,
`@flamme/vue`, `@flamme/router` and `@flamme/router/auto`, with `vue` and `vue-router` external,
then `gzip -9`: **105,800 bytes minified, 32,466 bytes gzip**. The urql, codegen and gql.tada figures
come from the research notes; the Houdini gzip figure is marked unverified because the notes could
not obtain one.

**Ranked gaps** (with the one-line costs printed on the page):

1. Show `@defer` behind a route loader (resolve at the first payload, fan patches to joined
   stores): about three days.
2. Fragment-level pagination (`@paginate` in a fragment, companion document name already reserved):
   one to two weeks.
3. `@optimisticKey` (compiler writes `Artifact.optimisticKeys`, runtime remaps on commit): about two
   days.
4. A subscription transport against the existing `subscribe` seam: about two days.
5. `@append` / `@listTarget` list positions: about a day.
6. An awaited `useQuery` for SSR of documents with no loader: about four days.
7. Several queries per page: about three days.
8. Lazy route components: about three days.
9. Server-side streaming of deferred patches: weeks, depends on Vue's streaming SSR.
10. Editor tooling for `graphql()` in `.vue`: weeks, deliberately not on the roadmap.
11. A second cache backend and a devtools panel: about two and four days.

## 5. The graphql-codegen / gql.tada answer

Stated on the page in a section titled "graphql-codegen and gql.tada: reuse or reimplementation?":
Flamme implements its own, and depends on neither project. It ships a compiler that emits one
artifact module per document with generated `$data`, `$key`, `$result`, `$input` and `$unmasked`
types, runtime masking in the cache read (a masked spread writes a ` $fragments` entry instead of
fields), and generated `.flamme/props.ts` descriptors so a `$key` prop can be validated at runtime.

Adopted: per-document artifacts with a name, kind, hash, raw document, root type and selection and
types built at compile time; gql.tada's **required** brand over the preset's optional
` $fragmentRefs` (which `{}` satisfies); one generated schema typing file with declaration merging;
the colocated-fragment diagnostic (52003 there, `FLM1002` here); and the `__meta__.deferredFields` /
`isFragmentReady` / `Incremental<T>` shape for `@defer`.

Rejected, with the reasons quoted from `research/fragments-first-class.md`: type-level document
parsing as the primary mechanism ("we already pay for a compiler; re-deriving every document's type
in the checker duplicates that work … and cannot produce a runtime selection tree"), masking as a
type-only convention with an identity `useFragment` ("if `useFragment` is identity we are strictly
worse than the alternatives because we would also carry a compiler"), and a definition-level
`@_unmask` in favour of the spread-level `@mask_disable` ("spread-level opt-out reads better in
review and does not silently unmask every use site").

Verdict as documented: at parity on the type-safety surface, further on masking because the mask and
the validator exist at runtime, and behind on zero-codegen type inference, which is the deliberate
trade for never parsing a document in the browser.

## 6. The navbar switch

- `docs/.vitepress/plugins/switch.mjs`: two styles (`gql` = "Document file (+page.gql or
  +layout.gql)", `ts` = "TypeScript module (+page.ts exporting Page)"), `inline` removed from the
  alias table so a stray `{style=inline}` fails the build. The plugin no longer splices a control
  into the page content; it only groups runs of tagged fences and records panel membership.
- `docs/.vitepress/theme/FlammeSwitch.vue`: the control, a `role="group"` of two `aria-pressed`
  buttons. Mounted by `theme/index.ts` in `nav-bar-content-after` and `nav-screen-content-after`,
  because the nav bar's content column is cramped under 768px and the mobile menu is where a reader
  finds it there.
- `docs/.vitepress/theme/switch.ts`: shared `currentStyle` ref (so both instances agree), stored
  preference, `applyStyle` (moves `hidden` on every `.flamme-switch-panel` and mirrors the choice
  onto `<html data-flamme-style>`), `selectStyle`. The old tablist keyboard handling and the
  delegated click handler are gone; Vue binds the clicks and native buttons handle the keyboard.
- `docs/.vitepress/theme/switch.css`: navbar control styling (long labels, `aria-pressed` state),
  compact rule for the mobile menu, panels-only group rules, and pre-paint rules for `gql`/`ts` only.
- `docs/.vitepress/config.ts`: the head script accepts `gql`/`ts` only, and a `<noscript>` rule hides
  the control when scripting is off, since the first panel of every group is already visible.
- Panel markup dropped `role="tabpanel"` and `aria-labelledby`: a site-wide preference with buttons
  is not a tablist over one set of panels.

## 7. Checks added to `docs/site/checks.mjs`

- Every page: exactly one navbar control, the two buttons in order with their long labels, no
  `role="tablist"`/`role="tabpanel"`, no `data-style="inline"` and no `Inline` label, and **no
  mention of the removed `<gql>` block surface** anywhere on the page (prose or code block).
- Group structure per page: expected group count per page, one panel per style, exactly one visible
  panel per group and it is the first, every panel style is one of the two.
- Landing page: the parent query spreads both component fragments, both children own their
  fragments and take their `$key` props, the page query is shown in both surfaces, `usePageQuery()`
  is called with no argument, and the "one edit to one file" sentence is present.
- Fragments page: the thesis sentence, the "not shared between components" rule, the mutation
  sentence, and the fragment declaration appearing before the first panel (so it is in no group).
- Concepts / routing / router / errors: `FLM1027` named, `export const Page = graphql(`, `Species as
  Page`, `+page.ts` and `FLM1030` rows, `FLM1028`/`FLM1029` rows.
- Parity page: the five column headers, all required matrix rows, the measured bundle size, the
  ranked gap list with a cost line, the codegen/gql-tada answer, the required-brand credit and the
  two verbatim rejection reasons.

## 8. Verification

- `pnpm docs:site` exits 0 with `ALL CHECKS PASSED` (617 `ok` lines, 0 failures on the final run; 18 pages plus `404.html` all return 200).
- Every page returns 200 from `npx vitepress preview docs --port 4181 --outDir docs/site/dist`
  (the preview is restarted after each rebuild; it caches its directory listing).
- One Playwright pass (`playwright-cli run-code`) over `/`, `/concepts`, `/fragments`, `/parity` and
  `/routing`: fresh load shows the document-file panel with no stored preference; clicking
  "TypeScript module" hides the `gql` panel, shows the `ts` panel, moves `aria-pressed`, writes
  `flamme-doc-style` and sets `<html data-flamme-style>`; the choice survives a reload and a
  client-side navigation; the untagged fragment block is outside every group and `display: block` in
  both styles; the landing page shows both spreads and the `usePageQuery()` call; the parity page
  has the matrix, the ranked gaps, the answer and the measured size. Pressed-state colours were
  confirmed after the 110ms transition settles.
- Mobile (390x780): the nav-bar control is `display: none`, the menu's control is `flex`, and
  selecting a style in the menu switches the group and stores the choice.
- Screenshots: `/tmp/flamme-docs-v7-landing.png`, `-concepts.png`, `-concepts-gql.png`,
  `-concepts-ts.png`, `-fragments.png`, `-fragments-ts.png`, `-parity.png`, `-routing-ts.png`,
  `-navswitch-ts-settled.png`, `-mobile-menu.png`.

## 9. What I could not document

- **`apps/pokedex` has not migrated.** `src/pages/[[id]].vue` still declares `query Info` in a
  `<gql>` block and there is no `src/pages/[[id]]/+page.gql`, so the example app no longer matches
  the compiler (the block surface is gone). The tutorial and limitations pages describe the target
  layout, which is what the brief asked for; the app itself is broken until that agent lands.
- **A measured Houdini bundle size.** The research notes could not obtain a gzip figure, so the
  matrix says `Unverified` rather than guessing. Flamme's own published package size cannot be
  measured either: every package is `private` at `0.0.0`.
- **gql.tada's persisted-document support.** Two research notes disagree, so the cell says
  `Unverified`.
- **Whether server-side streaming of deferred patches will exist.** Documented as a gap with a cost,
  not as a plan.
- **The Pokedex's final file list.** I documented the target (`+page.gql` beside `[[id]].vue`), and
  the app may end up with a different document name.
- **`docs/errors.md` is not exhaustive.** It has no rows for `FLM1023`-`FLM1026`, a pre-existing gap
  I did not close (the page now says plainly that it lists the codes the documentation names).
- **Dead references to the removed surface in code comments.** `packages/core/src/extract.ts:97`
  still says "(for FLM1018)" and `packages/vite/src/actions.ts:220` says "(FLM1018 etc.)", and
  `packages/core/src/sfc.ts:102` explains why custom blocks are not a document surface. They are
  comments, not behaviour, and outside `docs/**`; the docs contain no such mention.
- **`docs/README.md`** is a stale, unrendered duplicate of the old landing page. I fixed its one
  stale example; deleting it would be cleaner.
- **`docs/.vitepress/cache/` is tracked in git** (a pre-existing repository mistake), so every
  `pnpm docs:site` run replaces a `deps_temp_*` directory in the working tree. Ignoring that
  directory would keep the tree clean.
- **The parity matrix's competitor cells are as good as the research notes.** Houdini's reachability
  diagnostics in particular are recorded as "not recorded in the notes here" rather than as a claim.
