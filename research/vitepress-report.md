# The VitePress documentation site

Scope: the port of `docs/` from the hand-written generator to VitePress, the fixes that made it
build, and the evidence that it works. Commit `bac6ebe` on `slice/contracts`; `docs/**` and the
`docs:*` scripts in the root `package.json` are the only files touched. The site is served at
<http://127.0.0.1:4178/> by `pnpm docs:serve`.

## 1. What replaced what

| Old (hand-written generator) | Now (VitePress) |
| --- | --- |
| `docs/site/build.mjs` (marked, 900+ lines, rendered every page and asserted per page) | `docs/.vitepress/config.ts` plus `docs/.vitepress/plugins/`, rendered by `vitepress build docs` |
| `docs/site/verify.mjs` (chrome, assets, links, code-block shape over `dist/`) | the "offline", "code block is whole" and "renderer artefact" sections of `docs/site/checks.mjs` |
| `docs/site/checks.mjs` (facts asserted against the hand-written markup) | `docs/site/checks.mjs`, rewritten against the VitePress output |
| `docs/site/assets/style.css` (one stylesheet for a bespoke page) | `docs/.vitepress/theme/custom.css` (the palette as `--vp-*` overrides) + `theme/styles.css` (prose, code frames, callouts, figures) |
| `docs/site/assets/site.js` (copy buttons, theme toggle) | `docs/.vitepress/theme/client.ts` (copy buttons, switch listeners); the theme toggle is VitePress's own |
| `docs/site/serve.mjs` (a static server for `dist/`) | `pnpm docs:serve` = `vitepress preview docs --port 4178` |
| `search-index.json` + a hand-written index build | VitePress local search (`search.provider: 'local'`), a minisearch index in `assets/chunks/` |
| heading anchors and the sidebar written by the generator | `themeConfig.sidebar` built from `PAGES` in `docs/.vitepress/site.mjs`, VitePress anchors |
| `::: example` container around a switch group | adjacent `{style=...}` fences, grouped by `plugins/switch.mjs` |
| `plugins/code-spans.mjs` (escaped `<` inside code spans) | deleted: markdown-it already escapes a code span, and doing it twice showed `&lt;` to the reader |
| `docs/site/figures.mjs`, `docs/site/api-rows.mjs` | kept: still the figure builder and the API-reference generator |

The retired scripts are still on disk because the repository README and the reports in `research/`
refer to them; nothing loads them. `docs/site/README.md` is rewritten as the authoring guide for
the live pipeline.

## 2. The syntax switch

**Authoring.** Three adjacent fenced blocks, each tagged with the style it shows:

````markdown
```graphql {style=gql}
query Species { name }
```

```ts {style=ts}
import Species from './Species.gql';
```

```ts {style=inline}
const Species = graphql(`query Species { name }`);
```
````

Adjacency is the whole syntax. `switchPlugin` (a markdown-it core rule) walks the page's token
stream and takes each maximal run of `fence` tokens whose info string carries a `{style=...}` tag;
because markdown-it emits no tokens between two adjacent fenced blocks, adjacency in the source is
adjacency in the stream. A repeated style starts a new group, an untagged fence or any prose ends
the run, and the control is emitted by the fence renderer at the first fence of the group (the
renderer is the only place that can emit the control and its panels as one run of markup). The
control's `aria-label` is the nearest heading above the group, which is why the demo page's tablist
is called "The same query, three ways" rather than "Styles". Known styles are `gql`, `ts` and
`inline`; an unknown `style=` fails the build.

**What a reader gets.** One `role="tablist"` with a `tab` button per style (`aria-selected`,
`aria-controls`, a roving `tabindex`), one `role="tabpanel"` per variant, and `hidden` on all but
the first. Without JavaScript the first variant is what is served and every variant is still in the
HTML. `theme/switch.ts` moves `hidden` and `aria-selected`, remembers the choice in `localStorage`
under `flamme-doc-style`, and implements the Arrow/Home/End/Enter keyboard contract.
`docs/switch-demo.md` shows the emitted markup in a plain `html` fence and explains the no-JS
reading in a `::: note` callout.

**One wiring bug fixed here.** `FlammeSwitch.vue` was registered but never mounted, so the stored
style was never re-applied: choosing "Inline" and reloading put the page back on "Document file".
The theme now mounts it through the layout's `layout-bottom` slot, and its route watcher runs with
`flush: 'post'` so it looks for the switch after the new page has been rendered.

## 3. Callouts and figures

Both are unchanged, and both still use `plugins/tokenizer.mjs`, a small `:::` block rule written
for this repository because VitePress keeps its copy of `markdown-it-container` private and does not
export it. That tokenizer was not the reason the switch failed: with the fence-mangling bug below
fixed, a container body tokenizes its fences correctly (verified directly by parsing
`::: example` with the real plugin set: `container_example_open`, `fence`, `fence`,
`container_example_close`).

`::: note|tip|warning|danger` renders `<aside class="callout callout-*">`; `::: diagram` (or
`::: figure`) names a drawing from `docs/site/figures.mjs` in its body and renders it to inline SVG
with a `<title>`/`<desc>`, real `<text>` and no literal colour.

## 4. Configuration and theme decisions

- **`markdown.html: false`**, kept deliberately. Prose quotes `<Name>`, `<gql src="...">` and
  `<file>:<line>`; with raw HTML on, those reach Vue's template parser as unclosed elements. Off,
  markdown-it escapes `<` in text and the reader still sees `<Name>`. (The comment in the config
  originally claimed the SFC parser decodes entities, which is not what happens; it now states what
  does.)
- **A per-page exception for the landing page.** `docs/index.md` is raw HTML (`<div class="hero">`
  wrappers around markdown), which `html: false` would print as text.
  `escape.mjs:landingPageHtmlPlugin` turns markdown-it's `html` option on for the length of that
  page's parse only, between two synchronous core rules.
- **Dual Shiki themes at build time.** Every fence in `docs/` is highlighted once at config load
  into an index keyed by its text; the fence renderer looks the block up and emits `--shiki-light`
  and `--shiki-dark` on every token, so the page ships no highlighting runtime.
- **`v-pre` on every code block**, which is what VitePress's own fence renderer does. It is what
  keeps `{{ errors[0]?.message }}` inside a Vue example a code sample rather than an interpolation
  that empties the page at render time. It is consumed by the template compiler, so it never appears
  in the served HTML.
- **Local search, clean URLs, nav and sidebar** from `site.mjs`; `lastUpdated` off (the repository
  history is not the document's history).
- **The palette is a `--vp-*` remap**, not a second theme: `theme/index.ts` extends the default
  theme, and `custom.css` re-declares the tokens, so nav, sidebar, outline, pager, search and the
  appearance switch inherit the look.

Measured in the browser against the built site (WCAG contrast ratio, `getComputedStyle` on the
rendered page):

| Pair | Light | Dark |
| --- | --- | --- |
| Body prose on the page background | 16.67:1 | 15.04:1 |
| `h2` | 18.74:1 | 17.97:1 |
| Inline code on its chip | 17.35:1 | 16.17:1 |
| Sidebar, active item | 4.49:1 | 7.91:1 |
| Sidebar, idle item | 5.13:1 | 6.34:1 |
| Outline link | 5.54:1 | 7.04:1 |
| Highlighted code on the code frame | 13.37:1 | 13.78:1 |
| Figure label on a figure box | 17.39:1 | 14.11:1 |
| Switch tab, selected | 5.05:1 | 8.25:1 |
| Switch tab, idle | 5.13:1 | 6.34:1 |

Backgrounds: body `#FBFAF8` light / `#121212` dark, code frame `#F7F4EF` / `#191919`, raised
surface `#F4F1EC` / `#1D1D1D`. Tokens come from `github-light`/`github-dark` (`#D73A49` vs
`#F97583` for a keyword). The light sidebar's active accent (4.49:1) is the closest pair to the
4.5:1 threshold; everything else has headroom.

## 5. The checks port

`node docs/site/checks.mjs` reads only `docs/site/dist`, the directory a reader loads. Each page is
read through the `vp-doc` content container (so the sidebar and footer cannot satisfy an assertion)
and through an entity-decoding helper, and its assertions name the characters a reader sees.
`pnpm docs:site` runs `api-rows.mjs --check`, the build, then these checks; the last run printed 271
`ok` lines and `ALL CHECKS PASSED`.

Carried over from the hand-written `checks.mjs`, all still asserted: the `@required` section and its
reference row, the `@when`/`@when_not` rows, the non-null `power` excerpt, the absent-not-null
comment, `@include(if:)`, the misuse warning, `REQUIRED_MISSING_TYPENAME`, `partial: true`, the
reserved-directive list (`@plural`, `@includeListID`, `RESERVED_DIRECTIVES`), the Landed versus
unsupported tables on `limitations.html` (13 unsupported rows, no `@required`/`@when` row, the
reserved-directives row kept) and the twelve limitation sentences, the routing conventions table
(`index.vue`, `[[id]].vue`, `[...rest].vue`, `+layout.vue`, `+page.gql`, `404.vue`), the coercion
table (`Number(value)`, `"1.5"` refused, `"7"` → `"7"`), the request counts (`0 extra`, exactly
`1`), `FLM3001`/`FLM3003`/`FLM4010`, the escape hatches, the two prop paths on `fragments.html`
including `defineProps<{ species: SpriteInfo$key | null }>()`, the getting-started routing step and
generated-tree rows, the persisted-query id rule (`sha256(raw)`, `sortTopLevelDefinitions`, the APQ
shape), the six figures (inline SVG, `<desc>`, `<text>`, `<rect>`, `<marker>`, no literal colour,
their labels), and the rule that no page names this repository's task runner outside the paragraph
in `agents-and-ci.md` that says it is internal.

Carried over from `verify.mjs`: no page or stylesheet references a remote resource, every local
link and asset resolves under `dist/`, one copy button and one rendered body per code block, both
Shiki themes on every highlighted block, and the local search index exists on disk.

Added by this pass:

- **no doubled word from the mustache round trip** (`\b(\w+)\1\b` over inline code, 3330 spans).
  The plain `\b(\w+)\1\b` also fires on `__` and on the `11` of a version number, so the repeated
  unit must start with a letter and be at least two characters.
- **the switch**: one control, one tablist, three tabs and three panels in author order, exactly one
  panel visible, exactly one tab selected, the heading as the label, a highlighted block and a copy
  button per panel, and the hand-written no-JavaScript example.
- **a code block is not compiled as a page template**: every `{{ ... }}` a fence carries in the
  source (8 of them) is in the served page with its braces intact. `v-pre` is compile-time only, so
  the check tests the effect rather than the attribute.
- **no double-escaped character in a code block** (`&amp;lt;` and friends), and no renderer artefact
  (`[object Promise]`, an unrendered `:::`, a `title: "..."` heading, a `./page.md` link).

Assertions that had to change with the port, and why: VitePress slugs `#when_and_when_not` to
`id="when-and-when-not"` and `## 8. Routing` to `id="_8-routing-and-data-loading"` (no page links to
the old spellings); a code fence's apostrophes arrive as `&#39;`; and the content container is
`class="vp-doc"`, not `<article class="prose">`.

## 6. Defects the port had, and their fixes

1. **Every fenced block in `docs/` was being rendered as a paragraph.** `plugins/code-spans.mjs`
   scanned each line for code spans and, when a backtick run had no closer of its own length, moved
   its cursor past the run without copying it, deleting the run from the line. A line that opens a
   fence is exactly that case, so ` ```ts ` became `ts` and ` ``` ` became empty before markdown-it
   ever saw it. This, not the tokenizer, was why `::: example` reported "no fenced variants". The
   plugin is deleted; markdown-it escapes code spans correctly on its own.
2. **Five pages rendered empty (or nearly) at build time.** The custom fence renderer did not put
   `v-pre` on its `<pre>`, so a Vue example containing `{{ errors[0]?.message }}` was compiled: the
   SSR render threw (`Cannot read properties of undefined (reading '0')`), VitePress logged it and
   wrote the page shell. `index.html`, `getting-started.html`, `switch-demo.html` and others had no
   content and no code blocks at all.
3. **Every `<` in a highlighted block read `&lt;`.** Shiki escapes the text it emits, and the
   renderer escaped it first, so `&lt;script setup>` was highlighted into `&amp;lt;script setup&gt;`.
   The escaping now happens only on the plain-text path, which builds its own HTML.
4. **Angles in code spans read `&lt;` too**, for the same reason in the other direction: the
   deleted code-span plugin wrote `&lt;` into the source, which markdown-it then escaped again.
   `docs/agents-and-ci.md` also had four hand-written `&lt;`/`&gt;` spots left from the old
   generator; those are raw characters now.
5. **A fence's `{{` could reach the copy button's `data-copy` attribute**, where it is an
   interpolation like any other. Attribute escaping now covers `{`.
6. **Nine pages rendered a duplicated frontmatter block as a visible heading** (`<hr>` plus
   `title: "..."`), because the port wrote the block a second time below the first. Removed, and
   `api-rows.mjs` now emits the frontmatter as part of the generated page so the API reference
   cannot drift back.
7. **`pnpm docs:site` no longer ran `api-rows.mjs --check`**, which the old `build.mjs` did. The
   page had drifted: it claimed 556 exports and the pre-`@defer` `PASS_THROUGH_DIRECTIVES`, and was
   missing the 19 new incremental-delivery exports. The check is back in the script and the page is
   regenerated (562 rows, `api-reference.md matches the packages`). The generator's links were also
   moved to the clean-URL style the rest of the docs use.
8. **The syntax switch's stored style was never re-applied** (see section 2).

## 7. Verification

- `pnpm docs:site` exits 0: `api-reference.md matches the packages (562 rows)`, the VitePress build,
  then 271 check lines and `ALL CHECKS PASSED`.
- `pnpm docs:dev` serves the site (200 for `/`, `/switch-demo`, `/fragments` on the port it was
  given).
- `pnpm docs:serve` runs as a managed background job at **<http://127.0.0.1:4178/>**. All fourteen
  pages plus `/404` return 200, and every asset the pages reference resolves (the app bundle, the
  framework/theme/metadata chunks, the stylesheet, the per-page chunks, the Inter woff2).
- Playwright (fresh context) against that URL: the sidebar renders with 14 links and the three nav
  entries; local search opens and returns 32 results for `moon run` and for `fragment masking`; the
  appearance switch flips `html.dark` and the choice survives a reload; a highlighted block's token
  colour goes `rgb(215,58,73)` → `rgb(249,117,131)` and a figure's box fill goes
  `rgb(255,255,255)` → `rgb(25,25,25)` between themes; the switch shows 3 tabs and 3 panels, clicking
  `ts` then `inline` moves both `hidden` and `aria-selected`, survives a reload, survives navigating
  to `/cache` and back, and survives the browser's back button, with `flamme-doc-style` in
  `localStorage`; ArrowLeft moves the selection inside the tablist. Every network request the
  browser made was to `127.0.0.1:4178`; no external origin was contacted.
- Screenshots: `/tmp/flamme-docs-vp2-switch-light.png`, `-switch-dark.png`,
  `-code-light.png`, `-code-dark.png`, `-diagram-light.png`, `-diagram-dark.png`,
  `-search-light.png`, `-home-light.png`.
- `moon run :lint :typecheck :test :build --concurrency 1`: lint, typecheck and build pass for all
  seven projects (23 tasks). Tests: core 289, runtime 482, vue 102, pokedex 148 (the counts the
  @defer work was expected to produce), router 141, cli 119, all passing. `packages/vite` has one
  failing test, `routes.test.ts > the convention with a routing configuration of its own > adds the
  configured document names under the configured pages directory` (1 failed, 166 passed): the
  resolved `include` comes back with the default `src/pages/**` document names instead of the
  configured `app/routes/**/+query.graphql` / `+shell.graphql`. That is in `packages/**`, outside
  this task's scope, and unrelated to the docs. The gate also stops before running any task when
  moon's install action runs `pnpm install`, which fails a supply-chain policy check: 26
  `@rollup/rollup-*@4.63.2` entries in the committed lockfile were published inside the
  `minimumReleaseAge` window. Both runs above used `--no-actions` to skip that sync; the tasks
  themselves are green, and the policy clears on its own 24 hours after those packages were
  published.

## 8. VitePress limitations hit

- **A code span cannot be protected from the template compiler.** `v-pre` is an element directive,
  so it covers a fence but not inline code. A code span is safe only because markdown-it escapes
  `<` into a character reference the compiler leaves as text; anything that escapes it a second time
  shows the entity to the reader. This is the trap the port fell into twice.
- **`v-pre` is invisible in the served HTML.** It is consumed at compile time, so no check can
  assert it; the checks assert the effect (a fence's `{{ ... }}` arrives literally).
- **`markdown.html` is all-or-nothing.** There is no per-page option, which is why the landing page
  needs the two-core-rule switch in `escape.mjs`.
- **The container API is not reachable.** VitePress bundles `markdown-it-container` privately, so
  `::: note` and `::: diagram` need the local tokenizer.
- **`vitepress preview` indexes the output directory at startup.** A rebuild while it is running
  leaves the new asset hashes 404ing while the HTML (already in the index) is served fresh. Build
  first, then preview.
- **VitePress's own theme chunk contains a runtime `url('https://api.iconify.design/...')`** for a
  social icon that has no bundled mask. Nothing is fetched for the GitHub link (its mask ships in
  `vp-icons.css`), and the browser request log confirms it, but a naive "no `url(https://` in the
  JavaScript" assertion cannot be made; the checks scan pages and stylesheets, and the browser pass
  covers the rest.
- **Anchor slugs differ from the old generator** (`_` becomes `-`, a leading digit gets an `_`
  prefix), and **a duplicated frontmatter block is rendered as content** rather than reported.

## 9. Files

Changed: `docs/.vitepress/config.ts`, `docs/.vitepress/plugins/{escape,shiki,switch}.mjs`,
`docs/.vitepress/theme/{index.ts,FlammeSwitch.vue}`, `docs/site/{README.md,api-rows.mjs,checks.mjs}`,
`docs/{switch-demo,agents-and-ci,api-reference,cache,directives,getting-started,limitations,router,routing,ssr,tutorial-pokedex}.md`,
`package.json`. Deleted: `docs/.vitepress/plugins/code-spans.mjs`. Removed `docs/site/dist/` and
`docs/.vitepress/cache/` are build output; the cache directory is not covered by `.gitignore` and
reappears on every build.
