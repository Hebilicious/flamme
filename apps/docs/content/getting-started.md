---
title: "Getting started"
group: "Start here"
order: 2
slug: "getting-started"
---

# Getting started

This page takes an empty Vue project to a first compiled query: the config, the schema, the document, the
generated tree, the client, the router, and the page that reads the data.

## Install

Install the runtime packages alongside `vue`, `vue-router`, and `graphql`, and add the Vite plugin and CLI as development dependencies:

```bash
pnpm add @flamme-graphql/vue @flamme-graphql/runtime @flamme-graphql/router vue vue-router graphql
pnpm add -D @flamme-graphql/vite @flamme-graphql/cli @flamme-graphql/core
```

For a compiler-only setup without Vite or route loaders, install `@flamme-graphql/vue`, `@flamme-graphql/runtime`, and `graphql`, plus `@flamme-graphql/cli` and `@flamme-graphql/core` as development dependencies. Optional packages add local-first persistence (`@flamme-graphql/local`), Effect bindings (`@flamme-graphql/effect`), and Nuxt integration (`@flamme-graphql/nuxt`).

## 1. Point the compiler at a schema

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

`defineConfig` is a typed identity function that gives completion and full type checking. The compiler
imports the file directly. Node 22.18 and newer strip the types, so no build step is needed (on 22.12 to
22.17, run the CLI with `--experimental-strip-types`). `flamme.config.ts` and `graphql.config.ts` are
searched in that order; pass `--config <path>` to the CLI or `configFile` to the Vite plugin to override.

The schema source is chosen in this order:

1. `schemaPath`, when set.
2. Otherwise `schema`: a path to an introspection JSON file, an introspection object, or SDL text.
3. Otherwise `url`, which is introspected with `headers`.
4. Otherwise `./schema.graphql` when that file exists.
5. Otherwise a config error (`FLM2001`).

### Every option

| Option                   | Type                                          | Default                                                             | Meaning                                                                                                                                                                                                                                                                                          |
| ------------------------ | --------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `schemaPath`             | `string`                                      | `undefined`; falls back to `./schema.graphql` when that file exists | Path to an SDL file, relative to `projectDir`. Takes precedence over `url` and `schema`.                                                                                                                                                                                                         |
| `schema`                 | `string \| Readonly<Record<string, unknown>>` | `undefined`                                                         | An introspection JSON file path, an introspection object, or an in-memory SDL string.                                                                                                                                                                                                            |
| `url`                    | `string`                                      | `undefined`                                                         | Endpoint to introspect when there is no schema file or string.                                                                                                                                                                                                                                   |
| `headers`                | `Readonly<Record<string, string>>`            | `undefined`                                                         | Headers sent with an introspection request.                                                                                                                                                                                                                                                      |
| `include`                | `readonly string[]`                           | `['src/**/*.{vue,ts,tsx,graphql,gql}']`                             | Globs to discover documents in.                                                                                                                                                                                                                                                                  |
| `exclude`                | `readonly string[]`                           | `['**/*.d.ts', '**/node_modules/**', '<runtimeDir>/**']`            | Globs excluded from discovery. `<runtimeDir>` is replaced with the resolved directory name.                                                                                                                                                                                                      |
| `projectDir`             | `string`                                      | the config file's directory                                         | App root.                                                                                                                                                                                                                                                                                        |
| `runtimeDir`             | `string`                                      | `.flamme`                                                           | Generated directory, resolved against the project root. Absolute paths are kept.                                                                                                                                                                                                                 |
| `scalars`                | `Readonly<Record<string, ScalarConfig>>`      | `{}`                                                                | Custom scalar mapping. `ScalarConfig` is `{ type: string; module?: string; default?: boolean }`.                                                                                                                                                                                                 |
| `types`                  | `Readonly<Record<string, TypeConfig>>`        | `{}`                                                                | Per-type cache-key configuration, `{ keys?: readonly string[] }`.                                                                                                                                                                                                                                |
| `defaultKeys`            | `readonly string[]`                           | `['id']`                                                            | Fallback key fields for every type.                                                                                                                                                                                                                                                              |
| `defaultCachePolicy`     | `CachePolicy`                                 | `'CacheOrNetwork'`                                                  | Cache policy baked into every query artifact.                                                                                                                                                                                                                                                    |
| `defaultPartial`         | `boolean`                                     | `false`                                                             | The `partial` flag baked into every query artifact.                                                                                                                                                                                                                                              |
| `defaultPaginateMode`    | `'SinglePage' \| 'Infinite'`                  | `'SinglePage'`                                                      | `mode` for a bare `@paginate`.                                                                                                                                                                                                                                                                   |
| `defaultListPosition`    | `'first' \| 'last'`                           | `'last'`                                                            | Position of a generated list insert without `@prepend`.                                                                                                                                                                                                                                          |
| `defaultListTarget`      | `'all' \| 'single'`                           | `'single'`                                                          | Target of a generated list operation without `@listTarget`.                                                                                                                                                                                                                                      |
| `inlineLeafFragments`    | `boolean`                                     | `false`                                                             | Print eligible fragment fields directly in requests. [How this affects persisted queries](/fragments#smaller-requests).                                                                                                                                                                          |
| `defaultFragmentMasking` | `'enable' \| 'disable'`                       | `'enable'`                                                          | Project-wide fragment-masking default.                                                                                                                                                                                                                                                           |
| `routing`                | `RoutingConfig`                               | `undefined` (the documented defaults)                               | Filesystem routing conventions: `pagesDir` (`'src/pages'`), `documentFile` (`'+page.gql'`), `layoutDocumentFile` (`'+layout.gql'`), `document` (`'auto' \| 'colocated' \| 'page-module'`) and `params` (per-route param renames). The convention also adds the colocated documents to `include`. |
| `logLevel`               | `'error' \| 'warn' \| 'info' \| 'debug'`      | `'info'`                                                            | Verbosity of the compiler's own reporting.                                                                                                                                                                                                                                                       |
| `plugins`                | `readonly CompilerPlugin[]`                   | `[]`                                                                | Compiler plugin hooks. Node only.                                                                                                                                                                                                                                                                |

Two validation rules catch mistakes at load time. `runtimeDir` must not be inside `include`: the default
`exclude` hides the generated directory from discovery, so a relative overlap throws `FLM2001`. An async
config (a Promise default export) is rejected with `FLM2004` rather than falling back to defaults. Every
enum-like option is checked against its literal set.

## 2. Write the first document

```graphql:src/pages/species/+page.gql
query Species($id: Int!) {
  species(id: $id) {
    id
    name
  }
}
```

This is the query of the page beside it: a page's query is the `+page.gql` of its directory, next to the
`+page.vue` that renders it. The flat spelling reads the `+page.gql` of the directory named after the
page (`src/pages/species/[id]/+page.gql` for `src/pages/species/[id].vue`). The same document can also be
`src/pages/species/+page.ts` exporting `Page`, which is how several pages share one document. The
compiler treats both as one document with one hash, so the choice is a layout decision, not a semantic
one.

## 3. Generate and read the tree

```bash
flamme generate
```

Everything lands in `.flamme/` (`runtimeDir`):

```text
.flamme/
  artifacts/
    Favorites.ts
    Info.ts
    SpriteInfo.ts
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

| Path                  | Contents                                                                                                                                                                                                                                                          |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `artifacts/<Name>.ts` | One module per document: the artifact literal, `<Name>$artifact` and, for an operation, `<Name>$result`, `<Name>$input` and `<Name>$unmasked` (`<Name>$optimistic` as well for a mutation); for a fragment, `<Name>$data`, `<Name>$key` and the default document. |
| `index.ts`            | The barrel documents are imported from, plus the `DocumentMap` type and the `graphql()` overloads.                                                                                                                                                                |
| `runtime/index.ts`    | `export * from '@flamme-graphql/runtime'`, the compiler and runtime versions, `cacheKeys` and `defaultKeys`.                                                                                                                                                      |
| `routes.ts`           | The filesystem route table, written when a `src/pages/` tree exists: `records`, `routes`, `pages`, `pageQueries` and the `FlammeGeneratedRoutes` augmentation.                                                                                                    |
| `auto-routes.ts`      | The shim `createFlammeRouter()` imports when nothing has installed the generated table yet.                                                                                                                                                                       |
| `props.ts`            | One runtime prop descriptor and validator per fragment for `defineProps(...)`; import from `$flamme/props`. It is deliberately not re-exported from `index.ts`, so a project that never uses it pulls no `vue` type dependency.                                   |
| `graphql/enums.ts`    | `<Enum>$options` unions for every schema enum.                                                                                                                                                                                                                    |
| `graphql/inputs.ts`   | One interface per input object type.                                                                                                                                                                                                                              |
| `ambient.d.ts`        | `declare module '*/<Name>.gql'` per non-fragment document. Only `.gql` is declared, not `.graphql`.                                                                                                                                                               |
| `schema.graphql`      | Your SDL plus the compiler's directive and enum definitions.                                                                                                                                                                                                      |
| `manifest.json`       | Machine-readable index: `version`, `compiler`, `runtime`, `schemaHash`, `documents`, `lists`, `fragments`, `paginated`, `defaultKeys`.                                                                                                                            |
| `tsconfig.json`       | The generated TypeScript project the app's own config extends.                                                                                                                                                                                                    |

Every generated file that can carry a comment opens with the same line, so one glance at an editor tab
says where the file came from:

```ts:.flamme/artifacts/Info.ts (excerpt)
/** This file is automatically generated by Flamme. Do not edit. */
export type Info$result = {
  readonly species: {
    readonly id: number;
    readonly name: string;
  } | null;
};
```

Four files cannot hold that line, each for a reason: `manifest.json`, `tsconfig.json` and `persisted.json`
are JSON, parsed by `tsc`, by the CLI and by the runtime, and `schema.graphql` is your own SDL passed
through byte for byte. The two manifests identify themselves by the `compiler` version they carry.

Nothing in `.flamme/` is committed: it is derived output, regenerated in CI with `flamme check` (which
writes nothing) and in the build by the Vite plugin. Writes are atomic, unchanged files are skipped, a
failed run rolls back every file it wrote, and orphaned artifacts are deleted. `.flamme/tsconfig.json` is
written with `baseUrl: "."`, `rootDirs: ["..", "."]`, the two `$flamme` paths and `include` entries for the
generated files, the app's sources and its config; `flamme init` adds it to the app's own config:

```json:tsconfig.json
{
  "extends": ["./.flamme/tsconfig.json"]
}
```

Because the `paths` live in the generated config, `$flamme` resolves to `.flamme/index.ts` for both `tsc`
and `vue-tsc`. Documents are imported from the barrel (`import { Info, SpriteInfo } from '$flamme'`, and
the types as `Info$result`, `SpriteInfo$key`), and an artifact module is reachable as `$flamme/artifacts/Info`.

## 4. Wire the Vite plugin

```ts:vite.config.ts
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';
import { flamme } from '@flamme-graphql/vite';

export default defineConfig({
  plugins: [flamme(), vue()],
});
```

`flamme()` returns two plugins: `vite:flamme:transform`, with `enforce: 'pre'`, rewrites documents in
`.vue` and script files before the Vue compiler sees them, and `vite:flamme` owns codegen and the dev
server. Order matters: with a Vue compiler plugin first, the rewrite would see compiled JavaScript instead
of SFC source, and the plugin warns once through `configResolved`. A document the compiler rejects is a
diagnostic with a file, a line and a code, and the build fails rather than dropping the document. The
plugin also injects the `$flamme` and `$flamme/*` aliases and adds `**/.flamme/**` and `**/*.flamme_tmp` to
`server.watch.ignored`.

`flamme generate --watch` rebuilds on change, and `FLAMME_SKIP_GENERATE=1` (or `=true`) skips codegen
without changing the config: the plugin then loads the artifact index from `.flamme/manifest.json`.

## 5. Install the client

```ts:src/main.ts
import { createApp } from 'vue';
import { createFetchTransport } from '@flamme-graphql/runtime';
import { createFlamme } from '@flamme-graphql/vue';
import { cacheKeys, defaultKeys } from '$flamme/runtime';
import App from './App.vue';

const flamme = createFlamme({
  fetch: createFetchTransport({ url: '/graphql' }),
  keys: cacheKeys,
  defaultKeys,
});

await flamme.ready;
createApp(App).use(flamme.plugin).mount('#app');
```

`createFlamme` accepts either `{ client }` (an existing client it takes ownership of) or a client factory
plus config. It creates the client inside a detached `effectScope`, provides it under `FLAMME_KEY` and as
`$flamme`, and disposes client and scope together on app unmount. `flamme.ready` is already resolved for a
plain client; a client built with `local` restores its durable snapshot there, which is why the await comes
before the mount.

::: warning Pass the generated `cacheKeys`
Without `keys: cacheKeys` and `defaultKeys` from `$flamme/runtime`, the runtime computes record ids with
the default `id` key, so the compiler's per-type key configuration is not honoured and two records can
collide or miss. The generated module exists so the config is never duplicated by hand.
:::

## 6. Add the router

```ts:src/main.ts
import { DataLoaderPlugin } from '@flamme-graphql/router';
import { createFlammeRouter } from '@flamme-graphql/router/auto';
import { createWebHistory } from 'vue-router';

const { router, dataLoader } = await createFlammeRouter({
  client: flamme.client,
  history: createWebHistory(),
});

app.use(flamme.plugin);
app.use(DataLoaderPlugin, dataLoader()); // before the router
app.use(router);
```

`src/pages/**` is the route table, and the install order matters: the client first, then
`DataLoaderPlugin`, then the router. Three conventions do the rest:

- **The file is the route.** `+page.vue` is its directory's route (the root one is `/`), `about.vue` is
  `/about`, `[id].vue` is `/:id`, `[[id]].vue` is `/:id?`, `+layout.vue` wraps its directory, and
  `404.vue` is the catch-all.
- **The page's query is its own.** `+page.gql` in the page's directory, or `+page.ts` exporting `Page`:
  whichever it is, that document becomes the route's loader. `+page.gql` does not need an entry in
  `include`; the convention adds it.
- **Params become variables by name**, coerced from the document's own variable types, so `$id: Int!`
  turns the URL's `"152"` into `152`.

The first navigation runs the generated loader before the page mounts: it resolves the variables from the
route, finds the cache empty, and issues one request per document in the route's chain. The response is
written into the normalised cache, the navigation commits, and the page's own read is a cache hit, so the
mount issues nothing; a return navigation issues zero requests. `useRouteQuery` is the escape hatch for an app that builds its own loaders.

## 7. Read the data in the page

```vue:src/pages/species/[id]/+page.vue
<script setup lang="ts">
import { usePageQuery } from '@flamme-graphql/router/auto';

// No argument, no document, no client: the generated route loader owns this read.
const { data, fetching, errors } = usePageQuery();
</script>

<template>
  <p v-if="fetching && !data">Loading</p>
  <p v-else-if="errors">{{ errors[0]?.message }}</p>
  <p v-else-if="data">{{ data.species?.name }}</p>
</template>
```

`usePageQuery()` takes no arguments because the route already carries the page's loader. `data.species`
is typed against the document in step 2, so editing the selection breaks the component that reads a
removed field. It returns `data`, `errors`, `fetching`, `partial`, `stale`, `hasNext`, `deferred`,
`source` and `variables`, plus the pagination surface when the document is paginated; `refetch()`
re-sends with `NetworkOnly` and replaces the data.

A component that is not a page reads with `useQuery(document, variables)`. A document can also live in a
`graphql()` tag in a `.ts` module:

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

The tag is recognised only where `graphql` resolves to an import from `$flamme`; a tag bound to anything
else is ignored with a warning (`FLM1011`). A query never lives in a component: an inline query is
`FLM1027`, because a query is a route contract the router has to find. A fragment is declared inline in
the component that reads it. A mutation or a subscription may be declared inline too, since no route
owns either.

## 8. The CLI loop

```text
flamme generate [--config <path>] [--watch] [--force] [--silent] [--persisted]
flamme check    [--config <path>] [--json] [--persisted]
flamme explain  <Document> [--config <path>] | explain --fragment <Name>
flamme refs     <Fragment> [--config <path>]
flamme init     [--dry-run]
```

| Command    | What it does                                                                                                                                                                                                   |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `generate` | Compiles and writes the tree. `--watch` rebuilds on change, `--force` rewrites unchanged files too, `--silent` prints nothing on success, `--persisted` also writes `.flamme/persisted.json`.                  |
| `check`    | Compiles without writing. Warnings are allowed; any error diagnostic exits `1`. `--json` prints machine-readable diagnostics instead, and `--persisted` fails when the committed manifest is missing or stale. |
| `explain`  | Prints one document's artifact: source, hash, variables, keys, loading and pagination specs, and the printed `raw`. `--fragment <Name>` explains a fragment instead.                                           |
| `refs`     | Prints a fragment's definition and every spread of it, with file, line and column.                                                                                                                             |
| `init`     | Creates `flamme.config.ts` when absent, adds `./.flamme/tsconfig.json` to the app `tsconfig.json` `extends`, and appends `.flamme/` to `.gitignore`. `--dry-run` prints the diff and writes nothing.           |

Exit codes: `0` success, `1` compile errors, `2` config or usage error, `3` schema load failure, `4`
internal error. Diagnostics print as `file:line:col  FLMxxxx  message`, with two spaces between fields.
CI runs `flamme check`: it writes nothing and fails on any error diagnostic:

```proof
id: flamme-check-exit-code
claim: `flamme check` exits 1 on a project with a broken document and 0 on a clean one.
check: flamme-check-exit-code
expected: The broken project exits 1 with its `FLM` diagnostic on stdout and the failure line on stderr; the clean project exits 0 with no output at all.
```

### Clean builds with a local schema

A project with a local SDL schema and standalone GraphQL documents can pass a declarative JSON config file to `pnpm exec flamme generate --config flamme.config.json`. For example, this configuration compiles the documents under `src/queries`:

```json
{
  "schemaPath": "./schema.graphql",
  "include": ["src/queries/**/*.graphql"],
  "inlineLeafFragments": true
}
```

Clean builds with this configuration run directly through the prebuilt native compiler addon across Linux, macOS, and Windows and publish `.flamme/` in one rename. Subsequent builds, projects with pages under `src/pages`, and runs with diagnostics use the full compiler pipeline through the same command. Keep `flamme.config.ts` when using plugins or custom configuration hooks.
