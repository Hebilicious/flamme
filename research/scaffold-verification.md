# Scaffold guardrail verification (adversarial, empirical)

Verified on the scaffold at commit `0db18e8` with node 25.9.0 ambient / node 22.23.2 in moon tasks,
pnpm 11.7.0, moon 2.5.4, typescript 5.9.3, vitest 5.0.0, oxlint 1.82.0 + oxlint-tsgolint 7.0.2001,
vite 8.3.0, vue 3.5.42, vue-tsc 3.3.11.

Method: every verdict below was produced by running the real command with a transient probe file
copied in from `/tmp/hv-guardrails/`, then deleted. Tracked files were copied to `/tmp`, patched,
run, and restored (verified with `md5sum -c`). `apps/pokedex/server/**` and `apps/pokedex/moon.yml`
were being edited by another agent throughout; runs that touched them are labelled.

**Baseline before probing:** `moon run :typecheck` (7 cached, exit 0), `moon run :test` (7 completed,
exit 0), `moon run :build` (7 completed, exit 0), `moon run :lint` exit 1 (pokedex only, see F7).

## Guardrail table

| # | guardrail | test performed | command | verdict | evidence |
|---|---|---|---|---|---|
| 1a | package typecheck | transient `packages/core/src/__guardrail_bad.ts` with `const x: number = "s"` and `return unknown as string` | `moon run core:typecheck` | WORKS | `src/__guardrail_bad.ts(2,14): error TS2322: Type 'string' is not assignable to type 'number'.` / `(4,3): error TS2322` then `Process tsc failed: exit code 2`; run re-ran (hash `88e80cfd`), not cached |
| 1b | aggregate typecheck | same bad file | `moon run :typecheck` | WORKS | exit 1, `core:typecheck failed to run` while other 6 stayed cached |
| 1c | app typecheck uses vue-tsc | transient `apps/pokedex/src/BadScript.vue` (`const n: number = "s"` in `<script setup>`) | `moon run pokedex:typecheck` | WORKS | `src/BadScript.vue(2,7): error TS2322: Type 'string' is not assignable to type 'number'.` / `Process vue-tsc failed: exit code 2` (`.moon/tasks/application.yml:8-11` overrides `tsc` with `vue-tsc`) |
| 1d | app typecheck catches `<template>` errors | transient `BadTemplate.vue` with `{{ doesNotExist }}` | `moon run pokedex:typecheck` | WORKS | `src/BadTemplate.vue(7,9): error TS2339: Property 'doesNotExist' does not exist on type '{ count: number; ... }'`, exit 2 |
| 2a | oxlint: unused var | 4 probe files + 1 `.vue` in `packages/core/src` | `moon run core:lint` | WORKS | `eslint(no-unused-vars): Variable 'unusedLocal' is declared but never used` |
| 2b | oxlint: floating promise | same | `moon run core:lint` | WORKS | `typescript(no-floating-promises): Promises must be awaited... This unhandled promise-like value has type 'Promise<number>'` |
| 2c | oxlint: `any` leak | `const value: any = 'text'` | `moon run core:lint` | NOT ENFORCED | 0 errors for that file; `typescript/no-explicit-any` is absent from `.oxlintrc.json` (rule exists: `-D typescript/no-explicit-any` fires) |
| 2d | oxlint: `@ts-ignore` | `// @ts-ignore` above a broken line | `moon run core:lint` | NOT ENFORCED | 0 errors; `typescript/ban-ts-comment` not configured (rule exists: `-D typescript/ban-ts-comment` fires) |
| 2e | oxlint: `.vue` template problem | `v-for` without `:key` + `{{ missingInScript }}` + malformed template | `moon run core:lint`, `oxlint --type-aware <file>.vue` | NOT ENFORCED | 0 errors in all three cases; oxlint 1.82 ships 46 `vue` rules, none inspect template content (`vue/require-v-for-key` is unknown to it). Only `vue-tsc` covers templates (row 1d) |
| 2f | `--type-aware` really type-aware | call through a typed variable: `const loader: () => Promise<void> = async () => {}; loader();` | `oxlint --type-aware <file>` vs `oxlint --config <typeAware:false>` | WORKS | type-aware: `typescript(no-floating-promises) ... type 'Promise<void>'`, 227 rules, exit 1; typeAware:false: `0 warnings and 0 errors`, 202 rules, exit 0 |
| 3a | failing test fails the run | transient failing test in `packages/cli/test` | `moon run :test` | WORKS | `expect(1).toBe(2)` failure, `Process vitest failed: exit code 1`, aggregate exit 1 |
| 3b | coverage threshold on untested code | appended uncovered `uncoveredProbe()` to `packages/runtime/src/index.ts` | `moon run runtime:test` | WORKS | `ERROR: Coverage for lines (61.53%) does not meet global threshold (90%)` / functions 83.33 vs 90 / statements 61.53 vs 90 / branches 0% vs 85, exit 1. Thresholds `vitest.config.ts:65-70` = lines 90, functions 90, branches 85, statements 90 |
| 3c | coverage include honesty | never-imported `packages/cli/src/__guardrail_orphan.ts` | `moon run cli:test` | WORKS | file reported at `0 %` (lines 3-6 uncovered) and thresholds fail the run, so untested new code cannot hide |
| 3d | per-project vs aggregate | per-project runs | `moon run <p>:test` | WORKS (per-project) | each project runs the root config with `--project <p>` and its own `--coverage.include`, so the 90/90/85/90 gate is applied per project; `coverage/all` from `vitest.config.ts:60-70` is never produced (only `coverage/<project>/`) |
| 3e | app coverage gate (concurrent file) | `moon run :test` baseline | `moon run :test` | BROKEN (silent) | `pokedex:test` reported `All files 83.49 % stmts / 64.95 % branch / 96.42 % funcs / 82.91 % lines` and the aggregate still exited 0: the app task runs `apps/pokedex/server/vitest.config.ts` (`apps/pokedex/moon.yml:26-35`), which declares `include`/`exclude` but **no `thresholds`** |
| 4 | vitest type tests (`expectTypeOf`) | 3 deliberately wrong assertions in `packages/core/test/__guardrail_wrong.test-d.ts` | `moon run core:test` | BROKEN | `TS packages/core/test/__guardrail_wrong.test-d.ts (3 tests)` all pass, `Type Errors  no errors`, exit 0. Same file under `tsc -p <config including it>` gives 3 × `TS2349 This expression is not callable. Type 'ExpectNumber<string>' has no call signatures.` Root cause F1 |
| 5a | package build fails on compile error | bad file in `packages/core/src` | `moon run core:build`, `moon run :build` | WORKS | `Process tsc failed: exit code 1` for both (exit 2 / exit 1) |
| 5b | app build fails on compile error | `const broken: number = 'not a number'` in imported `apps/pokedex/src/counter.ts` | `moon run pokedex:build` | BROKEN | `vite v8.3.0 ... ✓ 15 modules transformed ... dist/assets/index-61aAbLIC.js 61.15 kB ... ✓ built in 356ms`, exit 0. `vite build` (`application.yml:12-25`) has `deps: ['^:build']` only, no typecheck dep |
| 5c | app bundle contains app code | inspect emitted output | `moon run pokedex:build` | WORKS | `dist/index.html 0.31 kB`, `dist/assets/index-Ct7ftpS6.js 61.14 kB (gzip 24.15 kB)`, `index-Ct7ftpS6.js.map 535.39 kB`; bundle contains `Pokedex` / `pokemon` / `Cached keys`, and the sourcemap lists `../../src/App.vue`, `../../src/counter.ts`, `../../src/main.ts`, `../../packages/{core,vue,runtime}/dist/index.js` |
| 6a | `moon run :test` runs all 7 | full run | `moon run :test` | WORKS | `Tasks: 7 completed` (cli, core, pokedex, router, runtime, vite, vue) |
| 6b | dependency targets | transient `deps: ['~:typecheck']`, then `deps: ['~:codegen']`, on `packages/cli/moon.yml` `build` | `moon run cli:build` | WORKS | existing target: `cli:typecheck (cached)` then `cli:build`, exit 0; missing target: `Error: task_builder::unknown_target / × Invalid dependency ~:codegen for task cli:build, target does not exist.` exit 1 |
| 6c | `hasher.walkStrategy: 'glob'` hashes gitignored inputs | gitignored `packages/core/src/__guardrail_probe.tsbuildinfo` (`git check-ignore` → `.gitignore:4:*.tsbuildinfo`) added, then modified | `moon run core:typecheck` | WORKS | run 1 ran, run 2 `(1 cached)`, run 3 after editing the ignored file **re-ran** (834ms → 58ms → 1s 44ms), so ignored files under an input glob are hashed |
| 6d | no false PASS from cache | source edit after a cached pass | `moon run core:typecheck` | WORKS | cached pass `cdf8a0e3`; after adding the bad file the task re-ran as `88e80cfd` and failed, never reported cached |
| 7 | node pin | transient `cli:nodeversion` task printing `process.version`/`execPath`; ambient shell; `pnpm exec` | `moon run cli:nodeversion`, `node --version`, `pnpm exec vitest --version` | PARTIAL | moon: `node v22.23.2 /home/heb/.proto/tools/node/22.23.2/bin/node`; ambient and `pnpm exec`: `v25.9.0`, `vitest/5.0.0 linux-x64 node-v25.9.0`. `proto status --json`: moon `config_source=/home/heb/GitHub/houdini-vue/.prototools`; node/pnpm `config_source=null`, versions 25.9.0/11.7.0 (PATH already has `.../node/25.9.0/bin` ahead of `~/.proto/shims`) |
| 8 | strict flags | `tsc --showConfig` + one probe per flag in `packages/core/src` | `tsc -p packages/core/tsconfig.json --showConfig`, `moon run core:typecheck` | WORKS | every flag present in the effective config and every probe errored: TS2379 (`exactOptionalPropertyTypes`), TS2322 `string \| undefined` (`noUncheckedIndexedAccess`), TS2366 (`noImplicitReturns`), TS6133 ×2 (`noUnusedLocals`/`noUnusedParameters`), TS18046 (`useUnknownInCatchVariables`), TS4114 (`noImplicitOverride`), TS7029 (`noFallthroughCasesInSwitch`), TS2564 + TS2322 null + TS7006 (`strict`), TS1484 (`verbatimModuleSyntax`) |
| 9a | `.vue` component tests | transient SFC + test importing it in `packages/vue` | `moon run vue:test` | BROKEN | `Error: Failed to parse source for import analysis because the content contains invalid JS syntax. Install @vitejs/plugin-vue to handle .vue files.` exit 1. The root `vitest.config.ts` registers no Vue plugin even though `@vitejs/plugin-vue` is installed (`package.json:26`) |
| 9b | packages can import `graphql` / `vue-router` | resolution + typecheck probe | `node -e require.resolve(...)` from `packages/*` | NOT ENFORCED / absent | `@vue/test-utils`, `vue-router`, `graphql` all `UNRESOLVED` from `packages/vue`; `graphql` resolves only from `apps/pokedex`; `jsdom` and `vitest` resolve |

## Findings

### BLOCKER 1 — vitest type tests are a silent no-op
`vitest.config.ts:27-30` enables `typecheck` for the `core` project but never sets `typecheck.tsconfig`.
With `--root ../..` vitest spawns `tsc --pretty false --noEmit --incremental --tsBuildInfoFile ...` with
**no `-p`**, so tsc loads the repo-root `tsconfig.json`, which is `{"files": [], "references": [...]}`
(`tsconfig.json:2-4`). `tsc -p tsconfig.json --listFiles` prints nothing. Result: `Type Errors  no errors`
for any `*-d.ts` test, forever.

Proof it is the config, not the assertions: with a one-line patch to the `project()` helper

```ts
typecheck: {
  enabled: name === 'core',
  include: [`${dir}/test/**/*.test-d.ts`],
  tsconfig: `${dir}/tsconfig.json`,   // <-- missing
},
```

`moon run core:test` failed with all three wrong assertions (`TypeCheckError: This expression is not
callable. Type 'ExpectNumber<Artifact>' has no call signatures.`, exit 1). The patch was reverted.
**Fix:** add `tsconfig: \`${dir}/tsconfig.json\`` to the `project()` typecheck block in `vitest.config.ts:27`.
Note `core/test/types.test-d.ts` currently asserts nothing detectable.

### BLOCKER 2 — the app's coverage gate does not exist (concurrently edited file)
`apps/pokedex/moon.yml:26-35` runs `vitest run --config server/vitest.config.ts --coverage`; that config
(`apps/pokedex/server/vitest.config.ts:44-49`) sets `include`/`exclude` but no `thresholds`, so
`moon run :test` passed with `All files 83.49 / 64.95 / 96.42 / 82.91` (stmts/branch/funcs/lines) against
the intended 90/90/85/90. This file is owned by the agent editing the app, so it is reported, not judged.
**Fix:** add `thresholds: { lines: 90, functions: 90, branches: 85, statements: 90 }` to the app's coverage
block (or have the app task use the root `vitest.config.ts`, which carries them).

### MAJOR 3 — packages cannot use Node builtins or `process`
`tsconfig.base.json:10` sets `"types": []`, and no package tsconfig re-adds node. A probe in
`packages/core/src` produced `error TS2307: Cannot find module 'node:fs' or its corresponding type
declarations.` and `error TS2591: Cannot find name 'process'. ... add 'node' to the types field in your
tsconfig.` The CLI and Vite slices (file writing, `process.cwd()`, `path`) will hit this immediately.
**Fix:** add `"types": ["node"]` to `packages/cli/tsconfig.json` and `packages/vite/tsconfig.json`
(and add `@types/node` as a devDependency of those packages for correctness under pnpm's strict layout).

### MAJOR 4 — the app build is not type-gated
`.moon/tasks/application.yml:12-25` makes the app build `vite build` with `deps: ['^:build']` only.
A real type error in imported `apps/pokedex/src/counter.ts` was bundled (`✓ 15 modules transformed`,
`index-61aAbLIC.js 61.15 kB`) and `moon run pokedex:build` exited 0. `moon run :build` therefore proves
nothing about app type correctness unless `:typecheck` also runs. **Fix:** add `~:typecheck` to the app
build task's `deps` (in `application.yml` or `apps/pokedex/moon.yml`).

### MAJOR 5 — no way to test `.vue` components
The root vitest config registers no Vue plugin, so any SFC import fails with `Install @vitejs/plugin-vue
to handle .vue files.` `@vue/test-utils` is not installed anywhere in the workspace. Both the `vue`
project (jsdom) and the app project are affected. **Fix:** `import vue from '@vitejs/plugin-vue'` and add
`plugins: [vue()]` to the root `defineConfig` in `vitest.config.ts` (project entries use `extends: true`),
and add `@vue/test-utils` to the root devDependencies.

### MINOR 6 — lint rules the slices will assume
`.oxlintrc.json:7-11` enables only `correctness`/`suspicious`/`perf`, so `typescript/no-explicit-any`
(row 2c) is off despite the config enabling `typescript/no-floating-promises` at line 31, and
`typescript/ban-ts-comment` (row 2d) is off so `@ts-ignore` passes. **Fix:** add
`"typescript/no-explicit-any": "error"` and `"typescript/ban-ts-comment": "error"` to `rules`.
Also note oxlint never inspects `.vue` template content (row 2e); template correctness depends entirely
on `vue-tsc`, so `moon run :lint` alone is not evidence about templates.

### MINOR 7 — the repo is not currently green under `:lint`
`moon run :lint` exits 1 on `pokedex:lint` (`server/handler.ts:165` `no-unused-vars` at the time of the
last run; 12 errors earlier). Concurrent edit, flagged so the parent does not read the red as scaffold rot.

### MINOR 8 — node pin is not enforced outside moon
`proto status --json` reports node `25.9.0` with `config_source: null` for this directory, and
`pnpm exec vitest --version` prints `node-v25.9.0`, while moon tasks run `v22.23.2`
(mechanism: `.moon/toolchains.yml:9-10` node toolchain + `.prototools`; moon is invoked through the proto
shim so it reads the repo pin). `.npmrc:2` sets `engine-strict=false`, so `engines: ">=22.12.0 <23"`
(`package.json:9-12`) does not block a direct `pnpm install`/`pnpm test` under node 25.
**Fix (optional):** `engine-strict=true`, or run project scripts through `proto run pnpm ...`.

### MINOR 9 — dead aggregate coverage config
`vitest.config.ts:60-70` declares `reportsDirectory: './coverage/all'` and repo-wide include globs, but
every task overrides `--coverage.include`/`--coverage.reportsDirectory`, so `coverage/all` is never
written (`ls coverage` → cli, pokedex, router, runtime, vite only). Harmless, but do not cite
`coverage/all` as evidence. `skipLibCheck: true` (`tsconfig.base.json:23`) is acceptable and does not
weaken first-party checking.

## Missing tooling for the slices

| need | status | impact |
|---|---|---|
| `@vue/test-utils` | not installed anywhere (`require.resolve` fails from root and from `packages/*`) | component mount/interaction tests impossible |
| Vue plugin in vitest | `@vitejs/plugin-vue@6.0.8` installed (`package.json:26`) but not registered in `vitest.config.ts` | SFC imports throw in tests |
| `graphql` | only `apps/pokedex/node_modules` (app dependency); unresolvable from all `packages/*` | `core`/`runtime` cannot import the reference implementation without adding a dependency |
| `vue-router` | not installed anywhere | `packages/router` cannot implement its adapter |
| node types in packages | root `@types/node` only, neutralised by `"types": []` | `packages/cli`/`packages/vite` cannot use `node:fs`/`path`/`process` |
| `jsdom` | installed at root (`30.0.1`) and resolvable from `packages/vue` | OK, no action |
| vitest typecheck for non-core projects | only `core` has `typecheck.enabled` | vue/router slices get no type-level tests; enabling them requires fixing BLOCKER 1 first |
| component coverage of the app | `apps/pokedex/src/**/*.ts` only (`apps/pokedex/moon.yml`) | `.vue` files are invisible to coverage |

## Tree cleanliness

Probe files were deleted and every patched tracked file was restored (verified by `md5sum -c`:
`packages/runtime/src/index.ts`, `vitest.config.ts`, `packages/cli/moon.yml` ×2,
`apps/pokedex/src/counter.ts`). Build artifacts containing probe names
(`packages/core/dist/__guardrail_bad.*`, `coverage/cli/lcov-report/__guardrail_orphan.ts.html`) were
removed and `moon run core:build` re-emitted a clean `dist`. `find . -name '*__guardrail*'` (excluding
`node_modules`/`.moon` cache) returns nothing. Final `git status --short`:

```
 M research/vue-graphql-prior-art.md
 M spec/decisions.md
 M spec/spec.md
?? apps/
?? research/fixture-api-report.md
?? research/verification-findings.md
?? research/scaffold-verification.md
?? spec/glossary.md
```

`research/scaffold-verification.md` (this file) is the only entry added by this verification. The other
entries pre-date it and belong to agents editing `research/`, `spec/` and `apps/` concurrently; no file
under `apps/pokedex/server/**` or `apps/pokedex/moon.yml` was modified by this work.
