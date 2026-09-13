# Documentation layout and content: the switch, SSR, figures and the header

Branch `slice/contracts`. Scope: `docs/.vitepress/**`, `docs/site/figures.mjs`, `docs/site/checks.mjs`,
and the pages `docs/routing.md`, `docs/fragments.md`, `docs/ssr.md`, `docs/router.md`,
`docs/switch-demo.md`. Nothing under `packages/**` or `apps/**` was edited.

## 1. One syntax control per page

### What a reader gets

- ONE sticky segmented control at the top of the content column, directly after the page's `h1`. It
  is the only control on the page and it governs every example group below it. A group shows panels
  and nothing else.
- The control's choice is applied to every group on the page in one click, is stored in
  `localStorage` under `flamme-doc-style` (the existing key), and is applied before the first paint
  by a one-line script in the document head plus the `html[data-flamme-style]` rules in
  `theme/switch.css`. Without that, a reader who chose the `graphql()` spelling saw the document-file
  variant flash on the next page.
- With JavaScript off, nothing runs and every group shows its first variant (the build leaves the
  `hidden` attribute off exactly one panel per group). The control is visible and inert; the
  "what a reader with JavaScript off sees" note on `switch-demo.md` says so.
- Labels: `Document file`, `TypeScript module`, `Inline`, each with the long form in `title` and
  `aria-label` (`Document file (+page.gql)`, `TypeScript module (graphql() in a .ts)`,
  `Inline (<gql> block or graphql() in the .vue)`). The long form contains the short one, so the
  accessible name still contains the visible text. A group that does not carry the chosen style (a
  two-style example) keeps its own first variant instead of rendering nothing.

### Authoring syntax

A group is a maximal run of adjacent fenced blocks that each carry a `{style=...}` tag:

    ```graphql:src/pages/[[id]]/+page.gql {style=gql}
    query Info($id: Int! = 1) { … }
    ```

    ```vue:src/pages/[[id]].vue {style=ts}
    const document = graphql(`query Info($id: Int! = 1) { … }`);
    ```

    ```vue:src/pages/[[id]].vue {style=inline}
    <gql>query Info($id: Int! = 1) { … }</gql>
    ```

The run ends at the first token that is not a tagged fence (prose, a heading, an untagged fence,
the end of the page). New in this slice: a fence tagged with the style of the fence above it
**continues that variant**, so one tab can show two files (the document and the component that reads
it). A style that returns after another style starts a new group, so a run never produces two tabs
with the same name. Aliases (`document`, `graphql`, `module`, `typescript`) still canonicalise;
an unknown `style=` is still a build failure.

Where it is used for real:

| Page | Group | Variants |
| --- | --- | --- |
| `fragments.md` | the fragment definition **plus the child component that reads it** | `.gql` file + `Sprite.vue` importing it; `sprite.ts` + `Sprite.vue` importing it; `Sprite.vue` with `graphql()` inline |
| `routing.md` | the page's document **plus the page that reads it** | `+page.gql`; `graphql()` in the page's own script; a `<gql>` block |
| `router.md` | the query behind a loader | `Info.gql`; `info.ts` with `graphql()`; `graphql()` in the page |
| `switch-demo.md` | three groups (query, consuming component, fragment + child) | one and two code blocks per variant |

`routing.md` states the honest limit of its middle variant: a page's document has to be declared in
the page's own file (or its `+page.gql`) for the generated route to own the loader, so the
`graphql()` form is written in the page's `<script setup>`, not in a separate `.ts`.

### Implementation

- `plugins/switch.mjs`: groups runs (panels may hold several tokens), and splices one page-level
  control into the token stream as an `html_block` after the first `heading_close`. Group membership
  is held by token reference, so the splice cannot invalidate it. `styleBarHTML` writes the tablist
  with `title`/`aria-label`, `aria-controls` naming every panel the tab selects.
- `plugins/shiki.mjs`: the fence renderer emits a whole group at its first fence (`groupOpenHTML` +
  panels + close) and nothing at the rest.
- `theme/switch.ts`: `applyStyle` moves `hidden` on every panel, sets `aria-selected`/`tabindex` on
  the tabs, and mirrors the choice onto `<html data-flamme-style>`; `selectStyle`, `stepStyle` and
  `onSwitchKeydown` keep the `role="tablist"` keyboard contract; `client.ts`'s delegated listeners
  are unchanged in shape.
- `theme/switch.css`: the sticky bar, the segmented control, the pre-paint attribute rules and a
  narrow-screen block that keeps all three styles visible by wrapping.
- `config.ts`: the head script that reads the stored style before the bundle.

## 2. `docs/ssr.md`: how routing fits with SSR

The page is rewritten around the three preconditions for `renderToString`, then a complete entry.

1. **One client per request.** `createAppClient()` from `apps/pokedex/src/client.ts` quoted as the
   per-request container, with `dispose()` in a `finally` and what dispose does (aborts in flight,
   disposes LIFO, stops the detached scope, idempotent). Why module scope leaks: records, links,
   lists, pages, the in-flight table and live subscriptions are shared, and the second request's
   `serialize()` embeds the first request's records. The dev warning the runtime prints when one
   client is installed into a second server app is quoted verbatim (it names FLM4008; the code's
   reuse of that number is what `limitations.md` records).
2. **`createFlammeRouter` on the server**: `createMemoryHistory()` (re-exported from
   `@flamme/router/auto`) instead of `createWebHistory()`, plugin order
   (`app.use(DataLoaderPlugin, dataLoader())` before `app.use(router)`), then `await router.push(url)`
   and `await router.isReady()` before `renderToString`, with the failure mode stated (render early
   and the HTML ships the loading state, because the server has no second pass).
3. **The loader during SSR**: it runs in the server navigation, so `usePageQuery()`/`useQuery()` seed
   synchronously from `client.readQuery` and the HTML carries data. The client runs the same loaders;
   with the hydrated cache and the default `CacheOrNetwork` policy `resolveCachePolicy` reports a hit
   (no data / partial / stale are the only fetch cases), so nothing is sent. A document with no
   loader is not prefetched: `useQuery` starts its request at setup on the server too, but
   `renderToString` does not await it.
4. **`serialize`/`hydrate`** with a real payload: JSON produced by `Cache.serialize()` for a species
   read (records + links + lists + pages + `fetchedAt`), the two-table reading of it, `hydrate`'s
   FLM4005 validation and its "cache left untouched" guarantee. Skipping hydration: one extra request
   per document, and no hydration mismatch **if** the client awaits `router.isReady()` before `mount`
   (the loaders refill the cache first); mounting before the navigation settles paints the loading
   state over the server HTML, which is a mismatch the dev build reports.
5. **`@defer` on the server** ("server waits, client defers"): the transport returns patches and the
   cache plugin awaits them (`await consumePatches(...)`) inside the request, so `await client.query`
   resolves after the last patch with `hasNext: false` and every label `ready`. `<Deferred>` reads
   the label's status, so its fallback is never part of the server's HTML, and on the client the
   loader awaits the whole response too, which makes the deferral invisible in a loader-based app.
   The two-render behaviour is observable with a page-owned read; `apps/pokedex/src/routes.ts`
   `stripLoaders` is quoted as the test seam and `apps/pokedex/test/deferred.test.ts` (fallback on
   the first paint, three chain links after the patch, one request) is cited.
6. **A complete `server.mjs`**: client → router with memory history → ready → render → serialize →
   dispose, plus the host that embeds the payload (`\u003c` escaped) and the client entry that
   hydrates and awaits `isReady()` before `mount`. The last section states what the Pokedex actually
   does (client-only, mounts before the first navigation settles, on purpose, and never hydrates) so
   nobody copies that order into a server entry.

Claims verified against: `packages/runtime/src/network/incremental.ts` (`readMultipartResponse`),
`plugins/cache.ts` (`consumePatches` awaited in the request, `hasNext`, `initialDeferredState`),
`network/../requests.ts` + `plugins/cache.ts` (`CacheOrNetwork` fetch condition),
`packages/runtime/src/cache/index.ts` (`hydrate` validation and FLM4005),
`packages/vue/src/client.ts` (`createFlamme` hydration before return, dispose, the shared-server
warning), `packages/vue/src/{query,deferred}.ts`, `packages/router/src/{auto,loader}.ts`,
`apps/pokedex/src/{client,main,routes}.ts`, `apps/pokedex/src/pages/[[id]].vue`,
`apps/pokedex/src/components/SpeciesPanel.vue`, and the app's deferred test.

## 3. Figures and tables

### Figures

- `theme/styles.css`: `.figure-svg` lost `min-width: 880px` and gained `max-width: 100%` plus a
  `vector-effect: non-scaling-stroke` rule for boxes and connectors. The SVG keeps its `viewBox`,
  `preserveAspectRatio="xMidYMid meet"` and intrinsic `width`/`height` attributes.
- `docs/site/figures.mjs`: labels are drawn at `TEXT_SCALE = 1.25` of their authored size and the
  line heights grow with them (`drawnSize`, `drawnLineHeight`). Six labels had to be shortened and
  one listing shifted left to stay inside the canvas and inside their boxes; `renderFigure` still
  fails the build on a label that leaves the canvas.

Measured (`/tmp/flamme-docs-v6-browser.log`, 1280/1024/768, all 17 pages):

| Viewport | Widest page overflow (`scrollWidth − clientWidth`) | `route-loading` figure | A 13.8-unit label on screen |
| --- | --- | --- | --- |
| 1280 | 0px (none) | 619px wide, scale 0.607 | 8.4px |
| 1024 | 0px (none) | 619px wide, scale 0.607 | 8.4px |
| 768 | 0px (none) | 651px wide, scale 0.638 | 8.8px |

Before the fix, at 1280, `routing.html`: `.figure-svg` was 880px wide inside a 654px
`.diagram-body` (scrollWidth 915, a 261px inner scrollbar). For scale: removing `min-width` alone
would render a 12.5-unit label at 7.6px; the 1.25 bump takes it to 9.5px (a 10.5-unit header from
6.4px to 8.0px). That is 12% below the old scrolled-to-fit size and needs no scrollbar, which is the
trade this fix makes.

### Tables

`plugins/tables.mjs` (registered in `config.ts`) wraps every markdown table in the site's existing
`.table-wrap` frame, which scrolls with `overflow-x: auto` and `max-width: 100%`. Before this, a
table that did not fit the column widened the document itself. Today none of the 9 `api-reference`
tables exceeds the 654px column (the widest is 654px), so the frame was additionally proven with a
table forced to 1400px: the frame scrolled, the page reported `scrollWidth == clientWidth`.

## 4. The header no longer repeats the sidebar

`site.mjs` gained a `NAV` table (read by `config.ts` and asserted by `checks.mjs`):

- `Releases` → `https://github.com/flamme-graphql/flamme/releases`
- `GitHub` → `https://github.com/flamme-graphql/flamme`

The three entries that duplicated sidebar pages (`Getting started`, `Fragments`, `API reference`)
are gone, the `socialLinks` GitHub icon was removed (it duplicated the nav entry), and `siteTitle`
keeps the version chip. Local search and the appearance switch are untouched: the search button is
in the header on every page at every width, and `checks.mjs` asserts it.

## 5. Checks added to `docs/site/checks.mjs`

- **Switch**, for `fragments`, `routing`, `router`, `switch-demo`: exactly one page-level control and
  one tablist; three tabs in `gql,ts,inline` order; `N` groups with three panels each; exactly one
  visible panel per group and it is the group's first; every panel's `aria-labelledby` names its
  style's tab; every `aria-controls` id names a real panel; each tab carries its long `title` and
  `aria-label`; the control sits after the `h1` and before the first group; the demo's third variant
  holds two code blocks; the demo has at least three groups.
- **Header vs sidebar**, on all 18 built pages: no header label equals a sidebar label, no header
  href equals a sidebar href, every header entry is external, every page carries the same entries,
  the repository is linked, the search button and the appearance switch are present.
- **Figures and tables**: the served `.figure-svg` rule has no `min-width` and does scale; every
  figure is SVG with a `viewBox` and a `preserveAspectRatio`; every figure label is drawn at 13 units
  or more; every `<table>` is inside `<div class="table-wrap">`; six figures exist.

## 6. Verification

| Evidence | Result |
| --- | --- |
| `pnpm docs:site` (api-rows check, `vitepress build docs`, `node docs/site/checks.mjs`) | exit 0, `ALL CHECKS PASSED` |
| `npx vitepress preview docs --port 4179 --outDir docs/site/dist` | 17/17 pages answered `200` |
| Playwright pass (`/tmp/flamme-docs-v6-browser.log`) | `ALL BROWSER CHECKS PASSED`, 260 `ok` checks |
| `prettier --check` on every changed file | clean |

The browser pass proves: the page control changes every group at once; the choice survives a
client-side navigation and a reload and is on `<html>` before the bundle runs; with JavaScript off
each group shows its first variant; `ssr.html` arrives with every code block rendered (Shiki, both
themes on the tokens); no page has a horizontal scrollbar at 1280/1024/768; every figure fits its
frame and scales; a too-wide table scrolls inside its frame; the header and the sidebar share no
label at 1280/1366/390; the control is sticky and all three styles are visible at 390px.

Screenshots: `/tmp/flamme-docs-v6-{switch-ts,persist,nojs,sticky,routing-1280,api-1280,fragments-768,nav-wide,nav-narrow,ssr}.png`
plus one per figure `/tmp/flamme-docs-v6-fig-*.png`.

## 7. Not done, or done with a caveat

- **No SSR run.** The repository has no server entry, so the `server.mjs` in `ssr.md` is a shape
  assembled from the app's own factories and the runtime's contracts; it was not executed. Every
  claim in the page is traced to code (listed above), and the page says where the Pokedex is
  simpler than the general case.
- **One cosmetic artefact in the `runtime-flow` figure**: at 1.25×, the inter-box labels `reads`
  and `subscribes` cross the neighbouring box borders by a few units. No text is obscured; moving
  those labels above the row would fix it.
- **The table frame's guarantee is proven synthetically** for a table wider than the column, because
  the current `api-reference` tables all fit (the other agent shortened them while I worked).
- **`docs/site/build.mjs`** (the legacy generator, not part of `pnpm docs:site`) still wraps tables
  with its own string replacement; the VitePress path uses `plugins/tables.mjs`.
- **Parallel authoring**: `architecture.md`, `concepts.md` and `persisted-queries.md` appeared while
  this work was in flight. A temporary `ignoreDeadLinks: ['/concepts', '/persisted-queries']` kept
  the build green until they landed; it was removed, and the final build passes with dead-link
  checking on.
- **`vitepress preview` must be restarted after a rebuild.** Replacing `docs/site/dist` under a
  running preview makes it die with an unhandled `ENOENT` (and then serve 404s for the previous
  build's chunk hashes). That cost one verification run; it is a property of the preview server, not
  of the site.
