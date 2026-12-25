# FLM-191: Static Detection of Selected-but-Unread Fragment Fields

Throwaway prototype for [FLM-191](http://quadratique.localhost/issues/FLM-191). Not production code; nothing in `packages/` imports this directory, and it is intentionally outside workspace `moon` / `tsconfig.json` gates (per `.agents/skills/prototype/SKILL.md`, capture on a throwaway branch out of `main` and promote only the validated decision into production issues).

## Decision This Prototype Settles

Can Flamme exploit its 1:1 component-fragment ownership (`FLM1075`/`FLM1076`), the Rust usage index (`FLM-178`), and TypeScript 7.1 + `@vue/content-mapper` to detect selected-but-unread fragment fields with low enough false-positive noise and acceptable latency to ship as an opt-in diagnostic?

**Verdict: Conditional GO.** Ship as an opt-in, TypeScript-7-backed check (`escape-aware-nonkey` default) — **not** inside default Rust `flamme check`. Naive symbol-reference lookup has a **57.1% false-positive rate** (16 FP / 28 reported) on real workspace apps and is unusable. Adding contextual structural-forwarding alignment, union-branch matching, opaque-escape detection, and GraphQL minimal-subselection suppression drops false positives to **0 / 12 (100.0% precision)** across all 36 real fragments (282 fields) in `apps/pokedex`, `apps/storefront`, and `apps/docs`, and **100.0% precision / 100.0% recall** on the 20-case synthetic stress suite — catching **4 genuinely dead fields** and **8 redundant explicit cache keys** in production workspace apps.

## Run the Prototype

From the repository root (after `moon run core:native core:build content-mapper:build pokedex:codegen storefront:codegen docs-app:codegen docs-app:content`):

```sh
node --experimental-strip-types prototypes/flm-191-unread-fragment-fields/run.ts --variant all --stress
```

Flags:

- `--variant naive-ts7 | escape-aware-ts7 | escape-aware-nonkey | all` (default: `all`)
- `--stress` runs the isolated 20-case synthetic precision/recall suite under `.tmp/` and cleans it up afterward
- `--json` outputs machine-readable JSON reports

Standalone checks (outside workspace `moon` gates):

```sh
pnpm exec oxlint --deny-warnings prototypes/flm-191-unread-fragment-fields
./node_modules/.bin/tsc --ignoreConfig --noEmit --target ES2023 --module ESNext --moduleResolution Bundler --strict --skipLibCheck --allowImportingTsExtensions --types node prototypes/flm-191-unread-fragment-fields/run.ts prototypes/flm-191-unread-fragment-fields/analyzer.ts prototypes/flm-191-unread-fragment-fields/stress-suite.ts
```

## Architecture

1. **Fragment & field discovery (Rust `FLM-178` + `FLM1075`/`FLM1076`):** `analyzeSchemaUsage` enumerates every authored fragment selection with exact GraphQL `line`/`column`, `parentType`, schema `coordinate`, and `alias`, automatically excluding compiler-injected cache keys and `__typename`. `resolveFragmentOwnerFromDisk` maps each colocated `.gql` file to its single owning `.vue` component; `<fragment lang="graphql">` blocks are owned by their enclosing `.vue` file.
2. **Type-checked Vue + GraphQL program (TypeScript 7.1 `typescript/async`):** `new API({ cwd, runExternalCode: true })` loads the app's `tsconfig.json`, invoking `@vue/content-mapper` (with `@flamme-graphql/content-mapper/vue-plugin`) and `@flamme-graphql/content-mapper` in-process so `<script>`, `<template>`, `.gql` files, and `<fragment>` blocks share one virtual TypeScript AST and `Checker`.
3. **Three variants compared:**
   - `naive-ts7`: queries `languageService.getReferencedSymbolsForNode` on every `$data` field `PropertySignature` (excluding aliased `@as(...)` fragment spreads) and flags fields with 0 references in the owning `.vue` file.
   - `escape-aware-ts7`: adds five static passes on top of `naive-ts7`:
     1. **Subfolder helper reads (`FLM1076`):** counts references in non-test helpers inside a single-component folder (e.g., `Sprite/sprite-url.ts`).
     2. **Type-only reference filtering:** ignores references inside type positions (`type X = Frag$data['field']`).
     3. **Branch-unwrapped & indexed reads:** unwraps `??`, `||`, `&&`, and `?:` receivers (fixing TypeScript's structural subtype reduction on identical anonymous object types and `@loading`/`@defer` union containers) plus `obj[key]` element accesses (narrow string-literal unions vs wide `string`).
     4. **Contextual structural-forwarding & opaque-escape alignment:** walks value expressions flowing into component props, call arguments, and object spreads (`{ ...x }`, Vue `v-bind="x"`), aligning the value type against the contextual target type:
        - Pure masked `$key` targets (`{ " $fragments": ... }` only) suppress **nothing**.
        - Concrete structural interfaces (`RosterGroup`, `HeldItem`, `Model`, child `defineProps`) suppress **only** the specific properties demanded by the target type, still flagging extra unused sibling fields.
        - Opaque sinks (`any`, `unknown`, `object`, index signatures, `{ ...x }`, `v-bind`, `JSON.stringify`, `Object.keys`) suppress the escaped subtree.
     5. **GraphQL minimal-subselection & dead-subtree deduplication:** suppresses a sole leaf child under an active parent object when the parent has no spreads (e.g. `members { id }` for `members.length`), and collapses children of an already-unread parent object onto one diagnostic.
   - `escape-aware-nonkey`: `escape-aware-ts7` plus suppression of explicit cache-key fields (`types[T].keys` or default `id`) and `__typename` that Flamme's compiler auto-injects.

## Measured Results: Real Workspace Apps

Corpus: **36 component fragments**, **282 authored field selections** (221 leaves, 61 containers) across `apps/pokedex` (29 fragments, 252 fields), `apps/storefront` (0 fragments, 2 route queries), and `apps/docs` (7 fragments, 30 fields).

| Variant               | Reported | True Positives                | False Positives |  Precision | Rust Time | TS 7.1 Time |
| --------------------- | -------: | ----------------------------- | --------------: | ---------: | --------: | ----------: |
| `naive-ts7`           |       28 | 12 (4 dead + 8 explicit keys) |              16 |  **42.9%** |     144ms |     4,519ms |
| `escape-aware-ts7`    |       12 | 12 (4 dead + 8 explicit keys) |               0 | **100.0%** |      29ms |     6,176ms |
| `escape-aware-nonkey` |        4 | 4 (4 dead non-key fields)     |               0 | **100.0%** |      29ms |     5,255ms |

> Note: Rust time on `naive-ts7` includes first-call config/worker warmup; subsequent runs measure ~25–29ms across all 3 apps. TS 7.1 wall-clock time is ~3.5–5.0s for `apps/pokedex` (29 fragments) and ~1.2s for `apps/docs` (7 fragments). Precision figures reflect manual ground-truth auditing of all 28 naive candidates against each owning component and cited child/helper file; reproduce the raw output with `run.ts --variant all --stress`.

### Ground-Truth Audit of All 28 Naive Candidates

#### 1. Genuinely Dead Non-Key Fields (4 True Positives — reported by all variants)

| App       | Fragment         | Field Path                        | Location                                 | Verified Reason                                                                          |
| --------- | ---------------- | --------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------- |
| `pokedex` | `AbilityHolders` | `speciesCount`                    | `src/components/AbilityHolders.gql:3:3`  | Component renders `props.count`, never reads `data.value.speciesCount`.                  |
| `pokedex` | `MoveLearners`   | `learnerCount`                    | `src/components/MoveLearners.gql:3:3`    | Component renders `props.count`, never reads `data.value.learnerCount`.                  |
| `pokedex` | `PartyPreview`   | `teams.members.moves.damageClass` | `src/components/PartySheet.vue:25:9`     | Only passes `move` to `<MoveChip>` (`MoveTag$key`), which selects its own `damageClass`. |
| `docs`    | `SiteNav`        | `nav.items.group`                 | `src/components/SiteNav/SiteNav.gql:9:7` | Component reads `title`, `slug`, `path`; never reads `item.group`.                       |

#### 2. Redundant Explicit Cache-Key Selections (8 True Positives — reported by `escape-aware-ts7`, suppressed by `escape-aware-nonkey`)

Flamme's compiler automatically injects `types[T].keys` (default `id`) into compiled selections, so these fields are neither read by the component nor required for cache normalization:

- `apps/pokedex`: `MemberChampionsLearnset.id`, `MemberTraining.id`, `MoveLearners.slug`, `PartyBoard.teams.members.id`, `SpeciesPreview.id`, `SpeciesTypes.id`
- `apps/docs`: `ArticleBody.slug`, `SiteNav.nav.items.slug`

#### 3. Naive False Positives Eliminated by Escape Analysis (16 False Positives -> 0 FP)

| Root Cause                                     | Count | Real Examples in Workspace Apps                                                                                                                                                                                                                                                                                              | How `escape-aware-ts7` Resolves It                                                                                                                                |
| ---------------------------------------------- | ----: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Structural child prop / helper forwarding**  |    10 | `AbilityHolders.species.{id,name}` & `MoveLearners.learners.{id,name}` -> `<SpeciesRoster :groups="groups">`; `SpecimenMedia.{base_stats,baseStatTotal}` -> `<HoloSpecimenCard>`; `SpecimenMedia.media.models3d.{form,label}` -> `<Specimen3DStudio>`; `PartyBoard`/`PartyPreview` `item.megaSpecies` -> `heldItemWarning()` | Recursive type alignment between value type and contextual target type (`RosterGroup`, `HeldItem`, child props), skipping pure `" $fragments"` keys.              |
| **GraphQL minimal sub-selection**              |     3 | `TeamRail.teams.members.id` (`team.members.length` needs `{ id }`); `PartyBoard`/`PartyPreview` `item.megaSpecies.id` (truthiness check needs `{ id }`)                                                                                                                                                                      | Suppresses sole leaf child of an active parent object with 0 fragment spreads (or escaped via `HeldItem.megaSpecies: object \| null`).                            |
| **Whole-object serialization / introspection** |     2 | `ProofChildCache.title` (`JSON.stringify(current)`); `ProofMaskChild.slug` (`Object.keys(current)`)                                                                                                                                                                                                                          | Detects opaque target types (`any`, `object`) and built-in introspection calls.                                                                                   |
| **TS structural subtype reduction on unions**  |     1 | `EvolutionFamily.evolutionEdges.heldItem.slug` in `(edge.item ?? edge.heldItem)?.slug` (`EvolutionChain.vue:141`)                                                                                                                                                                                                            | Unwraps nullish, logical (`&&`, OR), and ternary (`?:`) receivers so identical anonymous `{ readonly slug: string }` branches keep distinct `$data` declarations. |

## Measured Results: 20-Case Synthetic Stress Suite

Covers edge cases absent or rare in the workspace apps (`{ ...data }`, Vue `v-bind="data"`, aliases, union inline fragments, `__typename`, `@loading` + `@defer`, partial structural forwarding with an extra dead field, masked `$key` forwarding with a dead field, dynamic bracket indexing `data.value?.[props.field]`, type-only `Frag$data['subtitle']`, and dead nested subtrees):

| Variant               |  TP |  TN |  FP |  FN |  Precision |     Recall | TS 7.1 Time |
| --------------------- | --: | --: | --: | --: | ---------: | ---------: | ----------: |
| `naive-ts7`           |   9 |   3 |   7 |   1 |  **56.3%** |  **90.0%** |       343ms |
| `escape-aware-ts7`    |  10 |  10 |   0 |   0 | **100.0%** | **100.0%** |       425ms |
| `escape-aware-nonkey` |   8 |  12 |   0 |   0 | **100.0%** | **100.0%** |       357ms |

Key synthetic findings:

- **`@loading` + `@defer` breaks naive references:** Accessing `data.value?.metrics?.views` when `metrics` has type `{ views: number | LoadingType; ... } | LoadingType | undefined` returns 0 hits from naive `languageService.getReferencedSymbolsForNode`, causing a false positive that branch-unwrapped union matching fixes.
- **Partial structural forwarding preserves recall:** Forwarding `data.author` (`{ name, bio }`) to `<AuthorBadge :author="data.author" />` (which expects `{ name: string }`) suppresses `author.name` while still reporting `author.bio` as unread.
- **Masked `$key` forwarding preserves recall:** Forwarding `data.author` (`{ bio, ...MaskedChild }`) to `<MaskedChild :author="data.author" />` (`MaskedChild$key`) still reports `author.bio` as unread.
- **Vue `v-bind="data"`:** `@vue/content-mapper` lowers `v-bind="data"` into a spread in virtual TS, which opaque-escape analysis catches automatically with 0 false positives.

## Known Fundamental Limits

Even with `escape-aware-nonkey`, three static-analysis limits remain by design:

1. **Cross-component structural over-declaration (false negative):** If a child component declares `defineProps<{ item: { name: string; unused: string } }>()` and never reads `props.item.unused`, component-local escape analysis trusts the child's prop contract and suppresses `unused` in the parent.
2. **Opaque escape suppression bias (false negative):** Passing fragment data to `{ ...data }`, `v-bind="data"`, `JSON.stringify`, `Object.keys`, or any `any`/`unknown`/`Record<string, unknown>` sink suppresses unread warnings for that subtree rather than risking false positives.
3. **Destructured-but-unused locals (out of scope):** `const { unused } = data.value` reads `.unused` at runtime; flagging the dead local binding belongs to `noUnusedLocals` / `oxlint` (`no-unused-vars`).

## Go / No-Go Design Proposal

### Verdict: Conditional GO (opt-in TypeScript-7-backed diagnostic)

| Dimension           | Recommendation                                                                                                                                                                                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Where it runs**   | Opt-in CLI / CI / MCP check (e.g. `flamme check --unread-fields` or `flamme audit`), **never** in default `flamme check`.                                                                                                                                                                                     |
| **Why not default** | Rust `flamme check` runs in ~20–50ms with zero Node/TS7 runtime dependency. This pass requires TypeScript 7.1 + `@vue/content-mapper` and takes ~1.2–5s per app (~100× slower).                                                                                                                               |
| **Default mode**    | `escape-aware-nonkey` — suppresses compiler-auto-injected cache keys (`types[T].keys` / `id`) and `__typename` by default to prevent churn on intentional key annotations.                                                                                                                                    |
| **Opt-in key mode** | `--include-keys` (or `diagnostics.unreadFragmentFields: { includeKeys: true }`) enables `escape-aware-ts7` to flag redundant explicit cache keys.                                                                                                                                                             |
| **Diagnostic code** | Allocate next unused compile-time `FLM1xxx` codes (currently `FLM1079` for opt-in warning unread fragment field, optional `FLM1080` info for redundant explicit cache key; `FLM1078` is the highest existing `FLM1xxx` code), defaulting to `'off'` in `flamme.config.ts` until proven across external repos. |
| **Prerequisites**   | Project must use `typescript >= 7.1` with `@vue/content-mapper` + `@flamme-graphql/content-mapper` configured in `tsconfig.json` and `fragmentOwnership !== 'off'`. Fail with a clear actionable message when those mappers are absent.                                                                       |
| **Editor / LSP**    | Do **not** spawn a second TS 7.1 process from `flamme-lsp`. If IDE diagnostics are desired later, run as an on-demand code action or TS 7.1 language-service plugin sharing the editor's warm TS 7.1 server.                                                                                                  |

### Suggested Follow-Up Split (If Approved)

1. **Core analyzer + CLI opt-in (`@flamme-graphql/core` + `@flamme-graphql/cli`):** Extract the escape-aware TS 7.1 analyzer into an opt-in module (`analyzeUnreadFragmentFields`), wire `flamme check --unread-fields` (and `FLM1079` warning diagnostic + `schema.unreadFields` MCP capability), add regression fixtures for every case in `stress-suite.ts`, and document in `apps/docs/content/agents-and-ci.md` and `apps/docs/content/errors/FLM1079.md`.
2. **Cleanup of the 4 dead fields found by this prototype:** Separate tiny PR removing the 4 verified dead selections (`AbilityHolders.speciesCount`, `MoveLearners.learnerCount`, `PartyPreview.teams.members.moves.damageClass`, `SiteNav.nav.items.group`) from `apps/pokedex` and `apps/docs`.
