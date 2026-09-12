# Slice 7 report — the Pokédex example application

Status: **delivered**; every app gate is green (`pokedex:lint`, `pokedex:typecheck`, `pokedex:test`,
`pokedex:build`), 107 tests pass, coverage is above the thresholds, and the browser smoke test passes
against the production bundle. Two library defects that the app cannot fix are reported in
"Blocked / not mine" below; the Vize build is the other known failure.

Nothing is committed.

## 1. File map

| Path | What it is |
|---|---|
| `apps/pokedex/houdini-vue.config.ts` | schema `server/schema.graphql`, `include: src/**/*.{vue,ts,gql}`, `runtimeDir: '.houdini-vue'`, `types: { SpeciesMove: { keys: ['name'] } }` (verbatim from the React example; verified no-op, §14.2 row 34) |
| `apps/pokedex/src/client.ts` | `createTransport(endpoint)` (POST `/graphql`, `HttpError` on non-2xx) and `createAppClient()` = `createHoudini({ fetch, keys: cacheKeys, defaultKeys, hydrate })` (§8.1) |
| `apps/pokedex/src/router.ts` | `createAppRouter(history?)`, one route `/:id?` named `species`, `props: (route) => ({ id })` defaulting to `DEFAULT_SPECIES_ID = 1` |
| `apps/pokedex/src/species-types.ts` | `InfoSpecies`, `EvolutionForm`, `MoveEntry`, `EVOLUTION_SLOTS` — the generated types named once |
| `apps/pokedex/src/pages/SpeciesPage.vue` | the route component: `Info` (gql block) + `ToggleFavorite` (`graphql()`), three-state view (§12.3) |
| `apps/pokedex/src/documents/Favorites.gql` | the layout query (`@list(name: "FavoriteSpecies")`, `...FavoritePreview`) |
| `apps/pokedex/src/components/` | `Sprite`, `SpeciesPreview`, `SpeciesPreviewNumber`, `SpeciesPreviewPlaceholder`, `MoveDisplay`, `MoveBrowser`, `SpeciesPanel`, `FavoritesContainer`, `FavoritePreview`, `NavLink`, `ErrorPanel`, `Shimmer`, `Display`, `Panel`, `Container`, `Icon`, `UpButton`, `DownButton` |
| `apps/pokedex/vite.config.ts` | `houdiniVue()`, `@vitejs/plugin-vue`, `pokedexApi()` |
| `apps/pokedex/vite.config.vize.ts` | `houdiniVue()`, `vize()`, `pokedexApi()` (see §7) |
| `apps/pokedex/vite.fixture-api.ts` | the `/graphql` middleware both configs mount (moved out of `vite.config.ts`, unchanged otherwise) |
| `apps/pokedex/vitest.config.ts` | `houdiniVue()` + `vue()`, the `pokedex-app` (jsdom) and `pokedex-server` (node) projects, coverage 90/90/85/90 |
| `apps/pokedex/tsconfig.json` | self-contained (see §9.1), `$houdini-vue` paths + the generated tree in `include` |
| `apps/pokedex/moon.yml` | adds `codegen` (`outputs: ['.houdini-vue/**']`), `build-vize`; `typecheck` deps `~:codegen`, `build` deps `^:build`, `~:codegen`, `~:typecheck`; `test` now uses the app `vitest.config.ts` |
| `apps/pokedex/.gitignore` | `.houdini-vue/`, `dist/`, `dist-vize/`, `coverage/` |
| `apps/pokedex/README.md` | how to run it, the surface map, the Vize limitation |
| `apps/pokedex/test/` | `components.test.ts`, `components-query.test.ts`, `client.test.ts`, `integration.test.ts`, `helpers/{app,harnesses,mock-transport}.ts` |
| removed | `src/counter.ts`, `test/app.test.ts` (placeholder app and its test) |

`apps/pokedex/server/**` and `data/**` are untouched.

## 2. Route and component map

```
/  ──►  SpeciesPage(props.id = 1)                    (/:id? with id 1..any)
        ├─ ErrorPanel            id, errors, retry        (error state, §12.3)
        └─ Container
           ├─ SpeciesPanel       species, loading, favoritePending
           │  ├─ Icon(star)      filled = species.favorite        (#favorite)
           │  ├─ Sprite          species (masked) → SpriteInfo
           │  ├─ Display         name
           │  ├─ SpeciesPreviewNumber  pokedexNumber | '-'
           │  ├─ flavor_text
           │  └─ evolution_chain ×3 slots
           │     ├─ SpeciesPreview    SpeciesPreview → SpriteInfo
           │     └─ SpeciesPreviewPlaceholder  (missing form / pending)
           └─ MoveBrowser        pageInfo flags, emits next/previous
              ├─ UpButton / DownButton        disabled from pageInfo
              ├─ MoveDisplay                 the loaded move node
              ├─ Shimmer                     while the page is pending
              └─ NavLink ×2                  prev disabled at id 1
App.vue (layout) ──► FavoritesContainer ──► FavoritePreview ×n   ('No Favorites Selected' empty state)
```

`NavLink` is the `<Link>` equivalent of §14.1 row 2: a `RouterLink` when enabled and a
non-navigating `span` with the same slot content when disabled.

## 3. Documents and the three surfaces

| Surface | Document | Where |
|---|---|---|
| `.gql` file imported by a component | `Favorites` | `src/documents/Favorites.gql` → `FavoritesContainer.vue` |
| `graphql()` tagged template | `SpriteInfo`, `SpeciesPreview`, `MoveDisplay`, `FavoritePreview`, `ToggleFavorite` | `Sprite.vue`, `SpeciesPreview.vue`, `MoveDisplay.vue`, `FavoritePreview.vue`, `SpeciesPage.vue` |
| SFC gql block | `Info` | `SpeciesPage.vue` (typed access through `import { Info } from '$houdini-vue'`, §9.3) |

Fragment graph as emitted by codegen: `Info` spreads `SpriteInfo`, `SpeciesPreview` (with its nested
`SpriteInfo`), `MoveDisplay`; `SpeciesPreview` spreads `SpriteInfo`; `Favorites` spreads
`FavoritePreview` with `@list(name: "FavoriteSpecies")`; `ToggleFavorite` carries
`...FavoriteSpecies_toggle`, and the mutation artifact records
`operations: [{ action: 'toggle', list: 'FavoriteSpecies', position: 'last', target: 'single' }]`.
Directives used: `@loading`, `@loading(count: 3)` on `evolution_chain`, `@loading(count: 1)` on
`edges`, `@paginate(mode: SinglePage)`, `@list(name:)`. Cache keys: `cacheKeys` from
`$houdini-vue`; `SpeciesMove` is absent from it, which is the verified no-op.

## 4. Acceptance behaviours

All seven are asserted by `test/integration.test.ts` against the real `createGraphqlHandler()` on a
loopback HTTP server, through the app's own `createTransport`, with request counting. Component-level
coverage lives in `components-query.test.ts`.

| # | Behaviour | Test | Result |
|---|---|---|---|
| 1 | `/` shows name, dex number, flavour text, front sprite; `/152` shows `No Pokémon found with id 152` | `integration > behaviour 1` (2 tests) | PASS |
| 2 | prev/next navigation; prev disabled at dex 1 | `integration > behaviour 2` | PASS |
| 3 | evolution chain, placeholders for missing forms | `integration > behaviour 3` (3 forms for species 1, 2 forms + 1 placeholder for species 10) | PASS |
| 4 | one move per page, arrows disabled at the ends, no page fetched twice | `integration > behaviour 4` (species 4 both ends; species 1 next×3 then prev×3 with `countSpecies(1) === 4` and `countCursor(null) === 1`) | PASS |
| 5 | optimistic star + bar update with no refetch | `integration > behaviour 5` (300 ms gated mutation; star and bar asserted after one microtask turn; `ToggleFavorite === 1`, `Favorites === 1`, `Info === 1`) | PASS |
| 6 | shimmers while pending | `integration > behaviour 6` (7 shimmers and 3 chain placeholders on first paint) | PASS |
| 7 | navigate away and back with no duplicate request | `integration > behaviour 7` (`countSpecies(1) === 1`, `countSpecies(2) === 1`) | PASS |

Fragment structure, directives and the `SpeciesMove` key config are asserted by the generated tree the
app compiles against (checked in the gate runs).

## 5. Vize build result — FAILS AT RUNTIME

`vite build --config vite.config.vize.ts` **succeeds** (exit 0, `dist-vize/`, 115 modules, and the
build log reports `SFC analyzer: vize (vize-installed)`), but the bundle is broken:

```
$ vite preview --config vite.config.vize.ts   # port 4174
[page console]
Error: graphql() must be compiled away:
  fragment MoveDisplay on SpeciesMove @
    at …/assets/index-CCcicHzS.js:94:4939
$ document.querySelector('#app').innerHTML  ===  ""
```

Evidence that the rewrite never happened: the Vize bundle still contains three uncompiled source
documents (`grep -c 'on Species @loading'` → **3**; the plain bundle → **0**) and the plain bundle has
no `must be compiled away` shim while the Vize bundle has one. So `houdiniVue()`'s `enforce: 'pre'`
transform is bypassed for `.vue` files whenever `vize()` is in the plugin list.

Mitigations tried, neither changed the result:
* `vize({ scanPatterns: [] })` (disable Vize's startup pre-compilation, "compile on demand");
* `houdiniVue({ sfc: 'vue-compiler' })` (force the `@vue/compiler-sfc` analyzer).

The generated `<gql>` block still works under Vize only because `SpeciesPage.vue` imports `Info` from
`$houdini-vue` explicitly, and `.gql` imports are served by the transform's `serveDocumentFile` — the
`graphql()` tags are what break. The default config and the dev server are unaffected.
`moon run pokedex:build-vize` is kept (it is the artefact under test) and the wording in
`vite.config.vize.ts` and the README records the failure.

## 6. Smoke-test evidence

Two configs build; the smoke test ran against `vite preview` serving `dist/` (which mounts the same
fixture through `configurePreviewServer`), driven with Playwright via `playwright-cli` (available, so
the browser path was used, not the headless-fetch fallback).

```
shimmers at first paint: 7
{"dex":"1","flavor":97,"sprite":true,"error":false,"evo":3,"move":"Toxin Drip","prevDisabled":true}
posts after load: 2                                   # Info + Favorites
after next 1: "Venom Cloud"   after next 2: "Leaf Flick"
after prev 1: "Venom Cloud"   after prev 2: "Toxin Drip"
posts after paging: 4                                 # 2 queries + 2 distinct cursors; the way back is free
species nav: dex 1 → dex 2 → dex 1; prev disabled only at dex 1; prev href "/1"
favourite: star "goldenrod" and 1 bar image immediately after the click;
           posts 5 → 6 (only the mutation); star stays "goldenrod"
error view: "Something went wrong.No Pokémon found with id 152Retry"
```

## 7. RED → GREEN

The app had to exist before documents could be compiled, so the component/integration specs were
written after the components; each pair below was captured by reverting the behaviour under test
(mutation), running the named spec, then restoring it and running it again. All four are real,
test-visible failures, not prose.

| # | Behaviour reverted | Test | RED | GREEN |
|---|---|---|---|---|
| 1 | `SpeciesPanel` chain padding (`EVOLUTION_SLOTS`) → `evolution_chain` only | `integration > behaviour 3 > pads a two-stage chain` | `× AssertionError: expected [] to have a length of 1 but got +0` (1 failed) | `✓ 1 passed` |
| 2 | `MoveBrowser.nextDisabled` → `false` (ignore `pageInfo`) | `integration > behaviour 4 > walks a two-move species…` | `× AssertionError: expected undefined to be defined` (1 failed) | `✓ 1 passed` |
| 3 | `SpeciesPage` drops the `optimistic` payload | `integration > behaviour 5 > flips the star optimistically…` | `× AssertionError: expected 'none' to be 'goldenrod'` (1 failed) | `✓ 1 passed` |
| 4 | `NavLink` always renders `RouterLink` | `components > NavLink > suppresses navigation when disabled` | `× AssertionError: expected true to be false` (1 failed) | `✓ 1 passed` |

## 8. Gates

**App gates** — `moon run pokedex:lint pokedex:typecheck pokedex:test pokedex:build --force`:

```
pokedex:lint      | Found 0 warnings and 0 errors.
pokedex:typecheck | (vue-tsc + tsc server/tsconfig.json) clean
pokedex:test      | Test Files  9 passed (9)   Tests  107 passed (107)
pokedex:test      | All files | 98.66 | 91.4 | 100 | 98.62 |   (lines 98.62, funcs 100)
src               | 94.44 | 87.5 | 100 | 94.44
  client.ts       | 91.66 | 81.81 | 100 | 91.66
  router.ts       | 100 | 100 | 100 | 100
  species-types.ts| 100 | 100 | 100 | 100
pokedex:build     | vite v8.3.0 … ✓ built
Tasks: 11 completed
```

Coverage thresholds (90/90/85/90) pass with margin.

**Repo-wide** — `moon run :lint :typecheck :test :build` currently exits 1, and **nothing failing is
mine**. The only failures are inside the in-flight `packages/runtime` edits, which were mid-write when
the gates ran:

```
runtime:lint  | Found 2 warnings and 7 errors.
  test/cache/layer-contamination.test.ts:29,56,61,80   (new file, in flight)
  test/client/mutation-lists.test.ts:68,197,225        (new file, in flight)
  src/plugins/mutation.ts:124                          (their edit)
runtime:build | src/cache/read.ts(691,26): error TS2552: Cannot find name 'asRecord'.
```

Everything else in the same runs: `core:lint`, `vite:lint`, `cli:lint`, `router:lint`,
`pokedex:lint` all `0 warnings and 0 errors`; `router:test` 44, `cli:test` 93, `vite:test` 142,
`pokedex:test` 107 all pass; `vue:lint` failed in one earlier run on the same agent's new
`packages/vue/test/{create-houdini,pagination-real-client}.test.ts`.

## 9. Deviations from the example

Framework-specific replacements already sanctioned by §14.1: `useQuery` instead of route props/store
loaders (row 1/5), a `NavLink` instead of `<Link disabled>` (row 2), `useMutation` object shape
(row 3), `useFragment` on a reference getter (row 4), `loadNextPage`/`loadPreviousPage` on the query
handle (row 6), `ErrorPanel` instead of `+error.tsx` (row 7), React's layout split with `Favorites`
in the layout (row 8), `delay: 500` kept (row 9), SPA instead of SvelteKit SSR (row 10).

Additional, each forced by a verified library behaviour:

1. **`Info`'s paginated field declares `$after: String, $last: Int, $before: String` and passes them
   to `moves(first: 1, after: $after, last: $last, before: $before) @paginate(...)`.** The compiler
   prints the injected cursor arguments as literals (`after: null, last: null, before: null`), so a
   request can never carry a cursor: the fixture would answer page one forever and every page would
   share one cache record (the page cache's `known` map had a single entry). With the variables, the
   documented handle works, each page gets its own record, and the runtime's page-cache hit makes the
   way back free (behaviour 4). Revert this to the verbatim `moves(first: 1)` only when the compiler
   emits cursor variables itself. (`research/pokedex-example-spec.md` C.1/C.4.)
2. **`Info` also selects the `MoveDisplay` fields directly, alongside `...MoveDisplay`.** `SpeciesMove`
   is an embedded type (no key field; `types.SpeciesMove.keys: ['name']` is the verified no-op), so
   `packages/core/src/emit.ts` emits no ` $fragments` reference for `moves.edges[].node` and
   `useFragment` cannot read it. The documented workaround, `...MoveDisplay @mask_disable`, is
   unusable because the compiler leaves the directive in the printed `raw` and the real fixture
   answers `400 Unknown directive "@mask_disable"`. Selecting the fields in the parent keeps the
   fragment graph (`Info` still spreads `MoveDisplay`) and a valid document; `MoveDisplay.vue` renders
   from props instead of `useFragment` and still declares the fragment with `graphql()`.
3. **`FavoritesContainer` narrows the list with `Array.isArray` and gates the empty state on
   `source !== null`.** A document-level `@loading` frame for a list field without
   `@loading(count:)` is materialised as a single placeholder object, not an array, even though
   `Favorites$result` types it as `T[]`; without the guard `v-for` iterates the frame's keys and warns
   HV4002. `source !== null` keeps "not answered yet" from being rendered (and clicked) as
   "nothing selected".
4. **Router `/:id?` with a `props` function defaulting to 1.** vue-router has no `[[id]]` matcher;
   this is §11.2's `Number(route.params.id ?? 1)`. Out-of-range ids are passed through so the
   fixture's `No Pokémon found with id N` reaches the error view; `next` is unbounded, as in the
   example.
5. **No `@houdini-vue/router` `queryLoader`.** `packages/router/src/index.ts` is still the
   scaffolding placeholder at the time of writing (the real `loader.ts` is untracked/in flight), so
   the page seeds the cache through `useQuery`, which is §14.1 row 1's documented fallback.
6. **The app `tsconfig.json` does not extend `.houdini-vue/tsconfig.json`.** `oxlint --type-aware`
   (tsgolint) validates the `extends` chain and rejects the generated config's `baseUrl`
   (`Option 'baseUrl' has been removed`, oxc-project/tsgolint#351), so the lint gate fails if the app
   extends it. The app tsconfig extends `../../tsconfig.base.json` and declares the `$houdini-vue`
   paths and the generated tree's `include` itself.
7. **`vitest.config.ts` replaces `server/vitest.config.ts` as the moon `test` config.** The app's
   documents need `houdiniVue()` before the SFC compiler; the finished server config has no such
   plugin and is not modified. The new config declares both projects, so one run still covers the
   whole project, and `server/vitest.config.ts` still works standalone.

## 10. Ambiguities / judgement calls

* `@loading(count: n)` is kept on `evolution_chain` (Svelte's placement) while the rest of `Info` is
  React's C.1; §3.3 says the compiled artifact is identical either way and only the runtime frame
  differs, which is what behaviours 3 and 6 need.
* `<gql>`-block typed access requires the explicit barrel import (§9.3/§14.2 row 31); the block is
  otherwise untyped, and the compiler emits no HV1018 because the name is imported.
* The `move.type` / `power` / `accuracy` nullables render as `—`; the example's `MoveDisplay` markup
  is not reproduced pixel-for-pixel (no `pokedex.css`/Tailwind port), only its content and state.
* `ToggleFavorite`'s list operation is registered by the `Favorites` query, which lives in the layout;
  a toggle issued before that query resolves logs HV4003 and drops the operation (the runtime's
  "click before the list resolved" guard only covers a mutation whose own selection carries the
  `@list` spec). In the app the star cannot be clicked before the species arrives (`delay: 500`), by
  which time the layout query has answered, so behaviour 5 is safe; flagged for review because the
  split layout is §14.1 row 8's recommended shape.

## 11. Blocked / not mine

* **Vize seam** (§5) — the only gate-level breakage in this slice.
* **Compiler leaves `@mask_disable`/`@mask_enable` in `raw`** — a real endpoint rejects the document
  (HTTP 400); compiler directives are supposed to be stripped (§7 intro).
* **Compiler prints paginated cursor arguments as literals** — a `@paginate` field cannot advance
  against a real endpoint without hand-written variables (deviation 2 above). This is the piece that
  makes behaviour 4 depend on an app-level document change rather than on the compiler.
* **`SpeciesMove` embedding** drops ` $fragments` refs for the paginated node, so a fragment on that
  node cannot be read with `useFragment` (deviation 2).
* **List frame is not an array** while `$result` says it is (deviation 3).
* **`packages/router` is still a placeholder**, so the loader half of REQ-4.1 is unexercised by the app.
* The three blockers announced mid-slice (query-handle pagination, optimistic-layer contamination,
  `createHoudini` needing an explicit factory) were fixed by the runtime/vue agent while this slice
  ran; the app now uses the documented handle and the §8.1 `createHoudini({ fetch, keys, defaultKeys,
  hydrate })` form, and behaviour 4 passes. The repo-wide gates go red only inside that agent's
  still-in-flight edits (`runtime:lint`, `runtime:build` above).
