# Baseline fix report: make the placeholder packages self-contained

Author: integration subagent (baseline fix). Branch: `slice/contracts` (nothing committed).
Date: 2026-09-12.

## What was broken

`packages/runtime/src/index.ts` (the new contract module) exports **types and three value
primitives only** (`Pending`/`isPending`/`isLoaded`, `fragmentKey`/`isFragmentRef`, the error
classes). It no longer exports `RuntimeStore`, `createStore` or `seedStore`, and
`packages/core/src/index.ts` no longer exports `createArtifact`. Four projects still imported those
placeholder symbols across the workspace edge, so their `typecheck`, `test` and `build` gates failed:

| Project | Broken import |
| --- | --- |
| `packages/vue` | `import type { RuntimeStore } from '@houdini-vue/runtime'` (src, `test/index.test.ts` used `createStore`/`seedStore`, `test/types.test-d.ts`) |
| `packages/router` | `import { createStore, type RuntimeStore } from '@houdini-vue/runtime'` |
| `packages/vite` | `import { createArtifact, type Artifact } from '@houdini-vue/core'` |
| `packages/cli` | `import { createArtifact, version } from '@houdini-vue/core'` |
| `apps/pokedex` | `version` from core, `useStore` from vue, `createStore` from runtime in `src/App.vue` |

Confirmed before the fix (`moon run router:typecheck`):

```
 router:typecheck | src/index.ts(6,10): error TS2305: Module '"@houdini-vue/runtime"' has no exported member 'createStore'.
 router:typecheck | src/index.ts(6,28): error TS2305: Module '"@houdini-vue/runtime"' has no exported member 'RuntimeStore'.
 router:typecheck | ../runtime/src/client.ts(40,63): error TS2304: Cannot find name 'AbortSignal'.
 router:typecheck | ../runtime/src/client.ts(148,21): error TS2304: Cannot find name 'AbortSignal'.
 router:typecheck | ../runtime/src/pipeline.ts(21,20): error TS2304: Cannot find name 'AbortSignal'.

  × Task router:typecheck failed to run.
  ╰─▶ Process tsc failed: exit code 2
```

The `AbortSignal` errors were a second-order effect: because `router` imported runtime sources, the
router program (lib `ES2023`, no DOM) dragged `runtime/src/client.ts` in. Removing the cross-package
import removed them too.

`vue:typecheck`, `vite:typecheck`, `cli:typecheck` and `pokedex:typecheck` reported `(cached)` from a
pre-refactor run at first, so every gate below was first run with `--force` before the literal
commands were replayed.

## Files changed

| File | Change |
| --- | --- |
| `packages/vue/src/index.ts` | `useStore`/`StoreHandle` kept, now over a local duck-typed `PlaceholderStore`. Imports only `vue`. |
| `packages/vue/test/index.test.ts` | Local fake store replaces `createStore`/`seedStore`; same three assertions (initial keys, refresh, jsdom). |
| `packages/vue/test/types.test-d.ts` | Type tests now cover `StoreHandle`/`PlaceholderStore`; no runtime import. |
| `packages/router/src/index.ts` | `createRouteLoader`/`RouteLoader` kept, now over a local `PlaceholderRouteStore`. Imports nothing. |
| `packages/vite/src/index.ts` | `createPluginArtifact` returns a local `PlaceholderArtifact`; imports only `vite` types. |
| `packages/cli/src/index.ts` | `run()` returns a status line without inventing a version; imports nothing. |
| `packages/cli/test/index.test.ts` | Expected status line updated to `houdini-vue: nothing to generate in /tmp/app`. |
| `apps/pokedex/src/App.vue` | Shell imports only `vue` and `./counter.js`; counter + button kept. |
| `apps/pokedex/test/app.test.ts` | `formatCount` tests kept, plus a mount test for the shell. |

Untouched (and not needed): every `package.json`, every `moon.yml`, every `tsconfig*.json`, the
router/vite/component tests, `apps/pokedex/server/**`, `apps/pokedex/vite.config.ts`.

Each placeholder export carries a JSDoc line naming the slice that replaces it (`slice/vue-bindings`,
`slice/router-loaders`, `slice/vite-plugin`, the CLI slice, the Pokedex slice), and no placeholder
`src/index.ts` imports another workspace package. No GraphQL/cache/client behaviour, no `any`, no
`@ts-ignore`, no new dependency, no dependency removal.

## Verification

```
$ moon run vue:typecheck router:typecheck vite:typecheck cli:typecheck pokedex:typecheck
▮▮▮▮ cli:typecheck (cached, 3fcddad8)
▮▮▮▮ vite:typecheck (cached, 06281ce5)
▮▮▮▮ router:typecheck (cached, ced276fb)
▮▮▮▮ vue:typecheck (cached, dcf49d25)
▮▮▮▮ pokedex:typecheck-server (117ceea4)
▮▮▮▮ pokedex:typecheck-server (1s 794ms, 117ceea4)
▮▮▮▮ pokedex:typecheck (cached, e6fdc22a)

Tasks: 6 completed (5 cached)
 Time: 1s 885ms

L1 exit=0
```

The same command with `--force` (no cache) at 14:47:

```
▮▮▮▮ router:typecheck (1s 511ms, ced276fb)
▮▮▮▮ cli:typecheck (2s 131ms, 3fcddad8)
▮▮▮▮ vite:typecheck (2s 472ms, 06281ce5)
▮▮▮▮ vue:typecheck (3s 337ms, dcf49d25)
▮▮▮▮ pokedex:typecheck-server (3s 956ms, 288e0e50)
▮▮▮▮ pokedex:typecheck (4s 734ms, e6fdc22a)

Tasks: 6 completed
 Time: 8s 825ms
CMD1 exit=0
```

```
$ moon run vue:test router:test vite:test cli:test pokedex:test

Tasks: 5 completed (5 cached)
 Time: 77ms ❯❯❯❯ to the moon

L2 exit=0
```

`--force` run (fresh, no cache); coverage thresholds 90/90/85/90 are supplied by the moon task:

```
router:test |  Test Files  2 passed (2)
router:test |       Tests  3 passed (3)
router:test | Type Errors  no errors
router:test | All files |     100 |      100 |     100 |     100 |
router:test |  index.ts |     100 |      100 |     100 |     100 |

vue:test |  Test Files  3 passed (3)
vue:test |       Tests  8 passed (8)
vue:test | Type Errors  no errors
vue:test | All files |     100 |      100 |     100 |     100 |
vue:test |  index.ts |     100 |      100 |     100 |     100 |

vite:test |  Test Files  3 passed (3)
vite:test |       Tests  9 passed (9)
vite:test | Type Errors  no errors
vite:test | All files |     100 |      100 |     100 |     100 |
vite:test |  index.ts |     100 |      100 |     100 |     100 |

cli:test |  Test Files  3 passed (3)
cli:test |       Tests  5 passed (5)
cli:test | Type Errors  no errors
cli:test | All files |     100 |      100 |     100 |     100 |
cli:test |  index.ts |     100 |      100 |     100 |     100 |

pokedex:test |  Test Files  6 passed (6)
pokedex:test |       Tests  62 passed (62)
pokedex:test | All files        |   99.03 |     92.1 |     100 |      99 |
pokedex:test |  server          |   99.02 |    91.96 |     100 |      99 |
pokedex:test |   index.ts       |       0 |        0 |       0 |       0 |
pokedex:test |  src             |     100 |      100 |     100 |     100 |
pokedex:test |   counter.ts     |     100 |      100 |     100 |     100 |

Tasks: 5 completed
 Time: 7s 341ms
CMD2 exit=0
```

Every placeholder `src` is at 100% statements/branches/functions/lines, so no threshold is propped up
by an exclusion and no file was excluded from coverage. `apps/pokedex/server/index.ts` (0%) is
pre-existing and out of scope; that single run still clears its gate. The pokedex run covers both
suites (server fixture + app), 62 tests.

```
$ moon run vue:build router:build vite:build cli:build pokedex:build

Tasks: 9 completed (9 cached)
 Time: 86ms ❯❯❯❯ to the moon

L3 exit=0
```

`--force` run (fresh; `^:build` pulls in `core:build` and `runtime:build`):

```
▮▮▮▮ cli:build (3s 867ms, 49d231af)
▮▮▮▮ vite:build (4s 125ms, 1bbf8742)
▮▮▮▮ core:build (4s 99ms, 90c118a6)
▮▮▮▮ runtime:build (302ms, d27c4182)
▮▮▮▮ router:build (292ms, c61bd655)
▮▮▮▮ vue:build (329ms, fc762a35)
pokedex:build | vite v8.3.0 building client environment for production...
pokedex:build | ✓ 12 modules transformed.
pokedex:build | dist/index.html                 0.31 kB │ gzip:  0.22 kB
pokedex:build | dist/assets/index-b2gDvEG_.js  60.99 kB │ gzip: 24.15 kB │ map: 533.33 kB
pokedex:build | ✓ built in 216ms

Tasks: 9 completed
 Time: 7s 769ms
CMD3 exit=0
```

The app bundle is 12 modules (vue + `App.vue` + `counter.ts`); the shell no longer reaches into the
unbuilt client packages, so it builds independently of their slices. Vite emits a pre-existing
warning about the JSON import in `apps/pokedex/server/dataset.ts` (`configLoader: 'native'`); it does
not fail the build and is out of scope.

Lint for the owned projects (same command as the moon task, `oxlint --type-aware --deny-warnings .`)
is clean in both the per-project run and the repo-wide run:

```
vue:lint    | Found 0 warnings and 0 errors.  (5 files, 229 rules)
router:lint | Found 0 warnings and 0 errors.  (3 files, 229 rules)
vite:lint   | Found 0 warnings and 0 errors.  (4 files, 229 rules)
cli:lint    | Found 0 warnings and 0 errors.  (4 files, 229 rules)
pokedex:lint| Found 0 warnings and 0 errors.
```

`prettier --check` on the changed paths: `All matched files use Prettier code style!`

### Repo-wide gate

```
$ moon run :lint :typecheck :test :build
...
        core:lint |   x import(namespace): Unable to validate computed reference to imported namespace "core".
        core:lint |     ,-[test/public-api.test.ts:97:14]
        core:lint |   x vitest(valid-expect): Expect takes at most 1 argument
        core:lint |     ,-[test/public-api.test.ts:97:7]
        core:lint | Found 0 warnings and 4 errors.
...
task_runner::run_failed

  × Task core:lint failed to run.
  ╰─▶ Process oxlint failed: exit code 1
REPO exit=1
```

**Result: exit 1, one failed task, `core:lint`, which belongs to the contracts slice that is editing
`packages/core` right now.** A final re-run at the end of this task reproduced exactly that: exit 1,
`1` failed process, `core:lint` with 7 errors in `packages/core/test/**`, every owned task cached
green. All 20 owned tasks in that same run are green (`vue`, `router`, `vite`,
`cli`, `pokedex` × `lint`/`typecheck`/`test`/`build`, plus `pokedex:typecheck-server`); they were
cached from the `--force` runs above, which re-executed every one of them minutes earlier (in the
repo-wide forced run `pokedex:build` was cut short by the `core` failure, and is green in `CMD3`). A
second `--force` repo-wide run a few minutes earlier
failed only on `core:test` (coverage 79.19/68.47/79.78/79.16 against the 90/85 thresholds in
`packages/core/src`), so the failing `core:*` task moves as that agent edits; nothing under
`packages/core` or `packages/runtime` is mine.

### Transient blocker during the fix (resolved, not by me)

Between 14:37 and 14:46 every `moon` command, including `moon query projects`, died before running
any task:

```
Error: project_graph::would_cycle

  × Unable to create project graph, adding a relationship from runtime to core
  │ would introduce a cycle.
```

Cause: the contracts slice added `"@houdini-vue/runtime": "workspace:*"` to
`packages/core/package.json` (core/src/contract.ts imports runtime types) while
`packages/runtime/package.json` still declared the scaffold's `"@houdini-vue/core": "workspace:*"`.
Both manifests are outside my edit scope, so I reported it instead of changing it. The contracts
agent removed the stale runtime dependency at 14:46 and the graph became buildable:

```
$ git diff packages/runtime/package.json
-  ],
-  "dependencies": {
-    "@houdini-vue/core": "workspace:*"
-  }
+  ]
```

While the graph was blocked I verified all four gate sets with the exact commands each moon task
runs (`vue-tsc`/`tsc -p tsconfig.json`, `vitest run` with the four threshold flags, `tsc --build
tsconfig.build.json`, `vite build`, `oxlint --type-aware --deny-warnings .`); every one was green with
the coverage numbers pasted above, and the moon runs after 14:46 reproduced them.

## Not fixed / out of scope

- `packages/core/**` and `packages/runtime/**`, owned by the contracts slice: `core:lint` and
  `core:test` are red there while that slice is in flight. Not caused by this change, and no
  `core:*` task is in my scope.
- `apps/pokedex/server/**` and `apps/pokedex/vite.config.ts`: untouched; their 59 server tests pass.
- No dependency had to be added or removed in any manifest for this fix.
