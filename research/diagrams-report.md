# Diagrams and the build-tooling scrub

Scope: `docs/**` only (plus this report). Branch `slice/contracts`. Nothing under `packages/`,
`apps/` or `spec/` was edited.

## 1. The figures

The complaint was that the five figures were ASCII art inside a `<pre>`, which renders as
monospaced text with `----` underlines. There were in fact **six** `::: diagram` blocks: the five
the brief names, plus `agents-and-ci.md`'s "Where the scriptable surfaces come from". All six were
converted.

| # | Figure (caption) | Page | Source name | Drawing |
| --- | --- | --- | --- | --- |
| 1 | The compile pipeline | `getting-started.md` | `compile-pipeline` | Source column left, four compiler stages (`extract` → `validate` → `IR` → `emit`) as an accent-teal left-to-right chain, the generated `.flamme/**` tree below, and the browser runtime (composables plus cache) with a `$flamme` import arrow |
| 2 | The fragment masking boundary | `fragments.md` | `fragment-masking` | Parent document box and child fragment box separated by a dashed read-time boundary; a dashed spread arrow crosses it and a dashed line runs down into the child; the parent's read is its own grouped box with ` $fragments` in the teal counter-accent, and `sprites: undefined` sits in a dashed danger box with a cut drawn through it; `TYPED` and `RUNTIME` boxes carry the two mappings |
| 3 | Nested fragments hand off one level at a time | `fragments.md` | `nested-fragments` | Vertical chain Info → SpeciesPreview.vue → Sprite.vue with arrows labelled "hands the object down", and the transitive ` $fragments` map in a grouped box joined to the query by a dashed connector |
| 4 | The runtime data flow | `cache.md` | `runtime-flow` | Left-to-right chain component → `useQuery` → `DocumentStore` → `Cache`, a filleted return path back into a `RE-READ` box, `shallowRef` re-render and child re-read boxes below, and an "on a miss only" note |
| 5 | The route-loading sequence | `route-loading-and-fragments.md` | `route-loading` | A sequence diagram with a downward time axis, four lifelines (you, router, loader, cache/network), solid request messages, dashed return messages, two self-messages, the mount band and a footer on abort and back/forward |
| 6 | Where the scriptable surfaces come from | `agents-and-ci.md` | `scriptable-surfaces` | Config plus source into `generate(config, { check })`, a fan-out bus to diagnostics / manifest / artifacts, and the exit-code strip |

### How they are authored

`docs/site/figures.mjs` is new and holds every drawing as a small hand-written builder call:

```js
const parent = f.box({ x: 30, y: 38, w: 420, h: 160 });
f.text(30, 26, 'PARENT DOCUMENT · Info.gql', { header: true, size: 10.5, tone: 'soft' });
f.lines(46, 70, ['query Info {', '  species(id: $id) {', '    id', ...], { mono: true, size: 12 });
f.elbow([[parent.cx, parent.bottom], [parent.cx, 214], [child.cx, 214], [child.cx, child.bottom]], {
  tone: 'accent',
  dash: true,
});
```

The primitive set is `box`, `frame` (a dashed grouping), `text`, `lines`, `textInBox`, `arrow`,
`elbow` (a polyline with filleted corners) and `link`. `renderFigure(name)` returns the inline SVG;
`build.mjs` calls it from the `::: diagram` renderer. The markdown body is now the figure name, and
the directive's title line is still the caption:

```markdown
::: diagram The fragment masking boundary
fragment-masking
:::
```

Properties this buys, all asserted by the build:

- **Real layout.** Rounded `rect` boxes, arrowheads as `<marker>` defs (one per tone), nested
  groupings for the masking boundary and the `$fragments` map, a left-to-right pipeline, a cycle-like
  return path for the runtime flow and a time axis for the sequence.
- **Real text.** Every label is a `<text>` node with `xml:space="preserve"` (which keeps the
  indentation of quoted documents), so it is selectable, searchable and scaled with the drawing.
  Nothing is a picture of text and nothing is client-rendered.
- **Accessible.** Each SVG is `role="img"` with `aria-labelledby` pointing at its `<title>` and
  `<desc>`, both written by hand for each figure.
- **Failure is loud.** An unknown figure name throws with the list of known names; a label whose
  estimated width runs past the canvas throws with the offending string; a rendered figure without
  an inline SVG, a `<title>`/`<desc>` or a `<text>` node fails the build's failure list. The
  masking boundary additionally has its own checks (`fig-box--danger fig-dash`, the dashed boundary
  rule, the `SpriteInfo` reference, `SpriteInfo$key`, `= undefined`).

Captions and surrounding prose are unchanged: only the drawing moved. Two notes that lived inside
the old ASCII blocks now live in the drawings where they belong (the pipeline's "you write the left
column" footer, and the route diagram's abort/back-forward footer); the masking body's `typed:` /
`runtime:` lines became the `TYPED` and `RUNTIME` boxes.

## 2. The theme mechanism

One palette, driven by the stylesheet. The SVG carries **no literal colour**: every element has a
semantic class (`fig-box--accent`, `fig-t.fig-accent-2`, `fig-link--danger`, `fig-head--accent`) and
the rules added to `docs/site/assets/style.css` paint it from the existing tokens (`--bg-raised`,
`--bg-sunken`, `--text`, `--accent`, `--accent-soft`, `--accent-2`, `--danger`, `--danger-soft`, ...).
`[data-theme]` on `<html>` flips those tokens, so the figures follow it the same way the Shiki token
colours and the callouts do. There is no second palette to keep in sync and no `currentColor`
guessing inside markers. The build asserts that no figure contains `fill="#..."` or `stroke="#..."`.

The one dark-specific rule is a fill-contrast tweak for a box that sits on an already-raised
surface:

```css
[data-theme='dark'] .figure-svg .fig-box--sunken,
[data-theme='dark'] .figure-svg .fig-box--soft {
  fill: var(--bg-code);
}
```

Measured contrast in the browser (Playwright, computed styles, WCAG ratio):

| Pair | Light | Dark |
| --- | --- | --- |
| Body text on a box (`--text` on `--bg-raised`) | 17.39:1 | 14.11:1 |
| Headers and soft labels on the page | 5.54:1 | 7.04:1 |
| Cut label on the cut fill (`--danger` on `--danger-soft`) | 5.59:1 | 7.23:1 |

The dashed "cut" element keeps its dash pattern in both themes (`stroke-dasharray: 7px, 5px`).

## 3. The build-tooling scrub

The rule: a page that tells a *user of Flamme* how to do something must use their tools. Every
replacement, before → after:

| Page | Before | After |
| --- | --- | --- |
| `getting-started.md` §1 Install | "Inside this monorepo, add the packages to your app with workspace protocol dependencies:" followed by `pnpm --filter ./apps/pokedex add ...` as the instruction | `pnpm add @flamme/vue @flamme/runtime` and `pnpm add -D @flamme/vite @flamme/cli @flamme/core` as the instruction; the workspace form moved below the "not published yet" warning, introduced as "this repository's example app installs the same packages through the workspace" |
| `getting-started.md` §4 Generate | "From the workspace you can also run the CLI through its project task, or directly:" + `moon run pokedex:typecheck` + `pnpm --filter @flamme/cli exec flamme generate` | `pnpm exec flamme generate` as the user command, then "this repository's example app is a workspace package, so its copy is reached with a filter: `pnpm --filter ./apps/pokedex exec flamme generate`", with a sentence saying the filter is about this repo's layout and in your own app `pnpm exec flamme generate` is the whole command |
| `getting-started.md` §7 Run the dev server | `pnpm --filter ./apps/pokedex dev`, with `vite dev` as the "or" | `vite dev` as the command, with the workspace filter noted as the example app's copy |
| `getting-started.md` §1 warning | a fenced `bash` block inside the `::: warning` callout (which the fence counter does not count, so it also broke the block-count self-check) | the fence moved out of the callout into ordinary prose |
| `limitations.md` Pokedex codegen wiring row | "`apps/pokedex/package.json` has a `codegen` script (`flamme generate`) and `moon.yml` a `codegen` task whose output is `.flamme/**`; `test`, `typecheck` and `build` all depend on it." | "`apps/pokedex/package.json` has a `codegen` script (`flamme generate`) whose output is `.flamme/**`; `test`, `typecheck` and `build` in this repository run it first." |
| `route-loading-and-fragments.md` "Verified in a browser" | "`moon run pokedex:build` and then `vite preview` on the production bundle, driven with a browser:" | a sentence that the evidence comes from this repository's example app so the commands carry a workspace filter; `pnpm --filter ./apps/pokedex exec vite build` and `pnpm --filter ./apps/pokedex preview`; "in an app of your own the same two steps are `vite build` and `vite preview`" |
| `tutorial-pokedex.md` "Running it" | a bare `pnpm --filter ./apps/pokedex dev/generate/test/exec flamme check` block, with no indication that it is repo-specific | a framing sentence first: the tutorial builds this repository's example app, so the commands select it by path; in an app of your own they are the `package.json` scripts (`vite`, `vite build`, `vitest`, `flamme check`) |
| `agents-and-ci.md` (new "This repository's own workflow") | nothing anywhere in the docs stated that this repository has its own task runner | one paragraph: the commands on the page are the library's and work in any project; building *this* repository is separate, its tasks are run by moon (`.moon/`, `moon.yml`), this repository's internal task runner; task names like `moon run pokedex:build` are how this repo builds its own example app and a Flamme user never needs them |
| `docs/site/README.md` authoring section | "`::: diagram` ... ascii art, rendered in a themed `<pre>`" | documents the figure-name body, the inline-SVG drawing, the theme-by-CSS-variables rule and the new build assertions |

Counts: **5 user-facing instructions replaced**, **1 fence moved out of a callout**, **3 repo-example
commands kept but explicitly labelled**, **1 labelled internal note added**, **1 authoring doc
corrected**.

### Deliberate keeps

| Kept | Where | Why |
| --- | --- | --- |
| `proto`, `moon run :lint`, `.prototools`, `moon + pnpm` | `docs/plan.md` | The internal execution plan. It is already in the build's `UNRENDERED` set, is not in `PAGES`, has no `plan.html` in `dist/`, no entry in `search-index.json`, and `curl /plan.html` returns 404. Nothing under `docs/` links to it. Reported rather than rewritten: it is the orchestrator's plan, and the brief says to exclude it from the build, which the build already does. |
| `class="icon-moon"` / `moonIcon` | `docs/site/build.mjs`, `docs/site/assets/style.css` | The dark-theme toggle's crescent-moon glyph. Not the build tool. |
| `pnpm --filter ./apps/pokedex ...` | `getting-started.md`, `tutorial-pokedex.md`, `route-loading-and-fragments.md`, `limitations.md` | Kept only behind a sentence that says it is this repository's example app; `pnpm` is the user's own package manager, and the pages that document the repo's example need to show how to run it. |
| "linked in the workspace" | `limitations.md` registry row | Accurate about pnpm workspaces in general, not about this repository's task runner. |
| `flamme check`, `flamme generate`, `FLAMME_SKIP_GENERATE=1 vite build`, `vue-tsc -p tsconfig.json` | `agents-and-ci.md` Recipes | These are the user's commands, and the page now says the repo-internal ones are separate. |
| Everything in `ssr.md`, `router.md`, `README.md`, `api-reference.md`, `directives.md`, `errors.md` | | Swept, no `moon`, `proto`, `.prototools` or task name found; `README.md` already used `pnpm add`. |

## 4. Verification evidence

`pnpm docs:site` (build, then `verify.mjs`, then `checks.mjs`):

```
docs:site exit=0
13 pages, 749 table rows, 108/113 code blocks highlighted, 147 search entries
docs site verified: 13 pages, 147 search entries, all assets local
ALL CHECKS PASSED
```

`checks.mjs` was extended with, per figure: inline SVG, `<title>`, `<desc>`, `<text>`, `<rect>`,
`<marker>`, no literal hex colour, and figure-specific needles; plus the five masking-boundary
assertions and a per-page scan of the rendered article text for `moon`, `prototools` and `moon.yml`
(the word may appear only inside the labelled internal note).

Served site (`node docs/site/serve.mjs 4183`, run as a managed background job; build output at
`/tmp/flamme-docs-v3-build.log`, Playwright sweep at `/tmp/flamme-docs-v3-playwright.log`):

- 13/13 pages return `200` over `curl`; `/plan.html` returns `404`.
- Playwright at 1600x900, final build: every figure is 995px wide, every `<text>` node is visible and
  selectable, none sits inside a `<pre>`, and every figure has a `<desc>`:

| Figure | Page | Size | Text nodes (visible) |
| --- | --- | --- | --- |
| `compile-pipeline` | getting-started | 995x408 | 29 (29) |
| `fragment-masking` | fragments | 995x549 | 42 (42) |
| `nested-fragments` | fragments | 995x477 | 20 (20) |
| `runtime-flow` | cache | 995x497 | 29 (29) |
| `route-loading` | route-loading-and-fragments | 995x692 | 20 (20) |
| `scriptable-surfaces` | agents-and-ci | 995x447 | 22 (22) |

- Rendered-prose scan across all 13 pages: 12 pages have zero occurrences of `moon` or `prototools`;
  `agents-and-ci.html` has 5, all inside the "This repository's own workflow" paragraph
  (`.moon/`, `moon.yml`, `moon run pokedex:build`).
- Both themes were exercised by clicking the real toggle (which writes `flamme-theme` to
  `localStorage`), and contrast was measured from computed styles in each theme (table in §2).
- Screenshots, element captures of `#figure-1` at 1600x900, one per theme:
  - `/tmp/flamme-docs-v3-masking-light.png`, `/tmp/flamme-docs-v3-masking-dark.png`
  - `/tmp/flamme-docs-v3-pipeline-light.png`, `/tmp/flamme-docs-v3-pipeline-dark.png`

  The masking captures show the parent and child boxes, the dashed boundary with its vertical
  label, the ` $fragments` reference in teal, and the dashed red `sprites: undefined` element with
  the cut line through it. The pipeline captures show the source column, the four-stage teal chain
  with arrowheads, the generated tree and the runtime row.

## 5. What I could not do, and open items

1. **Horizontal fit at narrow widths.** A figure is authored against a 1000-unit viewBox. At a
   1600px window (and wider) the main column is ~1030px and the figure renders 1:1 with everything
   visible. At a 1280px window the column is 712px, so `.figure-svg` holds an 880px minimum and the
   drawing scrolls sideways inside `.diagram-body` rather than shrinking 12px labels to 8px. A thin
   scrollbar is the affordance. Making the figures fit 712px without shrinking the type would mean
   redrawing them at a narrower canvas with less per row; I chose legibility over fitting the
   smallest desktop. The delivered screenshots are at 1600x900, i.e. 1:1.
2. **`docs/api-reference.md` is coupled to in-flight package work.** The pre-build gate
   (`api-rows.mjs --check`) was already failing when I started, because `packages/runtime/src/index.ts`
   and `packages/core` had gained exports (`hasFragment`, and four more in core) that the page did
   not list. I ran `node docs/site/api-rows.mjs --write` twice to clear it; the only content change
   is the export counts line and the new `hasFragment` row. If the packages keep changing, the gate
   will go stale again and needs another regenerate.
3. **The brief says five figures; there are six.** `agents-and-ci.md` had a sixth `::: diagram`
   block. Leaving one ASCII figure in place would have been the odd outcome, so all six were
   converted.
4. **Fences inside a callout are not counted by the build's own block counter.** The
   `getting-started.md` install callout briefly tripped that (`rendered 15 code blocks, markdown has
   14`). I moved the fence out of the callout rather than changing `expectedFences`, because that
   counter's directive handling is deliberate; if a future callout needs a code block, the counter
   and `structuralLines` need reviewing together.
5. **Rotation is exempt from the canvas-overflow estimate.** Two labels use rotated text (the
   masking boundary's vertical label and the sequence's time axis); their bounds are not checked by
   `overflow()`. They were verified visually in both themes instead.
