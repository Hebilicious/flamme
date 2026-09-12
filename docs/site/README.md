# Flamme documentation site

A small static renderer for the markdown in `docs/`. It is deliberately framework-free: three Node
scripts, one stylesheet, one script and one syntax highlighter, pinned in the root `package.json`.

## Build

```bash
pnpm docs:site            # build, then verify: node docs/site/build.mjs && node docs/site/verify.mjs
```

The build regenerates `docs/site/dist/` from the markdown in `docs/` (13 pages). It fails rather
than shipping a page that lost content. Per page it asserts:

- the table and table-row counts match the markdown source;
- the fenced code block count matches the source, excluding `::: diagram` figures;
- a page that should have one has at least one highlighted code block;
- the `<h1>` and the heading anchor links are present;
- no `.md` link survived the rewrite;
- no remote `src`/`href`/`@import`/`url()` reached the page.

Then `verify.mjs` checks the directory that was written: no `[object Promise]`, no unresolved code
slot, no unrendered `:::` block, the full page chrome on every page, an internal link for every
internal link target, a copy button per code block, both Shiki themes present, all three assets
present, and every asset local.

The build also runs `api-rows.mjs --check` first, so a package export that `docs/api-reference.md`
does not list fails the build.

## Syntax highlighting

Shiki (`shiki`, pinned exactly) runs at **build** time over `ts`, `tsx`, `vue`, `graphql`, `bash`,
`json` and `html`. Both themes are rendered at once into `--shiki-light` and `--shiki-dark` custom
properties on every token, and two rules in `style.css` select one set per `[data-theme]`. The
served page therefore ships no highlighting runtime and no theme JavaScript beyond the toggle.

A fence's info string is a language, optionally with a caption: ` ```ts:src/main.ts ` highlights as
TypeScript and shows the path as a caption. An unrecognised language is reported by the build.

## Authoring

Three additions to plain markdown:

````markdown
::: note A title          <!-- note | tip | warning | danger -->
Body markdown, including fenced code blocks.
:::

::: diagram The pipeline   <!-- diagram | figure, numbered per page -->
compile-pipeline           <!-- the name of a figure in docs/site/figures.mjs -->
:::
````

A `::: diagram` body names one figure in `docs/site/figures.mjs`; the directive's title line is the
caption (`Figure N · Title`). Each figure is a hand-written drawing rendered to **inline SVG** at
build time: rounded boxes, arrows with arrowheads, nested groupings and real `<text>` (selectable and
searchable), plus a `<title>`/`<desc>` pair for screen readers. The SVG carries no colour of its own:
every fill, stroke and label is one of the site's CSS custom properties applied through a class, so a
figure follows `[data-theme]` the same way the Shiki tokens and callouts do, and the served page
ships no client JavaScript for a figure.

Adding a figure means adding a builder to `figures.mjs` and naming it from a page. The build fails on
a body that names an unknown figure and on a label that would draw outside the figure's canvas, and
it asserts one rendered figure per `::: diagram` block, each with an inline SVG, a `<title>`/`<desc>`
and at least one `<text>` node.

The landing page (`docs/README.md`) uses raw HTML for its hero, comparison rows, step cards and
package tiles. Those class names are defined in `assets/style.css`.

`docs/plan.md` is intentionally not rendered: it is the internal execution plan, not user
documentation. It is listed in `UNRENDERED` in the build, which fails when a markdown page is
neither rendered nor explicitly excluded.

## Serve

```bash
node docs/site/serve.mjs 4178        # http://127.0.0.1:4178/
```

`serve.mjs` serves `dist/` only. The site is fully static and offline: no CDN, no remote fonts,
styles, scripts or images. `dist/` is generated and gitignored.

## Generate the API reference

```bash
pnpm docs:api             # node docs/site/api-rows.mjs --write
```

`api-rows.mjs` walks each package's `src/index.ts` through its re-export graph, transcribes the
declaration of every public symbol and writes `docs/api-reference.md`. `pnpm docs:site` runs the
same script with `--check` and fails on any difference, so the page cannot drift from the packages.
