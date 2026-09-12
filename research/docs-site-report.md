# Flamme documentation site report

The existing `docs/*.md` now render as a static, offline site served at
**http://127.0.0.1:4178/** (background job `bash-386`, `docs/site/serve.mjs`).

## Build command

```sh
pnpm docs:site                 # or: node docs/site/build.mjs
node docs/site/serve.mjs 4178  # serve http://127.0.0.1:4178/
```

`pnpm docs:site` deletes and regenerates `docs/site/dist` from `docs/*.md`. A clean
rebuild is byte-identical: the sha256 over all `dist` file hashes was
`4ec27a7dcc3dcfbb69d288068b102963f0f035d45da8dd0e7ace4443b57cea11` before and after
`rm -rf docs/site/dist && pnpm docs:site` (verified with `diff`).

The build is self-checking and exits non-zero if a page would lose table rows or
tables, lose its `<h1>`, or keep an unrewritten `.md` href.

## Dependency added

`marked@18.0.12`, pinned exactly, in the ROOT `package.json` `devDependencies`
(`.npmrc` has `save-exact=true`). Installed with `pnpm add -D -w marked@18.0.12`;
`pnpm install --frozen-lockfile` reports "Lockfile is up to date". No other
dependency, no framework, no network access at build or serve time.

## File map

| Path | What |
| --- | --- |
| `docs/site/build.mjs` | Generator: marked + hand-written template, `.md` -> `.html` link rewrite, heading ids, sidebar, on-this-page TOC, row/table/`<h1>` assertions |
| `docs/site/serve.mjs` | ~90-line static server for `dist/` (defaults `127.0.0.1:4178`, extensionless paths, correct content types) |
| `docs/site/assets/style.css` | The only stylesheet (system fonts, light/dark, sticky sidebar/TOC, scrollable tables) |
| `docs/site/README.md` | Build and serve commands, scope note |
| `docs/site/dist/**` | Generated output, gitignored by the existing root `dist/` rule (`git check-ignore -v` -> `.gitignore:2:dist/`) |
| `README.md` | One new "Documentation site" section (build + serve commands) |
| `package.json` | One new script `docs:site`, one new devDependency `marked` |

Not touched: `docs/*.md` (no edit was needed, see caveats), `packages/**`,
`apps/**`, `spec/**`, `research/**`, any other root config, `.gitignore`.

## Pages and content fidelity

11 pages rendered, in sidebar reading order: Overview (`README.md`), Getting started,
Fragments, Cache, Directives, Router, SSR, Errors, API reference, Limitations,
Pokedex tutorial. `docs/plan.md` is NOT rendered: it is the orchestrator-owned
execution plan (phases, review protocol, delegation rules), not documentation.

Per-page build output (tables / `<tr>` rows / TOC entries), asserted against the
markdown during the build:

| Page | Tables | Rows | TOC |
| --- | --- | --- | --- |
| index | 4 | 30 | 5 |
| getting-started | 5 | 42 | 18 |
| fragments | 1 | 3 | 8 |
| cache | 6 | 37 | 15 |
| directives | 1 | 13 | 14 |
| router | 1 | 15 | 5 |
| ssr | 1 | 5 | 7 |
| errors | 4 | 53 | 6 |
| api-reference | 6 | 443 (437 body + 6 header) | 7 |
| limitations | 4 | 36 | 6 |
| tutorial-pokedex | 3 | 20 | 13 |

Totals: 36 tables, 697 `<tr>` (660 body rows + 37 headers). Code fences keep their
language class (`language-ts`, `language-graphql`, `language-vue`, `language-sh`,
`language-json`, `language-text`) and render as `<pre><code>`; no syntax
highlighting was added (optional in the brief).

## Offline check

```sh
grep -roE '(href|src)="https?://[^"]*"' docs/site/dist
# docs/site/dist/index.html:href="https://houdini.dev"
# docs/site/dist/index.html:href="https://moonrepo.dev"
grep -rnE '<(script|img|iframe|source)\b|@import|url\((["'"'"']?)https?:' docs/site/dist
# no matches
grep -oE 'url\([^)]*\)' docs/site/dist/assets/style.css
# no matches
```

The only two absolute URLs are prose hyperlinks in the README (Houdini and moon),
inside `<a href>`, which the brief allows. Every asset is local: one stylesheet
(`./assets/style.css`), zero scripts, zero fonts, zero images. The favicon is
`data:,` so the browser makes no favicon request.

## Serve + curl results

Server started as a managed background job (`node docs/site/serve.mjs 4178`,
job `bash-386`, still running), serving `docs/site/dist`.

```
/                       200 text/html; charset=utf-8 10587B
/getting-started.html   200 text/html; charset=utf-8 25524B
/api-reference.html     200 text/html; charset=utf-8 117389B
/assets/style.css       200 text/css; charset=utf-8  5467B
/ssr                    200 text/html; charset=utf-8 12758B   (extensionless)
/nope                   404 text/plain; charset=utf-8
```

All 11 pages return 200 after the clean rebuild.

API reference row check on the served bytes: 6 `<table>`, 443 `<tr>`
(437 body rows + 6 header rows, matching the markdown's 449 `|` lines minus
6 separator rows), and every one of the 443 rows' first cells is present in the
served HTML (`missing=0`). Note the brief's "436-row" figure is 437 body rows here.

Link integrity over the built site: 330 internal hrefs checked across 11 pages,
0 broken (files and `#anchors` both resolved); 2 external prose links. All 70
relative markdown links already resolved inside `docs/`, so there was no broken
relative link to fix.

## Playwright evidence

Session `flamme-docs` at 1440x1000 against `http://127.0.0.1:4178/`:

- Sidebar renders with all 11 links on every page, with the current page marked
  (`aria-current="page"`); clicking `a[href='./getting-started.html']` navigated to
  `/getting-started.html`, clicking `a[href='./api-reference.html']` navigated to
  `/api-reference.html`.
- Getting started: `H1 "Getting started"`, 18 `h2`/`h3` headings with ids,
  5 tables / 42 rows (first header row `Option Type Default Meaning`), 14 code
  blocks, all 14 visible, 18 TOC entries, TOC panel visible.
- On-this-page anchors work: clicking the TOC entry `#5-the-generated-tree` scrolled
  the page (`scrollY > 0`, heading top 72px below the sticky topbar).
- API reference: `H1 "API reference"`, 7 `h2` sections matching 7 TOC entries,
  6 tables / 443 rows, first row `BUILT_IN_SCALARS const Readonly<Record<string, string>>`,
  last row `cliVersion function export function cliVersion(): string version.ts`
  (this page has no fenced code blocks; its signatures are inline code in table cells).
- Brand "Flamme" + `v0.0.0` (from the root `package.json`) visible in the topbar.
- In-browser network log after reload contains only `http://127.0.0.1:4178/` requests
  (page + `assets/style.css`), no remote host.

Screenshots:

- `/tmp/flamme-docs-getting-started.png` (1440x1000): sidebar, headings, TOC, and
  two rendered code blocks.
- `/tmp/flamme-docs-api-reference.png` (1440x1000): sidebar with API reference
  highlighted, TOC, and the `@flamme/core` export table.

## Caveats / could not do

- `docs/errors.md` line 63 (the `FLM1011` row) uses `\`` escapes inside a code span.
  CommonMark does not support backslash escapes in code spans, so that one cell's
  inline code pairs up oddly and renders imperfectly. This is a defect in the
  markdown source, identical on GitHub, and fixing it would mean rewriting doc
  prose, which the scope forbids. Every other cell on the page renders correctly.
- Related: the renderer escapes raw HTML instead of passing it through, so the
  `<n>`, `<gql src="…">` and `<script src="…">` placeholders in that row show as
  text instead of becoming real (and in one case fetchable) elements. No doc page
  uses intentional raw HTML, so nothing else is affected.
- No syntax highlighting (explicitly optional); code blocks are plain monospace.
- The full-page screenshot of Getting started exceeded 8192px, so the delivered
  screenshot is the viewport view; a scrolled view is not included.
