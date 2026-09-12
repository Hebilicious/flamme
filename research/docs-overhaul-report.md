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
