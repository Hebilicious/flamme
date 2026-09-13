# Docs report: composition, generated banners, the offline tutorial and parity visibility

Scope: `docs/**` only (`packages/**`, `apps/**`, `spec/**` untouched). Branch `slice/contracts`.
Verification: `pnpm docs:site` exits 0 with all checks passing; the non-caching static server on
http://127.0.0.1:4178/ serves every changed page 200; a Playwright pass exercises the style switch,
the theme toggle and the sidebar highlight.

## 1. Composition: one operation, one request

The owner's question ("are page queries and fragments all composed into a single GraphQL query?")
is answered in a new section, `docs/fragments.md` → **Composition: one operation, one request**,
with a new figure and a summary table. The claims were read out of `packages/core/src/ir.ts` and
`packages/core/src/emit.ts`, then confirmed against the real generated tree in
`apps/pokedex/.flamme/artifacts/Info.ts`.

What the section says, and the code behind each claim:

| Claim | Evidence |
| --- | --- |
| One artifact for the page operation; `raw` is the operation with every transitively spread fragment definition appended | `buildIr` calls `printRaw` once per document (`ir.ts:188`); `printRaw` prints the definition then `transitiveSpreads(...)` (`ir.ts:1467-1492`) |
| The appended definitions are sorted by name | `transitiveSpreads` returns `[...found].toSorted()` (`ir.ts:293-314`) |
| The wire document is a single valid GraphQL document | definitions joined by a blank line with a trailing newline (`ir.ts:1491`); spec §4.4a |
| Printed order inside an operation: `__typename`, fields sorted, spreads sorted | `sortEntries` (`ir.ts:1646-1656`); `sourceOrder` is false for an operation and for a definition appended to one (`ir.ts:1483-1489`) |
| The spread's fields are inlined at the spread position with `visible: false` | `inlineFragment` + `hideSelection` (`ir.ts:1051-1140`), called from the spread arm of `buildSelection` (`ir.ts:536-556`) |
| Masking is the `visible` flag, not storage | `spreadIsMasked` (`ir.ts:1027-1036`); the cache still writes the fields |
| One ` $fragments` reference per masked spread | `ir.ts:524-531`; emitted by `selectionLit` (`emit.ts:180-205`) |
| One request per document, fragments add none | `packages/router/src/routes-plan.ts:23` ("Fragments and mutations are never loaders"), one `PlannedLoader` per record (`routes-plan.ts:410-420`), `client.query` once per loader (`packages/router/src/loader.ts:159-169`) |
| One write into the normalized cache | `plugins/cache.ts:199-202` → `reader.ts:163-179` → `cache/write.ts:45`, records `Type:key` plus `_ROOT_` (`cache/keys.ts:170-175`) |
| `useFragment` reads the cache and subscribes; never fetches | `packages/vue/src/fragment.ts:129-132` (`client.readFragment` + `client.subscribeFragment`); `packages/runtime/src/plugins/fragment.ts` is documented as "no network path at all" and has only an `end` hook |
| A layout query is a second document, so a second request | `routes-plan.ts:66,447-449`; the measured table on `docs/routing.md` ("2, one per document") |

The section states the counts honestly rather than as an absolute: one request per document on a
cold cache, zero on a warm one, and the two cases that add a request are named (a persisted-query
miss retries the same document once; pagination and prefetch are their own documents). Houdini is
credited with the same mechanism (its artifacts mark contributed fields `visible: false`, already
stated in `docs/parity.md`), and Relay's compiler with printing the operation together with its
fragment definitions.

Deliverables:

- `docs/fragments.md`: the section, plus a figure and a four-row table ("what you write / what the
  wire document contains / what the cache stores / what each component reads") and a layout
  subsection.
- `docs/site/figures.mjs`: a new figure `one-operation` ("One operation, three spreads, one
  request"), built from the same primitives, CSS-class theming and `<title>`/`<desc>` as the other
  six; `FIGURE_NAMES` and `BUILDERS` updated.
- `docs/concepts.md` (page-query section) and `docs/architecture.md` (fragments section): short
  pointers to the composition section.
- `docs/site/checks.mjs`: 20 new assertions, including the "one request" sentences, the four table
  rows, the printed-document excerpt, the invisible-field excerpt and the figure's needles.

## 2. Generated versus hand-written

`docs/getting-started.md` has a new subsection, **The banner on every generated file**, next to the
generated-tree table: the banner in a code block, a sentence naming the four files that cannot carry
it (the three JSON files and `schema.graphql`), a 13-row inventory of every generated path with who
writes it and whether an edit survives, and the list of what stays yours (`flamme.config.ts`, the
pages, the components, the documents, `main.ts`, `client.ts`). `docs/concepts.md` ("Generated,
written, called") points at it and names the banner.

Every docs example that represents a generated file now starts with the banner as its first line,
in the exact string the emitter uses:

```
/** This file is automatically generated by Flamme. Do not edit. */
```

The banner had landed in `packages/core/src/emit.ts:52` (`GENERATED_BANNER`) and
`packages/vite/src/routes.ts:35` by the end of the run, byte-identical to the string above, with
`withGeneratedBanner` applied to `props.ts`, `routes.ts` and `auto-routes.ts` and the emitters
themselves stamping it on the rest. The four exceptions match the emitter's own documented set
(`packages/core/test/banner.test.ts`): `manifest.json`, `tsconfig.json`, `persisted.json` (JSON) and
`schema.graphql` (the project's SDL, passed through).

Marked examples (7): `docs/concepts.md` `.flamme/routes.ts`; `docs/directives.md`
`.flamme/artifacts/MoveStats.ts` and `.flamme/artifacts/Info.ts`; `docs/fragments.md`
`.flamme/props.ts` and two `.flamme/artifacts/UserPage.ts` excerpts; `docs/routing.md`
`.flamme/routes.ts`. `docs/persisted-queries.md`'s `.flamme/persisted.json` is JSON, so it carries
no banner and the check asserts that instead.

Check added to `docs/site/checks.mjs`: `codeBlockParts()` reads each fenced block's caption from the
`.code-caption` span, and every block whose caption names a path under `.flamme/` must start with
the banner. The JSON example is asserted the other way round (it must **not** hold a banner, and its
page must name `flamme generate --persisted` as the writer), with a count assertion so a new
`.flamme/` example cannot slip through unmarked.

## 3. The tutorial is offline-first

`docs/tutorial-pokedex.md`:

- The introduction now states the property before the first step: durable data, a reload that paints
  from the device, answers with the network off, writes queued and replayed on reconnect, a warm
  page load that sends nothing, and links to the two places in the tour where it shows.
- `### Trying it offline` was an appendix under "Running it"; it is now `## Proving it offline`, a
  top-level section with a lead sentence tying it to the introduction.
- The `src/client.ts` snippet is now the shape the app really uses (`createFlamme({ local: { adapter,
  key } })` plus the `AppClient` interface), and `src/main.ts` shows `await flamme.ready;` and the
  single `app.use(flamme.plugin)`.
- Checks: five assertions on the served prose, one on the `id="proving-it-offline"` heading, three
  on the code blocks, and one that the retired `local.hydrate()` spelling appears nowhere.

Claims verified against `apps/pokedex/src/{client,main}.ts`, `packages/local/src/**` and
`apps/pokedex/test/local-first.test.ts`. The five browser steps are unchanged and still match the
app test's five steps.

## 4. Parity is discoverable

- Landing page (`docs/index.md`): a paragraph after "How it fits together" offers the comparison as
  a feature of the project ("Flamme is not the only client in this space, and it is not the best one
  at everything"), with what the matrix contains.
- `docs/architecture.md`: the when-to-use section ends with a line linking the full matrix.
- `docs/limitations.md`: the introduction links it ("a gap on its own is half the picture"), and the
  Related pages list has an entry.
- Sidebar: the label is now **Comparison with other clients** (it was "Comparison"), still in "Start
  here" at position 4, right after Architecture. The page's own `<h1>` remains "Comparison".
- Presentation: the matrix keeps its first column in view while it scrolls sideways, via
  `pageClass: parity-page` in `docs/parity.md`'s frontmatter and a scoped `position: sticky` rule in
  `docs/.vitepress/theme/styles.css` (with its own background and a hairline shadow, and the header
  cell above the body cells). Verified in the browser: the first cell stays at `left: 306` after
  `scrollLeft = 400`, and the `<th>` computes `position: sticky`. No fact in the table changed.
- Checks: five assertions (landing text and href, architecture, limitations, sidebar label) plus a
  CSS/markup assertion for the sticky column.

## 5. Local-first API names

Both changes landed while this run was in flight, and the docs were rewritten to match the final
code:

- `local.hydrate()` → **`local.restore()`** (`packages/local/src/types.ts:241`,
  `packages/local/src/store.ts:175`). The old member still exists, typed `never`, and throws
  (`types.ts:243-247`, `store.ts:219-233`).
- Local-first is now a **mode of the container**: `createFlamme({ local: true | FlammeLocalOptions })`
  builds the store, installs it with `flamme.plugin`, and `await flamme.ready` resolves once the
  snapshot is restored (`packages/vue/src/client.ts:104-137`). `useMutation` is local-first when the
  store is there (`packages/vue/src/mutation.ts`), and `useSyncStatus()` is the status composable
  (`packages/vue/src/sync.ts`).
- `packages/local/src/vue.ts` still exports `localFirstPlugin`, `useLocalFirst` and
  `useLocalMutation`, now the **explicit path** for an app that installs its own store.

`docs/local-first.md` leads with the mode (`local: true`, `await flamme.ready`, `useSyncStatus`,
`useMutation` with the `outcome` ref) and keeps the explicit path below it
(`createLocalFirst` / `local.connect` / `local.restore()` / `localFirstPlugin`). `docs/cache.md` now
says the client has no `restore` method and that `restore()` belongs to the local store.

Renamed-name checklist for the rest of the repository (outside this scope): `packages/local/src/**`,
`packages/local/test/**`, `apps/pokedex/src/main.ts`, `apps/pokedex/test/helpers/app.ts`,
`research/*.md`. The four `packages/local/dist/*.d.ts` files are stale and gitignored.

Other in-flight changes seen and deliberately not documented here (outside the five items):
`usePageQuery({ document })` and `FlammeGeneratedPageDocuments` in `@flamme/router`, and
`ExtractOptions.onPhase` / incremental codegen in `@flamme/core`.

## 6. Verification

- `pnpm docs:site` → `ALL CHECKS PASSED`, exit 0 (743 passing assertions at the last count). The run
  includes `node docs/site/api-rows.mjs --check && vitepress build docs && node docs/site/checks.mjs`.
  `docs/api-reference.md` was regenerated three times during the run because other agents kept
  landing exports (`ExtractOptions.onPhase`, `emitTree` options, the `@flamme/vue` local-mode
  exports, `usePageQuery`'s `document` option); a generated reference out of sync with its source
  fails the build by design.
- Static server: the previous `node docs/site/serve.mjs docs/site/dist 4178` was stopped and
  restarted after the final rebuild (background job). Every page returns 200 (`/`, `/fragments`,
  `/getting-started`, `/parity`, `/tutorial-pokedex`, `/concepts`, `/architecture`, `/limitations`,
  `/local-first`, `/routing`, `/directives`, `/cache`, `/persisted-queries`) and the page's own JS
  chunk (`/assets/chunks/metadata.c3bb71a6.js`) returns 200.
- Playwright (session `v9`), on the rebuilt site: the syntax switch reports `aria-pressed` on the
  clicked tab, sets `html[data-flamme-style]`, writes `flamme-doc-style` and leaves exactly one
  panel per group unhidden (clicked `ts` then `gql`); the theme toggle switches
  `html.dark`/`localStorage['vitepress-theme-appearance']` and keeps the reading style; the sidebar
  reports `.VPSidebarItem.is-active` as "Fragments", "Pokedex tutorial" and "Comparison with other
  clients" on those pages.
- Screenshots: `/tmp/flamme-docs-v9-composition.png`, `-composition-dark.png`, `-figure.png`,
  `-banner.png`, `-parity.png`, `-tutorial.png`, `-tutorial-intro.png`, `-light.png`.

## 7. Caveats

- The banner, the `restore()` rename and the `createFlamme({ local })` mode all landed mid-run; the
  docs were rewritten against the final source, and a further rename by the `packages/local` agent
  after this point would make `docs/local-first.md` and the tutorial stale again.
- `@flamme/local` is not in `docs/site/api-rows.mjs`'s `PACKAGES` list, so it has no generated API
  table; its surface is documented on `docs/local-first.md` only. Adding it is a one-line change to
  that list plus a section label, deliberately left out of this scope.
- The persisted-query manifest is the one `.flamme/` example that cannot carry the banner. The check
  encodes that as an explicit exception rather than skipping the block.
