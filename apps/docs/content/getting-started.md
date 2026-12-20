---
title: "Getting started"
group: "Start here"
order: 2
slug: "getting-started"
---

# Getting started

Set up Flamme in a Vue + Vite app and run your first compiled query in a few minutes.

## 1. Install the packages

Install the runtime packages alongside `vue`, `vue-router`, and `graphql`, and add the Vite plugin and CLI as dev dependencies:

```bash
pnpm add @flamme-graphql/vue @flamme-graphql/runtime @flamme-graphql/router vue vue-router graphql
pnpm add -D @flamme-graphql/vite @flamme-graphql/cli @flamme-graphql/core
```

::: tip Using the CLI without Vite
For a compiler-only setup without Vite or route loaders, install `@flamme-graphql/vue`, `@flamme-graphql/runtime`, and `graphql`, plus `@flamme-graphql/cli` and `@flamme-graphql/core` as dev dependencies. Optional packages add local-first persistence (`@flamme-graphql/local`), Effect bindings (`@flamme-graphql/effect`), and Nuxt integration (`@flamme-graphql/nuxt`).
:::

`@flamme-graphql/router` intentionally targets `vue-router` `^5.4.0` because its route loaders build directly on Vue Router 5's `DataLoaderPlugin` primitives. Apps on `vue-router` 4 can use `@flamme-graphql/vue` (`useQuery` and `useAwaitedQuery`) without installing `@flamme-graphql/router`.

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

## 2. Configure your schema

Create `flamme.config.ts` at the root of your project and point it at your GraphQL schema:

```ts:flamme.config.ts
import { defineConfig } from '@flamme-graphql/core';

export default defineConfig({
  schemaPath: './schema.graphql',
  include: ['src/**/*.{vue,ts,tsx,graphql,gql}'],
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

Node 22.18 and newer strip TypeScript types natively when loading `flamme.config.ts` (on Node 22.12 through 22.17, pass `--experimental-strip-types`). Flamme checks for `flamme.config.ts` and `graphql.config.ts` in that order, or you can point to a custom file with `--config <path>` in the CLI or `configFile` in the Vite plugin.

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
| `include`                | `readonly string[]`                           | `['src/**/*.{vue,ts,tsx,gql,graphql}']`                  | Globs scanned for GraphQL documents.                                                                                                                           |
| `exclude`                | `readonly string[]`                           | `['**/*.d.ts', '**/node_modules/**', '<runtimeDir>/**']` | Globs skipped during document discovery.                                                                                                                       |
| `clients`                | `Readonly<Record<string, ClientConfig>>`      | `undefined`                                              | Named multi-endpoint configuration (mutually exclusive with top-level schema/include options).                                                                 |
| `projectDir`             | `string`                                      | Config file directory                                    | Root directory of your application.                                                                                                                            |
| `runtimeDir`             | `string`                                      | `'.flamme'`                                              | Output directory for generated artifacts and types.                                                                                                            |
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

## 3. Write your first query

Place a query next to the page that needs it:

```graphql:src/pages/species/[id]/+page.gql
query Species($id: Int!) {
  species(id: $id) {
    id
    name
  }
}
```

A `+page.gql` (or `+page.graphql`) file defines the query for the page in the same directory. If you prefer TypeScript or want several pages to share one document, export `Page` from `+page.ts` instead. Both compile to the exact same artifact and hash.

## 4. Run codegen and wire TypeScript

Generate the `.flamme/` directory:

```bash
pnpm exec flamme generate
```

::: diagram From source files to the Vue runtime
compile-pipeline
:::

Flamme writes all generated artifacts, types, and route tables into `.flamme/`:

```text
.flamme/
  artifacts/
    Species.ts
  graphql/
    enums.ts
    inputs.ts
  runtime/
    index.ts
  ambient.d.ts
  auto-routes.ts
  index.ts
  manifest.json
  props.ts
  routes.ts
  schema.graphql
  tsconfig.json
```

| File                  | Purpose                                                                                                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `artifacts/<Name>.ts` | One compiled module per document containing the runtime artifact and generated types (`$result`, `$input`, `$unmasked`, `$optimistic`, `$data`, `$key`, `$artifact`).           |
| `index.ts`            | The `$flamme` barrel re-exporting documents, common types, `DocumentMap`, and `graphql()` overloads.                                                                            |
| `runtime/index.ts`    | Re-exports `@flamme-graphql/runtime` alongside your generated `cacheKeys` and `defaultKeys`.                                                                                    |
| `routes.ts`           | Generated route records, loaders, `pages`, `pageQueries`, and `FlammeGeneratedRoutes` type augmentation (emitted when `src/pages/` exists).                                     |
| `auto-routes.ts`      | Fallback shim imported by `createFlammeRouter()` before custom route tables are installed.                                                                                      |
| `props.ts`            | Runtime Vue prop descriptors (`<Name>Prop`) and validators (`is<Name>Key`) imported from `$flamme/props`. Kept out of `index.ts` so non-Vue consumers do not pull in Vue types. |
| `graphql/enums.ts`    | String-literal union types (`<Enum>$options`) for every schema enum.                                                                                                            |
| `graphql/inputs.ts`   | Readonly TypeScript interfaces for every input object type.                                                                                                                     |
| `ambient.d.ts`        | `declare module` declarations for configured document extensions (`.gql` and `.graphql` by default).                                                                            |
| `schema.graphql`      | Your schema SDL plus Flamme's built-in directive and enum definitions.                                                                                                          |
| `manifest.json`       | Machine-readable index of documents, fragments, lists, pagination specs, and schema hash.                                                                                       |
| `tsconfig.json`       | Generated TypeScript config defining the `$flamme` path aliases and includes.                                                                                                   |

Every generated TypeScript file starts with the same header comment so you can tell immediately in your editor that it is derived output:

```ts:.flamme/artifacts/Info.ts (excerpt)
/** This file is automatically generated by Flamme. Do not edit. */
export type Info$result = {
  readonly species: {
    readonly id: number;
    readonly name: string;
  } | null;
};
```

JSON files (`manifest.json`, `tsconfig.json`, `persisted.json`) and `schema.graphql` omit the banner because JSON does not allow comments and `schema.graphql` preserves your SDL.

Add `.flamme/` to `.gitignore` and extend `.flamme/tsconfig.json` from your project's `tsconfig.json` (or run `pnpm exec flamme init` to automate both):

```json:tsconfig.json
{
  "extends": ["./.flamme/tsconfig.json"]
}
```

With that one line, `tsc` and `vue-tsc` resolve `$flamme`, `$flamme/props`, `$flamme/runtime`, and `$flamme/artifacts/*` with zero extra path configuration.

## 5. Add the Vite plugin

Register `flamme()` in `vite.config.ts` **before** the Vue plugin:

```ts:vite.config.ts
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';
import { flamme } from '@flamme-graphql/vite';

export default defineConfig({
  plugins: [flamme(), vue()],
});
```

`flamme()` installs two internal plugins: a `pre` transform that rewrites GraphQL tags before Vue compiles your SFCs, and a codegen/HMR plugin that runs generation, configures `$flamme` aliases, and ignores `.flamme/` in Vite's file watcher. Putting `vue()` first causes the transform to see compiled JavaScript instead of raw SFC source, so Flamme warns you if the order is reversed.

Set `FLAMME_SKIP_GENERATE=1` (or `true`) if you want Vite to read an existing `.flamme/manifest.json` without running codegen.

## 6. Create the client and router

Create your Flamme client with `createFlamme` and pass in the generated `cacheKeys` and `defaultKeys` from `$flamme/runtime`:

```ts:src/main.ts
import { createApp } from 'vue';
import { createFetchTransport } from '@flamme-graphql/runtime';
import { createFlamme } from '@flamme-graphql/vue';
import { DataLoaderPlugin } from '@flamme-graphql/router';
import { createFlammeRouter } from '@flamme-graphql/router/auto';
import { createWebHistory } from 'vue-router';
import { cacheKeys, defaultKeys } from '$flamme/runtime';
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

const app = createApp(App);
app.use(flamme.plugin);
app.use(DataLoaderPlugin, dataLoader());
app.use(router);
app.mount('#app');
```

Install the plugins in that exact order: `flamme.plugin`, then `DataLoaderPlugin`, then `router`. Always `await flamme.ready` before mounting. For a standard client it resolves immediately; in local-first mode it restores your durable cache before the first route renders.

::: warning Always pass `cacheKeys` and `defaultKeys`
If you omit `keys: cacheKeys` and `defaultKeys`, the runtime falls back to keying every type by `id` alone. Passing the generated values from `$flamme/runtime` keeps your runtime cache aligned with your schema `@key` directives and `flamme.config.ts`.
:::

With `createFlammeRouter()`, files under `src/pages/` define your routes automatically:

- `+page.vue` maps to its directory (`src/pages/+page.vue` is `/`), `about.vue` is `/about`, `[id].vue` is `/:id`, `[[id]].vue` is `/:id?`, `+layout.vue` wraps sibling and nested routes, and `404.vue` handles unmatched paths.
- `+page.gql` (or `+page.ts` exporting `Page`) becomes the route's data loader automatically.
- Route params map to GraphQL variables by name and coerce to the variable's GraphQL type (`$id: Int!` turns `"152"` into `152`).

If you prefer managing `vue-router` routes manually instead of using filesystem routing, use `useRouteQuery` with explicit loaders (see [Router integration](/router)).

## 7. Read data in your page

Call `usePageQuery()` inside your page component with no arguments. Flamme binds it to the route's generated loader and infers the exact result type from `+page.gql`:

```vue:src/pages/species/[id]/+page.vue
<script setup lang="ts">
import { usePageQuery } from '@flamme-graphql/router/auto';

const { data, fetching, errors } = usePageQuery();
</script>

<template>
  <p v-if="fetching && !data">Loading...</p>
  <p v-else-if="errors">{{ errors[0]?.message }}</p>
  <p v-else-if="data">{{ data.species?.name }}</p>
</template>
```

Because the route loader populates the normalized cache before the page mounts, the initial render is a cache hit and navigating back to a visited page sends zero requests.

For non-page components that need their own independent query (like a search popover or modal), define the query in a `.gql` file or `.ts` module and call `useQuery(document, variables)`:

```ts:src/documents/species.ts
import { graphql } from '$flamme';

export const SpeciesDoc = graphql(`
  query Species($id: Int!) {
    species(id: $id) {
      id
      name
    }
  }
`);
```

Queries cannot be declared inline inside `.vue` components (`FLM1027`) because route loaders need to discover them statically. Fragments, mutations, and subscriptions can be declared inline inside `<script setup>` using `graphql()` imported from `$flamme`.

## 8. CLI workflow and CI checks

Use the `flamme` CLI for codegen, watch mode, CI validation, and inspecting compiled documents:

```text
flamme generate [--config <path>] [--watch] [--force] [--silent] [--persisted]
flamme check    [--config <path>] [--json] [--persisted]
flamme explain  <Document> [--config <path>] | explain --fragment <Name>
flamme refs     <Fragment> [--config <path>]
flamme init     [--dry-run]
```

| Command    | What it does                                                                                                                                                                                                     |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `generate` | Compiles your project and writes `.flamme/` atomically. Skips unchanged files unless `--force` is passed. Add `--persisted` to emit `.flamme/persisted.json`.                                                    |
| `check`    | Runs full validation without writing files. Exits `1` on any error diagnostic (warnings still exit `0`). Supports `--json` for CI tools and `--persisted` to verify your persisted query manifest is up to date. |
| `explain`  | Prints an artifact's source path, hash, variables, cache keys, loading/pagination metadata, and printed GraphQL text. Use `--fragment <Name>` for fragments.                                                     |
| `refs`     | Lists a fragment's definition and every file, line, and column that spreads it.                                                                                                                                  |
| `init`     | Scaffolds `flamme.config.ts`, wires `./.flamme/tsconfig.json` into `tsconfig.json`, and adds `.flamme/` to `.gitignore`. Pass `--dry-run` to preview changes.                                                    |

Exit codes are predictable for scripts and CI pipelines: `0` for success, `1` for compile errors, `2` for config or usage errors, `3` for schema load failures, and `4` for internal errors.

```proof
id: flamme-check-exit-code
claim: `flamme check` exits 1 when a project has a broken document and 0 when it is clean.
check: flamme-check-exit-code
expected: The broken project exits 1 with its `FLM` diagnostic on stdout and a summary on stderr; the clean project exits 0 with no output.
```

### Fast clean builds with JSON config

If your project uses a local SDL schema and standalone `.graphql`/`.gql` files without plugins or custom config hooks, you can pass a declarative JSON config to `pnpm exec flamme generate --config flamme.config.json`:

```json:flamme.config.json
{
  "schemaPath": "./schema.graphql",
  "include": ["src/queries/**/*.graphql"],
  "inlineLeafFragments": true
}
```

Clean builds with a JSON config run directly through the prebuilt Rust compiler addon on Linux, macOS, and Windows and publish `.flamme/` in a single atomic rename. Incremental rebuilds, apps with `src/pages/`, and runs with diagnostics automatically route through the full pipeline under the same command. Keep `flamme.config.ts` whenever you use plugins or TypeScript config logic.
