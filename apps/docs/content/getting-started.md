---
title: "Getting started"
group: "Start here"
order: 2
slug: "getting-started"
---

# Getting started

Set up Flamme with Vue, Vite, and TypeScript content mappers and run your first compiled query in a few minutes, with no codegen step before `vite dev`.

::: agent-prompt

## 1. Install the packages

Flamme supports Vue 3.5+ (with Vue 3.6 required for Vapor mode), Node 24+, and two TypeScript setups (see [Compatibility](/compatibility) for the full version matrix, Nuxt 5, and optional packages):

- **TypeScript 7.1 (`>=7.1.0`):** zero-codegen typing via `@vue/content-mapper` and `@flamme-graphql/content-mapper`.
- **TypeScript 5.x / 6.x (`vue-tsc` v2 & v3):** `<fragment lang="graphql">` typing via `@flamme-graphql/vue/volar` plus `flamme generate`.

```bash
# Vue 3.6 Vapor + TypeScript 7.1 (zero codegen)
pnpm add @flamme-graphql/vue @flamme-graphql/runtime @flamme-graphql/router vue@rc vue-router graphql
pnpm add -D @flamme-graphql/vite @flamme-graphql/content-mapper @flamme-graphql/cli @flamme-graphql/core @vue/content-mapper typescript

# Vue 3.5 + TypeScript 5.x / 6.x (vue-tsc / Volar)
pnpm add @flamme-graphql/vue @flamme-graphql/runtime @flamme-graphql/router vue vue-router graphql
pnpm add -D @flamme-graphql/vite @flamme-graphql/cli @flamme-graphql/core vue-tsc typescript@^5.9.0
```

::: tip Optional packages
Add `@flamme-graphql/local` for offline persistence, `@flamme-graphql/effect` for Effect bindings, `@flamme-graphql/pothos` for Pothos GraphQL schema sync, or `@flamme-graphql/nuxt` for Nuxt 5 integration.
:::

`@flamme-graphql/core` installs a prebuilt native Rust binary automatically through platform optional dependencies (`linux-x64/arm64` glibc and musl, `darwin-arm64/x64`, `win32-x64-msvc`) and falls back to `wasm32-wasi` when no native target matches.

## 2. Configure your schema and TypeScript

Create `flamme.config.ts` at the project root and point it at your schema:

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

Register both content mappers in `tsconfig.json` so TypeScript checks `.vue` files, `<fragment lang="graphql">` blocks, and `.gql` files directly in memory:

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

Run type checking directly with TypeScript:

```bash
pnpm exec tsc --runExternalCode --noEmit
```

### Using Vue 3.5 with TypeScript 5.x / 6.x (`vue-tsc`)

On TypeScript 5.x or 6.x, skip `@vue/content-mapper` and `@flamme-graphql/content-mapper`. Run `flamme init` to extend `./.flamme/tsconfig.json` and register `@flamme-graphql/vue/volar` under `vueCompilerOptions.plugins`, then generate artifacts and run `vue-tsc`:

```json:tsconfig.json
{
  "extends": ["./.flamme/tsconfig.json"],
  "vueCompilerOptions": {
    "plugins": ["@flamme-graphql/vue/volar"]
  }
}
```

```bash
pnpm exec flamme generate
pnpm exec vue-tsc --noEmit
```

Flamme loads `flamme.config.ts` (or `flamme.config.json` / `graphql.config.ts`) natively in Node without a build step, resolving your schema in order from `schemaPath`, `schema`, `url`, or `./schema.graphql` (failing with `FLM2001` if none exists).

### Configuration reference

| Option                   | Default                              | Purpose                                                                   |
| ------------------------ | ------------------------------------ | ------------------------------------------------------------------------- |
| `schemaPath`             | `./schema.graphql`                   | Path, glob, or array of paths/globs to local SDL schema file(s)           |
| `schema`                 | `undefined`                          | Introspection JSON path/object, executable `GraphQLSchema`, or inline SDL |
| `url`, `headers`         | `undefined`                          | Remote endpoint and headers for introspection                             |
| `include`                | `['src/**/*.{gql,graphql,vue}']`     | Globs scanned for documents and `<fragment>` blocks                       |
| `exclude`                | `d.ts`, `node_modules`, `runtimeDir` | Globs skipped during discovery                                            |
| `fragmentOwnership`      | `'auto'`                             | `'auto'`, `'component'`, or `'off'` (`FLM1075`/`FLM1076`)                 |
| `clients`                | `undefined`                          | Named multi-endpoint map                                                  |
| `projectDir`             | Config directory                     | Root directory of the application                                         |
| `runtimeDir`             | `'.flamme'`                          | Output directory for `flamme generate`                                    |
| `scalars`                | `{}`                                 | Custom scalar TS types and `marshal`/`unmarshal` hooks                    |
| `defer`                  | `'server'`                           | `'server'` incremental delivery or `'client'` refetch                     |
| `types`, `defaultKeys`   | `{}`, `['id']`                       | Per-type cache key fields, embedded `merge`, and `resolveQuery`           |
| `cacheMode`              | `'normalized'`                       | `'normalized'` (default) or `'document'` for `$flamme/vue` (`FLM1083`)    |
| `defaultCachePolicy`     | `'CacheOrNetwork'`                   | Default policy baked into query artifacts                                 |
| `defaultPaginateMode`    | `'Infinite'`                         | `'Infinite'` or `'SinglePage'` for `@paginate`                            |
| `defaultListPosition`    | `'last'`                             | `'first'` or `'last'` default for `@list` inserts                         |
| `defaultListTarget`      | `'single'`                           | `'single'` or `'all'` target scope for list mutations                     |
| `defaultFragmentMasking` | `'enable'`                           | `'enable'` or `'disable'` project-wide masking                            |
| `inlineLeafFragments`    | `false`                              | Inline eligible leaf fragments ([details](/fragments#smaller-requests))   |
| `routing`                | Standard defaults                    | Filesystem routing, composition, and param coercion                       |
| `logLevel`               | `'info'`                             | `'error'`, `'warn'`, `'info'`, or `'debug'`                               |
| `plugins`                | `[]`                                 | Custom Node-side compiler plugins                                         |

`runtimeDir` cannot overlap `include` (`FLM2001`), and the config export cannot be a Promise (`FLM2004`).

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

By default (`virtual: true`), `flamme()` compiles documents in memory and serves compiled `.gql` artifacts plus `virtual:flamme/runtime`, `virtual:flamme/routes`, and `virtual:flamme/manifest` directly to Vite without writing `.flamme/` or `.flamme/tsconfig.json`.

If you prefer materialized `$flamme`, `$flamme/routes`, or multi-client `$flamme/<client>` barrel imports, pass `flamme({ virtual: false })` (or run `flamme generate`) and extend `./.flamme/tsconfig.json` (or map `"$flamme"` and `"$flamme/*"` under `compilerOptions.paths` in `tsconfig.json`) so TypeScript resolves the `$flamme/*` alias.

::: diagram From source files to the Vue runtime
compile-pipeline
:::

## 4. Create the app, client, and router

Create a Vapor root component (`src/App.vue`) using `RouterView` from `vue-router/experimental/vapor`:

```vue:src/App.vue
<script setup vapor lang="ts">
import { RouterView } from 'vue-router/experimental/vapor';
</script>

<template>
  <RouterView />
</template>
```

Mount it with `createVaporApp(App)` and pass `cacheKeys` and `defaultKeys` from `virtual:flamme/runtime`:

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

Install plugins in that order: `flamme.plugin`, `DataLoaderPlugin`, then `router`, and always `await flamme.ready` before mounting.

::: note Using standard Vue (VDOM)?
The guides use Vue 3.6 Vapor as the recommended default, and standard Vue VDOM apps work out of the box with no extra adapter. Substitute `createApp` for `createVaporApp`, `createSSRApp` for `createVaporSSRApp`, `<script setup lang="ts">` for `<script setup vapor lang="ts">`, and `RouterView` from `vue-router` for `vue-router/experimental/vapor`. Every composable (`useQuery`, `useFragment`, `useFragments`, `useMutation`, `usePageQuery`, `useDeferred`) works identically in both modes; `<Deferred>` uses standard VDOM `defineComponent`, while pure Vapor apps without `vaporInteropPlugin` call `useDeferred()` directly.
:::

::: warning Always pass `cacheKeys` and `defaultKeys`
Omitting them makes the runtime key every type by `id` alone instead of respecting schema `@key` directives and `flamme.config.ts`.
:::

With `createFlammeRouter()`, files under `src/pages/` define routes automatically (`+page.vue`, `about.vue`, `[id].vue`, `[[id]].vue`, `+layout.vue`, `404.vue`), `+page.gql` becomes the route loader, and URL params coerce automatically from GraphQL variable types. For manual `vue-router` setups, see [Router integration](/router).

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
import SpeciesCard from '../../../components/SpeciesCard.vue';
import Species from './+page.gql';

const { data, fetching, errors } = usePageQuery(Species);
</script>

<template>
  <p v-if="fetching && !data">Loading...</p>
  <p v-else-if="errors">{{ errors[0]?.message }}</p>
  <SpeciesCard v-else-if="data?.species" :species="data.species" />
</template>
```

Declare the child component's fragment directly inside `<fragment lang="graphql">` in `SpeciesCard.vue` (or in a colocated `SpeciesCard.gql` file; see [Fragments](/fragments)):

```vue:src/components/SpeciesCard.vue
<fragment lang="graphql">
fragment SpeciesCard on Species {
  name
}
</fragment>

<script setup vapor lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';

const props = defineProps({
  species: fragmentProp(SpeciesCard),
});
const { data } = useFragment(() => props.species, SpeciesCard);
</script>

<template>
  <h1 v-if="data">{{ data.name }}</h1>
</template>
```

TypeScript types `SpeciesCard`, `props.species`, and `data.name` immediately as you edit. For non-page components that own an independent query (such as a search dialog), put the query in a `.gql` file and call `useQuery(Document, variables)`.

## 6. CLI workflow and CI checks

Use the `flamme` CLI (JSON-first by default; pass `--human` for terminal text) for CI validation, persisted query manifests, sidecar declarations, document inspection, LSP, and MCP:

```text
flamme check    [--config <path>] [--client <name>] [--persisted] [--human]
flamme generate [--config <path>] [--client <name>] [--declarations] [--persisted] [--force] [--human]
flamme explain  <name> [--fragment] [--config <path>] [--client <name>] [--human]
flamme refs     <fragment> [--config <path>] [--client <name>] [--human]
flamme usage    [Type] [--unused] [--overlaps] [--config <path>] [--client <name>] [--human]
flamme impact   <next-schema> [--manifest <path>] [--fail-on <level>] [--config <path>] [--client <name>] [--human]
flamme diff     [--base <ref>] [--markdown] [--fail-on <level>] [--config <path>] [--client <name>] [--human]
flamme inspect  --capabilities [--config <path>] [--client <name>] [--human]
flamme init     [--dry-run] [--human]
flamme lsp      [--config <path>] [--client <name>] [--stdio]
flamme mcp
```

| Command                   | Purpose                                                                                            |
| ------------------------- | -------------------------------------------------------------------------------------------------- |
| `check`                   | Validate all documents with zero writes (`--persisted`, `--human`)                                 |
| `generate --declarations` | Emit `*.d.gql.ts` sidecars for tools without content mappers                                       |
| `generate`                | Materialize `.flamme/` or `.flamme/persisted.json` on disk                                         |
| `explain`                 | Inspect hash, variables, keys, static list cardinality, and printed GraphQL for a document         |
| `refs`                    | List every file and line spreading a fragment                                                      |
| `usage`                   | Index authored schema coordinate usage and optional same-client Query root overlaps                |
| `impact`                  | Compare the workspace schema against a proposed schema across source and deployed `persisted.json` |
| `diff`                    | Diff operations and static list cardinality against a git merge-base or base `persisted.json`      |
| `inspect`                 | List enabled and pruned `FLAMME_CAP_*` runtime capabilities with first-cause attribution           |
| `init`                    | Scaffold `flamme.config.ts` and update `.gitignore`                                                |
| `lsp`                     | Run the Rust-backed GraphQL Language Server over stdio                                             |
| `mcp`                     | Serve Flamme capabilities to coding agents over MCP stdio                                          |

Exit codes follow AcidCat: `0` success, `1` compile/config/schema failure or negative check verdict (with structured JSON on stdout), `2` unknown command, `3` invalid CLI flags/input, `5` internal error, `130` cancellation before dispatch, interrupted one-shot command or forced server exit. On `SIGINT`, `flamme mcp` and `flamme lsp` exit with `0` and leave stderr empty if they stop cleanly within the grace period. If `RunOptions.signal` is already aborted, `run` returns `130` without starting the server or taking ownership of stdin. A clean stop while serving returns `0` with empty stderr.

```proof
id: flamme-check-exit-code
claim: `flamme check` exits 1 when a project has a broken document and 0 when it is clean.
check: flamme-check-exit-code
expected: The broken project exits 1 with its `FLM` diagnostic in the JSON report on stdout; the clean project exits 0 with `{ "ok": true, ... }`.
```

### Fast clean builds with JSON config

If you use a local SDL schema without compiler plugins, a declarative `flamme.config.json` lets the native Rust engine read config directly without spawning a Node worker:

```json:flamme.config.json
{
  "schemaPath": "./schema.graphql",
  "include": ["src/**/*.{gql,vue}"],
  "inlineLeafFragments": true
}
```
