---
title: "Getting started"
group: "Start here"
order: 2
slug: "getting-started"
---

# Getting started

Set up Flamme with Vue 3.6 Vapor, Vite, and TypeScript 7.1 content mappers and run your first compiled query in a few minutes, with no manual codegen step required before `vite dev`.

## 1. Install the packages

Install the runtime packages alongside `vue` (`^3.6.0-rc.20`), `vue-router` (`^5.7.0`), and `graphql`, plus the Vite plugin, CLI, and TypeScript 7.1 content mappers as dev dependencies:

```bash
pnpm add @flamme-graphql/vue @flamme-graphql/runtime @flamme-graphql/router vue@rc vue-router graphql
pnpm add -D @flamme-graphql/vite @flamme-graphql/content-mapper @flamme-graphql/cli @flamme-graphql/core @vue/content-mapper typescript
```

::: tip Optional packages
Add `@flamme-graphql/local` for local-first persistence and offline queues, `@flamme-graphql/effect` for Effect bindings, or `@flamme-graphql/nuxt` for Nuxt 5 integration.
:::

`@flamme-graphql/router` targets `vue-router` `^5.7.0`, building on Vue Router 5's `DataLoaderPlugin` and `vue-router/experimental/vapor` (`RouterLink`, `RouterView`) for pure Vapor apps without `vaporInteropPlugin`.

### Native compiler targets

`@flamme-graphql/core` installs a prebuilt native Rust compiler binary automatically via optional platform packages and falls back to WASI when no native binary matches:

| Target             | Optional package                        | Notes                              |
| ------------------ | --------------------------------------- | ---------------------------------- |
| `linux-x64-gnu`    | `@flamme-graphql/core-linux-x64-gnu`    | Linux x86_64 (glibc)               |
| `linux-arm64-gnu`  | `@flamme-graphql/core-linux-arm64-gnu`  | Linux ARM64 (glibc)                |
| `linux-x64-musl`   | `@flamme-graphql/core-linux-x64-musl`   | Linux x86_64 (musl / Alpine)       |
| `linux-arm64-musl` | `@flamme-graphql/core-linux-arm64-musl` | Linux ARM64 (musl / Alpine)        |
| `darwin-arm64`     | `@flamme-graphql/core-darwin-arm64`     | macOS Apple Silicon                |
| `darwin-x64`       | `@flamme-graphql/core-darwin-x64`       | macOS Intel                        |
| `win32-x64-msvc`   | `@flamme-graphql/core-win32-x64-msvc`   | Windows x64 (MSVC)                 |
| `wasm32-wasi`      | `@flamme-graphql/core-wasm32-wasi`      | Portable WebAssembly WASI fallback |

## 2. Configure your schema and TypeScript 7.1 content mappers

Create `flamme.config.ts` at the root of your project and point it at your GraphQL schema:

```ts:flamme.config.ts
import { defineConfig } from '@flamme-graphql/core';

export default defineConfig({
  schemaPath: './schema.graphql',
});
```

```graphql:schema.graphql
type Query {
  species(id: Int!): Species
}

type Species {
  id: Int!
  name: String!
}
```

Register both content mappers in `tsconfig.json` so TypeScript 7.1 understands `.vue` and `.gql`/`.graphql` files natively without generating files on disk:

```json:tsconfig.json
{
  "compilerOptions": {
    "strict": true,
    "moduleResolution": "bundler",
    "noEmit": true
  },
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
  ],
  "include": ["schema.graphql", "src/**/*.gql", "src/**/*.ts", "src/**/*.vue"]
}
```

Run type checking with TypeScript 7.1 directly:

```bash
pnpm exec tsc --runExternalCode --noEmit
```

Node 22.18+ strips TypeScript types natively when loading `flamme.config.ts`. Flamme checks for `flamme.config.ts` and `graphql.config.ts` in that order, or you can point to a custom file with `--config <path>` in the CLI or `configFile` in the Vite plugin.

Flamme resolves your schema in this priority order:

1. `schemaPath` (path to an SDL `.graphql` file)
2. `schema` (path to an introspection JSON file, an introspection object, or an inline SDL string)
3. `url` (an endpoint to introspect, optionally using `headers`)
4. `./schema.graphql` in the project root, if it exists
5. Otherwise, a configuration error (`FLM2001`)

### Configuration reference

| Option                   | Type                                          | Default                                                  | Description                                                                                                                                                    |
| ------------------------ | --------------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schemaPath`             | `string`                                      | `./schema.graphql` if present                            | Path to a local SDL schema file relative to `projectDir`.                                                                                                      |
| `schema`                 | `string \| Readonly<Record<string, unknown>>` | `undefined`                                              | Introspection JSON path, introspection object, or inline SDL string.                                                                                           |
| `url`                    | `string`                                      | `undefined`                                              | GraphQL endpoint to introspect when no local schema is configured.                                                                                             |
| `headers`                | `Readonly<Record<string, string>>`            | `undefined`                                              | HTTP headers sent during schema introspection.                                                                                                                 |
| `include`                | `readonly string[]`                           | `['src/**/*.{gql,graphql,vue}']`                         | Globs scanned for GraphQL documents and `<fragment>` SFC blocks.                                                                                               |
| `exclude`                | `readonly string[]`                           | `['**/*.d.ts', '**/node_modules/**', '<runtimeDir>/**']` | Globs skipped during document discovery.                                                                                                                       |
| `fragmentOwnership`      | `'auto' \| 'component' \| 'off'`              | `'auto'`                                                 | Enforces 1:1 fragment-to-component ownership (`FLM1075` / `FLM1076`). `'auto'` enforces in Vue apps; `'component'` enforces everywhere.                        |
| `clients`                | `Readonly<Record<string, ClientConfig>>`      | `undefined`                                              | Named multi-endpoint configuration (mutually exclusive with top-level schema/include options).                                                                 |
| `projectDir`             | `string`                                      | Config file directory                                    | Root directory of your application.                                                                                                                            |
| `runtimeDir`             | `string`                                      | `'.flamme'`                                              | Output directory when materializing artifacts with `flamme generate`.                                                                                          |
| `scalars`                | `Readonly<Record<string, ScalarConfig>>`      | `{}`                                                     | Custom scalar mappings (`{ type, module?, default?, marshal?, unmarshal? }`).                                                                                  |
| `defer`                  | `'server' \| 'client'`                        | `'server'`                                               | `@defer` execution mode: `'server'` uses incremental delivery; `'client'` strips `@defer` spreads from the wire query and fetches them via refetch companions. |
| `types`                  | `Readonly<Record<string, TypeConfig>>`        | `{}`                                                     | Per-type cache key overrides (`{ keys?: readonly string[] }`).                                                                                                 |
| `defaultKeys`            | `readonly string[]`                           | `['id']`                                                 | Default cache key fields for keyed types.                                                                                                                      |
| `defaultCachePolicy`     | `CachePolicy`                                 | `'CacheOrNetwork'`                                       | Default cache policy baked into query artifacts.                                                                                                               |
| `defaultPartial`         | `boolean`                                     | `false`                                                  | Default `partial` setting for query artifacts.                                                                                                                 |
| `defaultPaginateMode`    | `'SinglePage' \| 'Infinite'`                  | `'Infinite'`                                             | Default mode for `@paginate` when no mode argument is given.                                                                                                   |
| `defaultListPosition`    | `'first' \| 'last'`                           | `'last'`                                                 | Default insertion position for `@list` mutations without `@prepend` or `@append`.                                                                              |
| `defaultListTarget`      | `'all' \| 'single'`                           | `'single'`                                               | Default target scope for list operations without `@allLists` or `@listTarget`.                                                                                 |
| `defaultFragmentMasking` | `'enable' \| 'disable'`                       | `'enable'`                                               | Project-wide default for fragment masking.                                                                                                                     |
| `inlineLeafFragments`    | `boolean`                                     | `false`                                                  | Inline eligible leaf fragments directly into wire operations ([details](/fragments#smaller-requests)).                                                         |
| `routing`                | `RoutingConfig`                               | Standard defaults                                        | Filesystem routing options (`pagesDir`, `documentFile`, `layoutDocumentFile`, `documentExtensions`, `document`, `compose`, `loaders`, `convention`, `params`). |
| `logLevel`               | `'error' \| 'warn' \| 'info' \| 'debug'`      | `'info'`                                                 | Compiler logging verbosity.                                                                                                                                    |
| `plugins`                | `readonly CompilerPlugin[]`                   | `[]`                                                     | Custom Node-side compiler plugins.                                                                                                                             |

Two config mistakes fail immediately at load time: `runtimeDir` cannot sit inside your `include` globs (`FLM2001`), and the default export cannot be a Promise (`FLM2004`).

## 3. Add the Vite plugin

Register `flamme()` in `vite.config.ts` **before** `vue()`:

```ts:vite.config.ts
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';
import { flamme } from '@flamme-graphql/vite';

export default defineConfig({
  plugins: [flamme(), vue()],
});
```

By default (`virtual: true`), `flamme()` compiles your `.gql` files in memory and serves compiled artifacts, `virtual:flamme/runtime`, `virtual:flamme/routes`, and `virtual:flamme/manifest` straight to Vite, so no `.flamme/` directory needs to exist before `vite dev` or `vite build`. Pass `flamme({ virtual: false })` only if you want Vite to write `.flamme/` to disk.

::: diagram From source files to the Vue runtime
compile-pipeline
:::

## 4. Create the Vapor app, client, and router

Create a 6-line Vapor root component (`src/App.vue`) using `RouterView` from `vue-router/experimental/vapor`:

```vue:src/App.vue
<script setup vapor lang="ts">
import { RouterView } from 'vue-router/experimental/vapor';
</script>

<template>
  <RouterView />
</template>
```

Mount it with `createVaporApp(App)` and pass the compiled `cacheKeys` and `defaultKeys` from `virtual:flamme/runtime`:

```ts:src/main.ts
import { createVaporApp } from 'vue';
import { createFetchTransport } from '@flamme-graphql/runtime';
import { createFlamme } from '@flamme-graphql/vue';
import { DataLoaderPlugin } from '@flamme-graphql/router';
import { createFlammeRouter } from '@flamme-graphql/router/auto';
import { createWebHistory } from 'vue-router';
import { cacheKeys, defaultKeys } from 'virtual:flamme/runtime';
import App from './App.vue';

const flamme = createFlamme({
  fetch: createFetchTransport({ url: '/graphql' }),
  keys: cacheKeys,
  defaultKeys,
});

await flamme.ready;

const { router, dataLoader } = await createFlammeRouter({
  client: flamme.client,
  history: createWebHistory(),
});

const app = createVaporApp(App);
app.use(flamme.plugin);
app.use(DataLoaderPlugin, dataLoader());
app.use(router);
app.mount('#app');
```

Install the plugins in that exact order: `flamme.plugin`, then `DataLoaderPlugin`, then `router`. Always `await flamme.ready` before mounting. For a standard client it resolves immediately; in local-first mode it restores your durable cache before the first route renders.

::: warning Always pass `cacheKeys` and `defaultKeys`
If you omit `keys: cacheKeys` and `defaultKeys`, the runtime falls back to keying every type by `id` alone. Passing the compiled values from `virtual:flamme/runtime` keeps your runtime cache aligned with your schema `@key` directives and `flamme.config.ts`.
:::

With `createFlammeRouter()`, files under `src/pages/` define your routes automatically:

- `+page.vue` maps to its directory (`src/pages/+page.vue` is `/`), `about.vue` is `/about`, `[id].vue` is `/:id`, `[[id]].vue` is `/:id?`, `+layout.vue` wraps sibling and nested routes, and `404.vue` handles unmatched paths.
- `+page.gql` becomes the route's data loader automatically.
- Route params map to GraphQL variables by name and coerce to the variable's GraphQL type (`$id: Int!` turns `"152"` into `152`).

If you prefer managing `vue-router` routes manually instead of using filesystem routing, use `useRouteQuery` with explicit loaders (see [Router integration](/router)).

## 5. Write your first page query and component fragment

Place a query next to the page that needs it:

```graphql:src/pages/species/[id]/+page.gql
query Species($id: Int!) {
  species(id: $id) {
    id
    ...SpeciesCard
  }
}
```

Import the `.gql` file directly in `+page.vue` and pass it to `usePageQuery(Species)`:

```vue:src/pages/species/[id]/+page.vue
<script setup vapor lang="ts">
import { usePageQuery } from '@flamme-graphql/router/auto';
import SpeciesCard from '../../../components/SpeciesCard/SpeciesCard.vue';
import Species from './+page.gql';

const { data, fetching, errors } = usePageQuery(Species);
</script>

<template>
  <p v-if="fetching && !data">Loading...</p>
  <p v-else-if="errors">{{ errors[0]?.message }}</p>
  <SpeciesCard v-else-if="data?.species" :species="data.species" />
</template>
```

Keep each component and its fragment together in a component subfolder (the recommended layout for humans and coding agents alike):

```graphql:src/components/SpeciesCard/SpeciesCard.gql
fragment SpeciesCard on Species {
  name
}
```

```vue:src/components/SpeciesCard/SpeciesCard.vue
<script setup vapor lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
import SpeciesCard from './SpeciesCard.gql';

const props = defineProps({
  species: fragmentProp(SpeciesCard),
});
const { data } = useFragment(() => props.species, SpeciesCard);
</script>

<template>
  <h1 v-if="data">{{ data.name }}</h1>
</template>
```

Because TypeScript 7.1 runs `@flamme-graphql/content-mapper` and `@vue/content-mapper` together, `data.name` is typed immediately as you edit `SpeciesCard.gql`, and the compiler verifies that `SpeciesCard.gql` belongs exclusively to `SpeciesCard.vue` (`FLM1075` / `FLM1076`).

For non-page components that own an independent query (such as a search popover or on-mount backlinks), place the query in a `.gql` file and pass it to `useQuery(Document, variables)`.

## 6. CLI workflow and CI checks

Use the `flamme` CLI for CI validation, persisted query manifests, sidecar declarations, and inspecting compiled documents:

```text
flamme check    [--config <path>] [--json] [--persisted]
flamme generate [--config <path>] [--declarations] [--persisted] [--watch] [--force] [--silent]
flamme explain  <Document> [--config <path>] | explain --fragment <Name>
flamme refs     <Fragment> [--config <path>]
flamme init     [--dry-run]
```

| Command                   | What it does                                                                                                                                                                                                     |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `check`                   | Runs full validation without writing files. Exits `1` on any error diagnostic (warnings still exit `0`). Supports `--json` for CI tools and `--persisted` to verify your persisted query manifest is up to date. |
| `generate --declarations` | Emits `*.d.gql.ts` / `*.d.graphql.ts` (`allowArbitraryExtensions`) sidecars from the same Rust emitter for external tools that do not run TS 7.1 content mappers yet.                                            |
| `generate`                | Materializes `.flamme/` on disk (and `.flamme/persisted.json` with `--persisted`) for inspection, persisted manifests, or non-Vite pipelines.                                                                    |
| `explain`                 | Prints an artifact's source path, hash, variables, cache keys, loading/pagination metadata, and printed GraphQL text. Use `--fragment <Name>` for fragments.                                                     |
| `refs`                    | Lists a fragment's definition and every file, line, and column that spreads it.                                                                                                                                  |
| `init`                    | Scaffolds `flamme.config.ts` and updates `.gitignore`. Pass `--dry-run` to preview changes.                                                                                                                      |

Exit codes are predictable for scripts and CI pipelines: `0` for success, `1` for compile errors, `2` for config or usage errors, `3` for schema load failures, and `4` for internal errors.

```proof
id: flamme-check-exit-code
claim: `flamme check` exits 1 when a project has a broken document and 0 when it is clean.
check: flamme-check-exit-code
expected: The broken project exits 1 with its `FLM` diagnostic on stdout and a summary on stderr; the clean project exits 0 with no output.
```

### Fast clean builds with JSON config

If your project uses a local SDL schema and `.graphql`/`.gql` files without plugins or custom config hooks, use a declarative `flamme.config.json`:

```json:flamme.config.json
{
  "schemaPath": "./schema.graphql",
  "include": ["src/**/*.gql"],
  "inlineLeafFragments": true
}
```

Both `@flamme-graphql/content-mapper` and `flamme generate --config flamme.config.json` read JSON configs directly in the native Rust engine without spawning a Node worker. Keep `flamme.config.ts` whenever you use plugins or TypeScript config logic.
