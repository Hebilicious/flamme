# Documentation report

Scope: `docs/**` plus this file. No implementation file was modified.

## Snapshot

- Branch `slice/contracts`. While this work ran, `HEAD` advanced from `3f9510a` to `64bb901` and the
  working tree carried about 30 modified/untracked paths, including `packages/runtime/src/**`,
  `packages/vite/src/**`, `packages/cli/src/**`, `packages/core/src/emit.ts` and `packages/core/src/ir.ts`.
- Consequence: factual claims were re-verified against the working tree at the end (export names and the
  example compilation). `docs/api-reference.md` deliberately cites file names without line numbers,
  because line numbers in this tree move.
- `docs/plan.md` was already present and was left unchanged.

## Pages written

| Page | Contents |
| --- | --- |
| `docs/README.md` | Index, 30-second pitch, package map, dependency direction, status of the two unimplemented areas, import discipline table, toolchain. |
| `docs/getting-started.md` | Install, every config option, schema-source precedence, Vite plugin options and hooks, codegen, CLI commands and exit codes, the generated tree, passing `cacheKeys`, the `$houdini-vue` alias, the generated `tsconfig.json` and `vue-tsc`, a first query, client install. |
| `docs/fragments.md` | Colocation, spread and injection, the `$key` contract, `useFragment`, the ` $fragments` marker, what a parent can and cannot read, nested fragments, `@mask_enable`/`@mask_disable`, fragment arguments (not implemented). |
| `docs/cache.md` | Normalization and record ids, key precedence, embedded types, `QueryResult`, cache policies, layers and optimistic updates, subscriptions and invalidation, structural sharing, lists, pagination and pages, GC and staleness, `serialize`/`hydrate`. |
| `docs/directives.md` | SDL declarations, a reference table for the accepted, pass-through and reserved directives, and a details section per directive. |
| `docs/errors.md` | Error channels, how a request failure surfaces, the full `HV1xxx`/`HV2xxx` code table, the `HV3xxx`/`HV4xxx` runtime error classes and their throw/report behaviour, the Vite seam error, the compiler error classes. |
| `docs/ssr.md` | The per-request container, what must not be module-level, `serialize`/`hydrate`, a worked Vite SSR entry pair and host, a Nuxt-shaped plugin marked as not compiled. |
| `docs/router.md` | Clearly marked "not yet implemented, design only": the current placeholder exports, the planned API and semantics from spec §11 and D9. |
| `docs/api-reference.md` | All 436 re-exported symbols with signatures, grouped by package, generated from source and normalised into valid Markdown tables. |
| `docs/limitations.md` | The eight declared v1 limitations, the not-yet-implemented areas, the declared-but-unwired surfaces, behavioural gaps, and Pokedex fixture divergences. |
| `docs/tutorial-pokedex.md` | Clearly marked that the app is a placeholder: the fixture API, the route, the three operations, the fragment graph, pagination, the favourite mutation, the error view, the intended config, and what runs today. |

## Export counts

Counted from each package's `src/index.ts` after the final snapshot, and asserted present in
`docs/api-reference.md`:

| Package | Re-exported symbols |
| --- | --- |
| `@houdini-vue/core` | 140 |
| `@houdini-vue/runtime` | 151 |
| `@houdini-vue/vue` | 40 |
| `@houdini-vue/vite` | 77 |
| `@houdini-vue/cli` | 25 |
| `@houdini-vue/router` | 3 |
| **Total** | **436** |

Completeness check result: 436 of 436 names present, 0 missing. The generated page has 436 data rows, all
with exactly four cells and no unescaped pipe.

## Example verification

Every fenced `ts`, `tsx` and `vue` block was extracted into `/tmp/hv-docs/verify/blocks/`, the workspace
packages were added as `paths` aliases, and the repo's own `tsc` and `vue-tsc` were run.

Harness: `/tmp/hv-docs/verify/tsconfig.json` (`.ts` blocks) and
`/tmp/hv-docs/verify/tsconfig.vue.json` (`.vue` plus `.ts`), both extending
`/tmp/hv-docs/verify/tsconfig.base.json`. Compiler options: `strict`, `noUncheckedIndexedAccess`,
`exactOptionalPropertyTypes`, `verbatimModuleSyntax`, `isolatedModules`, `moduleResolution: bundler`,
`target ES2023`. `noUnusedLocals` and `noUnusedParameters` are disabled so that illustrative snippets
(an import-only block and a value-shape block) compile; everything else matches the repo base config.
Aliases: `@houdini-vue/{core,runtime,vue,vite,cli,router}` to the workspace `src/index.ts`, `$houdini-vue`
to a stub generated barrel, `$houdini-vue/runtime` to a stub runtime shim. The stub models the Pokedex
documents and `$key` types with the shapes the compiler emits. Local modules imported by SSR and tutorial
examples (`App.vue`, `Sprite.vue`, `SpeciesPreview.vue`, `MoveDisplay.vue`, `server/handler.ts`,
`entry-server.ts`) are minimal stubs in the harness.

Command and result (reproducible with `bash /tmp/hv-docs/verify.sh`):

```
$ bash /tmp/hv-docs/verify.sh
--- compiled .ts blocks (tsc) ---
tsc exit: 0
--- compiled .vue + .ts blocks (vue-tsc) ---
vue-tsc exit: 0
--- skipped ---
router-01.ts
router-02.ts
router-03.vue
ssr-06.ts
```

36 fenced blocks were found; 32 compiled (24 `.ts` plus 8 `.vue`), 4 skipped. `vue-tsc` reported 11
compiled `.vue` files, which is the 8 doc blocks plus 3 harness component stubs.

One real defect was found and fixed during verification: the tutorial's `Info` example used
`form.id` on a masked `SpeciesPreview` reference. The generated type for an evolution-chain item is the
parent's own `id` and the fragment's `$key` (because the query selects `id` directly), so the harness stub
was corrected to model that. No documentation example is wrong as written.

## Skipped examples

| Block | Page | Reason |
| --- | --- | --- |
| `blocks/ts/router-01.ts` | `router.md` | Imports `vue-router/experimental` and `vue-router`. The package is not a dependency of this repo, and `router.md` is marked design only. |
| `blocks/ts/router-02.ts` | `router.md` | Imports `@houdini-vue/router`'s planned `queryLoader` plus app modules (`./+page`, `../client`) that do not exist. |
| `blocks/vue/router-03.vue` | `router.md` | Same as above, plus `./+page`. |
| `blocks/ts/ssr-06.ts` | `ssr.md` | Nuxt-shaped plugin using `defineNuxtPlugin` and `nuxtApp`; needs Nuxt types. The page states this inline ("requires Nuxt types"). |

Blocks compiled only because of the generated-artifact stub are not skipped; they are the `$houdini-vue`
imports in `getting-started.md`, `cache.md`, `ssr.md` and `tutorial-pokedex.md`. A project that has run
codegen resolves those for real. No block is documented as unrunnable.

## Spec vs code

Where the code disagrees with `spec/spec.md`, the documentation follows the code. Each row gives the spec
claim and the code.

| # | Claim in the spec | What the code does |
| --- | --- | --- |
| 1 | `HV4001 MissingRecordError` is a dev warning (`spec/spec.md:4636`, `:4697`). | `computeID` throws it in dev when an explicitly configured key set cannot be satisfied (`packages/runtime/src/cache/keys.ts:136`). The lifecycle stores the throw as the request failure and rethrows it, so it never becomes a warning. `docs/errors.md` documents the throw. |
| 2 | `HV4003 UnknownListError` is a warning (`spec/spec.md:4636`). | `ListManager.list(name)` throws it (`packages/runtime/src/cache/lists.ts:71`). `applyOperations` instead emits a `devWarn` and continues (`packages/runtime/src/plugins/mutation.ts`). Both behaviours are documented. |
| 3 | `HV4004 UnknownPaginationError` is a warning (`spec/spec.md:4636`). | Both exist: `Client.fetchNextPage`/`fetchPreviousPage` warn and return (`packages/runtime/src/client.ts:522`), while `cursorHandlers`' internal `requireRefetch` throws (`packages/runtime/src/cache/pages.ts:290`). |
| 4 | `HV4005 SnapshotVersionMismatchError` warns and the snapshot is ignored (`spec/spec.md:4636`). | `Cache.hydrate` throws it after validating the payload, and the cache is left untouched (`packages/runtime/src/cache/index.ts:858`). |
| 5 | `HV4007 MaskedFieldReadError` throws in DEV and returns `undefined` in production (`spec/spec.md:4703`). | The class exists (`packages/runtime/src/errors.ts:159`) but is constructed nowhere in `packages/runtime/src`. A masked read omits the field. |
| 6 | `HV4008 FrozenSnapshotError` throws in every build (`spec/spec.md:4704`). | The class exists (`packages/runtime/src/errors.ts:173`) but is constructed nowhere in `packages/runtime/src`. |
| 7 | The `buildEnd` hook does nothing (`spec/spec.md:4255`). | `buildEnd` runs `runBuildEnd`, which throws `VizeSeamError` when a `.vue` file with a `<gql>` block was not served (`packages/vite/src/plugin.ts:70`, `packages/vite/src/actions.ts:745`). |
| 8 | `@loading` on an empty selection set is `HV1011` (`spec/spec.md:3204`). | The compiler's `@loading` validation checks only that `count` is an integer literal and that the field is a list (`packages/core/src/validate.ts:616`). There is no empty-selection-set check. |
| 9 | `ambient.d.ts` declares `.gql` and `.graphql` imports (`spec/spec.md:1830`). | The emitter writes `declare module '*/<Name>.gql'` only, for `.gql` (`packages/core/src/emit.ts:1267`). `.graphql` has no ambient declaration. |
| 10 | `@prepend` and `@append` set the insert position (`spec/spec.md:3310`). | Only `@prepend` is tested; `@append` falls through to `defaultListPosition` (`packages/core/src/ir.ts:454`). Documented as a gap. |
| 11 | `queryPlugin` handles `kind: 'refetch'` cache messages, implying an emitter (`spec/spec.md:2202`, `:2739`). | `queryPlugin` consumes the branch and re-sends with `NetworkOnly`, but nothing in `packages/runtime/src` emits a `refetch` message. Only `kind: 'update'` is produced. |
| 12 | The options-object `queryLoader` "needs the D9 amendment" (`spec/spec.md:4944`, `:4546`). | `spec/decisions.md:178` already specifies that exact options object. The spec text is stale, not the code. `docs/router.md` notes this. |
| 13 | `SpeciesMove: { keys: ['name'] }` is required for correct move paging. | `spec/spec.md:4946` (row 34) and D4 declare it a verified no-op, and the code agrees: `SpeciesMove` has no `name` field. `docs/tutorial-pokedex.md` and `docs/limitations.md` document it as a no-op. |
| 14 | §2.1's authoritative value list for `@houdini-vue/runtime` (`spec/spec.md:94`) does not include the loading-frame helpers or `SubscriptionHandlers`. | The package now exports `LOADING_FRAME`, `markLoadingFrame`, `isLoadingFrame` and the `SubscriptionHandlers` type (`packages/runtime/src/index.ts:15`, `:79`). `docs/api-reference.md` documents all four. |
| 15 | §5.1 declares one `Client.subscribe` signature (`spec/spec.md:2069`). | `Client.subscribe` is overloaded with a third `handlers: SubscriptionHandlers<TData>` argument (`packages/runtime/src/client.ts:222`, `:228`). Additive; the documented one-argument form still works. |

Task-brief corrections: `spec/spec.md` §8 is "Vue API" (`:3358`), not the Pokedex example. The Pokedex
material is §3.3, §14.1, §15.2 and `research/pokedex-example-spec.md`.

## Not documented because it does not exist yet

- `@houdini-vue/router`: only `PlaceholderRouteStore`, `RouteLoader`, `createRouteLoader`. No
  `queryLoader`, `prefetch`, `QueryLoaderError`, `reroute` or `src/loader.ts`, and no `vue-router`
  dependency. `docs/router.md` is written against spec §11/D9 and marked "not yet implemented".
- The Pokedex UI: `apps/pokedex/src/**` is a placeholder shell. No documents, components, client module,
  `houdini-vue.config.ts`, `.houdini-vue/`, or `codegen` moon task. `docs/tutorial-pokedex.md` is marked
  and written against the app spec.
- Fragment arguments: `FragmentSpec.arguments` is always `{}`; `cloneFragmentName`/`canonicalJson` are
  exported but uncalled; `@arguments`/`@with` are reserved.
- `@append`'s distinct behaviour, `config.defaultListTarget` (because `@listTarget` is reserved),
  `Artifact.operations`, `Artifact.optimisticKeys`, `MutationOptions.stream`, a `CacheMessage`
  `kind: 'refetch'` emitter, and the `AnalyzerReason` value `'vize-not-installed'`.
- `MaskedFieldReadError` and `FrozenSnapshotError` throw paths.
- The persisted-query manifest, a second cache backend, a devtools panel, an editor language-service
  plugin, and `@defer`/`@stream` support.

All of the above are listed on `docs/limitations.md` with their current behaviour.
