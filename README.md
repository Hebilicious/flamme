<div align="center">

<p>
  <img src="docs/assets/flamme-banner.jpg" alt="Flamme: an incandescent miniature Sun cradled in split obsidian orbital rings and sweeping iridescent dichroic crystal blades inside a futuristic carbon-and-champagne orbital sanctuary above a golden planetary horizon." width="100%">
</p>

<h1>flamme</h1>

<p><strong>Compiler-first, fragment-first GraphQL for Vue.</strong></p>

</div>

Flamme is a compiler-first, fragment-first GraphQL client for Vue, modeled on [Houdini](https://houdini.dev). GraphQL documents live next to the routes and components that read them, and a native Rust compiler turns those documents into typed artifact modules at build time. Components read masked fragments from a normalized cache, routes preload their queries before mounting, and optional packages add local-first persistence, Effect bindings, and Nuxt integration.

## Quick start

Install the runtime packages alongside `vue`, `vue-router`, and `graphql`, and add the Vite plugin, CLI, and TypeScript 7.1 content mapper as development dependencies:

```sh
pnpm add @flamme-graphql/vue @flamme-graphql/runtime @flamme-graphql/router vue vue-router graphql
pnpm add -D @flamme-graphql/vite @flamme-graphql/cli @flamme-graphql/core @flamme-graphql/content-mapper @vue/content-mapper
```

Point the compiler at your GraphQL schema and wire the Vite plugin before `@vitejs/plugin-vue`:

```ts
// flamme.config.ts
import { defineConfig } from "@flamme-graphql/core";

export default defineConfig({
  schemaPath: "./schema.graphql",
  include: ["src/**/*.{gql,graphql}"],
});
```

```ts
// vite.config.ts
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";
import { flamme } from "@flamme-graphql/vite";

export default defineConfig({
  plugins: [flamme({ virtual: true }), vue()],
});
```

Register both content mappers in `tsconfig.json` and typecheck directly with TypeScript 7.1 (`tsc --runExternalCode --noEmit`):

```json
{
  "contentMappers": [
    { "package": "@vue/content-mapper", "extensions": [".vue"] },
    { "package": "@flamme-graphql/content-mapper", "extensions": [".gql", ".graphql"] }
  ]
}
```

Place a route query next to its page (`src/pages/species/[id]/+page.gql`) and import colocated fragments directly from `.gql` files with `fragmentProp()` and `usePageQuery(PageQuery)`. For tools that cannot run TS 7.1 content mappers, `flamme generate --declarations` emits `*.d.gql.ts` sidecars and `flamme generate` materializes `.flamme/` on disk.

Create the client and router in `src/main.ts`, installing `DataLoaderPlugin` before the router:

```ts
import { createApp } from "vue";
import { createWebHistory } from "vue-router";
import { createFetchTransport } from "@flamme-graphql/runtime";
import { createFlamme } from "@flamme-graphql/vue";
import { DataLoaderPlugin } from "@flamme-graphql/router";
import { createFlammeRouter } from "@flamme-graphql/router/auto";
import { cacheKeys, defaultKeys } from "$flamme/runtime";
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

createApp(App).use(flamme.plugin).use(DataLoaderPlugin, dataLoader()).use(router).mount("#app");
```

Read the preloaded, typed data in `src/pages/species/[id]/+page.vue`:

```vue
<script setup lang="ts">
import { usePageQuery } from "@flamme-graphql/router/auto";

const { data, fetching, errors } = usePageQuery();
</script>

<template>
  <p v-if="fetching && !data">Loading</p>
  <p v-else-if="errors">{{ errors[0]?.message }}</p>
  <p v-else-if="data">{{ data.species?.name }}</p>
</template>
```

## Packages

| Package                          | Path                      | Role                                                                                      |
| -------------------------------- | ------------------------- | ----------------------------------------------------------------------------------------- |
| `@flamme-graphql/content-mapper` | `packages/content-mapper` | TypeScript 7.1 content mapper and Node ESM loader for `.gql`/`.graphql` files             |
| `@flamme-graphql/core`           | `packages/core`           | Framework-agnostic compiler, IR, and artifact pipeline backed by the native Rust compiler |
| `@flamme-graphql/runtime`        | `packages/runtime`        | Network transports (HTTP, SSE, WebSocket), normalized cache, and reactive stores          |
| `@flamme-graphql/vue`            | `packages/vue`            | Vue composables (`useQuery`, `useFragment`, `useMutation`, `useSubscription`) and plugin  |
| `@flamme-graphql/router`         | `packages/router`         | `vue-router` data-loader adapter, filesystem route tables, and `usePageQuery`             |
| `@flamme-graphql/vite`           | `packages/vite`           | Vite transform plugin, `$flamme` aliases, and dev-server codegen integration              |
| `@flamme-graphql/cli`            | `packages/cli`            | CLI (`flamme generate`, `check`, `explain`, `refs`, `init`, `lsp`)                        |
| `@flamme-graphql/local`          | `packages/local`          | Local-first durable cache, offline mutation queue, replay, and sync status                |
| `@flamme-graphql/effect`         | `packages/effect`         | Effect-native bindings: queries, mutations, and subscriptions as Effects and atoms        |
| `@flamme-graphql/nuxt`           | `packages/nuxt`           | Nuxt module: Flamme build integration, per-request SSR client, payload, and page loaders  |

## Documentation and benchmarks

- **Documentation site:** [flamme.hebilicious.workers.dev](https://flamme.hebilicious.workers.dev) (source in [apps/docs/content/](apps/docs/content/), including [Getting started](apps/docs/content/getting-started.md) and [API reference](apps/docs/content/api-reference.md))
- **Benchmarks:** [Client benchmark results](apps/docs/content/client-benchmarks.md) and harness under [benchmarks/clients/](benchmarks/clients/)
- **Specification:** [spec/spec.md](spec/spec.md), [spec/glossary.md](spec/glossary.md), and [spec/decisions.md](spec/decisions.md)
- **Example apps:** [apps/pokedex](apps/pokedex), [apps/nuxt-pokedex](apps/nuxt-pokedex), [apps/storefront](apps/storefront), and the dogfooded documentation app in [apps/docs](apps/docs)

## Contributing and development setup

Toolchain versions are pinned in `.prototools` and `rust-toolchain.toml`, managed by [proto](https://moonrepo.dev/proto) and `rustup`:

| Tool  | Version   |
| ----- | --------- |
| node  | `22.23.2` |
| pnpm  | `12.4.1`  |
| moon  | `2.5.4`   |
| rust  | `1.94.1`  |
| kazix | `0.4.0`   |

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
