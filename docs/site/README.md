# Flamme documentation site

The site is [VitePress](https://vitepress.dev) over the markdown in `docs/`. Nothing here is a
generator any more: `docs/.vitepress/` is the configuration, the markdown-it plugins and the theme,
and this directory holds the page list, the figures, the API-reference generator and the checks.

## Commands

```bash
pnpm docs:site     # node docs/site/api-rows.mjs --check && vitepress build docs && node docs/site/checks.mjs
pnpm docs:checks   # node docs/site/checks.mjs            (the checks alone, against docs/site/dist)
pnpm docs:dev      # vitepress dev docs        (http://localhost:5173/)
pnpm docs:serve    # node docs/site/serve.mjs docs/site/dist 4178
pnpm docs:api      # node docs/site/api-rows.mjs --write
```

`docs:site` is the gate: it fails when `docs/api-reference.md` and the packages disagree, when
VitePress cannot render a page, or when a check below fails. The built site is written to
`docs/site/dist/` (VitePress's `outDir` in `docs/.vitepress/config.ts`), which is gitignored, and
`docs:serve` serves exactly that directory. It is `serve.mjs` rather than `vitepress preview` because
`vitepress preview` caches its directory listing: after a rebuild the new chunks are not in the
cached listing and every one of them 404s.

## Layout

| Path | What it is |
| --- | --- |
| `docs/.vitepress/config.ts` | The VitePress config: nav, sidebar, local search, both Shiki themes, `html: false`, and the plugin list. |
| `docs/.vitepress/site.mjs` | The page table (`PAGES`), the pages that are not site pages (`UNRENDERED`), and the site's own facts. The sidebar and the checks both read it. |
| `docs/.vitepress/plugins/containers.mjs` | The `:::` callouts and the figures. |
| `docs/.vitepress/plugins/switch.mjs` | The per-page syntax switch: which fences form a group, and the markup of the control. |
| `docs/.vitepress/plugins/shiki.mjs` | The fence renderer: file-path captions, both themes, `v-pre`, the copy button, and the build-time highlight index. |
| `docs/.vitepress/plugins/escape.mjs` | Raw-HTML handling: `{{` escaping, and the landing page's per-page `html: true`. |
| `docs/.vitepress/theme/` | The palette remap onto `--vp-*`, the switch's client behaviour and the copy buttons. |
| `docs/site/figures.mjs` | The hand-written figures, rendered to inline SVG at build time. |
| `docs/site/api-rows.mjs` | The `docs/api-reference.md` generator and its `--check`. |
| `docs/site/checks.mjs` | The check runner: imports the modules in a fixed order, prints their sections and the total line, and takes `--only`. |
| `docs/site/checks/` | One module per page or concern (`index.mjs`, `concepts.mjs`, `directives.mjs`, `routing.mjs`, `parity.mjs`, `site.mjs`, ...), each exporting `run(harness)`, plus `harness.mjs` with the readers and the failure counting they share. |

`serve.mjs` is the static server `docs:serve` runs. The hand-written generator that once lived in
this directory (`build.mjs`, `verify.mjs`, its port scripts and `assets/`) is gone: `docs:site`,
`docs:dev` and `docs:serve` are VitePress, and the checks are the assertions that used to live in
those scripts.

## Authoring

Everything below is plain markdown plus three additions.

**Fences.** A fence's info string is a language, optionally with a caption after a colon:
` ```ts:src/main.ts ` highlights as TypeScript and shows the path as a caption. `text` (or an empty
info string) is a deliberate plain block. An unrecognised language fails the check run.

**Callouts and figures.**

````markdown
::: note A title          <!-- note | tip | warning | danger -->
Body markdown, including fenced code blocks.
:::

::: diagram The pipeline   <!-- diagram | figure, numbered per page -->
compile-pipeline           <!-- the name of a figure in docs/site/figures.mjs -->
:::
````

A `::: diagram` body names one figure in `docs/site/figures.mjs`; the title line is the caption
(`Figure N · Title`). Each figure is a hand-written drawing rendered to inline SVG at build time:
rounded boxes, arrows with arrowheads, real `<text>` (selectable and searchable) and a
`<title>`/`<desc>` pair for screen readers. The SVG carries no literal colour: every fill, stroke and
label is a CSS custom property applied through a class, so a figure follows the theme the same way a
code block does, and no client JavaScript is involved. An unknown figure name fails the build with
the list of names that do exist.

**The syntax switch.** Adjacent fenced blocks, each tagged with the style it shows:

````markdown
```graphql {style=gql}
query Species { name }
```

```ts {style=ts}
import { Species } from './documents/species.js';
```
````

Adjacency is the whole syntax: a run of consecutive tagged fences becomes one group. There is no
container to open or close. The run ends at the first token that is not a tagged fence (prose, a
heading, an untagged fence), and a repeated style starts a new group. A fence tagged with the style
of the fence above it continues that panel, which is how one variant shows two files.

The known styles are `gql` and `ts` (with `document`/`graphql` and `module`/`typescript` as
aliases); an unknown `style=` fails the build. `gql` is a page query written as a document file and
`ts` is the same query as a TypeScript module, which are the two page-query surfaces. A fragment is
declared inline in its component and has no variants, so a fragment example carries no tag and is
never hidden by the switch. The control is one `role="group"` in the nav bar with a pressed-state
button per style; the first variant of every group is visible in the HTML and the others carry
`hidden`, so the page reads without JavaScript, and the choice is remembered in `localStorage` under
`flamme-doc-style` and applied through `html[data-flamme-style]` before the first paint.

**The landing page** (`docs/index.md`) is the one page written as raw HTML. Prose everywhere else
quotes tag-like tokens (`<Name>`, `<file>:<line>`) without them being parsed as HTML, which is why
`markdown.html` is `false`; `plugins/escape.mjs` turns it back on for that page's own parse.

## Highlights, themes and search

Shiki runs at **build** time over `ts`, `tsx`, `vue`, `graphql`, `bash`, `json` and `html`. Every
token carries both themes in `--shiki-light` and `--shiki-dark`, and the stylesheet picks one per
theme, so a page ships no highlighting runtime and no theme JavaScript beyond VitePress's own
toggle. Search is VitePress's local provider: a minisearch index built into `assets/chunks/`, with
no Algolia app id and no third-party request. The site is offline: the only external URL in a built
page is the repository link in the nav.

## Checks

`node docs/site/checks.mjs` (or `pnpm docs:checks`) runs after the build and asserts, against
`docs/site/dist`:

- the documented facts of `directives.html`, `limitations.html`, `routing.html`, `fragments.html`,
  `getting-started.html` and `agents-and-ci.html`: the reserved-directive list, the coercion table,
  the request counts, the prop paths, the persisted-query id rule, the emitted-type excerpt and the
  landing tables' rows;
- one inline SVG per `::: diagram`, with a `<desc>`, real text, a themed (never literal) colour and
  the labels each figure is drawn from;
- the syntax switch: one tablist, three tabs and three panels in author order, exactly one panel
  visible, one tab selected, and the hand-written no-JavaScript example;
- no doubled word in inline code (VitePress restores a mustache's text with `String.replace`), and
  that every `{{ ... }}` a fence carries is served literally rather than compiled;
- no renderer artefact (`[object Promise]`, an unrendered `:::`, a `title: "..."` heading, a
  `./page.md` link), one copy button and one rendered body per code block, no double-escaped
  character in a code block, and both Shiki themes on every highlighted block;
- that no page or stylesheet references a remote resource, that every local link and asset resolves
  under `dist/`, that the local search index exists, and that no page names this repository's task
  runner outside the paragraph in `agents-and-ci.md` that says plainly it is internal;
- that every markdown file under `docs/` (outside `docs/site/`) is either in `PAGES` or in
  `SRC_EXCLUDE`, so a stray page cannot be built as an orphan or dropped silently.

The assertions live in `docs/site/checks/`, one module per page or concern. `checks.mjs` imports them
in a fixed order and prints their sections in that order; `--only` runs a subset.

Most modules are one page's assertions or one site-wide concern. `index.mjs` and `concepts.mjs` are
the two pages whose lines would otherwise be scattered: the concern modules run over every page, so
they skip `index.html` and `concepts.html` (`OWNED_PAGES` in `harness.mjs`) and those two modules
print the pages' lines instead, first, each as one block. The checks that aggregate over every page
(the doubled-word sweep, the mustache sweep, the remote-asset and missing-link sweeps, the search
index) stay in `site.mjs`, and so do the site chrome checks: `--only site` still covers them.

### Running one page's checks against an isolated build

The build writes into `docs/site/dist` and the checks read it, so two concurrent builds would
overwrite each other. Both paths take an environment variable: `FLAMME_DOCS_OUT`
moves where `vitepress build docs` writes (`outDir` in `docs/.vitepress/config.ts`), and
`FLAMME_DOCS_DIST` moves where the checks read.

```bash
FLAMME_DOCS_OUT=/tmp/flamme-docs-x pnpm exec vitepress build docs && FLAMME_DOCS_DIST=/tmp/flamme-docs-x node docs/site/checks.mjs --only routing
```

`--only` takes one name, a comma-separated list (`--only routing,parity`), or repeated flags
(`--only routing --only site`). The names are the module files in `docs/site/checks/`: `index`,
`concepts`, `directives`, `limitations`, `routing`, `fragments`, `getting-started`, `agents-and-ci`,
`figures`, `syntax-switch`, `parity`, `site`, `coverage`, `composition`, `effect`, `local-first`,
`restore`, `performance` and `tutorial`. An unknown name is reported and exits 1. Unset, both
variables leave the build and the checks exactly where they were, so `pnpm docs:site` and
`pnpm docs:checks` are unchanged.
