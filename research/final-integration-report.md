# Final integration report — Vize build, router loader, acceptance re-run

**Branch:** `slice/contracts` (nothing committed by this work).
**Scope touched:** `packages/vite/**`, `apps/pokedex/**`, `packages/router/README.md`,
`docs/**`, plus two one-line changes authorised by the orchestrator inside
`packages/router/src/loader.ts` and `packages/vue/src/query.ts` (both listed in
§5), and `research/final-integration-report.md`.

---

## 1. TASK 1 — the Vize build (REQ-3.5, D8)

### 1.1 Diagnosis (confirmed against the plugin's own code)

Vize's Vite plugin is also `enforce: 'pre'` and its resolver turns every `.vue`
request into its own compiled module, so `houdiniVue()`'s `transform` never sees
the SFC. The id shape observed in a real build
(`apps/pokedex`, `vize@0.419.0`, `vite@8.3.0`), traced with a logging plugin:

```
[resolveId] ./pages/SpeciesPage.vue
[load]      /home/heb/GitHub/houdini-vue/apps/pokedex/src/pages/SpeciesPage.vue.ts?vue&vize
[transform] …/SpeciesPage.vue.ts?vue&vize :: import { toDisplayString as _toDisplayString, …
```

So the primary strategy (rewrite the SFC on its `.vue` id) never runs under
`vize()`. The old secondary strategy noticed the id but only appended `<gql>`
block imports; the `graphql()` tagged templates inside `<script setup>` survived
into the bundle, and the first one the app called threw
`graphql() must be compiled away: fragment MoveDisplay on SpeciesMove @` into an
empty `#app` (reproduced before the fix: `grep -c 'graphql(\`' dist-vue/assets/*.js` → 1,
`#app` innerHTML `""`).

No `.vue` file was ever handed to the transform, so no amount of plugin ordering
or `sfc: 'vue-compiler'` changes it; the two documented strategies
(`research/vize.md` §E.2/F.1) are "own the SFC compilation" or "rewrite the
module Vize produced", and the second is the one that keeps
`@vitejs/plugin-vue`-style ergonomics.

### 1.2 Fix

`packages/vite/src/virtual.ts` — `vizeCompiledFile(id)`: the only Vize-shaped
knowledge in the plugin. It matches `<abs>.vue.ts` with a `vue` + `vize` query
(parameters, so an extra flag still resolves) and returns the SFC path;
`undefined` for every other id, so a Vize that serves `.vue` directly, or no
Vize at all, changes nothing.

`packages/vite/src/actions.ts` — the secondary strategy now:

1. reads the SFC behind the compiled id and analyses it with the chosen analyzer
   (Vize's `extractSfcCustomBlocks`, or `@vue/compiler-sfc`),
2. runs the **same** `rewriteFile` artifact rewrite over the compiled module
   (`graphql()` tags and `.gql` import specifiers; a `.vue.ts` path is not an
   SFC, so the rewrite is the plain-module branch),
3. appends the artifact import every `<gql>` block needs (skipping blocks the
   module already imports, e.g. `import { Info } from '$houdini-vue'`),
4. **fails loudly** (`VizeSeamError`, `HV2004`) when a `graphql()` candidate
   survives the rewrite, or when a `<gql>` block has no compiled artifact,
5. marks the file handled for the existing `buildEnd` guard.

Both failure seams fire in dev and in build. `state.handled` is only set when the
SFC's blocks were actually served, so a block that cannot be served can no longer
pass the `buildEnd` assertion silently.

### 1.3 Evidence

```
$ npx vite build --config vite.config.vize.ts
✓ 119 modules transformed.
dist-vize/index.html                   0.39 kB │ gzip:  0.26 kB
dist-vize/assets/index-De-A1OZB.css    2.72 kB │ gzip:  1.05 kB
dist-vize/assets/index-IxAXVmMD.js   197.11 kB │ gzip: 64.33 kB │ map: 1,253.17 kB
✓ built in 1.08s
$ grep -c 'graphql(`' dist-vize/assets/*.js
0
```

Browser check of `vite preview --config vite.config.vize.ts` (port 4174, the same
fixture API mounted through `configurePreviewServer`), driven with `playwright-cli`:

```
# first paint, /
{ "app": 5065, "heading": "Bulbasaur",
  "flavor": "Field notes mention that it tracks scents across long distan",
  "sprite": "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/1.png",
  "move": "Toxin Drip", "nextDisabled": false }

# paging
click next   -> { "move": "Venom Cloud", "prevDisabled": false, "nextDisabled": false }
click next   -> { "move": "Leaf Flick",  "nextDisabled": false }
click prev   -> { "move": "Venom Cloud", "prevDisabled": false }
network      -> 4 POSTs /graphql: Info, Favorites, two distinct cursors (the way back is free)

# species navigation and the favourites bar
goto /2      -> { "name": "Ivysaur", "dex": ["2", "1", "2", "3"], "move": "Toxin Drip" }
click star   -> { "star": "goldenrod", "images": 1 }
console      -> 0 messages (0 errors, 0 warnings)
```

The earlier Vize-only divergence (species dex number rendering `-` while the
vnode prop was `1`) is gone on the current tree; both bundles now render
`dex: ["1","1","2","3"]` at `/` and `["2","1","2","3"]` at `/2`.

## 2. TASK 2 — the router adapter in the app (REQ-4.1)

`apps/pokedex/src/router.ts` creates the loader and puts it in the route's
`meta.loaders`; `main.ts` installs `DataLoaderPlugin` (from
`@houdini-vue/router`, before the router) and `mountApp` mirrors that wiring.
The page keeps `useQuery` as its render source.

`apps/pokedex/test/router-loader.test.ts` (3 tests) proves:

* the loader runs during navigation: with a 25 ms transport, `mountApp` resolves
  with the species already rendered and **one** `Info` request; a second suite
  with `loaders: false` shows the page's own `useQuery` needing the request;
* the request is deduplicated: exactly one wire `Info` request per species across
  loader and component read, before and after an extra flush;
* an aborted navigation cancels its request: `/1 → /2 → /3` leaves the `/2`
  request's signal aborted, the aborted request never reaches the fixture, and
  `/3` renders.

Two adapter behaviours were needed to keep the app honest, both authorised by the
orchestrator and listed in §5: `errors: true` on the adapter's
`defineBasicLoader` call (without it a failed query cancels navigation, because
vue-router consults `DataLoaderPlugin({ errors })` only when the loader opted in),
and an app-side merge of the route loader's error into the page's error view
(the loader's request is the store's first send, so the page's `useQuery` never
issues a second one and would otherwise shimmer forever).

## 3. TASK 3 — re-verification

`moon run pokedex:lint pokedex:typecheck pokedex:test pokedex:build vue:lint
vue:typecheck vue:test vite:lint vite:typecheck vite:test router:lint
router:typecheck router:test --force` — all tasks completed, exit 0.

| Suite | Result | Coverage (stmt/branch/func/lines) |
| --- | --- | --- |
| `pokedex:test` | 110 tests, 10 files, all pass | 98.68 / 90.37 / 100 / 98.64 (gates 90/85/90/90) |
| `vue:test` | 89 tests, 16 files, all pass | 99.68 / 93.71 / 98.78 / 99.67 |
| `vite:test` | 148 tests, 13 files, all pass | 95.98 / 88.22 / 95.93 / 96.18 |
| `router:test` | 44 tests, 6 files, all pass | 100 / 97.91 / 100 / 100 |

Repo-wide `moon run :lint :typecheck :test :build` after that: **30 tasks completed,
exit 0**, no failures in any package (core, runtime, vue, vite, router, cli,
pokedex).

The app suite is now 110 tests: the 107 the slice delivered, plus the 3
router-loader tests. The 7 acceptance behaviours in
`apps/pokedex/test/integration.test.ts` all pass. Codegen was re-run after the
compiler fixes landed (`3717618`); the four pagination failures seen mid-flight
(behaviour 4 ×2, `MoveBrowser` ×2) are gone.

### Document shape decisions

* **The explicit `$after`/`$last`/`$before` variables were removed** from
  `SpeciesPage.vue`'s `Info` block. With the compiler fix, `moves(first: 1)
  @paginate(mode: SinglePage)` compiles to
  `query Info($id: Int! = 1, $first: Int = 1, $after: String, $last: Int, $before: String)`
  with `moves(first: $first, after: $after, last: $last, before: $before)`, so the
  wire document the real server sees is unchanged and the app writes no cursor
  variables. Verified by regenerating `.houdini-vue/artifacts/Info.ts` and reading
  its `raw`.
* **`FavoritesContainer`'s `Array.isArray` guard stays.** The compiler now types
  a bare list loading frame as `LoadingType`, so `Favorites$result` is
  `{ favorites: ReadonlyArray<…> } | { favorites: LoadingType }`; the guard is
  both the type narrowing and the runtime protection against `v-for` over the
  frame object. The test harness that indexed the list directly was narrowed the
  same way.

## 4. Docs changed

| File | Change |
| --- | --- |
| `docs/router.md` | rewritten from "not yet implemented / design only" to the shipped adapter: real API, `meta.loaders` + `DataLoaderPlugin` usage, the errors/`errors: true` semantics, the store-ownership consequence for pages |
| `packages/router/README.md` | install snippet passes `errors: [QueryLoaderError]`; the usage example is the app's `meta.loaders` wiring; errors section documents partial-result failures and the loader opt-in |
| `docs/errors.md` | `HV2004` description now names the surviving-`graphql()` and blockless-artifact seams |
| `docs/api-reference.md` | `vizeCompiledFile` added to the `virtual.ts` exports |
| `docs/tutorial-pokedex.md` | the route section now describes the shipped loader instead of "not implemented" |
| `apps/pokedex/README.md` | Vize section rewritten (id shape, secondary rewrite, fail-loudly seams, working preview), route-loader section added, the cursor-variable decision recorded |

## 5. Authorised out-of-scope changes

1. `packages/router/src/loader.ts` — `defineBasicLoader(loader, { errors: true })`
   plus a comment; the loader now surfaces non-cache-miss errors even when data
   came back with them (a `partial` artifact still accepts errors next to its
   data), and `QueryLoader<TData>` became vue-router's lax shape
   (`TData | null | undefined`), because that is what `errors: true` makes the
   loader's `data` — on a failed load nothing is committed. Three test-local type
   annotations in `packages/router/test/**` were widened to match.
   **Evidence about vue-router 5.3.1:** `DataLoaderPlugin({ errors })` is *not*
   inert, but it is only consulted when `loader._.options.errors === true`
   (`dist/navigation-guard-*.js`, the guard's `.catch`: `if (errors === true) {
   if (globalErrors.some(…)) return } else if (errors && …) return; throw reason`).
   With the adapter passing no options, the plugin's list was unreachable; with
   the opt-in and no list, behaviour is unchanged. `packages/router/README.md` and
   `docs/router.md` now record this.
2. `packages/vue/src/query.ts` — `loadPage` marshals the display variables
   (`marshalInputs(document, variablesRef.value)`) before calling the runtime's
   cursor handlers. The cache stores field keys evaluated from the marshalled
   request variables, so with a document default (`$first: Int = 1`) the handlers
   evaluated `moves(first: null, …)`, `buildConnection` returned null, and every
   `loadNextPage()` silently no-opped while the arrows still looked live. New
   regression test: `packages/vue/test/pagination-cursor-variables.test.ts`
   (fails without the fix, passes with it; the existing fixtures use a literal
   `first: 1`, where marshalling is a no-op, which is why the suite passed with
   the defect).

## 6. Unresolved / noteworthy

* **Mount order matters and is now fixed in `main.ts`.** With the loader wired,
  `await router.isReady()` made the app mount after the `Info` request had
  written the cache; the layout's `Favorites` query then never sent a request of
  its own (observed in the browser: 1 POST instead of 2, an empty bar, and
  `HV4003` when toggling a favourite). `main.ts` now mounts before the first
  navigation settles, which restores the `Info` + `Favorites` pair. Verified in
  both previews; the jsdom helpers already mounted first, which is why the suite
  never saw it.
* The Vize compiler's own divergences from `@vue/compiler-sfc` remain upstream
  behaviour; the app does not configure around any of them.
* `research/slice7-report.md` still describes the Vize build as failing at
  runtime. It is a slice report, not a current-state doc, so it was left as the
  historical record; this report supersedes it for the Vize build.
* **Commits:** this work made none. The orchestrator committed the working tree
  while it was running (`9139288`, `fb219f6`); the source changes above are in
  those commits, verified present in `HEAD` after the last edit.
