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

`pnpm check` runs the four gates with a bounded task concurrency:

```sh
pnpm check          # moon run :lint :typecheck :test :build --concurrency 2
pnpm check:all      # the same at moon's default concurrency
```

The bound is deliberate. Every suite passes alone, but running all seven vitest
projects plus the native lint helper (`oxlint`/`tsgolint`) and two Vite builds at
once oversubscribes a development host: vitest reports worker-start timeouts and
the lint helper intermittently dies with `SIGPIPE`, neither of which is a real
failure. Two concurrent tasks is comfortably enough throughput and makes the
result deterministic.

## Documentation site

The markdown in `docs/` renders to a static, offline site (`docs/site/dist`, gitignored):

```sh
pnpm docs:site                 # regenerate docs/site/dist from docs/*.md
node docs/site/serve.mjs 4178  # serve it at http://127.0.0.1:4178/
```
