# Harness defect fix report

Verified on the live tree with node 22.23.2 under moon (ambient node 25.9.0), pnpm 11.7.0,
moon 2.5.4, typescript 5.9.3, vitest 5.0.0, vue 3.5.42, vue-tsc 3.3.11, oxlint 1.82.0.
Every red state below was produced by running the real command with a transient probe, and each
probe was deleted afterwards. Nothing was committed; the tree is left dirty by design.

Scope note: no file under `apps/pokedex/**`, `spec/**` or `docs/**` was modified. `research/**` was
not modified either, except this report, which is the file I was asked to write.

## 1. [BLOCKER] vitest type tests were a silent no-op — FIXED

**Cause.** `vitest.config.ts` enabled `typecheck` for `core` without `typecheck.tsconfig`, so vitest
spawned `tsc --pretty false --noEmit --incremental ... -p <nothing>`; tsc loaded the repo-root
`tsconfig.json` (`files: []`) and reported zero errors for any `*-d.ts` suite.

**RED (before the fix, deliberately wrong assertion in `packages/core/test/types.test-d.ts`).**

```
$ moon run core:test
 ✓ |core|  TS  packages/core/test/types.test-d.ts (1 test)
 Test Files  2 passed (2)
Type Errors  no errors
Tasks: 1 completed
EXIT=0
```

The assertion in that file was `expectTypeOf(version).toBeNumber()` while `version` is a `string`.

**Fix.** `typecheck.tsconfig` is now mandatory in the `project()` helper, `enabled` is `true` for
every package project, and `checker` is selected per project (`vue-tsc` for `vue`).

**RED (same wrong assertion, with `tsconfig` wired).**

```
$ moon run core:test
 ❯ |core|  TS  packages/core/test/types.test-d.ts (1 test | 1 failed)
   × createArtifact returns an Artifact
TypeCheckError: This expression is not callable. Type 'ExpectNumber<string>' has no call signatures.
 ❯ packages/core/test/types.test-d.ts:9:25
task_runner::run_failed
  × Task core:test failed to run.
  ╰─▶ Process vitest failed: exit code 1
EXIT=1
```

**GREEN (wrong assertion replaced by real assertions on the existing public types).**

```
$ moon run core:test
 ✓ |core| packages/core/test/index.test.ts (2 tests) 12ms
 ✓ |core|  TS  packages/core/test/types.test-d.ts (3 tests)
 Test Files  2 passed (2)
      Tests  5 passed (5)
Type Errors  no errors
EXIT=0
```

**Decision: per-project `tsconfig`, not a dedicated typecheck project.** A dedicated project would
need its own `include`, its own checker, and its own entry in the moon `--project` argument of every
package (`moon run <p>:test` passes `--project <p>`), and the typecheck project would be a project
whose only job is to re-import every other project. The per-project `tsconfig` reuses the project's
own `lib`/`types` (DOM for `vue`, `types: ["node"]` for `cli`/`vite`) without a second config, and
`typecheck.include` stays scoped to that package's `test/**/*.test-d.ts`, so no project checks
another project's type tests.

**Decision: typecheck enabled for every package that exposes public types — core, runtime, vue,
router, vite, cli.** Each gained a `test/types.test-d.ts` asserting its real public surface, so the
guardrail is live in all six rather than in `core` alone. Type tests added:

| package | assertions |
|---|---|
| `core` | `version: string`, `Artifact` readonly `name`/`code`, `createArtifact` params and return |
| `runtime` | `createStore` return type, `RuntimeStore.get` → `Artifact \| undefined`, `keys` → `readonly string[]`, `seedStore` return |
| `vue` | `useStore` return `StoreHandle`, `keys: Ref<readonly string[]>`, `refresh: () => void` |
| `router` | `createRouteLoader` param/return, `RouteLoader.name`/`load` |
| `vite` | `houdiniVue` param `HoudiniVuePluginOptions` and return `Plugin`, `schemaPath: string` |
| `cli` | `run` param `RunOptions` and return `string`, `RunOptions.cwd: string` |

**Discovery: `--typecheck.checker=vue-tsc` is silently ignored by vitest 5.0.0.** Measured by
patching the `Typechecker.spawn` call in `vitest/dist` to log the spawn arguments, and confirmed by
the absence of `.vue` support when the flag was present. The checker is therefore selected in
`vitest.config.ts` (`checker: name === 'vue' ? 'vue-tsc' : 'tsc'`), which is the only working switch.
The instrumentation was reverted; `git status` shows no `node_modules` change (untracked anyway).

## 2. [BLOCKER, app-side] App coverage thresholds — root made authoritative, app change reported

**The app still has no coverage gate.** `apps/pokedex/server/vitest.config.ts` declares
`include`/`exclude` but no `thresholds`, and `apps/pokedex/moon.yml:test` uses
`options.mergeArgs: 'replace'`, so it also discards the threshold flags now inherited by the package
tasks. Confirmed in the resolved task graph:

```
$ moon query tasks --project pokedex | (test task args)
pokedex:test  args = ["run", "--config", "server/vitest.config.ts", "--coverage"]
```

**Root mechanism (implemented).** Two layers, so a project-local config cannot silently drop the
gate:

1. `vitest.config.ts` defines `COVERAGE_THRESHOLDS = { lines: 90, functions: 90, branches: 85,
   statements: 90 }` and uses it in `test.coverage.thresholds`.
2. `.moon/tasks/all.yml` repeats those numbers as `--coverage.thresholds.*` CLI arguments on the
   shared `test` task. CLI arguments win over any config file, including a project-local one.

**Proof the CLI layer is what enforces it.** `moon run cli:test -- --coverage.thresholds.lines 101`
over a 100 %-covered file:

```
$ moon run cli:test -- --coverage.thresholds.lines 101
All files |     100 |      100 |     100 |     100 |
ERROR: Coverage for lines (100%) does not meet global threshold (101%)
task_runner::run_failed
  × Task cli:test failed to run.
  ╰─▶ Process vitest failed: exit code 1
EXIT=1
```

**Proof the gate fires on real uncovered code (requested experiment).** Appended a transient
uncovered exported function to `packages/runtime/src/index.ts` (a package I own), ran, then restored
the file and verified with `md5sum -c` (OK):

```
$ moon run runtime:test
All files |   72.72 |        0 |   83.33 |   72.72 |
ERROR: Coverage for lines (72.72%) does not meet global threshold (90%)
ERROR: Coverage for functions (83.33%) does not meet global threshold (90%)
ERROR: Coverage for statements (72.72%) does not meet global threshold (90%)
ERROR: Coverage for branches (0%) does not meet global threshold (85%)
task_runner::run_failed
  × Task runtime:test failed to run.
  ╰─▶ Process vitest failed: exit code 1
EXIT=1

$ moon run runtime:test      # after restore
Tasks: 1 completed
EXIT=0
```

**Exact app-side change the orchestrator must relay to the app agent (one line, inside the
`coverage` block of `apps/pokedex/server/vitest.config.ts`):**

```ts
thresholds: { lines: 90, functions: 90, branches: 85, statements: 90 },
```

That is the one-line change. Optionally the app may instead repeat the four
`--coverage.thresholds.*` flags in `apps/pokedex/moon.yml`'s `test.args`, but since its `args` use
`mergeArgs: 'replace'` the config-file line is the smaller edit. Verified against the app's own
config without editing any app file:

```
$ (cd apps/pokedex && npx vitest run --config server/vitest.config.ts --coverage \
    --coverage.thresholds.lines=90 --coverage.thresholds.functions=90 \
    --coverage.thresholds.branches=85 --coverage.thresholds.statements=90)
All files        |   99.03 |     92.1 |     100 |      99 |
Tests  61 passed (61)
EXIT=0

$ ... --coverage.thresholds.lines=99.5
All files        |   99.03 |     92.1 |     100 |      99 |
ERROR: Coverage for lines (99%) does not meet global threshold (99.5%)
EXIT=1
```

Today the app sits at 99.03 / 92.1 / 100 / 99, i.e. above the intended gate, so adding the one line
makes the app green as well as gated.

## 3. [MAJOR] Packages cannot use Node builtins — FIXED, opt-in per package

`packages/cli/tsconfig.json` and `packages/vite/tsconfig.json` now set `"types": ["node"]`, and both
packages declare `@types/node@22.20.2` as a real devDependency (exact, matching the root pin) so the
types resolve under pnpm's strict layout. `tsconfig.base.json` keeps `"types": []`.

Per-package justification:

| package | node types | why |
|---|---|---|
| `cli` | yes | A Node program. Writes artifacts, reads documents, uses `process.cwd()`/`process.exit`; the spec requires `"types": ["node"] + @types/node` here. |
| `vite` | yes | A Vite plugin is Node-side build tooling: path resolution, `node:fs` schema watching, `process.env`. |
| `core` | no | Framework-agnostic compiler. It parses, validates and prints GraphQL (`graphql` only) and must stay runnable in a browser/worker context; the spec keeps it off node types. |
| `runtime` | no | Network layer and cache. Uses WHATWG `fetch`/`Map`/`AbortController`; a `node:fs` import here would be a design error, so it stays an error. |
| `vue` | no | Browser composables; adds DOM libs instead. |
| `router` | no | vue-router adapter; browser-only. |

**Proof the opt-in works** — `packages/cli/test/node-builtins.test.ts` and
`packages/vite/test/node-builtins.test.ts` import `node:fs/promises`, `node:path`, `node:os`,
`node:url` and touch `process.env`, and both typecheck and run:

```
$ moon run cli:test vite:test
 cli:test  |  ✓ |cli| packages/cli/test/node-builtins.test.ts (2 tests) 41ms
vite:test  |  ✓ |vite| packages/vite/test/node-builtins.test.ts (4 tests) 56ms
 cli:test  |  ✓ |cli|  TS  packages/cli/test/types.test-d.ts (2 tests)
vite:test  |  ✓ |vite|  TS  packages/vite/test/types.test-d.ts (2 tests)
 cli:test  |       Tests  5 passed (5)
vite:test  |       Tests  9 passed (9)
EXIT=0
```

**Proof it still fails where it must not be used** — transient `packages/runtime/src/__node_probe.ts`
(never committed, deleted after):

```
$ moon run runtime:typecheck
src/__node_probe.ts(1,26): error TS2307: Cannot find module 'node:fs/promises' or its corresponding type declarations.
src/__node_probe.ts(3,60): error TS2591: Cannot find name 'process'. Do you need to install type definitions for node? ...
task_runner::run_failed
  × Task runtime:typecheck failed to run.
  ╰─▶ Process tsc failed: exit code 2
EXIT=2
```

## 4. [MAJOR] `.vue` component tests were impossible — FIXED

- `@vitejs/plugin-vue` is registered in the root `vitest.config.ts` (`plugins: [vue()]`). Project
  entries use `extends: true`, so every project inherits it. Without the plugin the run fails with
  `Failed to parse source for import analysis because the content contains invalid JS syntax.
  Install @vitejs/plugin-vue to handle .vue files.`
- `@vue/test-utils@2.5.0` (exact, latest; peers `vue 3.x`, satisfied by the pinned `vue@3.5.42`) is
  a devDependency of `packages/vue`.
- `packages/vue` now typechecks its `.vue` files: `tsconfig.json` includes `src/**/*.vue` and
  `test/**/*.vue`, and both the `typecheck` task (`command: vue-tsc`) and the vitest checker
  (`checker: 'vue-tsc'`) are `vue-tsc`.

**Proof, real SFC with a prop, plus two reactivity tests** (`packages/vue/test/fixtures/Counter.vue`,
`packages/vue/test/component.test.ts`):

```
$ moon run vue:test
 ✓ |vue| packages/vue/test/index.test.ts (3 tests) 7ms
 ✓ |vue| packages/vue/test/component.test.ts (3 tests) 67ms
 Test Files  2 passed (2)
      Tests  6 passed (6)
Type Errors  no errors
All files |     100 |      100 |     100 |     100 |
EXIT=0
```

The three tests are: mount the SFC with props and assert rendered output (`Pikachu`, `3`); change a
prop with `setProps` and assert the re-render (`10`); click the button twice and assert both
re-renders (`1`, `2`). The displayed value is a `computed` over `props.start` plus local state,
because a plain `ref(props.start)` intentionally does not track later prop changes; that distinction
is documented in the fixture.

**`.vue` type errors fail the run** — transient `test/fixtures/BadProp.vue` (`const broken: string =
42`) plus a `*-d.ts` importing it:

```
$ moon run vue:test
TypeCheckError: This expression is not callable. Type 'ExpectFunction<DefineComponent<...>>' has no call signatures.
 ❯ |vue|  TS  packages/vue/test/badprop.test-d.ts (1 test | 1 failed)
TypeCheckError: Type 'number' is not assignable to type 'string'.
 ❯ packages/vue/test/fixtures/BadProp.vue:4:7
Test Files  1 failed | 2 passed (3)
EXIT=1
```

Both probes deleted; `packages/vue/test/fixtures/` now contains only `Counter.vue`.

Note on the first attempt: with the default `tsc` checker, a `.vue` import resolves to `any`, so
`expectTypeOf(BadProp).toBeFunction()` failed with `ExpectFunction<any>` and
`Cannot find module './fixtures/Counter.vue'`. That is what identified the checker as the missing
piece.

## 5. [MAJOR] The app build was not type-gated — FIXED

`.moon/tasks/application.yml` `build` now carries `deps: ['^:build', '~:typecheck']` in addition to
the existing `^:build`. `~:typecheck` is the project's own typecheck task, which the `application`
layer resolves to `vue-tsc` (`command: 'vue-tsc'`) plus the app's own `typecheck-server` dependency.
No app file was touched.

**Task graph proof:**

```
$ moon query tasks      # build deps per project
cli:build     -> []
core:build    -> []
pokedex:build -> ['runtime:build', 'vue:build', 'core:build', 'pokedex:typecheck']
router:build  -> []
runtime:build -> []
vite:build    -> []
vue:build     -> []
```

**Failing-typecheck-aborts-build proof.** No scratch app was needed: a transient type error was
placed in `apps/pokedex/test/__typegate_probe.test.ts`, which is inside the app's `vue-tsc` program
(`tsconfig.json` includes `test/**/*.ts`) but is not an input of the app's `build` task, so only the
gate could stop the build:

```
$ moon run pokedex:build
task_runner::run_failed
  × Task pokedex:typecheck failed to run.
  ╰─▶ Process vue-tsc failed: exit code 2
pokedex:typecheck | test/__typegate_probe.test.ts(5,11): error TS2322: Type 'number' is not assignable to type 'string'.
EXIT=2
```

`pokedex:build` never ran. Probe deleted, task restored to green:

```
$ moon run pokedex:build
pokedex:build | ✓ built in 1.04s
Tasks: 6 completed (4 cached)
EXIT=0
```

The first probe attempt lived in `packages/vue/test/`, which is outside the app's tsconfig program,
so the typecheck (correctly) did not see it. That is recorded here because it is useful: app
typecheck only covers the app's own tsconfig includes.

## 6. [MAJOR] `graphql` is not resolvable from packages — FIXED

`graphql@16.14.2` is now an exact dependency of `packages/core`. Version choice: 16.14.2 is the
latest stable **16.x** (`pnpm view graphql dist-tags` → `latest: 17.0.2`, `latest-16: 16.14.2`). 17.0.2
was deliberately not taken because `apps/pokedex` already pins `graphql: 16.14.2`, and splitting the
reference implementation across two majors inside one workspace would produce two `GraphQLSchema`
classes and cross-package `instanceof`/`validate` surprises. 16.14.2 is released and stable.

**Proof `import { parse } from 'graphql'` typechecks and runs inside a core test**
(`packages/core/test/graphql.test.ts`, parse / print / `buildSchema` + `validate` / artifact feed):

```
$ moon run core:test
 ✓ |core| packages/core/test/index.test.ts (2 tests) 20ms
 ✓ |core| packages/core/test/graphql.test.ts (4 tests) 53ms
 ✓ |core|  TS  packages/core/test/types.test-d.ts (3 tests)
      Tests  9 passed (9)
All files |     100 |      100 |     100 |     100 |
EXIT=0
```

`moon run core:build core:typecheck` also stays green with the new dependency.

## 7. [MINOR] oxlint rules — `no-explicit-any` and `ban-ts-comment` enabled; templates NOT enforceable

`.oxlintrc.json` gained:

```json
"typescript/no-explicit-any": "error",
"typescript/ban-ts-comment": ["error", {
  "ts-expect-error": "allow-with-description",
  "ts-ignore": "allow-with-description",
  "ts-nocheck": "allow-with-description",
  "ts-check": false,
  "minimumDescriptionLength": 10
}]
```

Both rule names exist in oxlint 1.82 (`oxlint --rules` lists `no-explicit-any` and `ban-ts-comment`
under the `typescript` plugin) and both need `--type-aware`, which the moon `lint` task already
passes.

**Proof each new rule fires** — transient `packages/core/src/__lint_probe.ts`:

```
$ npx oxlint --type-aware --deny-warnings packages/core/src/__lint_probe.ts
  x typescript(no-explicit-any): Unexpected `any`. Specify a different type.
   ,-[packages/core/src/__lint_probe.ts:2:33]
 2 | export function leaksAny(value: any): any {
   :                                 ^^^
  x typescript(no-explicit-any): Unexpected `any`. Specify a different type.
   ,-[packages/core/src/__lint_probe.ts:2:39]
  x typescript(ban-ts-comment): Include a description after the @ts-ignore directive ...
   ,-[packages/core/src/__lint_probe.ts:6:3]
Found 0 warnings and 3 errors.
EXIT=1
```

A documented suppression is accepted (same probe, `// @ts-expect-error: TS2322 - deliberate,
description is long enough.` → `Found 0 warnings and 0 errors.`), so the option block is understood
by oxlint rather than silently ignored. Probe deleted.

**Which rules matter for REQ-1.5.** `typescript/no-explicit-any` is the enforcement the spec names
(`spec/spec.md:149`), and it is now on. `typescript/ban-ts-comment` matters as the escape hatch:
without it a slice can silence any type error with `@ts-ignore`, which defeats both the `any` rule
and the typecheck gate; it is now on, with descriptions required. `typescript/no-unsafe-*` were not
enabled: they need type information about third-party (`graphql`, `vue`) values and would fire on
test code, and the spec asks only for the two rules above.

**`.vue` template rules cannot be enforced by oxlint 1.82 — stated explicitly.** `oxlint --rules`
shows 46 `vue` rules, all of them script/options rules (`no-dupe-keys`, `no-deprecated-*`, `valid-*`,
`require-prop-type-constructor`, …) and none of them inspect template content: there is no
`vue/require-v-for-key`, no `vue/no-unused-vars` for templates, no `vue/valid-v-for`. A transient
`packages/vue/test/fixtures/__lint_probe.vue` containing `v-for` without `:key`, an interpolated
identifier missing from `<script setup>`, and a malformed template produced **zero** oxlint errors
(`Found 0 warnings and 0 errors.`, 229 rules) while the file parses. Probe deleted.

Cheapest alternative, in order of cost:

1. **Already in place and free for `apps/pokedex`**: `moon run pokedex:build` now depends on
   `vue-tsc`, which typechecks templates (`Property 'doesNotExist' does not exist on type ...`,
   `scaffold-verification.md` row 1d). Template *type* correctness is therefore gated at build time.
2. **For template *lint* rules** (e.g. missing `:key`), the cheapest real option is `eslint-plugin-vue`
   in a small `@vue/eslint-config-typescript` flat config run as a second command in the `lint` task,
   or `npx eslint --no-eslintrc --plugin vue --rule '{"vue/require-v-for-key":"error"}'` if a
   standalone invocation is preferred. A grep-based check was considered and rejected: `v-for` and
   `:key` may sit on different lines or attributes, so a regex would produce false failures.
   No such rule is enabled here because adding a whole second linter is an orchestration decision,
   not a harness defect fix.

## 8. [MINOR] `pokedex:lint` — no longer failing (inter-agent state, not a defect)

At the end of this work `moon run :lint` exits 0, including `pokedex:lint`:

```
$ moon run :lint
pokedex:lint | Found 0 warnings and 0 errors.
pokedex:lint | Finished in 1.7s on 20 files with 229 rules using 22 threads.
Tasks: 7 completed (6 cached)
EXIT=0
```

The other agent fixed the file while this work ran. Note this is a moving target: the app is being
rewritten concurrently, so a red `pokedex:lint` later is that agent's state, not scaffold rot.

## Final gate status

Full-repo runs, after every change:

```
$ moon run :lint        → Tasks: 7 completed (6 cached)      EXIT=0
$ moon run :typecheck   → Tasks: 8 completed (8 cached)      EXIT=0
$ moon run :test        → Tasks: 7 completed (6 cached)      EXIT=0
$ moon run :build       → Tasks: 9 completed (8 cached)      EXIT=0
$ npx tsc -p tsconfig.tools.json   (vitest.config.ts)        EXIT=0
```

Package-scoped runs (the only reliable scoping syntax; `moon run 'packages/*:lint'` and
`moon run packages/core:typecheck` both fail with "No tasks found" / "unknown_id" because moon
targets are `<project-id>:<task>` and project globs are not target syntax — use project ids):

```
$ moon run cli:lint core:lint router:lint runtime:lint vite:lint vue:lint          EXIT=0
$ moon run cli:typecheck core:typecheck router:typecheck runtime:typecheck \
           vite:typecheck vue:typecheck                                            EXIT=0
$ moon run cli:test core:test router:test runtime:test vite:test vue:test          EXIT=0
$ moon run cli:build core:build router:build runtime:build vite:build vue:build    EXIT=0
$ moon run cli:format-check core:format-check router:format-check \
           runtime:format-check vite:format-check vue:format-check                 EXIT=0
```

Per-package test totals: core 9, vite 9, vue 8, cli 5, runtime 5, router 3 (39 tests, of which 14
are `*-d.ts` type tests across the six packages).

## Files changed

Modified: `vitest.config.ts`, `.oxlintrc.json`, `.moon/tasks/all.yml`, `.moon/tasks/application.yml`,
`packages/core/package.json`, `packages/core/test/types.test-d.ts`, `packages/cli/{package.json,
tsconfig.json}`, `packages/vite/{package.json,tsconfig.json}`, `packages/vue/{package.json,moon.yml,
tsconfig.json}`, `pnpm-lock.yaml`.

Added: `packages/*/test/types.test-d.ts` (all six), `packages/core/test/graphql.test.ts`,
`packages/cli/test/node-builtins.test.ts`, `packages/vite/test/node-builtins.test.ts`,
`packages/vue/test/component.test.ts`, `packages/vue/test/fixtures/Counter.vue`.

Not changed: `apps/pokedex/**`, `spec/**`, `docs/**`, `research/**` (other than this report),
`tsconfig.base.json` (kept at `"types": []`), root `package.json` (the root already had
`@vitejs/plugin-vue` and `@types/node`; `@vue/test-utils` and `graphql` are declared by the packages
that use them, not by the root).

## Remaining gaps (not fixable inside my scope)

1. `apps/pokedex/server/vitest.config.ts` has no `thresholds`, and its `test` task replaces `args`.
   One-line app-side fix in §2. Until then `moon run :test` passing proves nothing about app
   coverage.
2. `.vue` template lint rules are unavailable in oxlint 1.82; `vue-tsc` covers template types only
   (§7).
3. `vue-router` is still absent from the workspace, so `packages/router` cannot implement its
   adapter yet. That is a missing dependency for a later slice, not one of the eight defects.
