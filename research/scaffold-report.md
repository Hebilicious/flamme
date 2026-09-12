# Scaffold report: `houdini-vue` TypeScript monorepo

Author: implementation subagent (scaffolding slice). Status: all gates green, nothing committed by me
(see "Root commit" below).

## Versions pinned

`.prototools` (proto 0.62.0):

| Tool | Version | Note |
| ---- | ------- | ---- |
| node | `22.23.2` | Node 25.9.0 is installed but **unusable here**: `vitest@5` declares `engines.node: ^22.12.0 \|\| ^24.0.0 \|\| >=26.0.0` |
| pnpm | `11.7.0` | pre-installed, `engines.node >=22.13` |
| moon | `2.5.4` | was unpinned; installed with `proto install moon 2.5.4`, pinned with `proto pin moon` |

Root `package.json` devDependencies (exact, no carets): `typescript 5.9.3`, `vitest 5.0.0`,
`@vitest/coverage-v8 5.0.0`, `vite 8.3.0`, `vue 3.5.42`, `@vitejs/plugin-vue 6.0.8`,
`vue-tsc 3.3.11`, `oxlint 1.82.0`, `oxlint-tsgolint 7.0.2001`, `prettier 3.9.6`, `jsdom 30.0.1`,
`@types/node 22.20.2`. Internal edges use `workspace:*`.

Two deliberate "not latest" picks:

- **TypeScript 5.9.3, not 7.0.2.** `vue-tsc@3.3.11` resolves `typescript/lib/tsc`, a subpath TS 7
  removed from its exports map, so it dies with `ERR_PACKAGE_PATH_NOT_EXPORTED`
  ([vuejs/language-tools#5381](https://github.com/vuejs/language-tools/issues/5381)). Reproduced in a
  scratch project before pinning. TS 5.9.3 is the last JS-based release and keeps `vue-tsc` working.
  `oxlint --type-aware` is unaffected: `tsgolint` builds programs with its own bundled `typescript-go`,
  it only requires the tsconfig to avoid options TS 7 removed (no `baseUrl` here).
- **Node 22 LTS, not 25.** See above. `moon run …` tasks execute on 22.23.2 regardless of the outer
  shell: `.moon/toolchains.yml` pins `node.version` and moon prepends it (verified, `vite` crash
  output reported `Node.js v22.23.2` while the shell ran v25.9.0).

## moon conventions (v2, not v1)

`.moon/tasks/all.yml` is the v2 replacement for v1's `.moon/tasks.yml`: no `inheritedBy`, inherited by
every project, and it holds `fileGroups`, `implicitInputs` and all five task definitions
(`build`, `test`, `typecheck`, `lint`, `format`, `format-check`). `.moon/tasks/application.yml` uses
v2's configuration-based inheritance (`inheritedBy.layers: ['application']`) for the app-only
overrides: `vue-tsc` for typecheck, `vite build` with `deps: ['^:build']` and
`options.mergeArgs: 'replace'`. Also v2-only: `.moon/toolchains.yml` (plural, was `toolchain.yml`),
`vcs.client`, `hasher.walkStrategy`, simple `command` + `args` (no shell chaining), `taskOptions`.
Per-project `moon.yml` files carry only what differs (the vitest `--project` and coverage globs).

`javascript.inferTasksFromScripts: false` keeps moon.yml the single source of task truth, and
`syncProjectWorkspaceDependencies: false` stops moon rewriting manifests.

## Build, typecheck, test, lint, format choices

- **TypeScript.** `moduleResolution: "bundler"` with `module: "ESNext"`, justified because every
  consumer is a bundler (Vite, Vitest) or `tsc` itself, while `verbatimModuleSyntax` +
  `isolatedModules` + explicit `.js` extensions on relative imports keep the emitted ESM valid for
  plain Node (verified: `import('./packages/cli/dist/index.js')` runs on Node 22 and resolves
  `@houdini-vue/core` through `exports`). Strictness: `strict`, `noUncheckedIndexedAccess`,
  `exactOptionalPropertyTypes`, `noImplicitOverride/Returns`, `noUnusedLocals/Parameters`,
  `moduleDetection: "force"`.
  - `tsconfig.base.json` (root) + per-package `tsconfig.json` (dev/typecheck, `noEmit`, includes
    `src` + `test`) + per-package `tsconfig.build.json` (composite, `declaration`, `outDir: dist`,
    `paths: {}`) with project `references`. The root `tsconfig.json` is a `files: []` solution file
    referencing every build config; `tsc --build` therefore builds in dependency order.
  - Why two configs per package: `tsconfig.base.json` maps `@houdini-vue/*` to package **sources**
    (so typecheck, oxlint and editors need no prior build), and a composite project may not include
    files outside its `rootDir`, so build configs reset `paths` to `{}` and resolve dependencies
    through `node_modules` → `dist` (built first by `references`).
  - The app is not in the solution file: it is non-composite and builds with Vite, typechecks with
    `vue-tsc`.
- **Tests: vitest 5 with a root `test.projects` config** (7 inline projects: 5 libraries, `router`,
  and `pokedex`), each with its own environment (`node`, or `jsdom` for `vue`/`pokedex`) and its own
  test glob. `resolve.alias` in the same config points `@houdini-vue/*` at sources, so tests need no
  build. Coverage: v8, thresholds `lines 90 / functions 90 / statements 90 / branches 85`; currently
  100% on every project. `coverage` is a root-only option in vitest 5 (`NonProjectOptions`), so
  per-project `--coverage.include` / `--coverage.reportsDirectory` are passed on the CLI by
  moon.yml, which also keeps the six parallel runs from fighting over vitest's coverage lock.
  `expect` type testing is enabled for `core` (`test/types.test-d.ts`, `expectTypeOf`, runs with
  `Type Errors  no errors`).
- **Lint: oxlint with type-aware rules.** `oxlint@1.82.0` + `oxlint-tsgolint@7.0.2001`,
  `options.typeAware: true`, categories `correctness`/`suspicious` = error, `perf` = warn, plugins
  eslint/typescript/unicorn/import/oxc/promise/node/vitest/vue, and `--deny-warnings` in the gate.
  Type-aware linting went stable on 2026-07-22 (59/61 typescript-eslint type-aware rules) and needs
  one JSON config instead of an eslint flat-config graph; it caught a real
  `typescript/no-unsafe-type-assertion` in my own first draft of the Vite plugin test.
- **Format: prettier** (`printWidth: 100`, single quotes). Not `oxfmt`: it is at `0.67.0` and this
  repo formats `.vue` SFCs. `pnpm format` / `pnpm format:check` run prettier at the repo root (the
  authoritative check, root config + root ignore file); `moon run :format` / `:format-check` run it
  per project with `--config`/`--ignore-path` pointed at the root files, because prettier's default
  ignore lookup does not search parent directories.
- **Skipped: `.changeset/`.** Nothing is published and `private: true` is set on every package, so
  changesets would be pure friction right now.

## Gates

| Gate | Command | Result |
| ---- | ------- | ------ |
| lint | `moon run :lint` | PASS, 7 tasks, `Found 0 warnings and 0 errors` x7 |
| typecheck | `moon run :typecheck` | PASS, 7 tasks (the app via `vue-tsc`) |
| test | `moon run :test` | PASS, 7 tasks, 13 tests (12 + 1 type test), 100% coverage everywhere |
| build | `moon run :build` | PASS, 7 tasks, `tsc --build` for 6 libraries + `vite build` for the app |
| (all four) | `moon run :lint :typecheck :test :build --force` | PASS, `Tasks: 28 completed`, 5s |
| format | `moon run :format-check`, `pnpm format:check` | PASS, `All matched files use Prettier code style!` |

Root proxies: `pnpm lint`, `pnpm typecheck` (= `moon run :typecheck && tsc -p tsconfig.tools.json`),
`pnpm test` (= `moon run :test`, which is `vitest run … --coverage` per project, never watch mode),
`pnpm build`, `pnpm check` (all four in one pipeline). All four were run under a Node 25 shell and
still passed, since moon pins Node 22 for task processes.

Direct invocations outside moon (e.g. `pnpm exec vitest run`, `pnpm exec tsc -b`) need the pinned
Node on `PATH` (`proto activate`, or `~/.proto/tools/node/22.23.2/bin` first). Note this harness
session exports `PROTO_NODE_VERSION=25.9.0`, which overrides `.prototools`; that env var must be
unset or overridden for proto shims to resolve 22.23.2.

## Deviations from the brief, with reasoning

1. **One empty root commit exists** (`chore: initialize repository for moon vcs integration`).
   moon 2.5.4 calls `git rev-parse HEAD` during workspace loading and hard-fails
   (`fatal: ambiguous argument 'HEAD'`) on a repo with no commits; no config or env var disables VCS.
   The commit contains **zero files** — every scaffold file is still untracked (`git status` shows
   `??` for all of them), so the tree is as dirty as before and nothing is committed for review.
   Without it, no `moon run` command works at all. Deleting it (`git update-ref -d HEAD`) re-breaks
   every gate.
2. **`hasher.walkStrategy: 'glob'`** in `.moon/workspace.yml`. moon's default `vcs` strategy lists
   files with git, which returns nothing while the scaffold is untracked; `glob` hashes the real
   files. Can be reverted once the scaffold is committed.
3. **Added `@houdini-vue/router`** even though my brief listed five packages. `spec/decisions.md` D1
   (orchestrator-owned) names it as one of the packages; it is a copy of the library placeholder
   pattern (`createRouteLoader`), no `vue-router` dependency yet.
4. **Node 22 instead of Node 25**, per the brief's fallback clause: `vitest@5` outright excludes
   Node 25. `jsdom@30` also requires `^22.22.2`, which is why 22.23.2 rather than an older 22.x.
5. **`pnpm typecheck` is compound** (`moon run :typecheck && tsc -p tsconfig.tools.json`) so that the
   root `vitest.config.ts` is typechecked too. There is no root moon project, so no moon task could
   own it without either duplicating project tasks or adding a root project.
6. **`research/`, `spec/` and `docs/` are in `.prettierignore`.** Before I added them, one
   `prettier --write .` run reformatted `spec/decisions.md` mid-flight; the file was rewritten by its
   owner afterwards and is currently prettier-clean, but the orchestrator should be aware the pass
   happened.
7. Minor: `apps/pokedex` has `dev`/`preview` scripts only; library packages deliberately have **no**
   `scripts` field, because moon.yml owns build/test/typecheck/lint/format and duplicated scripts
   would drift.
