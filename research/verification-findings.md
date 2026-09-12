# Adversarial verification findings

Verifier session: 2026-09-12 (UTC), DSH subagent. Method: every claim re-checked against the real source,
published tarballs, npm/GitHub APIs, or a re-run experiment; a report's own citation was never accepted as proof.

**Environment caveat (important for reproducibility):** the `research/` directory was still being populated
while this verification ran. At session start only 8 of the 10 reports existed; `fragments-first-class.md` and
`scaffold-report.md` appeared at 13:09/13:12, and `vue-graphql-prior-art.md` was replaced by a 3x larger version
at 13:17. Report hashes below are the versions actually audited.

| Report | sha256 of audited file | bytes |
| --- | --- | --- |
| houdini-architecture.md | `08018c6bc3434f31b332d55a19351e20870d9c61984650723a9938a0e8953b7c` | 53421 |
| pokedex-example-spec.md | `696cb2353ab8038a5751531fec885d2cf3b1768369c3eafeaf449a84ecf17bdd` | 33317 |
| vize.md | `deb1e850770dfbf8f26224187d4bceb8f5f2b4cc5b8933238e9d9835c0812e5e` | 55314 |
| router-loaders-and-rstore.md | `ffa192a9c9b9b9f65da63c576041c370f818a400c24a95bbd5f134a85f0cf0f8` | 36322 |
| fragments-first-class.md | `04cd788fc20aa61a3b7fbca14b33edb4c43854e39b86c46c4eacc4a034c227a5` | 53197 |
| xstate-effect.md | `2b589709f3cc1816477c05c9c03caeb3116e968583721e34a1255dd865223e20` | 59475 |
| vue-reactivity-ssr.md | `fa04d2e42bb6f41863d1b572c8170b219aa798cf729eda41258c7839987e4982` | 53600 |
| extraction-and-vite.md | `7d10ec3ef99775f74f2e10eb0982c2389c1563954a07613263383d53859ae9c5` | 75648 |
| vue-graphql-prior-art.md | `0d3392b5518b4e79632fa467a4c4d96e32007e223122fe66a8c5450d68648679` | 99880 |

Severity key: `[BLOCKER]` changes an architectural decision, `[MAJOR]` stated fact wrong but design survives,
`[MINOR]` imprecise, `[NIT]`.

---

## 1. `houdini-architecture.md` (B.4, B.5, C + the rest)

Clone audited: `/tmp/hv-research/houdini` @ `00402734889890d2b022f40fdf2b8c9f2325c8e4`, versions
`houdini` 2.0.10 / `houdini-core` 2.0.8 / `houdini-react` 2.3.0 / `houdini-svelte` 3.0.5 (all four re-checked
from `packages/*/package.json`), 99 `.go` files / 57041 lines (`find | wc -l`, `xargs cat | wc -l`).

| severity | claim | evidence checked | verdict | correction |
| --- | --- | --- | --- | --- |
| [MAJOR] | "for fragments named `*$PaginationQuery` the refetch path drops its first element" (report:260) | `plugins/graphql/conventions.go:87` `const PaginationQuerySuffix = "_Pagination_Query"`; used at `packages/houdini-core/plugin/documents/artifacts/selection.go:374` `strings.HasSuffix(name, graphql.PaginationQuerySuffix)`. Repo-wide grep for `$PaginationQuery`: 0 hits. | WRONG | The suffix is `_Pagination_Query` (`FragmentPaginationQueryName` = name + suffix). Implementers copying `$PaginationQuery` would never match a pagination-query artifact. The sibling report `fragments-first-class.md:692` states it correctly; the two reports contradict each other. |
| [MINOR] | "the value is repeated in the trailing `"HoudiniHash=…"` statement, which is a HMR marker" (report:130-131) | `HoudiniHash` appears exactly once outside tests in the whole repo: `packages/houdini-core/plugin/documents/artifacts/selection.go:499` (the emitter). No JS/TS/Go consumer; `packages/houdini/src/vite/hmr.ts` never reads it. In the deleted legacy TS generator it drove `stats.changed`, not HMR: `git show 66437267^:packages/houdini/legacy/codegen/generators/artifacts/index.ts` → `existingArtifact.match(/"HoudiniHash=(\w+)"/)` then `stats.changed.push(...)`. Current write-skip is a byte comparison (`selection.go:53-57`). | WRONG (purpose) | It is a change-detection marker for build stats in the legacy pipeline and dead weight in the Go pipeline; `raw`/`hash` are unaffected. Do not describe it as an HMR mechanism. |
| [MINOR] | "`raw` … sorted by document name and joined with blank lines, **so fragments come first alphabetically**" (report:129-130) | `selection.go:568-571` `ORDER BY documents.name` + `\n\n`; golden `selection_lists_test.go:1133-1178` emits `fragment AnimalList`, `fragment AnimalProps`, `query AnimalQuery`, `fragment MonkeyList` in strict name order. The conditional golden at `selection_conditional_test.go:50-95` emits `query TestQuery` **before** `fragment UserDetails`. | CONFIRMED (sort) / WRONG (parenthetical) | Sort key is the document name only. Fragments-first is false; it is name-order, which is what makes the hash stable. |
| [MINOR] | Golden artifact quoted "verbatim from the byte-exact golden" (report:136) | `selection_conditional_test.go:50-116`: the report's copy collapses blank lines and joins multi-line JSON objects onto one line (`"directives": [{ "name": "include", … }]`, `"id": { "type": "ID", … }`). Field values, order, hash and typedefs match. | OVERSTATED | Formatting was normalised; content is exact. Fine for understanding, not for byte-level golden tests. |
| [MINOR] | "shallow clone, 50 commits" (report:5) | `git log --oneline \| wc -l` → 657; `.git/shallow` exists; oldest fetched `a88e418a`. | STALE | 657 fetched commits, still shallow. The conclusion (no `src/codegen/**`, compiler is Go) is independently confirmed. |
| [MINOR] | "`packages/houdini/src/runtime/**` (10.3k LOC)" (report:24); "cache/** 3.6k LOC" (report:683); "React's glue is ~1.5k LOC of hooks" (report:524) | `find packages/houdini/src/runtime -name '*.ts' ! -name '*.test.ts' \| xargs wc -l` → **8738** (28 363 incl. tests). `cache/**` non-test → **5483** (4322 in top-level `cache/*.ts`). `houdini-react/runtime/hooks` non-test → **1906**. | UNSUPPORTED (numbers) | Correct figures: runtime ~8.7k non-test LOC; cache ~4.3–5.5k; React hooks ~1.9k. The "cache/** has zero Svelte/React imports" claim is true. |
| — | Artifact key set, `raw` composition, hash rule | Emitter `selection.go:479-523` (name, kind, hash, [refetch], raw, rootType, stripVariables, selection, [operations], pluginData, then optional hasComponents/enableLoadingState/plural/endpoint/session/input/policy/partial/optimistic); `getDocumentData` `selection.go:552-587` (`walkReferencedDocs` → `WHERE name in (…) ORDER BY name`, `strings.TrimSpace`, `sha256.Sum256`); `runtime/types.ts:134-165` `BaseCompiledDocument`; `runtime/types.ts:377` `fragmentKey = ' $fragments'`. | CONFIRMED | One nuance: `"policy"`/`"partial"` are emitted **only for `HoudiniQuery`** (`selection.go:316-325`) and the `fragments` entry's `"loading": true` only under `@loading` (`selection.go:723-731`), not unconditionally as B.5's snippet suggests. |
| — | ` $fragments` is the entire parent→fragment channel | `runtime/cache/index.ts:1199-1215` builds `{[fragmentKey]: {loading, values: {Name: {parent, variables}}}}`; `cache/index.ts:1842-1850` + `houdini-react/runtime/hooks/useFragment.ts:251-269` `fragmentReference()` read **only** `reference[fragmentKey].values[artifact.name]` (+ `loading`); svelte store reads the same then sends `stuff: {parentID: parent}` (`houdini-svelte/runtime/stores/fragment.ts:128-142`); fragment client plugin has no network path. | CONFIRMED | Also note the per-object `loading` flag lives at `$fragments` level, not per entry. |
| — | Masking is compile-time + runtime `visible` | `selection.go:463-466` builds `$unmasked` from a second `FlattenSelection(..., false, ...)`; `typescript/documents.go:45-55` `spreadDisablesMasking`; `cache/index.ts:1252` `if (!visible && !ignoreMasking && !fullCheck) continue` and `:1279` `const fieldTarget = visible \|\| ignoreMasking ? target : {}`. | CONFIRMED | — |
| — | Fragment registration / `@plural` / `@loading` / fragment-argument cloning | `houdini-core/runtime/public/types.ts:12-18` (`fragments: [any,any,any][]`); `typescript/documents.go:414-416` `ReadonlyArray<…>` + `selection.go:145-156` `"plural": true`; `selection.go:425-427` `enableLoadingState`, `:729` spread loading, `typescript/documents.go:1424-1435` fragment refs become `LoadingType`; `fragmentArguments/transform.go:388` `murmurHash` + `hash.go:11-73` (uint32 → base62) + `transform.go:436-437,485-486` `field_name = clone`, `fragment_ref = original`. | CONFIRMED | Nit: the hash input is `fragmentHashArgs` (arg → literal raw / **caller's variable name**), not "resolved args" (report:341); variable args hash by name, per the comment at `transform.go:340-342`. |
| — | Pipeline hooks / process model / Vite alias / artifact paths | `packages/houdini/src/lib/codegen.ts:866-879` `PIPELINE_HOOKS` (exact 12-name list matches); `plugins/conventions.go:43-48` `ArtifactTypePath` returns the same `<name>.ts`; `artifacts/artifacts.go:128-147` `$houdini` rewrite; `artifacts/selection.go:53-57` byte-compare write skip. | CONFIRMED | — |

**Verdict: reliable.** No `[BLOCKER]`; one identifier-level `[MAJOR]`. The load-bearing claims (artifact format,
keys, hash, `raw` composition, ` $fragments` coupling, masking compile-time+runtime) all hold against the Go
source. The `$PaginationQuery` slip and the "HoudiniHash is HMR" attribution are the two things an implementer
would copy wrongly.

---

## 2. `pokedex-example-spec.md`

Checked against a **fresh clone** of `https://github.com/HoudiniGraphql/intro` plus worktrees for
`react b8fea6d`, `react-final ae3d20c`, `svelte b126dba`, `svelte-final 146d8ea`, and `pokedex-schema.graphql`.

| severity | claim | evidence checked | verdict | correction |
| --- | --- | --- | --- | --- |
| [MAJOR] | `types.SpeciesMove.keys: ["name"]` is "required for correct move paging" (report:413-416, 689) | Config exists at `intro-react-final/houdini.config.js:7-11`, but `intro-react-final/src/server/+schema.ts:42-46` declares `type SpeciesMove { learned_at: Int! method: String! move: Move! }` — no `name`; no document selects a `SpeciesMove.name`. Key lookup in `houdini-core/runtime/config.ts:43-46` reads the response → always `undefined`, identical to the default `id` key; `houdini/src/runtime/cache/index.ts:1525-1530` `isEmbedded()` treats it the same either way. | OVERSTATED / UNSUPPORTED | Record the config as present in the react branches and a **no-op** here; do not make it a Vue-port requirement. The "Svelte shows stale-move artifacts" inference has no supporting mechanism (the Svelte page uses `{#key …startCursor}`, `intro-svelte-final/src/routes/[[id]]/+page.svelte:92-94`). |
| [MAJOR] | The `svelte` starter "differs only in" document location and `client.js` (report:59-62) | `git diff --stat origin/svelte origin/svelte-final` → 23 files, +1402/−933: `components/Shimmer.svelte` added, 9 components rewritten, `[[id]]/+page.svelte` 161 lines changed (`new InfoStore()`/`$effect` → `load_Info`/`loadNextPage`), `+page.js`, `package.json`, `pnpm-lock.yaml`. | WRONG | The starter differs substantially in loading/pagination logic and components. |
| [MINOR] | Cites `docs/react/.../03-mutations.mdx:171` for the `@list` convention (report:300) | Line 171 is `}`; the text is at `:178`. | WRONG (citation) | Use `:178`. |
| [MINOR] | Pokedex grep coverage (report:13-15) | Misses `docs/svelte/03-loading-data/03-loading-states.mdx:20-36`; some cited globs have zero matches. | MINOR | Add the loading-states doc. |
| — | Every quoted GraphQL document, operation/fragment name, directive usage, fragment graph, schema type/field names, versions (houdini 2.0.1 etc.), counts (151 species / 165 moves), file sizes, endpoint status, SDL | Fresh-clone comparison, verbatim modulo whitespace; **zero documents not found**; SDL 163 lines with none of the forbidden names. | CONFIRMED | — |

**Verdict: mostly reliable, one unsupported design requirement.** The document/schema transcription is exact;
the two `[MAJOR]` items are inferences layered on top of it. Drop the `SpeciesMove.keys` requirement from any
Vue spec derived from this report.

---

## 3. `vize.md` (E.2, F.1 and the probe)

`@vizejs/vite-plugin` **0.419.0**, `@vizejs/native` **0.419.0**, `@vitejs/plugin-vue` 6.0.1, vite 7.3.6,
vue 3.5.42. Probe re-run in a copy at `/tmp/hv-verify/probe` (vize precompile cache cleared, otherwise the
cached absolute paths from the original location break resolution).

| severity | claim | evidence checked | verdict | correction |
| --- | --- | --- | --- | --- |
| — | `@vizejs/vite-plugin` never emits custom-block imports; `@vitejs/plugin-vue` does (E.2, F.1) | `npx vite build --config vite.vize-only.config.ts` → output contains **0** occurrences of `GetThing`; the trace plugin's `resolveId`/`load` saw **no** `type=gql` request. `npx vite build --config vite.pluginvue.config.ts` fails at `src/App.vue?vue&type=gql&index=0&lang.gql (2:6): Expected ';' … (Note that you need plugins to import files that are not JavaScript)` — i.e. plugin-vue *did* emit the import. Repo-wide `grep -rn customBlocks npm/builder/vite/src` → **0** (rspack loader: 8). | CONFIRMED | plugin-vue's sub-request carries an extra `&lang.gql` suffix; vize's silent drop produces no warning. |
| — | `@vizejs/native` exports `extractSfcCustomBlocks`; returns `{blockType, content, src?, attrs, index}`; `<gql src="..."/>` has `content: ""` and the path in `attrs` | `Object.keys(require('@vizejs/native'))` → 82 real exports including `extractSfcCustomBlocks`; run returns `[{blockType:'gql', content:'…', attrs:[], index:0}]` and for the `src` form `content:'', attrs:[{name:'src',value:'./query.graphql'}], src:'./query.graphql'`. | CONFIRMED | `attrs` is an **array of `{name,value}`**, not a record. |
| — | Compiled SFC module id is `<abs>.vue.ts?vue&vize`, in build **and** dev (E.2b, F.1) | Build: companion `transform` called with `id=/tmp/.../src/App.vue.ts?vue&vize`, appended import resolved, `dist-companion` contains `GQL_BLOCK_MODULEquery GetThing …`. Dev HTTP: `GET /src/main.ts` returns `import App from "/src/App.vue.ts?vue&vize"`; the companion's `transform`/`resolveId`/`load` all fire for the abs-fs id and the served `/src/App.vue` module contains the appended `console.log("GQL_HTTP_OK", __gql0)`. | CONFIRMED | Two nuances: (a) the id/query is an internal id, `GET /src/App.vue.ts?vue&vize` itself returns the SPA fallback HTML; the dev entry is `/src/App.vue`; (b) the original probe's dev logs (`dev.log`, `dev2.log`) show `ENOENT … open '/src/App.vue'` from the scratch companion's own path handling — I reproduced dev working only after fixing that companion, so "verified in dev" is true of the seam, not of the checked-in scratch config. |
| [NIT] | "`Object.keys()` at runtime returns **84 exports**" (report:151, 356) | `node -e "Object.keys(require(...))"` → **82**; ESM `import * as n` → 84 because the namespace also has `default` and `module.exports`. | OVERSTATED | 82 real named exports. |
| [MINOR] | "Vize's resolver deliberately returns `null` for `?vue&type=<non-style>` … **[SRC]** `crates/vize_atelier_sfc/src/vite_plugin/request.rs:170-176`" (report:374) | `request.rs` contains no `type=` logic at all (grep: 0 hits); the classification is in `npm/builder/vite/src/plugin/{resolve.ts:900-912,1190-1250}`, `compat.ts:110-117`, `load-sfc.ts:7`. Behaviour confirmed by probe. | WRONG (citation) | Point at `resolve.ts` / `compat.ts`. |
| — | `@vizejs/vite-plugin/internal/config-bridge` export; version 0.419.0; ~900 stars / single maintainer / MIT | `npm/builder/vite/package.json` `exports["./internal/config-bridge"]`; clone HEAD `30a9dd4 chore: release v0.419.0`; `gh api repos/ubugeeei-prod/vize` → stars **894**, forks 47, archived false, license MIT, owner `ubugeeei-prod`, created 2025-12-27. Downloads (last 30 days, `api.npmjs.org`): native 36541, vize 34739, vite-plugin 13320 — all match. | CONFIRMED | — |

**Verdict: reliable and independently reproduced.** The central integration finding (Vize silently discards
custom blocks; the companion-plugin seam works) is the report's most important claim and it held up in both
build and dev. Only the `request.rs` citation is wrong and the export count is inflated.

---

## 4. `router-loaders-and-rstore.md`

### A. vue-router experimental loaders

Published tarballs unpacked for `vue-router@5.3.1` and `vue-router@4.6.4`; clone `/tmp/hv-research/vue-router`
@ `511a7f4`, `packages/router/package.json` 5.3.1. npm `time`: 5.0.0 published **2026-01-29T17:19Z** (report's
date correct).

| severity | claim | evidence checked | verdict | correction |
| --- | --- | --- | --- | --- |
| — | Loaders live behind `vue-router/experimental` and exist only from v5.0.0; 4.6.4's `./experimental` is the route-resolver work | 5.3.1 `package.json` exports `./experimental` → `dist/experimental/index.js` and `./experimental/pinia-colada`; 4.6.4 `dist/experimental/index.mjs` has 0 occurrences of `defineBasicLoader`/`DataLoaderPlugin` and exports `experimental_createRouter`/`createFixedResolver`/`matchRouteRecord` instead. | CONFIRMED | — |
| — | Exact export list (`defineBasicLoader`, `DataLoaderPlugin`, `useIsDataLoading`, `reroute`, `getCurrentContext`, `setCurrentContext`, `withLoaderContext`, `trackRoute`, `toLazyValue`, types `UseDataLoader*`, `DataLoaderContextBase`, …) | `dist/experimental/index.js` export statement + `index.d.ts:7`; source `packages/router/src/experimental/index.ts:69-124`. | CONFIRMED | `_NavigationResult` and deprecated `NavigationResult` both present. |
| — | `onDataLoaderError`, `useDataLoader`, generic `defineLoader` and a `DataLoader` factory do **not** exist; `CreateDataLoaderOptions` is declared but unused | dist grep: `onDataLoaderError` 0, `createDataLoader` 0; `useDataLoader` only as an internal const + type; `grep -rn CreateDataLoaderOptions packages/router/src` → only its own declaration at `createDataLoader.ts:84-92`; `entries/basic.ts` exports only `defineBasicLoader`. | CONFIRMED | — |
| — | Loader context is **only** `{ signal }`; `from` is not in it | `createDataLoader.ts:181-186` `interface DataLoaderContextBase { signal: AbortSignal \| undefined }`; `defineLoader.ts:464` `export interface DataLoaderContext extends DataLoaderContextBase {}` — no added members; call site `defineLoader.ts:208-210` `loader(to, { signal: to.meta[ABORT_CONTROLLER_KEY]?.signal })`; `from` used only for `toLazyValue` (`navigation-guard.ts:170`). | CONFIRMED | — |
| — | `defineColadaLoader` is the documented seam; `DataLoaderPlugin` created with `effectScope(true)` | `dist/experimental/pinia-colada.d.ts` declares 4 `defineColadaLoader` overloads over `UseQueryOptions` from `@pinia/colada`; `navigation-guard.ts:385-392` `const effect = effectScope(true)`; options `{router, isSSR?, errors?}` at `:397-410`. | CONFIRMED | — |
| [NIT] | "Before v5 the same code shipped as `unplugin-vue-router/data-loaders/basic`" | `packages/router/CHANGELOG.md:251` migration step: "Change data loader imports: `unplugin-vue-router/data-loaders/*` → `vue-router/experimental`". | CONFIRMED | — |

### B. rstore

Independently re-checked against `/tmp/hv-research/rstore` @ `f6a336e` and the **published** `@rstore/vue@0.8.4`
tarball (`npm pack`).

| severity | claim | evidence checked | verdict | correction |
| --- | --- | --- | --- | --- |
| [MAJOR] | Query-result surface includes `foreground`/`background` and `getPage` (report:329, 390) | Published `@rstore/vue@0.8.4` `dist/index.d.ts`/`index.mjs`: `foreground` → **0** hits; `getPage` → 0 in the `.d.ts` (only internal `getPageId` helpers in the `.mjs`); the public `VueQueryReturn` type has `data/loading/error/refresh/pages/mainPage/fetchMore/meta`. Repo docs mark them "New in v0.9" (`docs/guide/data/query.md:40,50`). Report's own §B.1 (report:293) says v0.9 is unreleased. | WRONG (internal contradiction) | Those members are main/v0.9 only. For 0.8.4 cite `fetchMore`/`pages`/`mainPage`. |
| — | Version/provenance: monorepo 0.8.4, MIT, Guillaume Chau (Akryum), first published 2025-03-04, latest 0.8.4 on 2026-03-08, repo now `github.com/directus/rstore` | `packages/*/package.json` 0.8.4; `LICENSE` "Copyright (c) 2025 Guillaume Chau"; `registry.npmjs.org/@rstore%2Fvue` → latest 0.8.4, `time.created` 2025-03-04, `time[0.8.4]` 2026-03-08, maintainer `akryum`; `git remote -v` → `github.com/directus/rstore`. | CONFIRMED | Package `author` field is empty; maintainer is only on npm. |
| — | No fragment concept; no cursor/connection pagination; no GraphQL plugin; **no Pinia** relation | `grep -ri fragment packages/ docs/` → 0; `grep -Rn GraphQL` → only the boilerplate "Plugins for REST, GraphQL…" line in 18 package READMEs + `docs/guide/data/batching.md`; pagination is `pageIndex`/`pageSize` → `limit`/`offset` (`packages/connector-toolkit/src/query/query.ts:8,73`), no connection type; `@rstore/vue` deps = `@rstore/core`, `@rstore/shared`, `@vueuse/core`, `fast-equals`, `klona`, peer `vue ^3.5.21`; `grep -rni pinia packages/` → docs comparisons only (`docs/guide/learn-more.md:161-200`, `docs/guide/data/module.md:46-52`). | CONFIRMED | Use the scoped name `@rstore/vue`: the unscoped npm `rstore` is an unrelated 2016 package (`rstore@0.4.5`, maintainer `ndyumin`). |
| — | Installation hazard for the sibling report's audience | The report never prints an install command for rstore, so no wrong command is propagated. | NIT | If a spec cites it, write `@rstore/vue`, never `rstore`. |

**Verdict (A): reliable.** Every load-bearing vue-router claim verified against both the published tarball and
the source clone. No corrections beyond trivial notes.

---

## 5. `fragments-first-class.md`

Audited against `/tmp/hv-research/{gql-tada,graphqlsp,graphql-code-generator,houdini}`. A deeper delegated audit
of every type-machinery line number was still running when this file was written; the checks below are the
decision-relevant ones and were done directly.

| severity | claim | evidence checked | verdict | correction |
| --- | --- | --- | --- | --- |
| — | Premise correction 1: `gql.tada@1.11.3` exports exactly `.`, `./cli`, `./internal`, `./testing`, `./ts-plugin`, `./package.json`; `gql.tada/ts-plugin` is a one-line re-export; no `graphql.system` anywhere | `package.json` version 1.11.3, `Object.keys(exports)` = those six; `src/ts-plugin/index.ts` is literally `export { default } from '@0no-co/graphqlsp';`; repo-wide grep `graphql.system` → 0. | CONFIRMED | — |
| — | Premise correction 2: graphql-codegen has no `maskingType`/`autoUnmask`; `FragmentMaskingConfig = { unmaskFunctionName?: string }` at `packages/presets/client/src/index.ts:18-23` | `grep -rn 'maskingType\|autoUnmask' packages/` → 0; `index.ts:18-23` is exactly that type; `:45` `fragmentMasking?: FragmentMaskingConfig \| boolean`. | CONFIRMED | — |
| — | gql.tada masking is 100 % type-level; `readFragment` is identity; the brand is a required `unique symbol` key | `src/api.ts:637-639` `function readFragment(...args) { return args.length === 2 ? args[1] : args[0] }`; `src/namespace.ts:15` `const fragmentRefs: unique symbol`, used at `:87` `[$tada.fragmentRefs]: {…}`; `disableMasking?: boolean` at `src/api.ts:42`, `isMaskingDisabled` at `:257`. | CONFIRMED | Report cites `src/api.ts:600-602` for the identity body; the implementation is at `:637-639` (600-602 is the overload block). `[MINOR]` citation drift. |
| — | The Houdini comparison rows (mask is a real runtime property; ` $fragments`; `_Pagination_Query`; murmur clone; svelte store re-read; `masking_test.go`) | Re-verified in the Houdini clone: `runtime/types.ts:377`, `runtime/cache/index.ts:1199-1215`, `houdini-svelte/runtime/stores/fragment.ts:128-142`, `plugins/graphql/conventions.go:87` `_Pagination_Query`, `fragmentArguments/transform.go:388`, `typescript/masking_test.go` exists. | CONFIRMED | This report gets `_Pagination_Query` right where `houdini-architecture.md` gets it wrong — the two reports contradict each other and this one wins. |
| — | Supporting citations: `houdini-svelte/package/vite/transform/tags.ts`, `cli-utils/.../turbo/`, docs quote "slower and slower" | All three exist: `packages/houdini-svelte/package/vite/transform/tags.ts`; `gql-tada/packages/cli-utils/src/commands/turbo/`; `website/get-started/workflows.md:233`. | CONFIRMED | — |
| — | Its architectural recommendation (adopt Houdini's artifact + runtime-mask read; use a hard brand) | Consistent with the independently verified `houdini-architecture.md` B.4/B.5/C findings and with the codegen/gql.tada sources above. | CONFIRMED | — |
| [MAJOR] | "on main the compiler is a **Go WASI binary** the Vite plugin spawns" (report:694, 802) | `houdini/packages/houdini/src/lib/project.ts:162-164` `const preferWasm = process.env.HOUDINI_PLATFORM === 'wasm' \|\| config_file.pluginTransport === 'stdio'` — WASI/WASM is opt-in, native binaries are the default; `houdini-architecture.md:5,42` describes the same model correctly. | WRONG (default inverted) | Native Go binaries by default, WASM only with `HOUDINI_PLATFORM=wasm` or stdio transport. The two reports contradict each other; `houdini-architecture.md` wins. |
| [MAJOR] | `stores/fragment.ts:154-166` contains `store.observer.send({variables, setup: true, stuff: {parentID: parent}})` (report:693) | `houdini-svelte/runtime/stores/fragment.ts` is **157 lines**; the call is at **:142**. The cited range runs past EOF. | WRONG (citation) | Use `:142` (re-verified directly). |
| [MAJOR] | §C.1: the client preset composes `typescript` + `typescript-operations` + `typed-document-node`; §C.4's `external` row; §C.3/§E.2's brand-hole description | `graphql-code-generator/packages/presets/client/src/index.ts:231-241` lists only `add`, `typescript-operations`, `typed-document-node` (+ user plugins); the `external` path is suppressed at `client-side-base-visitor.ts:810-821`; TS weak-type detection (TS2559) rejects non-empty data objects even though `{}` is assignable, and `FragmentType<typeof XFragment>` is invalid (needs the document type). | WRONG / OVERSTATED | Drop the `typescript` plugin from the composition list, drop the dead `external` row, and narrow the brand-hole claim. Neither changes the recommendation to use a hard brand. |
| [MINOR] | ~12 gql.tada line cites | `readFragment` body is `src/api.ts:636-638` (report:600-602); overloads `:563-634` (report:488-599); `ResultOf`/`VariablesOf` `:460-469` (report:432-446); `disableMasking` `:42` (report:55); tokenizer PERF note `:37` (report:28); diagnostic 52003 is `checkImports.ts:8`; `initGraphQLTada` `:313-383` (report:311-376). | MINOR (drift) | Re-anchor line numbers; substance unaffected. |
| [MINOR] | Houdini `refetch` shape and fragment-argument values | The report's refetch quote omits `start`/`embedded`/`paginated` (`runtime/types.ts:146-160`); the runtime `$fragments` entry holds evaluated **variables**, not the raw `arguments` nodes (`cache/index.ts:1199-1215`). | MINOR | Both are simplifications, not errors in the mechanism. |

---

## 6. `xstate-effect.md`

Live re-checks on 2026-09-12 (authenticated `gh api`, npm registry, byte-level bundle re-measurement).

| severity | claim | evidence checked | verdict | correction |
| --- | --- | --- | --- | --- |
| — | PR statelyai/xstate#5687 is **open / unmerged** | `gh api repos/statelyai/xstate/pulls/5687` → `state: open`, `merged: false`, `merged_at: null`, `closed_at: null`, `updated_at: 2026-09-07T14:03:03Z`, head `04ec8b18…`, base `next`, 18 commits / 39 files / +6936 −12, mergeable_state clean. Live `.diff` sha256 `f2174e36…` byte-identical to `/tmp/hv-research/xstate-5687.diff` (252 200 B). | CONFIRMED | No change since the report; no blocker. |
| — | `@xstate/effect` is not on npm | `https://registry.npmjs.org/@xstate%2Feffect` → 404; also 404 for `xstate-effect`, `@statelyai/effect`, and `packages/xstate-effect` on the PR branch. `xstate` latest 5.32.6 has no effect integration. | CONFIRMED | — |
| — | Bundle sizes 8.7 kB core / 19 kB realistic (minified+gzip) | All 24 numbers reproduced to the byte with the report's method (esbuild 0.28.2 `--bundle --format=esm --minify --target=es2020/es2022`, `gzip -9`); 8 660 B core / 19 142 B realistic. Bundlephobia cross-check identical. Report states minified+gzip at line 265. | CONFIRMED | — |
| [MINOR] | "~4400 are tests" | Actual test-named additions 2 837; package total 6 452, not ~6 900; README 582 not 588. | WRONG (number) | Use 2 837. |
| [MINOR] | "`xstate/durable` does not exist in any released version" | `xstate@6.0.0-alpha.53` (published) has `exports["./durable"]` + dist files. | WRONG | Alpha-only, but it does ship. |
| [MINOR] | "0 human reviews" | `davidkpiano` (a maintainer) submitted a COMMENTED review. | IMPRECISE | "no reviews from other maintainers". |
| [MINOR] | "RC 115 … has been for months" | The 4.0.0-rc line started 2026-08-12 (rc.108); the 4.0.0 prerelease line (beta.0) is 7 months old. | IMPRECISE | One month for the RC line. |
| [MINOR] | §E.2 line 842 labels "+28 kB" as the realistic set | 28 kB is the layered set (27 991); realistic is 19 142. §C.2/§E.4/§F.1 are correct. | WRONG (label) | Mislabel only. |
| [MINOR] | Two quotations are paraphrases (README "@xstate/react hooks do not apply…"; "Stately is approaching v6") | Not present verbatim in the diff/README. | IMPRECISE | The substance ("hooks call `createActor` internally, so they cannot start Effect-backed logic") is correct. |

**Verdict: reliable, no blocker.** The two decision-driving facts (PR open, package unpublished) and the
bundle sizes are exactly right as of verification. Six MINOR wording/number fixes.

---

## 7. `vue-reactivity-ssr.md`

Audited against Vue core `54097087…` (`v3.5.42-7-g5409708`, package 3.5.42; `v3.5.42` tag and upstream raw file
byte-identical in the audited region) and Pinia `f4e0cb7a…` / `packages/pinia` 4.0.3 + published tarballs.

| severity | claim | evidence checked | verdict | correction |
| --- | --- | --- | --- | --- |
| — | `forceTrigger = isShallow(source)` in `watch.ts` | `watch.ts:150` `let forceTrigger = false`; `:153-155` `if (isRef(source)) { getter = () => source.value; forceTrigger = isShallow(source) }`; consulted only in the `if (cb)` branch `:241-251`. Doubly conditional, so `watchEffect` is unaffected. | CONFIRMED | — |
| [MINOR] | Tracking is paused around `setup()` and "restored in the `finally`" | `component.ts:869` `pauseTracking()` … `:883` `resetTracking()`, but there is no `try`/`finally`; the non-rethrow comes from `errorHandling.ts:70-81`. The pause also covers only the synchronous part of `setup` (post-`await` reads are tracked). | WRONG (mechanism detail) | Drop the `finally` explanation; note the async-setup limitation. |
| — | `refreshComputed` gating on `hasChanged` | `effect.ts:376`; `:416-419` `if (dep.version === 0 \|\| hasChanged(value, computed._value))`. Downstream `isDirty` + `runIfDirty` at `effect.ts:353-370`, `renderer.ts:1605`. | CONFIRMED | — |
| [MAJOR] | A module-level reactive cache means `Dep.subs` "retains every subscriber that ever tracked it", so SSR memory grows per request | `dep.ts:77` strong `subs?: Link`, but `effect.ts:324-351` `cleanupDeps()` drops `version === -1` links, `:194-204` `stop()` removes them, and `dep.ts:207-231` `addSub` gates on `EffectFlags.TRACKING`. A computed with no subscriber never enters `dep.subs`. | OVERSTATED | It retains every **live** subscriber; stale links are pruned. This also contradicts the report's own §A.0. |
| [MAJOR] | "`watch(source, cb)` (default flush) never fires on the server"; "`watchEffect` runs once on the server and is immediately stopped" (§A.6, §D.4 pitfall 4) | `apiWatch.ts:179` `runsImmediately = (cb && immediate) \|\| (!cb && flush !== 'post')`; `:181-191` no-op early return; `:233-239` cleanup/stop. | WRONG (both directions) | `watch(src, cb, {immediate:true})` **does** fire on the server; `watchEffect(fn, {flush:'post'})` **never** runs. The design advice (don't build SSR subscriptions on `watch`) survives. |
| [MAJOR] | Internal contradiction: §A.3 says `watch(store, cb)` fires on `triggerRef`; §B.1 line 283 lists the opposite as a failure mode | `watch.ts:247` `forceTrigger` in the trigger condition. | WRONG (§B.1) | §A.3 is correct; failure mode (2) is not real under B.1's own wiring. |
| [MAJOR] | "Pinia hydrates before `vueApp.use(pinia)` completes" (§D.3 rule 3) | `pinia/packages/nuxt/src/runtime/plugin.ts:10` `nuxtApp.vueApp.use(pinia)`, `:13-15` `pinia.state.value = payload.pinia`. The report's own snippet contradicts its prose. | WRONG | Hydration is **after** `use()` returns, before mount. |
| [MAJOR] | Nuxt payload URL `/__payload.json` | `nuxt/packages/nuxt/src/runtime/server/renderer/index.ts:44-45` `PAYLOAD_FILENAME = '_payload.json'`; zero hits for `__payload.json`; route gated on `payloadExtraction`. | WRONG | `/_payload.json` (one underscore), and not a default route. |
| — | `renderToString` overwrites/writes `ssrContextKey` | `renderToString.ts:83` `input.provide(ssrContextKey, context)` writing into app-level `context.provides` (`apiCreateApp.ts:465`, DEV overwrite warning `:450-463`); `useSSRContext = inject(ssrContextKey)`, symbol `Symbol.for('v-scx')`. Same in `renderToStream.ts:74`. | CONFIRMED | — |
| — | Pinia `effectScope(true)` shape | `createPinia.ts:11` `const scope = effectScope(true)`, exposed as `_e`, stopped in `disposePinia` (`:72-79`); the Nuxt plugin never disposes it — it only calls `setActivePinia(undefined)` (`plugin.ts:29`). | CONFIRMED | — |
| [MINOR] | Devalue / TanStack / Apollo appendix citations; docs path `src/guide/ssr.md` | `src/guide/ssr.md` 404s (real path `src/guide/scaling-up/ssr.md:247,249,253`); `watch(defaultedQuery)` names a nonexistent identifier (real `watch(defaultedOptions, updater)`, `useBaseQuery.ts:148`); apollo warn at `useQuery.ts:1357`; devalue 5.9.2 throws "Cannot stringify arbitrary non-POJOs", so "class identity is lost" is wrong. | MINOR | Fix citations/wording. |
| [MINOR] | Provenance table | Only 4 of 8 repo rows carry SHAs (apollo/urql/villus unpinned; villus HEAD 2025-01-20). | MINOR | Pin revisions. |

**Verdict: mechanism-level errors, design conclusions survive.** Five `[MAJOR]` findings, all in mechanism
explanations, examples, or an internal contradiction. The load-bearing reactivity claims (`forceTrigger`,
`refreshComputed`/`hasChanged`, `renderToString`/`ssrContextKey`, Pinia scope) are confirmed. **Do not reuse
§D.1.2's leak narrative, §A.6/§D.4 pitfall 4's SSR `watch` semantics, §D.3 rule 3, or the `/__payload.json`
URL without correction.**

---

## 8. `extraction-and-vite.md`

### D.2 Zero-config TypeScript / `vue-tsc`

| severity | claim | evidence checked | verdict | correction |
| --- | --- | --- | --- | --- |
| [MINOR] | "`vue-tsc` ignores `compilerOptions.plugins`" (and that this is why LS plugins cannot satisfy CI typechecking) | Experiment in `/tmp/hv-research/exp` with typescript 5.9.3, vue-tsc 3.3.11, @volar/typescript 2.4.28, @vue/language-core 3.3.11, @vue/tsconfig 0.8.1: a tsconfig `plugins:[{name:"my-ts-plugin"}]` supplying a type only the plugin can see → `npx tsc --noEmit` TS2307 exit 2, marker file ABSENT; `npx vue-tsc --noEmit` TS2307 exit 2, marker ABSENT; real tsserver (JSON protocol) loads the plugin (`init()`/`create()`/`getExternalFiles()` all called). Positive control: the same declaration inside `include` typechecks clean under both. Source: `typescript@5.9.3 _tsc.js:37781-37791` marks `plugins` `isTSConfigOnly: true`, category `Editor_Support`; only readers are tsserver `Project`/`ProjectService`; `vue-tsc/index.js` never mentions `plugins`; Volar's `runTsc.js` proxies `createProgram` and never reads `compilerOptions.plugins`. | CONFIRMED as fact, MIS-ATTRIBUTED | Plain `tsc` ignores `compilerOptions.plugins` too, so the limitation belongs to the tsc-CLI/`ts.Program` world, not to `vue-tsc`. The architectural consequence (a tsc plugin cannot satisfy CI) is unchanged. |
| [MINOR] | Row (b)'s `resolveModuleNames` hook | TS 5.9 exposes `host.resolveModuleNameLiterals`; `getExternalFiles` is supplied by the plugin, not patched. | STALE | Update API names. |

### Remaining sections (directly verified)

| severity | claim | evidence checked | verdict | correction |
| --- | --- | --- | --- | --- |
| [BLOCKER] | "**The critical hashing gotcha.** moon does not auto-wire a dependency's outputs into a dependent's `inputs`" (report:1552-1554), the premise of the whole E.4 caching argument | `/tmp/hv-research/moon` `crates/task-expander/src/task_expander.rs:63-68` calls `self.inject_deps_outputs(&mut task)?`, and `:76-110` copies every dep's `output_files`/`output_globs` into the dependent's `input_files`/`input_globs` whenever that dep sets `cacheStrategy: outputs`. | WRONG | moon does auto-wire a dependency's outputs into the dependent's inputs under `cacheStrategy: 'outputs'`. The "downstream inputs come from project-relative globs only" premise, and the conclusions drawn from it, must be rewritten. |
| [MAJOR] | "Literal paths in `inputs` are inserted unconditionally and hashed even when ignored" applied to the `.graphql/**/*` path (report:1558-1561) | `crates/config/src/shapes/input.rs:311-317` `Input::create_uri` → `if is_glob_like(&value) { glob://… } else { file://… }`; a value containing `**` is glob-like, so it is **not** a literal. This also contradicts the report's own E.4 VCS-blindspot bullet. | WRONG | `.graphql/**/*` is a glob input and is subject to the walk strategy. |
| [MAJOR] | "only handles the tagged form on the rewrite side via Babel (`walk.ts:71-75`)" (F.1) | `walk.ts:78-97` also rewrites `graphql(...)` calls, which the report's own B.2 states. | WRONG (self-contradiction) | Both forms are rewritten. |
| [MAJOR] | "what Houdini, unplugin-vue-router and gql.tada all do" (inject `resolve.alias`) (E.1) | Only Houdini injects the `$houdini`/`~` aliases (`packages/houdini/src/vite/houdini.ts:62-67`); unplugin-vue-router has no alias injection and gql.tada ships no Vite plugin at all (verified in the sibling audit). | WRONG | Houdini only. |
| [MAJOR] | The report never evaluates plugin-vue's default custom-block import emission | `vite-plugin-vue/src/main.ts:556-575` emits the `?vue&type=<block>` import by default; my own probe shows plugin-vue requesting `App.vue?vue&type=gql&index=0&lang.gql` (build fails without a handler) while `@vizejs/vite-plugin` drops the block silently (`vize.md` E.2). | UNSUPPORTED (omission) | The plugin-vue custom-block seam is the main alternative to the report's recommended design and is absent from the analysis. |
| [MAJOR] | E.5: `apps/pokedex/tsconfig.json` "already extends" the generated `.graphql/tsconfig.json`, and the proposed `moon.yml` drops existing tasks | `apps/pokedex/tsconfig.json:2` is `"extends": "../../tsconfig.base.json"` (read from disk); the current `moon.yml` has the server test suite, `typecheck-server`, `lint` and `fileGroups` that the snippet omits. | WRONG | The generated-tsconfig wiring does not exist yet, so it is new work, not "already has the pieces". |
| [MINOR] | Details: `raw_documents` keyed by `filepath`, `offset_row`, `graphqlsp` overrides, shared package name, `[graphqlVue(), vue()]` ordering, `hotUpdate` "Vite 8+" | Keyed by `id`; `offset_line`; graphqlsp overrides more than "only"; the shared package is `@gql.tada/internal`, not `cli-utils`; plugin order is normalised by `sortUserPlugins`, so the must-write order is false; `hotUpdate` dates from Vite 6, not 8 (the houdini comment says 8+, but the hook exists in 6). | MINOR | Wording/attribution fixes. |
| — | HMR section B.7: `hotUpdate` (not `handleHotUpdate`) is required; Vite prefers the new hook; `HotUpdateOptions` shape | `/tmp/hv-research/vite` 8.3.0: `packages/vite/src/node/plugin.ts:117` `hotUpdate?:`, `:362` `handleHotUpdate?:`; `server/hmr.ts:382` `const hook = plugin.hotUpdate ?? plugin.handleHotUpdate`; `:90-97` `HotUpdateOptions {type,file,timestamp,modules,read,server}`. | CONFIRMED | Hook semantics right; only the "Vite 8+" origin claim is off (Vite 6). |
| — | A.5: `@vitejs/plugin-vue` sets no `enforce`, so an `enforce: 'pre'` user plugin transforms `.vue` first; `unplugin-vue-router` does the same | `grep -n enforce packages/plugin-vue/src/index.ts` → no hits; plugin object starts `:229-231`; `unplugin-vue-router/src/index.ts:59-60` `enforce: 'pre'`; `vite/docs/guide/api-plugin.md:628-636` lists the documented order verbatim as quoted. | CONFIRMED | — |
| — | A.6: plugin-vue keeps a separate `hmrCache` seeded from disk precisely because other plugins may rewrite the SFC | `packages/plugin-vue/src/utils/descriptorCache.ts:15-19` `cache` + `hmrCache` with the quoted comment; `src/main.ts:47-62` seeds it from `fs.existsSync(filename)`. | CONFIRMED | — |

The delegated audit of sections C–E returned after this section was first written; its `[BLOCKER]`, `[MAJOR]`
and `[MINOR]` rows are folded into the table above. The load-bearing Vite/plugin-vue claims in A and B were
checked directly and hold.

---

## 9. `vue-graphql-prior-art.md`

The report was **rewritten mid-session** (32 393 B → 99 880 B at 13:17), so the audited content is the
99 880 B version (sha256 above); the checks below are against that version, plus direct re-fetches by this
verifier.

| severity | claim | evidence checked | verdict | correction |
| --- | --- | --- | --- | --- |
| [BLOCKER] | "a persisted-query manifest **cannot be generated at build time**" (report:1091), used as a compiler-first differentiator | `registry.npmjs.org/@apollo%2Fgenerate-persisted-query-manifest` → latest **1.4.0** (2025-11-13), "Creates a Persisted Query Manifest from an Apollo Client Web project"; `apollo-client/docs/source/data/persisted-queries.mdx:50` "## 1. Generate operation manifests", `:92` "include the `generate-persisted-query-manifest` command in your CI/CD pipeline", `:153` `generatePersistedQueryIdsFromManifest` link utility reading the manifest. | WRONG | Build-time/CI manifest generation exists in the Apollo ecosystem today. Only the link's default path hashes at runtime. Remove this from the "consequences a compiler-first client can eliminate" list. |
| [MAJOR] | "`@vue/apollo-composable@4.2.2` (npm `latest`, published 2026-08-06)" (report:84) | `registry.npmjs.org/@vue%2Fapollo-composable` → `time['4.2.2'] = 2025-03-11T13:30:49.666Z`, `time['5.0.0-alpha.4'] = 2026-08-06T11:58:04.331Z`. The same report says 2025-03-11 at :169 and in Appendix 1. | WRONG (internal contradiction) | 4.2.2 is 2025-03-11; 2026-08-06 is the alpha's publish / `time.modified`. |
| [MAJOR] | "`@nuxtjs/apollo` … its repo has 178 open issues" (report:1135) | `gh api repos/nuxt-modules/apollo` → `open_issues_count: 178`; `search/issues?q=…+is:issue+is:open` → **141**; `is:pr+is:open` → 36. Appendix labels the column "issues+PRs". | WRONG | Open *issues* = 141; 178 includes PRs. |
| [MAJOR] | "urql's own comparison table marks schema-based safe partial results `🛑` (`docs/comparison.md:110`)" (report:327-328, 1036-1037) | `/tmp/hv-research/urql/docs/comparison.md:110` `\| Safe Partial Results (schema-based) \| ✅ \| 🔶 (experimental via useFragment) \| 🛑 \|` — urql marks itself ✅; 🛑 is Relay's column. | WRONG (inverted) | The cited line refutes the sentence. |
| [MAJOR] | `@urql/vue` export surface includes `useClient` (report:322-323) | `packages/vue-urql/src/index.ts:3-4` re-exports `./useClientHandle` and `{install, provideClient}` only; `useClient.ts:107` is never re-exported. | WRONG | Public surface: `useQuery`, `useSubscription`, `useMutation`, `useClientHandle`, `provideClient`, `install`. |
| [MAJOR] | villus `execute()` "runs `beforeQuery` hooks … default plugins are `cache()` and `dedup()`" (report:419-421) | `grep -rn beforeQuery packages/` in `/tmp/hv-research/villus` → 0; `client.ts:58` `defaultPlugins = () => [cache(), dedup(), fetch()]`; `client.ts:126-133` iterates the plugin array. | WRONG | No `beforeQuery` hook; three default plugins (HTTP lives in `fetch.ts:22`). |
| [MAJOR] | "subscriptions bypass the pipeline entirely (`handleSubscriptions.ts` wires `graphql-ws` directly)" (report:425-426) | `handleSubscriptions.ts:8-11` returns a normal `ClientPlugin`; no `graphql-ws` import in `src`; subscriptions run through `client.execute(..., 'subscription')` and the same plugin array. | WRONG | Transport is a user-supplied forwarder. |
| [MAJOR] | "returning `false` from a modifier deletes the field (`src/cache/inmemory/inMemoryCache.ts:481-492`)" (report:68-69) | `inMemoryCache.ts:481-492` is the `modify()` entry guard: `if (hasOwn.call(options, "id") && !options.id) … return false`. Field deletion in Apollo is the `DELETE` sentinel: `src/cache/inmemory/entityStore.ts:47` `const DELETE = {} as DeleteModifier`, applied at `:267-278`. | WRONG (citation + mechanism) | Cite `entityStore.ts:47,267-278` and the `DELETE` sentinel. |
| [MINOR] | Cite to graphcache `src/ast/shared.ts` (4 occurrences) | The file is `exchanges/graphcache/src/operations/shared.ts`; `src/ast/` contains `graphql.ts`, `schema.ts`, `traversal.ts`, `variables.ts`, `index.ts`, `node.ts` — no `shared.ts`. | WRONG (citation) | Fix the path. |
| — | Versions/dates in the survey's own tables | Re-fetched: `@apollo/client` 4.3.0 (2026-09-11), `@urql/core` 6.0.3 (2026-06-22), `villus` 3.5.2 (2025-01-20), `relay-runtime` 21.0.1 (2026-05-27), `gql.tada` 1.11.3 — all match. "zero `@defer` references in the [houdini] repo" → `grep -rn '@defer'` = 0 and `\bdefer\b` in both runtimes = 0. Appendix 1 versions/downloads/stars/bundlephobia sizes reproduced by the delegated audit. | CONFIRMED | — |

---

## Verdict per report

| Report | Verdict | Worst finding |
| --- | --- | --- |
| houdini-architecture.md | Reliable, one identifier bug | `[MAJOR]` `$PaginationQuery` should be `_Pagination_Query`; `[MINOR]` "HoudiniHash is an HMR marker" is wrong |
| pokedex-example-spec.md | Mostly reliable | `[MAJOR]` `SpeciesMove.keys` "required for move paging" is unsupported; starter-vs-final diff understated |
| vize.md | Reliable | `[MINOR]` wrong `request.rs` citation; `[NIT]` 84 vs 82 exports |
| router-loaders-and-rstore.md | Reliable in A, two wrong API members in B | `[MAJOR]` `foreground`/`background`/`getPage` attributed to released rstore 0.8.4 |
| fragments-first-class.md | Reliable on the premises it corrects; three wrong details | `[MAJOR]` "Go WASI binary" default is inverted (contradicts `houdini-architecture.md`); `[MAJOR]` `fragment.ts:154-166` runs past EOF (real `:142`); `[MAJOR]` preset composition / brand-hole overstatement |
| xstate-effect.md | Reliable | `[MINOR]` six number/quote slips; the decision-driving facts confirmed live the same day |
| vue-reactivity-ssr.md | Unreliable on mechanism, sound on conclusions | five `[MAJOR]` mechanism errors + one internal contradiction |
| extraction-and-vite.md | Claim true, attribution wrong; CI/moon section unsound | `[BLOCKER]` the moon "hashing gotcha" premise is false (`inject_deps_outputs`); `[MINOR]` the `compilerOptions.plugins` limitation is `tsc`'s, not `vue-tsc`'s; core Vite/plugin-vue claims confirmed |
| vue-graphql-prior-art.md | Not fully reliable | one `[BLOCKER]` (build-time persisted-query manifest claimed impossible) + six `[MAJOR]` wrong facts (apollo-composable date, nuxt/apollo issue count, inverted urql comparison row, villus `beforeQuery`/subscription pipeline, `cache.modify` delete semantics, `@urql/vue` `useClient`) |
| scaffold-report.md (unlisted in the brief) | not audited | out of scope |

**Reports I would not use without correction: `vue-graphql-prior-art.md` and `extraction-and-vite.md` (each
carries a `[BLOCKER]`), plus `vue-reactivity-ssr.md` (five `[MAJOR]` mechanism errors + an internal
contradiction).** Everything downstream that cites the "build-new" persisted-query argument
(`vue-graphql-prior-art.md:1091`), the moon auto-wiring/hashing argument (`extraction-and-vite.md:1552-1561`),
`§D.1.2`, `§A.6`, `§D.3 rule 3`, `/__payload.json`, the urql comparison table, the villus plugin pipeline, or
the `@vue/apollo-composable` publish date must be fixed first. `houdini-architecture.md`,
`pokedex-example-spec.md`, `router-loaders-and-rstore.md` and `fragments-first-class.md` each need one-line
corrections (`_Pagination_Query`, drop the `SpeciesMove.keys` requirement, drop `getPage`/`foreground` from the
0.8.4 API, drop "Go WASI binary") before their facts are copied into a spec.

---

## Claims I could not verify and why

- **Behavioural effect of the Vize dev-server seam inside a real browser HMR session** — I verified module
  serving and transform invocation over HTTP, but not an end-to-end HMR edit cycle.
- **`@loading(count:)` runtime behaviour and generated `.houdini` artifacts for the Pokedex example** — the
  example's generated output is not checked in and running the Houdini compiler on the app was out of scope.
- **Whether the Pokedex `SpeciesMove.keys` config changes runtime behaviour in a running app** — the static
  reading (key field absent from every query) is conclusive for the default code path, but I did not run the app.
- **`@vizejs/native`'s 82 exports being stable across platforms** — counted on this host's `linux-x64-gnu`
  binary only.
- **Reports still being rewritten during the session** — `vue-graphql-prior-art.md` changed at 13:17, and
  `fragments-first-class.md` / `scaffold-report.md` did not exist in the working tree at session start (they are
  tracked in git and reappeared at 13:09/13:12). Findings refer to the hashes tabulated above. If a report
  changes again, the affected rows must be re-checked.
- **Exhaustive line-number audit of the gql.tada type machinery** returned after the fragments section was
  written; its rows are folded in, so no claim in this file rests on an unfinished audit.
- **Runtime behaviour of the Pokedex React/Svelte apps** — no codegen run, so `SpeciesMove.keys`, `@loading`
  runtime effects and "stale move artifacts" are settled only by static reading.
