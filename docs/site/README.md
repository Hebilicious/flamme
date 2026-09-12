# Flamme documentation site

A small static renderer for the markdown in `docs/`. It is deliberately
dependency-light: one pinned dev dependency (`marked`) plus this directory.

## Build

```sh
pnpm docs:site            # or: node docs/site/build.mjs
```

This regenerates `docs/site/dist/` from `docs/*.md` (11 pages: the README index
plus the ten guides). `dist/` is generated and gitignored. The build fails if a
page would lose table rows, lose its `<h1>`, or keep an unrewritten `.md` link.

`docs/plan.md` is intentionally not rendered: it is the internal execution plan
(review protocol, delegation rules), not user documentation.

## Serve

```sh
node docs/site/serve.mjs 4178        # http://127.0.0.1:4178/
```

`serve.mjs` serves `dist/` only. The site is fully static and offline: no CDN,
no remote fonts, styles, scripts or images.
