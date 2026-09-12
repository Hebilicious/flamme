# flamme

Flamme is GraphQL for Vue, in the shape of [Houdini](https://houdini.dev): documents live next to the
components that use them and are compiled into typed artifact modules at build time. The design is
modeled on Houdini, and `spec/spec.md` cites `research/*.md` for every semantic it copies.

The workspace directory is still named `houdini-vue`. The name is historical: it predates the rename
to Flamme, and the path is left alone so existing checkouts, scripts and editor state keep working.

## Requirements

Toolchain versions are pinned in `.prototools` and managed by [proto](https://moonrepo.dev/proto):

| Tool | Version   |
| ---- | --------- |
| node | `22.23.2` |
| pnpm | `11.7.0`  |
| moon | `2.5.4`   |

Node 22 LTS is required, not Node 25: `vitest@5` declares
`engines.node: ^22.12.0 || ^24.0.0 || >=26.0.0`.

```sh
proto install   # installs the pinned toolchain
pnpm install
```

## Layout

```
packages/core     compiler, IR and artifacts
packages/runtime  network layer, normalized cache and stores
packages/vue      Vue composables and app plugin
packages/router   vue-router data-loader adapter
packages/vite     Vite plugin and codegen integration
packages/cli      codegen CLI
apps/pokedex      example Vite + Vue Pokédex app
```

## Commands

[moon](https://moonrepo.dev) owns every task; root scripts proxy to it.

| Command             | What it runs                                                            |
| ------------------- | ----------------------------------------------------------------------- |
| `pnpm build`        | `moon run :build` (`tsc --build` per library, `vite build` for the app) |
| `pnpm test`         | `moon run :test` (`vitest run --coverage` per project)                  |
| `pnpm typecheck`    | `moon run :typecheck` plus the root config project                      |
| `pnpm lint`         | `moon run :lint` (`oxlint --type-aware`)                                |
| `pnpm format`       | `prettier --write .`                                                    |
| `pnpm format:check` | `prettier --check .`                                                    |
| `pnpm check`        | all four gates in one pipeline                                          |

Scope a single project with moon: `moon run core:test`, `moon run pokedex:build`.

## Verification

`pnpm check` runs the four gates one task at a time, which is the only
concurrency at which the whole suite is deterministic:

```sh
pnpm check        # serial: 30 tasks, 1359 tests, no flakiness
pnpm check:fast   # two tasks at a time, faster, occasionally flaky on a busy host
pnpm check:all    # moon's default concurrency, fastest, flakiest
```

Every project passes alone on any setting, but running seven vitest projects plus
the native lint helper (`oxlint`/`tsgolint`) and two Vite builds concurrently
oversubscribes a development host: vitest reports worker-start timeouts and
coverage-directory locks, and the lint helper intermittently dies with `SIGPIPE`.
None of those is a real failure, which is exactly why the default check does not
tempt you to ignore one.

### Known flake

`packages/vite` has one test that intermittently fails **only** under the
coverage-enabled moon task: several tests write a throwaway project to a temp
directory and immediately load its `flamme.config.ts`, which Vite bundles with
esbuild, and under coverage one of those transforms occasionally fails with
`Cannot load ...: Transform failed`. The same suite passes every time with
`npx vitest run --project vite` (no coverage) and the test passes in isolation,
so it is a test-infrastructure race rather than a product defect. If the gate
goes red on `routes.test.ts` and nothing else, re-run it before investigating.

## Documentation site

The markdown in `docs/` renders to a static, offline site (`docs/site/dist`, gitignored):

```sh
pnpm docs:site                 # regenerate docs/site/dist from docs/*.md
node docs/site/serve.mjs 4178  # serve it at http://127.0.0.1:4178/
```
