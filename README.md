<div align="center">

<p>
  <img src="docs/assets/flamme-banner.jpg" alt="Flamme: an incandescent miniature Sun cradled in split obsidian orbital rings and sweeping iridescent dichroic crystal blades inside a futuristic carbon-and-champagne orbital sanctuary above a golden planetary horizon." width="100%">
</p>

<h1>flamme</h1>

<p><strong>Compiler-first, fragment-first GraphQL for Vue.</strong></p>

</div>

Flamme is a compiler-first, fragment-first GraphQL client for **Vue 3.6 Vapor**, modeled on [Houdini](https://houdini.dev) and powered by **TypeScript 7.1 content mappers**. Write route queries in `.gql` files and component fragments either directly inside `<fragment lang="graphql">` SFC blocks or in colocated `.gql` files: `@flamme-graphql/content-mapper`, `@flamme-graphql/content-mapper/vue-plugin`, and `@vue/content-mapper` type `.gql` and `.vue` natively in `tsc --runExternalCode`, `@flamme-graphql/vite` serves compiled artifacts from memory (`virtual: true` by default), and the Rust compiler enforces 1:1 fragment-component ownership (`FLM1075`/`FLM1076`). Components read masked fragments from a normalized cache, routes preload and compose their queries before mounting, and optional packages add local-first persistence, Effect bindings, and Nuxt 5 integration.

## Quick start

Install the runtime packages alongside `vue` (`^3.5.0 || ^3.6.0-rc.0`; use `vue@rc` for Vue 3.6 Vapor), `vue-router` (5.7+, optional when not using filesystem routing), and `graphql`, and add the Vite plugin, CLI, and TypeScript 7.1 content mappers as development dependencies:

```sh
pnpm add @flamme-graphql/vue @flamme-graphql/runtime @flamme-graphql/router vue@rc vue-router graphql
pnpm add -D @flamme-graphql/vite @flamme-graphql/cli @flamme-graphql/core @flamme-graphql/content-mapper @vue/content-mapper typescript
```

Point the compiler at your GraphQL schema and wire `flamme()` before `@vitejs/plugin-vue`:

```ts
// flamme.config.ts
import { defineConfig } from "@flamme-graphql/core";

export default defineConfig({
  schemaPath: "./schema.graphql",
});
```

```ts
// vite.config.ts
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";
import { flamme } from "@flamme-graphql/vite";

export default defineConfig({
  plugins: [flamme(), vue()],
});
```

Register both content mappers in `tsconfig.json` and typecheck directly with TypeScript 7.1 (`tsc --runExternalCode --noEmit`):

```json
{
  "contentMappers": [
    {
      "package": "@vue/content-mapper",
      "extensions": [".vue"],
      "options": {
        "plugins": [
          {
            "name": "@flamme-graphql/content-mapper/vue-plugin",
            "schema": "./schema.graphql"
          }
        ]
      }
    },
    { "package": "@flamme-graphql/content-mapper", "extensions": [".gql", ".graphql"] }
  ]
}
```

Declare component fragments inside `<fragment lang="graphql">` blocks in `.vue` files (or in colocated `.gql` files beside their owning component), place route queries next to their pages (`src/pages/species/[id]/+page.gql`), and use `fragmentProp()` and `usePageQuery(PageQuery)`.

### Vue 3.5 and TypeScript 5.x / 6.x (`vue-tsc` / Volar)

If your app runs Vue 3.5 with TypeScript 5.x or 6.x instead of TypeScript 7.1 content mappers, `@flamme-graphql/vue/volar` provides `<fragment lang="graphql">` typing for both `vue-tsc` v2 and v3 with zero extra dependencies:

```sh
pnpm exec flamme init
pnpm exec flamme generate
pnpm exec vue-tsc --noEmit
```

`flamme init` detects Vue projects on TypeScript < 7.1 and adds both `"./.flamme/tsconfig.json"` to `extends` and `"@flamme-graphql/vue/volar"` to `vueCompilerOptions.plugins`:

```json
{
  "extends": ["./.flamme/tsconfig.json"],
  "vueCompilerOptions": {
    "plugins": ["@flamme-graphql/vue/volar"]
  }
}
```

For `.gql` file imports on TypeScript 5.x / 6.x, `flamme generate` emits `.flamme/ambient.d.ts` (and `flamme generate --declarations` emits `*.d.gql.ts` sidecars).

Create the Vapor app, client, and router in `src/main.ts`, installing `DataLoaderPlugin` before the router:

```ts
import { createVaporApp } from "vue";
import { createWebHistory } from "vue-router";
import { createFetchTransport } from "@flamme-graphql/runtime";
import { createFlamme } from "@flamme-graphql/vue";
import { DataLoaderPlugin } from "@flamme-graphql/router";
import { createFlammeRouter } from "@flamme-graphql/router/auto";
import { cacheKeys, defaultKeys } from "virtual:flamme/runtime";
import App from "./App.vue";

const flamme = createFlamme({
  fetch: createFetchTransport({ url: "/graphql" }),
  keys: cacheKeys,
  defaultKeys,
});

await flamme.ready;

const { router, dataLoader } = await createFlammeRouter({
  client: flamme.client,
  history: createWebHistory(),
});

createVaporApp(App)
  .use(flamme.plugin)
  .use(DataLoaderPlugin, dataLoader())
  .use(router)
  .mount("#app");
```

Read the preloaded, typed data in `src/pages/species/[id]/+page.vue`:

```vue
<script setup vapor lang="ts">
import { usePageQuery } from "@flamme-graphql/router/auto";
import Species from "./+page.gql";

const { data, fetching, errors } = usePageQuery(Species);
</script>

<template>
  <p v-if="fetching && !data">Loading</p>
  <p v-else-if="errors">{{ errors[0]?.message }}</p>
  <p v-else-if="data">{{ data.species?.name }}</p>
</template>
```

## Packages

For one-shot requests outside Vue, [the runtime core entry](packages/runtime/README.md#one-shot-requests) provides a normalized cache with optional SSR snapshots.

| Package                          | Path                      | Role                                                                                                                                                                                         |
| -------------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@flamme-graphql/content-mapper` | `packages/content-mapper` | TypeScript 7.1 content mapper and Node ESM loader for `.gql`/`.graphql` files                                                                                                                |
| `@flamme-graphql/core`           | `packages/core`           | Framework-agnostic compiler, IR, and artifact pipeline backed by the native Rust compiler                                                                                                    |
| `@flamme-graphql/runtime`        | `packages/runtime`        | Network transports (HTTP, SSE, WebSocket), normalized cache, and reactive stores                                                                                                             |
| `@flamme-graphql/vue`            | `packages/vue`            | Vue composables (`useQuery`, `useFragment`, `useFragments`, `useMutation`, `useDeferred`), plugin, streaming SSR (`@flamme-graphql/vue/ssr`), and Volar plugin (`@flamme-graphql/vue/volar`) |
| `@flamme-graphql/router`         | `packages/router`         | `vue-router` data-loader adapter, filesystem route tables, and `usePageQuery`                                                                                                                |
| `@flamme-graphql/vite`           | `packages/vite`           | Vite transform plugin, `$flamme` aliases, and dev-server codegen integration                                                                                                                 |
| `@flamme-graphql/cli`            | `packages/cli`            | AcidCat CLI (`flamme check`, `typecheck`, `fix`, `generate`, `explain`, `fixture`, `refs`, `usage`, `impact`, `diff`, `init`, `lsp`, `mcp`)                                                  |
| `@flamme-graphql/local`          | `packages/local`          | Local-first durable cache, offline mutation queue, replay, and sync status                                                                                                                   |
| `@flamme-graphql/effect`         | `packages/effect`         | Effect-native bindings: queries, mutations, and subscriptions as Effects and atoms                                                                                                           |
| `@flamme-graphql/nuxt`           | `packages/nuxt`           | Nuxt 5 module: Flamme build integration, per-request SSR client, streaming SSR `@defer`, payload, and page loaders                                                                           |

## Documentation and benchmarks

- **Documentation site:** [flamme.hebilicious.workers.dev](https://flamme.hebilicious.workers.dev) (source in [apps/docs/content/](apps/docs/content/), including [Getting started](apps/docs/content/getting-started.md) and [API reference](apps/docs/content/api-reference.md))
- **Benchmarks:** [Client benchmark results](apps/docs/content/client-benchmarks.md) and harness under [benchmarks/clients/](benchmarks/clients/)
- **Specification:** [spec/spec.md](spec/spec.md), [spec/glossary.md](spec/glossary.md), and [spec/decisions.md](spec/decisions.md)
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

Scope any task to one project with `moon run <project>:<task>` (for example, `moon run core:test` or `moon run docs-app:test`). `moon run root:check` runs one task at a time to avoid worker contention and coverage-directory locks across concurrent Vitest runs.

## License

MIT
