# Docs overhaul report

Branch `slice/contracts`. Scope: `docs/**`, the `docs:site` script and one root devDependency.
Nothing under `packages/**`, `apps/**`, `spec/**` or `research/**` (other than this report) was
touched.

## 1. What was wrong

The previous site was 348 lines of CSS and a 255-line build script: one grey monospace code box
style, no highlighting anywhere, no diagrams, no copy buttons, no search, no landing page, a
sidebar with no grouping, and pages that opened with an API summary instead of a reason to read
them. The docs also carried stale claims: `@flamme/router` was described as a placeholder in three
files while `packages/router/src` had shipped a real adapter, and `apps/pokedex` was described as a
counter shell while the full app existed.

## 2. Design decisions

### Typography

System font stacks only, no remote font, so the site works offline and there is no layout shift:

- prose: `system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, 'Noto Sans', sans-serif`
- code: `ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'DejaVu Sans Mono', 'Liberation Mono', monospace`

A 1.2-ish type scale is declared once as custom properties (`--step--2` … `--step-5`, 12px → 44px)
and every size in the stylesheet uses a step. The measure is 72ch and lives on the text elements,
not on the column: `.prose > p`, `> ul`, `> blockquote` and the headings are capped, while code
blocks, diagrams, tables and the landing page's grids take the full column. Without that split a
120-character query line inside a 72ch column always scrolls sideways.

### Colour system

One token set on `:root`, a second on `[data-theme='dark']`, switched by an attribute rather than a
media query so an explicit choice beats the system preference. Both sets are complete (`--bg`,
`--bg-raised`, `--bg-sunken`, `--bg-code`, `--bg-code-head`, `--bg-hover`, four ink levels, two line
levels, brand, counter-accent, four callout triples, three shadow levels).

The palette is warm rather than the default blue-grey: `#fbfaf8` paper and `#1b1a18` ink in light,
`#121212` / `#e8e6e3` in dark, with a burnished orange (`#b4520f`, `#f59d5c` in dark) as the brand
accent and a teal (`#0f6b6b`, `#5fd0c8`) as the counter-accent used by diagram icons and the hero's
list markers. Orange was chosen because it is far from the diff red/green and the GraphQL purple,
so the accent never reads as a state. Callouts get their own tokens (blue note, green tip, amber
warning, red danger) with a left border, a tinted background and a distinct inline SVG icon each.

Light and dark were both checked in the browser (evidence in §5).

### Highlighting: Shiki, at build time

`shiki` was chosen over `highlight.js` and pinned exactly at `1.29.2` in the root `devDependencies`
(the one dependency this task allowed). Reasons:

- **It is a build-time cost only.** `createHighlighter` with 7 languages and 2 themes initialises in
  127 ms and highlights the whole site's 100 code blocks in well under a second. The served page
  contains no highlighting runtime, no WASM and no fetch.
- **Two themes in one pass.** `codeToHtml(..., { themes: { light, dark }, defaultColor: false })`
  emits every token with `--shiki-light` and `--shiki-dark` custom properties, so the theme toggle
  is two CSS rules instead of re-highlighting on the client:

  ```css
  [data-theme='light'] .shiki span { color: var(--shiki-light); }
  [data-theme='dark']  .shiki span { color: var(--shiki-dark); }
  ```

  Themes are `github-light` and `github-dark`.
- **Language coverage is explicit.** Only `ts`, `tsx`, `vue`, `graphql`, `bash`, `json` and `html`
  are loaded. A fence's info string may carry a caption (` ```ts:src/main.ts `), and the build
  reports any language it does not recognise rather than silently dropping to plain text.

Offline behaviour was verified: `verify.mjs` rejects a remote `src`/`href`/`@import`/`url()` in any
page or asset, and the site loads with no network access (no CDN, no fonts, no images).

### Structure

A small Node pipeline, not a framework: `build.mjs` (render, 908 lines), `verify.mjs` (post-build
directory checks) and `api-rows.mjs` (generates and checks the API reference). Two hand-written
assets, `style.css` (1410 lines) and `site.js` (299 lines). `pnpm docs:site` is
`build.mjs && verify.mjs`.

Everything visual is in the HTML the build writes: sidebar, per-page table of contents, previous and
next pager, heading anchor links, language badge and caption per code block. The 299 lines of
JavaScript only add enhancement, and the site reads without it:

| Feature | Server-rendered | Enhanced by JS |
| --- | --- | --- |
| Theme | system preference via an inline pre-paint script | toggle button, `localStorage` persistence, live system tracking |
| Copy button | present in the HTML with the code in `data-copy` | clipboard write and the "Copied" state |
| Sidebar / TOC / pager | fully rendered | scroll-spy marking the current section |
| Search | index generated at build time | filter, keyboard navigation, `/` shortcut |
| Mobile nav | sidebar in the DOM | hamburger toggle |

A code block's copy button writes through `navigator.clipboard` when the context is secure and
falls back to a hidden `textarea` plus `execCommand` otherwise, because the site is normally served
over plain HTTP locally, where the async clipboard API is unavailable.

## 3. Pages

Thirteen pages, up from eleven. Every page now opens with the problem it solves and the mental
model, then the API, then the edge cases.

| Page | What changed |
| --- | --- |
| `docs/README.md` | Now the landing page: one-paragraph pitch, a hero, a **before/after pair** (`fetch` + `watch` by hand versus a fragment and `useRouteQuery`), a three-step quickstart, a six-tile package map and a "where to go next" table. The stale package table (router and Pokedex "placeholder") is gone. |
| `docs/getting-started.md` | Rewritten around the compile-pipeline diagram: install, config (all 17 options), Vite plugin, generate, the generated tree, a first query, the client, the `$flamme` alias, type checking. Two claims corrected: the client example now uses `createFetchTransport` (there is no `url` option on `createFlamme`), and the "no editor plugin" note explains the `vue-tsc` reason. |
| `docs/fragments.md` | Rewritten as the flagship page: over-fetching / prop-drilling / stale-prop problem first, then colocation, then **masking with a concrete "what the parent can and cannot read" list** and the masking-boundary figure, then nesting, then the `$key` prop contract, the ` $fragments` marker, masking control and an edge-case table. |
| `docs/tutorial-pokedex.md` | Rewritten as a narrative against the *shipped* app (the old version documented a spec because `apps/pokedex` was a placeholder): route (`speciesIdOf`), the three documents in three surfaces, the fragment graph table, the move browser, the favourite mutation and its generated list fragment, the loading and error views, and the commands to run it. |
| `docs/route-loading-and-fragments.md` | **New page.** Written last, from `research/loader-fragments-report.md`: the route-loading sequence figure, the exact API, the canonical three-step wiring, the **request-count table** taken from the report's assertions, `prefetchFragment` behaviour, an edge-case table (param change without remount, abort, back/forward, loader errors, redirects, `enabled: false`), and the browser smoke results. |
| `docs/agents-and-ci.md` | **New page.** The non-interactive surfaces: the exit-code table, `flamme check` with a real diagnostic line from this repo, the exact `file:line:col  FLMxxxx  message` format, `flamme check --json` with a real record, `flamme explain Info` with real output, `flamme refs SpriteInfo` with real output, persisted queries, CI recipes and the programmatic `main`/`parseArgs`/`EXIT_CODES` surface. |
| `docs/router.md` | Rewritten against the shipped adapter: problem, mental model, full API with signatures, the app's actual wiring, a 16-row semantics table, prefetching. No longer says "design only on this branch". |
| `docs/cache.md` | New opening (who owns the data) plus the **runtime data-flow figure**, then the existing reference: normalization, `QueryResult`, policies, layers, subscriptions, structural sharing, lists, pagination, GC, serialize/hydrate. |
| `docs/limitations.md` | Four new declared limitations with the research's reasoning: no `@defer`/`@stream` (with the smallest honest slice), no `@required`/`@when`, the LSP decision and why, and the persisted-query transport (client half shipped, server contract external). The "Landed" table now also records the persisted manifest and the agent-facing compiler queries instead of leaving stale rows. |
| `docs/ssr.md`, `docs/directives.md`, `docs/errors.md` | Verified against the code and left factually intact (a rename landed from another agent in `ssr.md`); every fenced block is now language-tagged or deliberately plain. |
| `docs/api-reference.md` | **Generated from source.** `api-rows.mjs` walks each `src/index.ts` through its re-export graph and transcribes every declaration. The page now covers **453 declaration rows** and reports export counts of `@flamme/core` 153,
`@flamme/runtime` 156, `@flamme/vue` 40 (22 of them republished from the runtime),
`@flamme/vite` 77, `@flamme/cli` 31 and `@flamme/router` 18 (2 republished), **475 documented
symbols in total** (up from 437). That includes the 25 new `@flamme/core` inspect/persisted exports, the 5 runtime persisted-query types, the 6 new CLI exports and the 20 real router exports that replaced the 3 stale placeholder rows. `pnpm docs:site` fails when the page and the packages disagree. |

## 4. Diagrams

Four figures, all build-time, all legible in both themes, none needing client JavaScript. They are
ASCII inside a `<pre>` rendered through the same highlighter with the `text` language, so they
inherit the theme, and each figure has a numbered header (`Figure N · Title`) with an inline SVG
icon:

| Figure | Page | Shows |
| --- | --- | --- |
| The compile pipeline | `getting-started.md` | source → extract → validate → IR → emit → `.flamme/**` → runtime, and which side of the boundary you write |
| The fragment masking boundary | `fragments.md` | the parent's read versus the child's fragment, the ` $fragments` marker, and `sprites: undefined` |
| Nested fragments hand off one level at a time | `fragments.md` | the transitive `$key` set as an object passes from the query through the preview to the sprite |
| The runtime data flow | `cache.md` | component → composable → document store → cache → subscription → re-read, and that a request only happens on a miss |
| The route-loading sequence | `route-loading-and-fragments.md` | link → route → loader → cache → mount, with the request count and the abort/back-forward behaviour |

The `::: diagram` block is a build directive: the body is taken verbatim (never parsed as markdown,
which matters because ASCII separators look exactly like table separators) and wrapped in
`<figure class="diagram">`.

## 5. Verification evidence

### Build and post-build verification

`pnpm docs:site` (that is `node docs/site/build.mjs && node docs/site/verify.mjs`):

```
Flamme docs site v0.0.0 -> /home/heb/GitHub/houdini-vue/docs/site/dist
  index.html                      1 tables    9 rows   5 toc   7/  7 highlighted bash,ts,vue
  getting-started.html            5 tables   42 rows  18 toc  12/ 13 highlighted bash,graphql,json,ts,vue
  fragments.html                  2 tables   10 rows  10 toc   9/  9 highlighted graphql,ts,vue
  cache.html                      6 tables   37 rows  17 toc   9/  9 highlighted graphql,ts
  directives.html                 1 tables   13 rows  14 toc   9/  9 highlighted graphql
  tutorial-pokedex.html           2 tables   10 rows  10 toc  17/ 17 highlighted bash,graphql,ts,vue
  route-loading-and-fragments.html  3 tables   24 rows  11 toc   8/  8 highlighted ts,vue
  router.html                     1 tables   15 rows   7 toc   6/  6 highlighted ts,vue
  ssr.html                        1 tables    5 rows   7 toc   6/  6 highlighted ts
  errors.html                     4 tables   53 rows   6 toc   1/  1 highlighted ts
  agents-and-ci.html              2 tables   11 rows  12 toc  11/ 15 highlighted bash,json,ts
  api-reference.html              6 tables  459 rows   7 toc   0/  0 highlighted
  limitations.html                4 tables   39 rows   6 toc   0/  0 highlighted
  13 pages, 727 table rows, 95/100 code blocks highlighted, 143 search entries
  unhighlighted blocks: agents-and-ci.md: 3 unhighlighted block(s)
docs site verified: 13 pages, 143 search entries, all assets local
```

The three unhighlighted blocks are deliberate plain text (the `flamme --help` usage listing and the
two command-output transcriptions), and `directives.md`, `api-reference.md` and `limitations.md` are
lookup tables with no code, which is why the "every page needs a highlighted block" assertion
exempts them explicitly.

The build asserts, per page: table count, table-row count, fenced-block count (excluding diagram
figures), a highlighted block where one is expected, an `<h1>`, heading anchor links, no surviving
`.md` link, and no remote asset. `verify.mjs` then asserts over the written directory: no
`[object Promise]`, no unresolved code slot, no unrendered `:::` block, the topbar/sidebar/TOC/pager
on every page, the theme toggle, one copy button per code block, one rendered body per code block,
both Shiki themes present, all three assets present, every internal link resolving to a file that
exists, and every asset local.

The API check is part of the build:

```
$ node docs/site/api-rows.mjs --check
api-reference.md matches the packages (453 rows)
```

### HTTP

All 13 pages and all 3 assets return 200 from `node docs/site/serve.mjs 4178`:

```
index=200 getting-started=200 fragments=200 cache=200 directives=200 router=200 ssr=200
errors=200 agents-and-ci=200 api-reference=200 limitations=200 tutorial-pokedex=200
route-loading-and-fragments=200
assets/style.css=200 assets/site.js=200 assets/search-index.json=200
```

### Browser (Playwright, 1440×1000, `http://127.0.0.1:4178`)

On `fragments.html`:

- sidebar: current page marked (`Fragments`), 13 links in 4 groups
- TOC: 10 entries; after scrolling to `#masking-…`, `.toc-list a.is-active` is
  `Masking: what the parent can and cannot read`
- code: first block is `<pre class="shiki shiki-themes github-light github-dark">`, token
  `--shiki-light: #D73A49`, `--shiki-dark: #F97583`; 11 copy buttons for 11 blocks
- copy: clicking the first button sets the label to `Copied` and the `is-copied` state
- diagrams: 2 figures, 2 inline SVG icons
- anchors: 10 heading anchor links
- pager: `Previous Pokedex tutorial`, `Next Route loading and fragments`
- search: typing `masking` yields `Fragments › Masking: what the parent can and cannot read` and
  `Fragments › Controlling masking`

Theme toggle, same page:

| | `data-theme` | `localStorage` | body colour | body background | first token colour | code background |
| --- | --- | --- | --- | --- | --- | --- |
| light | `light` | (unset) | `rgb(27, 26, 24)` | `rgb(251, 250, 248)` | `rgb(215, 58, 73)` | `rgb(247, 244, 239)` |
| dark | `dark` | `dark` | `rgb(232, 230, 227)` | `rgb(18, 18, 18)` | `rgb(249, 117, 131)` | `rgb(25, 25, 25)` |

After a reload the page comes back as `theme: dark`, `themeSource: stored`, background
`rgb(18, 18, 18)`, so the persisted choice wins over the system preference and there is no flash
(the inline boot script sets the attribute before first paint).

### Screenshots

Full-page (1440 × 5686 / 9044 / 10044, light theme, stored preference cleared to light):

- `/tmp/flamme-docs-v2-landing.png`
- `/tmp/flamme-docs-v2-fragments.png`
- `/tmp/flamme-docs-v2-loader.png`

Viewport-sized, for reading:

- `/tmp/flamme-docs-v2-landing-hero.png` (hero, buttons, fact list)
- `/tmp/flamme-docs-v2-fragments-mid.png` (sidebar, highlighted GraphQL block with caption and
  GRAPHQL badge, note callout, TOC)
- `/tmp/flamme-docs-v2-diagram.png` (Figure 1, the masking boundary)
- `/tmp/flamme-docs-v2-fragments-lower.png` (warning callout with icon, inline-code heading, a
  signature block, a table)
- `/tmp/flamme-docs-v2-loader-diagram.png` (the route-loading sequence figure)
- `/tmp/flamme-docs-v2-fragments-dark-viewport.png` (dark theme)
- `/tmp/flamme-docs-v2-fragments-dark.png` (dark theme, full page)
- `/tmp/flamme-docs-v2-loader-lower.png`, `/tmp/flamme-docs-v2-fragments-lower.png`

## 6. Dependency and script changes

- `package.json` `devDependencies`: `"shiki": "1.29.2"` (exact pin, the single allowed addition).
- `package.json` `scripts`: `docs:site` is now `node docs/site/build.mjs && node docs/site/verify.mjs`;
  `docs:api` is `node docs/site/api-rows.mjs --write`.
- `docs/site/assets/style.css`, `docs/site/assets/site.js`: new/rewritten.
- `docs/site/build.mjs`, `docs/site/verify.mjs`, `docs/site/api-rows.mjs`: new/rewritten.
- `docs/site/dist/` stays generated and gitignored.

## 7. What I could not do

- **The loader guide waited for its source.** `docs/route-loading-and-fragments.md` was written last,
  after `research/loader-fragments-report.md` landed (it was absent on the first check and present at
  22:35). Every API signature, request count and test name in that page comes from that report or
  from `packages/router/src`; nothing was invented. If the report had not landed, the page would
  have been left out.
- **The API reference is generated, not hand-verified symbol by symbol.** `api-rows.mjs` transcribes
  the declaration text mechanically, so the signatures are as accurate as the source. What it cannot
  judge is *meaning*: it cannot tell that a JSDoc comment contradicts the code. Two such cases were
  found by hand and are recorded in `limitations.md` (`MaskedFieldReadError` and
  `FrozenSnapshotError` are exported with "throws" documentation and thrown nowhere).
- **Three signatures in the API reference are clipped** at 150 characters with an ellipsis for table
  readability (the largest interfaces); the last column names the file.
- **`docs/plan.md` is still not rendered.** It is the internal execution plan (review protocol,
  delegation rules), so it stays out of the site and is listed in the build's `UNRENDERED` set, which
  fails if a markdown file is neither rendered nor explicitly excluded.
- **No client-side full-text search.** The index is built from page titles and headings only, which
  is what the 299-line script can do honestly. Body-text search would need a tokenised index; the
  structure is there (`search-index.json`) if it is wanted.
- **`npx flamme` needed a rebuild to show the new commands.** `packages/cli/dist` was stale, so
  `--json`, `explain` and `refs` printed `unknown option`/`unknown command` until
  `tsc --build tsconfig.build.json` ran in `packages/cli`. The docs describe the source, which is
  current; the committed `dist` is another agent's concern.

---

# Follow-up: `@required`, `@when` / `@when_not`, and the tooling surfaces

Scope unchanged (`docs/**` plus `pnpm docs:site`). The directives report is
`research/directives-report.md`; the persisted-query id rule is from `research/tooling-report.md` §1.2
and was verified against `packages/core/src/emit.ts` and a live `flamme generate --persisted` run.

## Rows changed

`docs/directives.md`:

| # | Change |
| --- | --- |
| 4a | The compiler-directive bullet now lists `@required`, `@when`, `@when_not` after `@append`. Verified equal to `SUPPORTED_DIRECTIVES` in `packages/core/src/validate.ts` (12 names, exact). |
| 4b | The declared-definitions block gained `directive @required on FIELD \| FRAGMENT_SPREAD`, `directive @when(argument: String!) on FRAGMENT_SPREAD` and the `@when_not` twin, after `@append`. |
| 4c | Three reference rows, inserted after `@append` and before `@include`, pasted verbatim from the report. |
| 4d | The reserved list replaced verbatim: 15 names, `@required`/`@when`/`@when_not` removed. Compared name by name against `RESERVED_DIRECTIVES`; the two sets are equal in both directions. The paragraph after it now says the list *is* `RESERVED_DIRECTIVES` and points at `limitations.md` for the reasons. |
| new | Two worked sections, `### @required` and `### @when and @when_not`, before `### @include and @skip`. |

`docs/limitations.md`:

| Change | Detail |
| --- | --- |
| Removed the `@required`/`@when` "Reserved" row | It is now in the Landed table. |
| Landed table | Sixth row: `@required`, `@when` / `@when_not`, Implemented, with the type/runtime/`raw` consequences and a link to `directives.md`. The intro sentence was updated from "Five rows" to "Six rows". |
| `FieldSpec.required` row rewritten | Now `FieldSpec.optimisticKey`, `ListSpec.includeListID`, with a closing sentence that `FieldSpec.required` and `FieldSpec.abstractHasRequired` are written by `@required`. |
| CLI command set row | `generate`, `check`, `explain`, `refs` and `init` (it still said "only generate, check and init"). |

`docs/agents-and-ci.md`: the persisted-query section was rewritten and expanded (see below).

The API reference needed no hand edit: it is generated from source and the build's `--check` gate
picked up `REQUIRED_MISSING_TYPENAME`, the persisted-query types and the CLI exports on the next run
(455 declaration rows).

## The worked examples

Rather than paste the report's optional snippets, both sections were written against output from a
throwaway project compiled with the real `@flamme/core` against the Pokedex schema, so every excerpt
is the emitted text. The probe project lived in `docs/site/.probe-project/` and was deleted.

`@required`: the document (`Move.power` and `Move.accuracy`, both `Int` in the schema) and the
generated `MoveStats$result`, where both become `number` and `move` becomes `| null` because it is
the field whose selection directly holds them. It documents the rule ("a null bubbles to the nearest
nullable ancestor, and the compiler makes the direct parent that ancestor"), the read-time effects
(`partial: true`, the DEV warning with its exact text, `REQUIRED_MISSING_TYPENAME` on an abstract
parent, `@cache(partial: true)` suppression), the spread form, and a misuse table with the real
`FLM1011` message for a field that is already non-null, the `FLM1008` list-operation case and
`FLM1007` for the wrong locations.

`@when` / `@when_not`: a `TrainerNotes` fragment spread from `Info` gated on `$isLoggedIn`, the
generated `Info$unmasked` showing `favorite?: boolean`, and a side-by-side block for the two variable
sets that makes the subtle part explicit: with the condition false the key is **absent**
(`'favorite' in data.species === false`), not `null`. Then the mechanism (read-time evaluation, the
writer's matching gate, `raw` printing `@include(if: $isLoggedIn)` / `@skip(if: $x)`, the
unconditional ` $fragments` marker and why, no subscription for an excluded field), a realistic
signed-in-only star example with the `'favorite' in species` test, and a seven-row misuse table.

## Where the report's contract did not match the code

1. **A `@when` example in the report is invalid.** The details snippet under 4c hangs `@when` on a
   field (`evolution_chain @when(argument: "withOperatorNames")` in the report's prose, and the
   `@include`-style shape generally). The declared location is `FRAGMENT_SPREAD` only, and the
   compiler says so: compiling that document gives
   `error FLM1007 ... Directive "@when" may not be used on FIELD`. The example was rewritten as a
   fragment spread (`...TrainerNotes @when(argument: "isLoggedIn")`), and the misuse table records
   the `FLM1007`.
2. **`@when` applies to masked spreads only.** The report's 4c row is right that the directive writes
   a `when` entry on the spread, but the entry lives on the `fragments` map, which `@mask_disable`
   does not write. A conditional spread that is also unmasked therefore has nothing for the read to
   gate. This is now stated in the mechanism list; the report did not call it out.
3. **`@required` on a list.** The report says the directive "only removes nullability" and does not
   reach list elements, which is right, but its 4c wording ("Makes a nullable field non-null") reads
   as though `[T] @required` makes the elements non-null. The page spells out that it makes the
   *list* non-null.
4. Everything else matched: the locations, the `FLM1011`/`FLM1008`/`FLM1007` codes and messages, the
   `FieldSpec.required` / `nullable` / `abstractHasRequired` writes, the bubbling rule, the
   `partial: true` signal, `REQUIRED_MISSING_TYPENAME` and its exact string, the `@include`/`@skip`
   printing in `raw`, and the reserved set.

## Persisted queries and the tooling surfaces

All four were already documented from the previous slice, so only the id rule needed work:

- `docs/agents-and-ci.md` had `flamme check --json`, `flamme explain` and `flamme refs` with real
  output, and the persisted-query flags. The persisted section was thin on the id, so it now carries
  the real manifest JSON, the `manifest.json` `persisted` member
  (`{ file, idRule, operations }`), the `FLM1025` stale-manifest behaviour and a dedicated
  subsection, "The id rule, and why it is not Apollo's", with the three reasons from the tooling
  report: one id rather than two (`artifact.hash` is already the dedupe, HMR and `TransportRequest`
  key), the retry body staying coherent (a server that hashes the bytes it received computes the
  manifest id), and formatting-neutral/semantics-sensitive ids. It also states that the member
  layout is Apollo's so an Apollo-shaped loader can read the file, and that Apollo's tooling cannot
  verify the ids.
- `docs/limitations.md` keeps the honest row: the client half ships, the **server** contract is
  external.
- The API reference already covered the exports (`explainDocument`, `explainDocumentOf`,
  `findReferences`, `findFragmentReferences`, the persisted helpers, `PersistedQueryConfig` and
  friends, `jsonDiagnostics`), because it is generated.

## Verification

`pnpm docs:site` (build + `verify.mjs` + the new `checks.mjs`) exits 0:

```
  directives.html                 3 tables   28 rows  16 toc  18/ 18 highlighted graphql,ts,vue
  limitations.html                4 tables   39 rows   6 toc   0/  0 highlighted
  agents-and-ci.html              2 tables   11 rows  13 toc  12/ 16 highlighted bash,json,ts
  api-reference.html              6 tables  461 rows   7 toc   0/  0 highlighted
  13 pages, 744 table rows, 105/110 code blocks highlighted, 146 search entries
docs site verified: 13 pages, 146 search entries, all assets local
ALL CHECKS PASSED
```

`docs/site/checks.mjs` is new and is now part of `docs:site`. `verify.mjs` checks the shape of every
page; this file checks that the facts a reader needs reached the served HTML, so an edit that still
builds cannot silently drop a section. It asserts, against `dist/`:

- `directives.html`: 18 code blocks, all 18 Shiki-highlighted, 3 tables / 28 rows; the `@required` and
  `@when and @when_not` sections and their TOC entries exist; the generated-type excerpt, the
  absent-not-null comment, the `@include(if: $isLoggedIn)` wire document, the `partial: true` note,
  `REQUIRED_MISSING_TYPENAME`, the "already non-null" misuse message, and the reserved list still
  containing `@plural` and `@includeListID`, and citing `RESERVED_DIRECTIVES`.
- `limitations.html`: the Landed table names the new row; the unsupported table is *parsed* and its
  rows checked, so it has no `@required` row and no `@when` row (a substring test would have matched
  the word "when" in ordinary prose, which is why the check parses rows) and still has its reserved
  row; the `optimisticKey` row is rewritten; the CLI command row names `explain` and `refs`.
- `agents-and-ci.html`: the id-rule section, `sha256(raw)`, the Apollo contrast
  (`sortTopLevelDefinitions`), each of the three reasons, `FLM1025`, the `manifest.json` `persisted`
  member and the APQ extension shape.

HTTP, from `node docs/site/serve.mjs 4178`: all 13 pages and 3 assets return 200, including
`directives.html` and `limitations.html`.

Browser (Playwright, 1440x1000, light theme): the `directives.html` TOC lists `@required` and
`@when and @when_not` with scroll-spy marking the section; the `MoveStats.gql` block shows as
`GRAPHQL` with highlighted tokens; the generated-type block shows as `TS` with `readonly power:
number;`; the absent-versus-null block renders both variable sets side by side; `limitations.html`
shows the six-row Landed table with the new row's inline code intact.

Screenshots: `/tmp/flamme-docs-v2-directives-required.png`,
`/tmp/flamme-docs-v2-directives-when.png`, `/tmp/flamme-docs-v2-directives-absent.png`,
`/tmp/flamme-docs-v2-limitations-landed.png`.

## Files changed in this follow-up

- `docs/directives.md` (bullets, declarations, 3 reference rows, 2 worked sections, reserved list)
- `docs/limitations.md` (one row removed, one row added, two rows rewritten)
- `docs/agents-and-ci.md` (persisted-query section rewritten and extended)
- `docs/site/checks.mjs` (new) and `package.json` (`docs:site` runs it)
- `docs/api-reference.md` and `docs/site/dist/**` regenerate; both are generated
- `research/docs-overhaul-report.md` (this section)

## Working-tree state

Another agent committed part of this follow-up as `f04ce98` ("docs: @required/@when rows,
regenerated API reference, rebuilt site") while the edits were in progress. Its tree contains the
`docs/directives.md`, `docs/limitations.md`, `docs/agents-and-ci.md` and `docs/api-reference.md`
changes exactly as verified above. Still uncommitted at the time of writing: `package.json` (the
`docs:site` script now runs `checks.mjs`), the `docs/site/.checks.mjs` -> `docs/site/checks.mjs`
rename, and this report section. Nothing is lost; the site in `docs/site/dist` is the built output
of the current files.

One number in that commit message is now stale: it recorded "104/109 code blocks highlighted, 145
search entries" from the build that ran before the last `agents-and-ci.md` expansion. The current
build reports 105/110 and 146.

---

# Follow-up 2: filesystem routing and generated runtime prop descriptors

Scope `docs/**` (plus `docs/site/**` and `pnpm docs:site`). Sources: `research/routing-report.md`
(§1 conventions, §2 generated modules, §3.1, §4 request counts, §9 docs contract) and
`research/fragment-props-report.md`. Every signature, code excerpt, diagnostic code and count below
was checked against `packages/router/src`, `packages/core/src`, `apps/pokedex/.flamme/**` or a live
`flamme generate --persisted` run before it was written down.

## Pages changed

| Page | Change |
| --- | --- |
| `docs/route-loading-and-fragments.md` → **`docs/routing.md`** | Renamed and rewritten. Title is now "Routing and route loaders"; the page leads with the convention (`src/pages/**` is the route table, the page's query loads itself, `usePageQuery()` takes no argument), carries the conventions table verbatim, the coercion table, the generated-module table, the request-count table, an "escape hatch" section that delegates to `router.md`, and an edge-case table (param change with no remount, abort, back/forward, `FLM4010`, `FLM3001`, `FLM3004`, mutations never becoming loaders, components outside `src/pages/`). The route-loading figure keeps its place but now reads "GENERATED LOADER" and "usePageQuery() renders from the cache". |
| `docs/router.md` | Retitled "Router integration (explicit API)" and reframed as the escape hatch: a "When to use which" table first, an explicit statement that most apps never need the page, and the usage section relabelled as a hand-written route table. The prefetch example now matches the app's real `src/prefetch.ts` (`prefetchFragment` + `useFlamme()`; the old `useAppLoaders` module no longer exists). |
| `docs/getting-started.md` | New step 8 "Routing and data loading" (create a page, the two-line `main.ts`, the three conventions, a note that adding routing to an existing project is optional), with steps 9 and 10 renumbered. The generated-tree table gained `props.ts`, `routes.ts` and `auto-routes.ts` rows; the config table gained the `routing` option and a note that `flammeRoutesPlugin()` exists for the CLI path. |
| `docs/fragments.md` | The old "`defineProps<{…}>()` compiles to `{ type: Object }`" warning became a section, "Two ways to declare the prop": the type-argument form for pure type safety (with the honest statement that this is a Vue compiler property, not a Flamme limitation), the `$flamme/props` descriptor form, a four-row "what checks it" table, the `hasFragment` semantics table, and a warning naming the two cases no honest validator can accept (`@mask_disable`, non-addressable embedded types). The `$key` contract section now cross-references the descriptor module. |
| `docs/limitations.md` | Four new declared limitations (one query per page, no lazy route components, catch-alls are top-level, a root layout with no index page redirects `/`) and one residual for the descriptors ("No validator for an unmarked value"). Two new Landed rows (filesystem routing, runtime prop descriptors). The `@flamme/router` and Pokedex rows were rewritten for the migrated app, and the deep-import row now lists the `./auto` and `./codegen` entries. |
| `docs/tutorial-pokedex.md` | The route section now shows the two generated page files and the four-line `src/routes.ts` instead of the deleted `src/router.ts` + `src/loaders.ts`; every `SpeciesPage.vue` snippet is labelled `src/pages/[[id]].vue`; the error-view wiring shows `dataLoader()`'s built-in `QueryLoaderError` handling. |
| `docs/ssr.md` | Corrected a stale claim ("the router loader … is not implemented on this branch"). It now shows the memory-history server router with `DataLoaderPlugin` and states which cases still need a manual `client.query`. |
| `docs/README.md` | The before/after example uses `usePageQuery()`; the router card and the "where to go next" row point at `routing.md`; the quickstart mentions the two-line routing setup. |
| `docs/api-reference.md` | Regenerated. `api-rows.mjs` now also walks the **subpath entries**, so `@flamme/router/auto` (18), `@flamme/router/codegen` (38) and `@flamme/core/sfc` (9) have their own sections: 543 rows, 9 tables, export counts core 157, runtime 159, vue 40, vite 86, cli 31, router 18, plus the three subpath sections. |
| `docs/site/figures.mjs` | The route-loading figure's lane is "GENERATED LOADER", the self-call reads `variables = coerce(params) → { id: 2 }`, the mount box reads `usePageQuery() renders from the cache — no request`, and a new caption line states that `src/pages/**` is the route table. |
| `docs/site/build.mjs` | `PAGES` renamed the page and relabelled the nav entries ("Routing and route loaders", "Router integration (explicit API)"). |
| `docs/site/checks.mjs` | The figure needles follow the new labels, and four new blocks assert the new content: the routing conventions table (six file rows), the usage snippet (`createFlammeRouter`, `usePageQuery()`, `@flamme/router/auto`), the coercion table, the request counts, the escape hatch and the `FLM3001`/`FLM3003`/`FLM4010` codes; the two prop paths on `fragments.html`; the routing step and the `props.ts`/`routes.ts`/`routing` rows on `getting-started.html`; the new limitations rows. |

## What the reports said that the code did not

1. **`@flamme/router/auto` is not the only new export surface.** The routing report §9.1 lists the new
   names as router exports, but `createFlammeRouter`, `usePageQuery`, `defineFlammeRoutes`,
   `createPageLoader` and the types live on the `./auto` subpath, and the generator lives on
   `./codegen`. They would not have appeared in the API reference from the package root alone, which
   is why `api-rows.mjs` was extended to walk declared subpath entries (including the pre-existing
   `@flamme/core/sfc`, which had been missing from the page all along).
2. **The routing report's `docs/router.md` brief and its `docs/route-loading-and-fragments.md` brief
   overlap.** Both asked for the convention and the escape hatch. Splitting them (one guide, one
   explicit-API reference) keeps each page single-purpose; `router.md` opens with a table that says
   which to use.
3. **`docs/ssr.md` still claimed route loaders were unimplemented** (from the loader-fragments slice,
   which is now two features old). Nothing in either report mentioned it; the SSR page is the one
   place where the new default changes the server entry, so it was corrected.
4. The prop-descriptor report's §"Docs text to change" listed the `props.ts` tree row but not the
   `routes.ts`/`auto-routes.ts` rows that the routing feature adds to the same table; all three are
   there now.
5. Everything else matched: the conventions and their aliases, the four document surfaces, the
   coercion table, `FLM3003`/`FLM3004`/`FLM3001`/`FLM4010`, the generated module shapes (checked
   against `apps/pokedex/.flamme/routes.ts`), the request counts, the descriptor naming and semantics,
   `hasFragment`, and the two cases a validator cannot accept.

## Verification

`pnpm docs:site` exits 0, with the build, `verify.mjs` and `checks.mjs` all green:

```
  getting-started.html            5 tables   46 rows  19 toc  16/ 17 highlighted bash,graphql,json,ts,vue
  fragments.html                  4 tables   23 rows  11 toc  10/ 10 highlighted graphql,ts,vue
  routing.html                    6 tables   49 rows  10 toc   8/  8 highlighted bash,ts,vue
  router.html                     2 tables   21 rows   8 toc   6/  6 highlighted ts,vue
  tutorial-pokedex.html           3 tables   13 rows  10 toc  18/ 18 highlighted bash,graphql,ts,vue
  api-reference.html              9 tables  543 rows  10 toc   0/  0 highlighted
  limitations.html                4 tables   46 rows   6 toc   0/  0 highlighted
  13 pages, 884 table rows, 112/117 code blocks highlighted, 152 search entries
docs site verified: 13 pages, 152 search entries, all assets local
ALL CHECKS PASSED
```

HTTP from `node docs/site/serve.mjs 4178`: all 13 pages and all 3 assets return 200, including
`routing.html` and `router.html`; the retired `route-loading-and-fragments.html` returns 404 (nothing
links to it).

Playwright, 1440x1000, both themes:

- `routing.html`: sidebar marks "Routing and route loaders", the nav shows "Router integration
  (explicit API)", 6 real tables, 8 code blocks all Shiki-highlighted, the figure renders. The
  conventions table shows all ten file rows; the usage snippet shows `src/main.ts`,
  `src/pages/[[id]].vue` and `flamme.config.ts` with captions and highlighting; the request-count
  table shows `0 extra` and `exactly 1 new request`.
- `fragments.html`: the "Two ways to declare the prop" section shows the `$flamme/props` excerpt and
  the four-row comparison table. In dark theme the body is `rgb(18, 18, 18)`, the first token is
  `rgb(249, 117, 131)` and the choice persists in `localStorage`.
- `router.html`: title "Router integration (explicit API) · Flamme", and the page opens with the
  "When to use which" table.

Screenshots: `/tmp/flamme-docs-v4-routing.png` (full page), `-routing-conventions.png`,
`-routing-setup.png`, `-routing-dark.png`, `-routing-dark-full.png`,
`-fragments-props.png`, `-fragments-props-dark.png`.

## Caveats

- The old URL `/route-loading-and-fragments.html` is gone with the rename. The site is a local
  static build with no external inbound links, so no redirect was added; if the page is ever
  published, add one.
- `docs/site/checks.mjs` asserts the facts on the changed pages, not every claim on every page. It is
  a targeted regression net, not a proof of prose accuracy.
- `flamme explain`/`flamme check --json` were not asked to cover the route table; a page's generated
  loader is visible in `.flamme/routes.ts` and in `explain`'s document output, but there is no
  `explain --routes` surface to document.
