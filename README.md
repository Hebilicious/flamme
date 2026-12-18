<div align="center">

<p>
  <img src="docs/assets/flamme-banner.jpg" alt="Flamme: an incandescent miniature Sun cradled in split obsidian orbital rings and sweeping iridescent dichroic crystal blades inside a futuristic carbon-and-champagne orbital sanctuary above a golden planetary horizon." width="100%">
</p>

<h1>flamme</h1>

<p><strong>Compiler-first, fragment-first GraphQL for Vue.</strong></p>

</div>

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

[moon](https://moonrepo.dev) owns every task directly; `package.json` files define no scripts.

| Command                         | What it runs                                                          |
| ------------------------------- | --------------------------------------------------------------------- |
| `moon run :build`               | `tsc --build` per library, `vite build` / `nuxi build` for apps       |
| `moon run :test`                | `vitest run --coverage` per project                                   |
| `moon run :typecheck`           | `tsc` / `vue-tsc` / `nuxi typecheck` per project                      |
| `moon run :lint`                | `oxlint --type-aware` per project                                     |
| `moon run root:format`          | `oxfmt` across the repository                                         |
| `moon run root:format-check`    | `oxfmt --check` across the repository                                 |
| `moon run root:typecheck-tools` | `tsc -p tsconfig.tools.json`                                          |
| `moon run root:check`           | lint, typecheck, test, build, and format-check in one serial pipeline |

Scope a single project with moon: `moon run core:test`, `moon run pokedex:build`.

## Verification

`moon run root:check` runs the gates one task at a time, which is the only
concurrency at which the whole suite is deterministic:

```sh
moon run root:check       # serial: no flakiness
moon run root:check-fast  # two tasks at a time, faster, occasionally flaky on a busy host
moon run root:check-all   # moon's default concurrency, fastest, flakiest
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

The documentation is the app in `apps/docs`: Flamme-powered, read through the framework's
own routes, fragments and cache, and offline through a service worker. Its pages are the markdown
in `apps/docs/content/`, built into `apps/docs/dist` by `moon run docs-app:build`:

```sh
moon run docs-app:build   # content + client + SSR + prerender + service worker
moon run docs-app:serve   # serve the build at http://127.0.0.1:4179/
moon run docs-app:dev     # vite dev, content regenerated on a markdown change
moon run docs-app:checks  # the proofs alone, in CI
```

`moon run docs-app:serve` serves `apps/docs/dist` with the app's own static server, so the service worker
registers and a directory route such as `/proofs` resolves. `apps/docs/README.md` has the layout,
the proof rules and the offline evidence.
