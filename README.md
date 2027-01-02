<div align="center">

<p>
  <img src="docs/assets/flamme-banner.jpg" alt="Flamme: an incandescent miniature Sun cradled in split obsidian orbital rings and sweeping iridescent dichroic crystal blades inside a futuristic carbon-and-champagne orbital sanctuary above a golden planetary horizon." width="100%">
</p>

<h1>flamme</h1>

<p><strong>Compiler-first, fragment-first GraphQL for Vue.</strong></p>

</div>

Flamme is a compiler-first, fragment-first GraphQL client for **Vue 3.6 Vapor**, modeled on [Houdini](https://houdini.dev) and powered by **TypeScript 7.1 content mappers**. Write route queries in `.gql` files and component fragments inside `<fragment lang="graphql">` SFC blocks or colocated `.gql` files: `@flamme-graphql/content-mapper`, `@flamme-graphql/content-mapper/vue-plugin`, and `@vue/content-mapper` type `.gql` and `.vue` natively in `tsc --runExternalCode`, `@flamme-graphql/vite` serves compiled artifacts from memory (`virtual: true` by default), and the Rust compiler enforces 1:1 fragment-component ownership (`FLM1075`/`FLM1076`). Components read masked fragments from a normalized cache, routes preload and compose their queries before mounting, and optional packages add local-first persistence, Effect bindings, and Nuxt 5 integration.

## Quick start

```sh
pnpm add @flamme-graphql/vue @flamme-graphql/runtime @flamme-graphql/router vue@rc vue-router graphql
pnpm add -D @flamme-graphql/vite @flamme-graphql/cli @flamme-graphql/core @flamme-graphql/content-mapper @vue/content-mapper typescript
```

Follow [Getting started](https://flamme.hebilicious.workers.dev/getting-started) to wire `flamme.config.ts`, `vite.config.ts`, TypeScript 7.1 content mappers (or `@flamme-graphql/vue/volar` + `flamme generate` for Vue 3.5 with TypeScript 5.x/6.x and `vue-tsc`), and your first `+page.gql` route query (or [Nuxt](https://flamme.hebilicious.workers.dev/nuxt) for `@flamme-graphql/nuxt`).

For coding agents, install the downstream skill with `npx skills add Hebilicious/flamme` or connect `flamme mcp` over stdio to read the same bundled references offline.

## Packages

| Package                          | Path                      | Role                                                                                                                                                                                          |
| -------------------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@flamme-graphql/content-mapper` | `packages/content-mapper` | TypeScript 7.1 content mapper, Vue `<fragment>` plugin, and Node ESM loader for `.gql`/`.graphql` files                                                                                       |
| `@flamme-graphql/core`           | `packages/core`           | Framework-agnostic compiler, IR, and artifact pipeline backed by the native Rust compiler                                                                                                     |
| `@flamme-graphql/runtime`        | `packages/runtime`        | Network transports (HTTP, SSE, WebSocket), normalized cache, reactive stores, and request-scoped core entry                                                                                   |
| `@flamme-graphql/vue`            | `packages/vue`            | Vue composables (`useQuery`, `useFragment`, `useFragments`, `useMutation`, `useDeferred`), plugin, document-cache engine (`cacheMode: 'document'`), DevTools, streaming SSR, and Volar plugin |
| `@flamme-graphql/router`         | `packages/router`         | `vue-router` data-loader adapter, filesystem route tables, and `usePageQuery`                                                                                                                 |
| `@flamme-graphql/vite`           | `packages/vite`           | Vite transform plugin, virtual module serving, and dev-server codegen integration                                                                                                             |
| `@flamme-graphql/cli`            | `packages/cli`            | AcidCat CLI, Rust-backed GraphQL LSP, and offline MCP stdio server                                                                                                                            |
| `@flamme-graphql/local`          | `packages/local`          | Local-first durable cache, offline mutation queue, replay, and sync status                                                                                                                    |
| `@flamme-graphql/effect`         | `packages/effect`         | Effect-native bindings: queries, mutations, and subscriptions as Effects and atoms                                                                                                            |
| `@flamme-graphql/pothos`         | `packages/pothos`         | Pothos GraphQL plugin (`FlammePlugin`), deterministic `@key`-preserving SDL sync, and Vite dev sync plugin                                                                                    |
| `@flamme-graphql/nuxt`           | `packages/nuxt`           | Nuxt 5 module: Flamme build integration, per-request SSR client, streaming SSR `@defer`, payload, and page loaders                                                                            |

## Documentation and benchmarks

- **Documentation site:** [flamme.hebilicious.workers.dev](https://flamme.hebilicious.workers.dev) (source in [apps/docs/content/](apps/docs/content/), including [Getting started](https://flamme.hebilicious.workers.dev/getting-started) and [API reference](https://flamme.hebilicious.workers.dev/api-reference))
- **Agent skill:** [skills/flamme](skills/flamme/SKILL.md) (generated from `apps/docs/content/`; install with `npx skills add Hebilicious/flamme` or consume offline through `flamme mcp`)
- **Benchmarks:** [Client benchmark results](https://flamme.hebilicious.workers.dev/client-benchmarks) and harness under [benchmarks/clients/](benchmarks/clients/)
- **Glossary, decisions, and archive:** [spec/glossary.md](spec/glossary.md), [spec/decisions.md](spec/decisions.md), and [spec/spec.md](spec/spec.md) (frozen v1/alpha archive)
- **Example apps:** [apps/pokedex](apps/pokedex), [apps/storefront](apps/storefront), and the dogfooded documentation app in [apps/docs](apps/docs)
- **Nuxt SSR fixture:** [fixtures/nuxt-ssr](fixtures/nuxt-ssr), the built Nuxt app behind the server-rendering tests

## Contributing and development setup

Toolchain versions are pinned in `.prototools` and `rust-toolchain.toml`, managed by [proto](https://moonrepo.dev/proto) and `rustup`:

| Tool  | Version         |
| ----- | --------------- |
| node  | `26.15.1`       |
| pnpm  | `12.4.1`        |
| proto | `0.65.3`        |
| moon  | `3.0.0-alpha.4` |
| rust  | `1.94.1`        |
| kazix | `0.4.0`         |

Install the pinned tools and workspace dependencies:

```sh
proto install
pnpm install
```

[Moon](https://moonrepo.dev) owns every task in this repository (`package.json` files define no scripts). Formatting uses Oxc `oxfmt` and linting uses `oxlint --type-aware`.

| Command                         | What it runs                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------------ |
| `moon run root:check`           | Serial verification pipeline: lint, typecheck, test, build, and `oxfmt --check`      |
| `moon run root:format`          | Format the repository with `oxfmt`                                                   |
| `moon run root:format-check`    | Verify formatting with `oxfmt --check`                                               |
| `moon run root:typecheck-tools` | Typecheck root tooling scripts (`tsc -p tsconfig.tools.json`)                        |
| `moon run root:npm-install`     | Pack all `@flamme-graphql/*` tarballs and smoke-test them in an isolated project     |
| `moon run core:native`          | Build the native Rust compiler (`crates/flamme-core`)                                |
| `moon run :lint`                | Run `oxlint --type-aware` across all projects                                        |
| `moon run :typecheck`           | Run `tsc`, `vue-tsc`, or `nuxi typecheck` per project                                |
| `moon run :test`                | Run `vitest` suites per project                                                      |
| `moon run :build`               | Build libraries and apps                                                             |
| `moon run docs-app:build`       | Build the docs app (content, client, SSR, prerender, and service worker)             |
| `moon run docs-app:serve`       | Serve `apps/docs/dist` at `http://127.0.0.1:4179/`                                   |
| `moon run docs-app:dev`         | Run the docs app Vite dev server with live content rebuilds                          |
| `moon run docs-app:checks`      | Run the interactive documentation proofs against the CI host (`test/checks.test.ts`) |
| `moon run docs-app:skill-sync`  | Verify `skills/flamme/`, CLI skill bundle, and `.agents/skills/` internal flags      |
| `moon run docs-app:readme-sync` | Verify factual alignment of root `README.md` and `packages/*/README.md`              |

Scope any task to one project with `moon run <project>:<task>` (for example, `moon run core:test` or `moon run docs-app:test`). `moon run root:check` runs one task at a time to avoid worker contention and coverage-directory locks across concurrent Vitest runs.

## License

MIT
