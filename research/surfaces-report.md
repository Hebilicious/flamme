# Page-query surfaces: implementation report

Slice: `slice/contracts`. Scope: `packages/core`, `packages/vite`, `packages/router`,
`packages/cli`, `apps/pokedex`, `spec/spec.md`. `docs/**` untouched; `packages/runtime`
and `packages/vue` untouched; `packages/effect` and `packages/local` untouched.

## 1. The surface table as implemented

| surface | how it is declared | status | extracted as |
| --- | --- | --- | --- |
| declarative page query | `+page.gql` (or `routing.documentFile`) next to the page, or in the directory named after it (`search/[term].vue` → `search/[term]/+page.gql`, `[[id]].vue` → `[[id]]/+page.gql`) | KEEP | `RawDocument.surface === 'file'` |
| programmatic page query | `+page.ts` exporting `Page`, a `graphql()` tag in the module or an identifier imported from a shared module | KEEP (new) | `surface === 'tag'` (a module document); the route loader is labelled `page-module` |
| layout queries | `+layout.gql`, and the same `Page` export from `+layout.ts` | KEEP, symmetric | as above |
| inline fragment in a component | `graphql()` in `<script setup>`/`<script>` declaring a **fragment** | KEEP, the only inline surface | `surface === 'script'` |
| inline mutation / subscription in a component | `graphql()` declaring a mutation or subscription | KEEP (unchanged) | `surface === 'script'` |
| inline **query** in a component | `graphql()` declaring a query in a `.vue` | REMOVED → FLM1027, no document, no artifact | — |
| `<gql>` SFC custom block | the SFC block | REMOVED completely; parsed by `@vue/compiler-sfc` into `descriptor.customBlocks` and ignored | — |
| `GraphQL<\`…\`>` type signature | — | still FLM1022 (message no longer names `<gql>`) | — |

`DocumentSurface` is now `'file' | 'tag' | 'script'`. `routing.document` was removed with
the surface choice it configured (see §9, decisions).

## 2. Removals, file by file

### core

| file | what went |
| --- | --- |
| `src/sfc.ts` | `SfcCustomBlock`, `deriveBlockName()`, `SfcAnalysis.customBlocks`, the custom-block loop in `analyzeVueSfc`, the `@vue/compiler-sfc` custom-block dependency (no longer imports `graphql`) |
| `src/extract.ts` | the `<gql>` extraction loop, `rawGqlBlockOffsets()`, `describeBlockFailure()`, `RawDocument.blockIndex`, the `<gql src>` target read in `prepareFile`, the `customBlocks` block-name plumbing; block-source helpers renamed to `<script src>` helpers |
| `src/validate.ts` | the FLM1018 emitter and its `validateImports()` helper |
| `src/index.ts` | exports: `deriveBlockName`, `SfcCustomBlock`, `AssertBlocksServed`-era names; new: `page-module` surface (`resolvePageModule`, `pageModuleRole`, `PAGE_MODULE_FILE`, `LAYOUT_MODULE_FILE`, `PAGE_EXPORT_NAME`, the document-file defaults, `routingDocumentName`, `routingPagesPrefix`), `ScanBinding`, `ScanExport` |
| `src/inspect.ts` | comment that named the block surface |
| `src/config.ts` | `routing.document: 'gql-block' \| 'tag'` (see §9); the routing convention's `include` now also adds `pagesDir/**/+page.ts` and `pagesDir/**/+layout.ts` |

### vite

| file | what went |
| --- | --- |
| `src/virtual.ts` | `BLOCK_VIRTUAL_PREFIX`, `blockRequestId`, `srcBlockRequestId`, `blockVirtualId`, `parseBlockVirtualId`, `parseBlockRequest`, `BlockRequest`, `BlockVirtualId`, `hasLangMarker`, the `&global`/`&src` suffixes. Left: manifest and `$flamme/auto-routes` ids, `splitId`, `vizeCompiledFile` |
| `src/rewrite.ts` | `blockRequestFor`, `BlockImport`, `RewriteBlock`, `RewriteResult.blocks`, `RewriteDocument.blockIndex`, the block-import appending and the block blanking |
| `src/actions.ts` | `registerBlocks`, `ensureBlocks`, `alreadyImports`, `serveBlock`, `serveSrcBlock`, `assertBlocksServed`, `runBuildEnd` (the fail-loudly seam assertion that existed only for blocks), the `?vue&type=gql` handling in `resolveId`/`load`, the block loop in `secondaryTransform`, `runBuildEnd` wiring. `assertNoSurvivingDocuments` and `VizeSeamError` stay (they guard a `graphql()` tag that survived the rewrite, which is not block-specific) |
| `src/codegen.ts` | `collectGqlBlocks`, `BlockRegistry`, `CodegenRun.blocks`/`gqlBlockFiles`, `CodegenOptions.analyze` |
| `src/state.ts` | `BlockNames`, `PluginState.blocks`/`gqlBlockFiles`/`handled` |
| `src/plugin.ts` | the `buildEnd` hook |
| `src/analyzer.ts` | `VizeCustomBlock`, `VizeNativeApi`, `asVizeNativeApi`, `normalizeBlock`, `normalizeAttrs`; `loadVizeNative()` is now a boolean probe; `createVizeAnalyzer()` takes no argument and returns script blocks only |
| `src/index.ts` | all of the above from the public surface |

### router

| file | what went |
| --- | --- |
| `src/routes-plan.ts` | `DocumentChoice`, the `document` option, `documentOption()`, `pickSurface()`; the `<gql>` block preference in `candidatesOf`. New: `page-module` candidates, module documents attributed to the module file, the FLM3004 warning kept for the (now defensive) two-query case |
| `src/codegen.ts` | the `DocumentChoice` re-export |
| `src/auto.ts` | the FLM4010 message no longer names `graphql()` tags or `<gql>` blocks |

### tests deleted

| file | deleted |
| --- | --- |
| `packages/vite/test/src-blocks.test.ts` | **whole file** (6 tests: serves the block from the target artifact; follows a `src` target outside `include`; fails with the codegen diagnostic when the target is missing; reports a target with no artifact; refuses a `src` target outside the project; points the transform import at the target document) |
| `packages/vite/test/virtual.test.ts` | the `block module ids` describe (10 tests) |
| `packages/vite/test/rewrite.test.ts` | the `<gql> blocks` describe (4 tests) and the no-artifact block test |
| `packages/vite/test/vize.test.ts` | `loadVizeNative` block normalization (3 tests), `createVizeAnalyzer` block shape, `assertBlocksServed` (2), the fail-loudly seam guard (5: unserved block, secondary served path, no-artifact block, global-index serving, `registerBlocks`) |
| `packages/vite/test/internals.test.ts` | `collectGqlBlocks` (2), the Vize-API normalization cases |
| `packages/vite/test/edges.test.ts` | the `buildEnd` guard cases (2) and three block-serving `runLoad` tests |
| `packages/vite/test/plugin.test.ts` | the two block virtual-module tests |
| `packages/vite/test/e2e-build.test.ts` | the vacuous `expect(bundle).not.toContain('<gql>')` |
| `packages/vite/test/types.test-d.ts` | the `PluginState['handled']` assertion |
| `packages/core/test/branches.test.ts` | `deriveBlockName` test, the custom-block index test, the `<gql src>`/`blockIndex` extraction test |
| `packages/core/test/extract.test.ts` | the `<gql>` absolute-position test, the block-surface test, the `gql-block` row of the PoC summary |
| `packages/core/test/extract-branches.test.ts` | the `<gql src>` parts of the escape/missing-target test |
| `packages/core/test/hardening.test.ts` | the two `<gql>`-name tests, the empty-block test, the `<gql src>` tests |
| `packages/core/test/validate.test.ts` | the two-definitions block test, the FLM1018 test |
| `packages/core/test/public-api.test.ts` | `deriveBlockName` from the exported surface |
| `packages/router/test/routes-plan.test.ts` | the `routing.document` choice test |
| `apps/pokedex/src/pages/[[id]].vue` | the `<gql>` block (moved to `[[id]]/+page.gql`) |

## 3. New diagnostics

| code | severity | fires when | message |
| --- | --- | --- | --- |
| FLM1027 | error | a `graphql()` tag in a `.vue` declares an **operation of kind query**; the document is dropped, so no artifact exists | `src/components/Panel.vue:4:18 "src/components/Panel.vue" declares the query "Panel" (operation "Panel") in a component; move it to a colocated "+page.gql" document or a "+page.ts" Page export.` |
| FLM1028 | error | `+page.ts`/`+layout.ts` in `routing.pagesDir` with no `Page` export | `src/pages/+page.ts:1:1 "src/pages/+page.ts" has no "Page" export; export the page's query as \`export const Page = graphql\`…\`\`, import it from a shared module, or delete the file.` |
| FLM1029 | error | a `Page` export that does not resolve to a document (a non-document value, an import that declares no document, or an ambiguous import) | `src/pages/+page.ts:1:1 "src/pages/+page.ts" exports "Page" but it does not resolve to a document: "…" declares no document.` |
| FLM1030 | error | a directory declares both `+page.gql` and `+page.ts` (or `+layout.gql` and `+layout.ts`) | `src/pages/+page.ts:1:1 this directory declares both "+page.gql" and "+page.ts"; "+page.gql" is the page's loader. Delete one of them.` |

**Retired: FLM1018** (`<gql>` block name never imported from `$flamme`). Its code is not
reused and no other diagnostic was renumbered. FLM1022's message was reworded because it
named the removed `<gql>` block. FLM1011 keeps its code and its other cases (non-static
tag, zero/multiple definitions, unreadable `<script src>`); its `<gql>`-specific cases are
gone.

## 4. `+page.ts` / `+layout.ts` resolution rules

Resolution lives in **`packages/core/src/page-module.ts`** (`resolvePageModule`), a pure
function over the module's source and the extracted documents. The compiler calls it in
`extractProject` (for the error diagnostics) and the route generator calls it in
`planRoutes` (for the loader), so the two cannot disagree.

1. Scope: only a file named `+page.ts`/`+layout.ts` **inside `routing.pagesDir`** is a page
   module (`routingPagesPrefix`). A `+page.ts` elsewhere is an ordinary module.
2. The module must export a binding named `Page` (`export const Page = …`,
   `export { Page }`, `export { X as Page }`, or a re-export). Otherwise FLM1028.
3. `Page` resolves through local aliases (`const Doc = graphql\`…\`` then
   `export const Page = Doc`) to a document declared in the module, or to an import.
   Anything else is FLM1029.
4. An import is followed **over the extracted document set** (no second filesystem
   resolve): the specifier is resolved against the module's directory, with extension
   candidates (`.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.gql`,
   `.graphql`), so `'../documents/species.js'` finds `species.ts`. A target that declares
   one document resolves to it; a target with several resolves by the imported name (the
   generated `<Name>Document` spelling included); otherwise FLM1029.
5. A directory that declares both `+page.gql` and `+page.ts` is FLM1030 and the
   **document file is the loader** (the plan stays deterministic while the build fails).
   The same rule applies to `+layout.gql`/`+layout.ts`.
6. The route's loader records `surface: 'page-module'` and `source` = the module file, so
   FLM3002/FLM3003 point at the file that declares the loader. Two pages that import one
   document produce two loaders over one artifact.

## 5. App migration (`apps/pokedex`)

`query Info` moved from the `<gql>` block in `src/pages/[[id]].vue` to the colocated
**`src/pages/[[id]]/+page.gql`** (the canonical declarative surface; chosen over
`+page.ts` because the app has a single page and the `+page.ts` sharing case is covered by
the router/vite tests). `[[id]].vue` keeps its `ToggleFavorite` mutation tag and its
fragment components are untouched. Comments in `[[id]].vue`, `FavoritesContainer.vue` and
`flamme.config.ts` no longer name the block surface.

This needed one fix in the planner: the "document in the directory named after the page"
lookup built `/[[id]]` (with a leading slash) for a **root-level** page, so it never
matched. `named` is now `insideDir === '' ? base : \`${insideDir}/${base}\``, which makes
`[[id]].vue` read `[[id]]/+page.gql` (the documented intent, and what the app's layout
uses). Covered by `packages/router/test/page-module.test.ts` and the app itself.

`apps/pokedex/.flamme/**` was regenerated (`moon run pokedex:codegen`): `routes.ts` now
carries the `Info` loader for the `[[id]]` page from `src/pages/[[id]]/+page.gql`.

## 6. Golden diff

Regenerated from the emitter with `UPDATE_GOLDENS=1`, never by hand:

```
$ UPDATE_GOLDENS=1 pnpm exec vitest run --project core golden
 ✓ packages/core/test/golden.test.ts (8 tests)
 M packages/core/test/golden/tree/index.ts.golden
```

Exactly one golden file changed, one line: the `DocumentMap` key for `FavoritePreview` lost
its leading `\n`, because the fragment moved from a `<gql>` block body (whose content began
with a newline after the tag) to a `graphql()` tag in the fixture component. No artifact
name, path, type or hash changed, so `manifest.json.golden`, the artifact goldens, the
props golden and the CLI inspection goldens are byte-identical.

## 7. RED → GREEN evidence

Every new rule was written as a failing test first, then implemented; the RED below is the
test run with the rule disabled (or, for the block removal, against `HEAD` in a temporary
git worktree).

| rule | RED | GREEN |
| --- | --- | --- |
| `<gql>` block is not a surface | `packages/core/test/gql-block-removed.test.ts` in a `HEAD` worktree: `expected [ { name: 'Panel', …(12) } ] to deeply equal []` (2 failed) | same file in the working tree: `Tests 2 passed` |
| FLM1027 inline query | guard disabled: `expected [ 'Panel' ] to deeply equal []` (1 failed) | `page-module.test.ts`: `Tests 15 passed` |
| FLM1028/FLM1029 page module | `resolvePageModule` short-circuited: 3 failed (`expected undefined to be defined`) | `Tests 15 passed` |
| FLM1030 both surfaces | sibling check disabled: 2 failed (`expected undefined to be defined`) | `Tests 15 passed` |
| router `page-module` loaders | module candidates disabled: 5 failed (`expected [] to deeply equal [ 'Home' ]`, …) | `packages/router/test/page-module.test.ts`: `Tests 7 passed` |
| inline fragment end to end | (new assertions on the existing build fixture) | `packages/vite/test/e2e-build.test.ts`: `Tests 2 passed`; the pokedex suite |

Final package counts: core 316, router 147, vite 137, cli 119, pokedex 155 (the 148 the app suite had
after the migration, all passing, plus 7 `test/local-first.test.ts` tests another agent added in the same
window).

## 8. Gate results

```
$ moon run core:lint core:typecheck core:test core:build vite:lint vite:typecheck vite:test vite:build \
    router:lint router:typecheck router:test router:build cli:lint cli:typecheck cli:test cli:build \
    pokedex:lint pokedex:typecheck pokedex:test pokedex:build pokedex:build-vize --concurrency 1 --force
Tasks: 26 completed
GATE1 EXIT=0
          cli:test |  Test Files  17 passed (17)
          cli:test |       Tests  119 passed (119)
       router:test |  Test Files  15 passed (15)
       router:test |       Tests  147 passed (147)
         vite:test |  Test Files  13 passed (13)
         vite:test |       Tests  137 passed (137)
         core:test |  Test Files  33 passed (33)
         core:test |       Tests  316 passed (316)
      pokedex:test |  Test Files  15 passed (15)
      pokedex:test |       Tests  155 passed (155)
```

Every lint task reported `Found 0 warnings and 0 errors` (core, vite, router, cli, pokedex).

```
$ moon run :lint :typecheck :test :build --concurrency 1 --force
Tasks: 38 completed
GATE2 EXIT=0
      effect:test |  Test Files  8 passed (8)   Tests  73 passed (73)
         vue:test |  Test Files  19 passed (19) Tests  102 passed (102)
     runtime:test |  Test Files  40 passed (40) Tests  491 passed (491)
         cli:test |  Test Files  17 passed (17) Tests  119 passed (119)
       router:test |  Test Files  15 passed (15) Tests  147 passed (147)
       local:test |  Test Files  9 passed (9)   Tests  91 passed (91)
        vite:test |  Test Files  13 passed (13) Tests  137 passed (137)
        core:test |  Test Files  33 passed (33) Tests  316 passed (316)
     pokedex:test |  Test Files  15 passed (15) Tests  155 passed (155)
```

Both gates are green as of the final run. Two earlier runs of the same commands were red for reasons
outside this slice, and the attribution is worth recording because the repo has three agents in it:

1. `pokedex:test` failed 7 assertions in `test/route-query.test.ts` with one extra `Favorites` request
   per navigation. Cause: the runtime change bundled into `4c3b89a`
   (`packages/runtime/src/cache/read.ts`: a cold `@list` read is now `MISSING` instead of a false cache
   hit). Evidence: in a `HEAD` worktree, reverting **only** `packages/runtime/src/cache/read.ts` to
   `a01c014` made the file pass 12/12, while reverting only `cache/lists.ts` made it worse (10 failed).
   The app's `route-query.test.ts` helper has since been reworked by the agent that owns the runtime
   change, and the suite is green again.
2. `pokedex:test` was then SIGTERMed (exit 143) mid-run while a sibling agent was running the same
   suite in the same directory; the re-run is the green one above.
3. `pokedex:test` also once failed on `behaviour 5` (the optimistic favourite toggle) while
   `apps/pokedex/src/client.ts`, `src/main.ts` and `src/pages/[[id]].vue` carried another agent's
   uncommitted local-first wiring (`useLocalFirst().mutate` replaced `useMutation` in that page).

`grep -c 'graphql(' apps/pokedex/dist-vize/assets/index-*.js` is **1**, from the emitted guard's message
text (see §11.2); the plain build is 0 after the FLM4010 message was reworded.

## 9. Decisions taken (not specified by the brief)

1. **Both surfaces in one directory → FLM1030 error, the document file wins.** The
   alternative (silently preferring one) hides a stale page module; refusing outright
   removes the ability to migrate file by file.
2. **`routing.document` was removed**, along with `DocumentChoice` and `pickSurface`. With
   one query per page and the conflict above answered by the emitters, the option had no
   remaining effect; leaving it in place would have been a silently ignored config key. A
   config that still sets it now ignores the key (it is no longer validated).
3. **FLM1010 gains an exemption for the convention's own document files.** Two pages each
   with a `+page.gql` are the canonical spelling of a multi-page app, and nothing imports
   those files by path, so the basename-ambiguity rule that protects `import X from
   './Info.gql'` must not reject them. Two `Info.gql` files in different directories still
   report FLM1010.
4. **`routingDocumentName`/`routingPagesPrefix` are mirrored in core** (as
   `withRoutingDocuments` already was), so the compiler keeps its no-dependency-on-router
   direction.
5. **The `<gql>` block is silently ignored**, including an empty one: the surface is not
   "warned about", it does not exist. Tests pin the silence.
6. **`Page` must be exported by name**; a bare `export default graphql\`…\`` is not a page
   module (`+page.ts` has no default-export convention in this library yet).

## 10. Spec edits (exactly what changed in `spec/spec.md`)

| section | edit |
| --- | --- |
| §1.3 architecture diagram | the surfaces line is now `graphql(``) · .gql · +page.ts` |
| §2.1 package table | `@flamme/vite`'s virtual ids are `\0flamme:manifest` / `\0flamme:auto-routes` |
| §3 `RawDocument` | `surface` is `'file' \| 'tag' \| 'script'` with the query/fragment rule spelled out |
| §4.2 discovery | the `<gql>` custom-block row is replaced by the `+page.ts`/`+layout.ts` `Page` row plus one sentence that a custom block is ignored |
| §4.3 analyzer contract | `SfcCustomBlock`, its `name` derivation and `SfcAnalysis.customBlocks` deleted; the paragraph that described the two analyzers' block shape rewritten |
| §4.3 rules | "Additional block rules" → "Additional rules" (`<gql src>` removed, a `<script setup src>` note added); new bullets: a component declares fragments not queries (FLM1027), and the four `Page`-export resolution rules |
| §4.3 step 5 | item 5 (per-block artifact imports and FLM1018) deleted; the watch-file item renumbered |
| §4.3 step 3 | the supported-surface sentence lists `.gql`, `graphql()`, `+page.ts`, colocated fragments |
| §4.5 diagnostics table | the FLM1018 row deleted, rows for FLM1027–FLM1030 added, plus a paragraph that FLM1018 is retired and nothing renumbered |
| §9.3 typing table | the `<gql>` block row replaced by the `+page.ts` `Page` row |
| §10.1 responsibility table | the transform row no longer mentions block imports or `?vue&type=gql` |
| §10.2 hook table | `resolveId`/`load` rows rewritten; `buildEnd` row says "not implemented" |
| §10.3 Vize composition | the Musea primary / `.vue.ts?vue&vize` secondary block protocol (steps 1–8) replaced by the two rewrite paths plus the surviving fail-loudly and watch rules |
| §10.4 fallback table | the custom-block and block-module rows removed; a row for the Vize module-id feature detection added |
| §12.1 taxonomy | the compile-time code range is `FLM1001–FLM1030` |
| §13.8 | the docs-limitations list no longer includes `<gql>` typed access |
| §14.2 row 31 | rewritten as "the surface was removed", with the reason custom blocks could never be typed |
| §14.3 | the "`<gql>` blocks and typed access" limitation row deleted |

## 11. Not removed / unresolved

1. **`ExtractResult.importedNames` and `ScanResult.importedNames` survive.** They existed
   only for FLM1018, but they are public data (every name imported from `$flamme`) read by
   13 test files and by `generate()`; removing the plumbing would have been a wider public
   API change than the diagnostic retirement needed. `ValidateOptions.importedNames` is now
   unused by `validateProject` and documented as a plugin-facing value.
2. **`grep -c 'graphql(' apps/pokedex/dist-vize/assets/*.js` is 1, not 0.** The single
   occurrence is the text of the emitted `graphql()` guard
   (`throw new Error(\`graphql() must be compiled away: …\`)`, `packages/core/src/emit.ts`,
   unchanged by this slice). It survives in the Vize build because Vize's compiled module
   exposes every `<script setup>` binding on the component object (`graphql: Jm`, five
   components) and the guard is a referenced binding, so tree-shaking keeps it. It is never
   **called**: the minified identifier appears exactly once, in its own declaration, and
   the same five components import `graphql` at `HEAD`, so the byte was in the baseline
   bundle too. The plain build has **0** occurrences since this slice rewrote the FLM4010
   message to stop naming the removed surfaces. Getting the Vize count to 0 needs either
   core's emitted guard text to change (cosmetic) or a bundler-level prune of Vize's
   compiled binding set; both are outside this slice. A call-site check (`grep -o
   'graphql(' …` plus "the guard identifier is referenced nowhere but its declaration") is
   the gate that actually catches an uncompiled tag.
3. **`packages/vite/src/analyzer.ts` still offers two analyzers.** After the block removal
   both produce script blocks and the Vize backend only differs in how it recovers offsets,
   so the `sfc` option and the analyzer seam are now nearly redundant. Removing the seam
   would touch the plugin options and the Vize research contract, which the brief did not
   ask for; it is left intact and reported here.
4. **No changes under `packages/runtime/**` or `packages/vue/**`** were needed.
