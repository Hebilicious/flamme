---
title: "Getting started"
---

# Getting started

This page takes an empty Vue project to a first compiled query, then explains what the compiler
wrote and why it matters. Every command is runnable.

## The mental model: a compile step between you and the network

Flamme has two halves and a build step holding them together. The compiler turns your documents into
typed artifacts; the runtime turns those artifacts into cache reads and requests. Your components
never see a query string.

::: diagram The compile pipeline
compile-pipeline
:::

Two consequences fall out of that picture and explain most of the rest of the documentation:

- **A document is data, not a runtime string.** It is a TypeScript module with a selection tree, a
  hash, an input type and a result type. Nothing parses GraphQL in the browser.
- **A fragment is a dependency of the operations that spread it.** The compiler inlines the
  selection into the parent artifact, which is why a child component can fetch nothing and still
  render.

## 1. Install

Add the packages the way you add any dependency:

```bash
pnpm add @flamme/vue @flamme/runtime
pnpm add -D @flamme/vite @flamme/cli @flamme/core
```

For a compiler-only setup (`npx flamme generate` in CI, no Vite integration) you need only
`@flamme/cli` and `@flamme/vue`; the CLI pulls in `@flamme/core`.

::: warning These packages are not published yet
Every package is `"private": true` at version `0.0.0`, so on this branch the commands above do not
resolve from a registry. Use `link:`/`file:` dependencies in your own app until they are published.
:::

This repository's example app installs the same packages through the workspace, which is why its
commands carry a filter:

```bash
pnpm --filter ./apps/pokedex add @flamme/vue @flamme/runtime
pnpm --filter ./apps/pokedex add -D @flamme/vite @flamme/cli @flamme/core
```

## 2. Point the compiler at a schema

The config file is a TypeScript module with a default export. `defineConfig` is an identity helper
that gives you completion and full type checking.

```ts:flamme.config.ts
import { defineConfig } from '@flamme/core';

export default defineConfig({
  schemaPath: './schema.graphql',
  include: ['src/**/*.{vue,ts,tsx,graphql,gql}'],
});
```

The file is imported directly by the compiler. Node 22.18 and newer strip the types, so no build step
is needed (on 22.12-22.17, run the CLI or the compiler with `--experimental-strip-types`).
`flamme.config.ts` and `graphql.config.ts` are searched in that order; pass `--config <path>`
to the CLI or `configFile` to the Vite plugin to override.

### Every option

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `schemaPath` | `string` | `undefined`; falls back to `./schema.graphql` when that file exists | Path to an SDL file, relative to `projectDir`. Takes precedence over `url` and `schema`. |
| `schema` | `string \| Readonly<Record<string, unknown>>` | `undefined` | An introspection JSON file path, an introspection object, or an in-memory SDL string. |
| `url` | `string` | `undefined` | Endpoint to introspect when there is no schema file or string. |
| `headers` | `Readonly<Record<string, string>>` | `undefined` | Headers sent with an introspection request. |
| `include` | `readonly string[]` | `['src/**/*.{vue,ts,tsx,graphql,gql}']` | Globs to discover documents in. |
| `exclude` | `readonly string[]` | `['**/*.d.ts', '**/node_modules/**', '<runtimeDir>/**']` | Globs excluded from discovery. `<runtimeDir>` is replaced with the resolved directory name. |
| `projectDir` | `string` | the config file's directory | App root. |
| `runtimeDir` | `string` | `.flamme` | Generated directory, resolved against the project root. Absolute paths are kept. |
| `scalars` | `Readonly<Record<string, ScalarConfig>>` | `{}` | Custom scalar mapping. |
| `types` | `Readonly<Record<string, TypeConfig>>` | `{}` | Per-type cache-key configuration. |
| `defaultKeys` | `readonly string[]` | `['id']` | Fallback key fields for every type. |
| `defaultCachePolicy` | `CachePolicy` | `'CacheOrNetwork'` | Cache policy baked into every query artifact. |
| `defaultPartial` | `boolean` | `false` | The `partial` flag baked into every query artifact. |
| `defaultPaginateMode` | `'SinglePage' \| 'Infinite'` | `'SinglePage'` | `mode` for a bare `@paginate`. |
| `defaultListPosition` | `'first' \| 'last'` | `'last'` | Position of a generated list insert without `@prepend`. |
| `defaultListTarget` | `'all' \| 'single'` | `'single'` | Target of a generated list operation without `@listTarget`. `@listTarget` overrides it and forces `'single'`. |
| `defaultFragmentMasking` | `'enable' \| 'disable'` | `'enable'` | Project-wide fragment-masking default. |
| `routing` | `RoutingConfig` | `undefined` (the documented defaults) | Filesystem routing conventions: `pagesDir` (`'src/pages'`), `documentFile` (`'+page.gql'`), `layoutDocumentFile` (`'+layout.gql'`), `document` (`'auto' \| 'colocated' \| 'page-module'`: which surface a page's query comes from when it declares more than one; `'auto'` prefers the colocated document file) and `params` (per-route param renames). The convention also adds the colocated documents to `include`. See [routing.md](/routing). |
| `logLevel` | `'error' \| 'warn' \| 'info' \| 'debug'` | `'info'` | Verbosity of the compiler's own reporting. |
| `plugins` | `readonly CompilerPlugin[]` | `[]` | Compiler plugin hooks. Node only. `flammeRoutesPlugin()` from `@flamme/vite` makes the CLI write the same route table the Vite plugin writes. |

`ScalarConfig` is `{ type: string; module?: string; default?: boolean }`. `TypeConfig` is
`{ keys?: readonly string[] }`.

`CachePolicy` is `'CacheOrNetwork' | 'NetworkOnly' | 'CacheAndNetwork' | 'CacheOnly'`. See
[cache.md](/cache).

### Schema source precedence

1. `schemaPath` when set.
2. Otherwise `schema`: a path to an introspection JSON file, an introspection object, or SDL text.
3. Otherwise `url`, which is introspected with `headers`.
4. Otherwise `./schema.graphql` when it exists.
5. Otherwise a config error (`FLM2001`).

### Validation rules worth knowing

- `runtimeDir` must not be inside `include`. The default `exclude` hides the generated directory from
  discovery, so allowing the overlap would make every document under it invisible while the emitter
  overwrote your barrel. A relative `runtimeDir` that overlaps `include` throws `FLM2001`; an
  absolute path is not checked against the globs.
- An async config (a default export that is a Promise) is rejected with `FLM2004` rather than silently
  falling back to defaults.
- Every enum-like option is checked against its literal set at load time.

## The whole setup

Five files, in this order, are a working app: a config, a document, the page that reads it, the
client and router entry point, and the generated tree that holds the two together. Each file below
is labelled; the sections after this one are the reference for each of them.

### 1. `flamme.config.ts`

```ts:flamme.config.ts
import { defineConfig } from '@flamme/core';

export default defineConfig({
  schemaPath: './schema.graphql',
  include: ['src/**/*.{vue,ts,tsx,graphql,gql}'],
});
```

The schema the compiler validates against, and the globs it discovers documents in. The routing
convention adds `src/pages/**/+page.gql` and `src/pages/**/+layout.gql` on its own, so they do not
need an entry here. Every option is in [section 2](#every-option).

### 2. The document: `src/pages/species/+page.gql`

```graphql:src/pages/species/+page.gql
query Species($id: Int!) {
  species(id: $id) {
    id
    name
  }
}
```

This is the query of the page beside it. A page's query is the `+page.gql` of its directory, or the
`+page.gql` of the directory named after the page (`src/pages/species/[id]/+page.gql` for
`src/pages/species/[id].vue`). The same document can also be `src/pages/species/+page.ts` exporting
`Page`, which is how several pages share one document. The compiler treats both as one document
with one hash, so picking a surface is a layout decision, not a semantic one:
[where a document is declared](/concepts#where-a-document-is-declared) compares them side by side.

### 3. The page: `src/pages/species/[id].vue`

```vue:src/pages/species/[id].vue
<script setup lang="ts">
import { usePageQuery } from '@flamme/router/auto';

// No argument, no document, no client: the generated route loader owns this read.
const { data, fetching, errors } = usePageQuery();
</script>

<template>
  <p v-if="fetching && !data">Loading</p>
  <p v-else-if="errors">{{ errors[0]?.message }}</p>
  <p v-else-if="data">{{ data.species?.name }}</p>
</template>
```

`usePageQuery()` takes no arguments because the route already carries the page's loader.
`data.species.name` is typed against the document in step 2: edit the selection and the component
that reads a removed field stops type checking.

### 4. `src/main.ts`

```ts:src/main.ts
import { DataLoaderPlugin } from '@flamme/router';
import { createFlammeRouter } from '@flamme/router/auto';
import { createFetchTransport } from '@flamme/runtime';
import { createFlamme } from '@flamme/vue';
import { cacheKeys, defaultKeys } from '$flamme/runtime';
import { createApp } from 'vue';
import { createWebHistory } from 'vue-router';
import App from './pages/+layout.vue';

async function start(): Promise<void> {
  const flamme = createFlamme({
    fetch: createFetchTransport({ url: '/graphql' }),
    keys: cacheKeys,
    defaultKeys,
  });
  const { router, dataLoader } = await createFlammeRouter({
    client: flamme.client,
    history: createWebHistory(),
  });

  const app = createApp(App);
  app.use(flamme.plugin); // the client, under $flamme and FLAMME_KEY
  app.use(DataLoaderPlugin, dataLoader()); // the guards that run each route's loaders, before the router
  app.use(router);
  app.mount('#app');
}

void start();
```

One client, one router, one plugin install. `createFlammeRouter` reads the generated route table and
binds every page loader to this client, so nothing here names a document, a loader or a route. The
install order matters: the client first, then `DataLoaderPlugin`, then the router. Sections
[7](#_7-install-the-client) and [8](#_8-routing-and-data-loading) explain each call.

### 5. The generated tree

`flamme generate` (or the Vite plugin, in dev and build) writes `.flamme/`:

| Path | What it is for |
| --- | --- |
| `artifacts/<Name>.ts` | One module per document: the artifact literal and, for an operation, the document's `$result`, `$input`, `$unmasked` and `$artifact` types; for a fragment, `$data`, `$key` and `$artifact`. |
| `index.ts` | The barrel you import documents from, plus the typed `graphql()` overloads. |
| `routes.ts` | The route table generated from `src/pages/**`, each record carrying its page's loader. |
| `auto-routes.ts` | The shim `createFlammeRouter()` reads when nothing has installed the table. |
| `runtime/index.ts` | The runtime re-exports plus the generated `cacheKeys` and `defaultKeys`. |
| `graphql/enums.ts`, `graphql/inputs.ts` | `<Enum>$options` unions and one interface per input object type. |
| `props.ts` | One runtime prop descriptor per fragment, for `defineProps(...)`. |
| `ambient.d.ts` | `declare module '*/<Name>.gql'` per non-fragment document, so a `.gql` import is typed. |
| `schema.graphql` | Your SDL plus the compiler's directive and enum definitions. |
| `manifest.json` | The machine-readable index of every document, list and paginated field. |
| `tsconfig.json` | The generated project whose `paths` make `$flamme` resolve for `vue-tsc`. |

Section [5](#_5-the-generated-tree) has the full contents of each file, and
[the banner rule](#the-banner-on-every-generated-file) marks which of them you may edit. Nothing in
`.flamme/` is committed: it is derived output, regenerated in CI with `flamme check` and in the
build by the Vite plugin.

### What just happened

The first navigation to `/species/1` runs the generated loader before the page mounts. It resolves
`{ id: 1 }` from the route, finds the cache empty and issues **one** request for `Species`. The
response is written into the normalized cache as `Species:1` and as the root record, and the
navigation commits. The page's `usePageQuery()` then renders from that cache read, so the page mount
issues nothing. A child component that declares `fragment SpriteInfo on Species` and reads it with
`useFragment` costs nothing either: its fields came down with the page's request, so its read is a
cache hit and it subscribes for later writes. Navigating back to a species already visited is zero
requests, and a mutation that writes `Species:1` updates the page and the fragment child from that
one write.

## 3. Wire the Vite plugin

```ts:vite.config.ts
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';
import { flamme } from '@flamme/vite';

export default defineConfig({
  plugins: [flamme(), vue()],
});
```

`flamme()` returns two plugins, in this order:

1. `vite:flamme:transform`, with `enforce: 'pre'`, which rewrites documents in `.vue` and script
   files before the Vue compiler sees them.
2. `vite:flamme`, which owns the `config`, `configResolved`, `buildStart`, `configureServer`,
   `resolveId`, `load` and `hotUpdate` hooks.

`flamme()` must come first. If a Vue compiler plugin is listed before it, the rewrite would see
compiled JavaScript instead of SFC source, so the plugin warns once via `configResolved`. A document
the compiler rejects is a diagnostic with a file, a line and a code, and the build fails rather than
shipping a document that was dropped on the way.

### Plugin options

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `config` | `FlammeConfig` | `undefined` | Inline config overrides. Merged over the config file and used as the fallback when no file exists. |
| `configFile` | `string` | `<root>/flamme.config.ts` | Explicit config file path. |
| `sfc` | `'auto' \| 'vize' \| 'vue-compiler'` | `'auto'` | SFC analyzer. `'auto'` picks Vize when `@vizejs/native` is installed and a `vize()` plugin is present, otherwise `@vue/compiler-sfc`. |
| `skipCodegen` | `boolean` | falsy | Skip codegen entirely, for example when CI already ran the CLI. The plugin then reads `.flamme/manifest.json` instead. |
| `plugins` | `readonly FlammeVitePlugin[]` | `[]` | Plugins of the host itself. Each contributes a compiler plugin, a Vite plugin, or both. |

### Environment escape hatch

Set `FLAMME_SKIP_GENERATE=1` (or `=true`) to skip codegen without changing the config. Only those
two exact strings count. The plugin then loads the artifact index from `.flamme/manifest.json`.

### Vite behavior summary

- The `config` hook injects the `$flamme` alias, writes `.flamme/tsconfig.json`, and adds
  `**/.flamme/**` and `**/*.flamme_tmp` to `server.watch.ignored`, keeping any ignores you set.
- The `configResolved` hook loads the config, chooses the SFC analyzer, logs
  `flamme: SFC analyzer: <name> (<reason>)` at info level, and checks plugin order.
- In a dev server (`serve`), codegen runs in `configureServer`, then the HMR runner is wired.
- In a build, codegen runs in `buildStart`; a `CompileError` is reported through Vite's error overlay.
- Files whose content contains `$flamme` are watched. On change, the plugin regenerates, invalidates
  changed artifact modules, and sends two websocket messages: a `js-update` for each artifact and a
  custom `flamme:artifact-update` event. Debounce is 50 ms.
- Regeneration is incremental. A change set reuses the extraction of every untouched source and the
  IR of every unchanged document, so one edit costs **112-147 ms** on a 400-document project instead
  of the **271-336 ms** a full run costs (**18-29 ms** on the Pokedex), and only the files whose bytes
  changed are written. The tree is byte-identical cold and incremental; the residue is validation,
  which is still whole-project. See [architecture.md](/architecture#what-an-edit-costs) for the method
  and the raw runs, and [limitations.md](/limitations) for what remains.

## 4. Generate

With the Vite plugin, codegen runs on `vite dev` and `vite build`; you do not need a separate step in
normal development. To generate on its own:

```bash
npx flamme generate
```

Without a global install, run the CLI through your package manager:

```bash
pnpm exec flamme generate
```

This repository's example app is a workspace package, so its copy is reached with a filter:

```bash
pnpm --filter ./apps/pokedex exec flamme generate
```

(That filter is about this repository's layout, not about Flamme: in your own app `pnpm exec
flamme generate` is the whole command.)

### CLI commands

```text
flamme generate [--config <path>] [--watch] [--force] [--silent] [--persisted]
flamme check    [--config <path>] [--json] [--persisted]
flamme explain  <Document> [--config <path>] | explain --fragment <Name>
flamme refs     <Fragment> [--config <path>]
flamme init     [--dry-run]
```

| Command | What it does |
| --- | --- |
| `generate` | Compiles and writes the tree. `--watch` rebuilds on change. `--force` rewrites unchanged files too. `--silent` prints nothing on success. `--persisted` also writes `.flamme/persisted.json` (see [persisted queries](/persisted-queries)). |
| `check` | Compiles without writing. Warnings are allowed; any error diagnostic exits 1. `--json` prints machine-readable diagnostics instead. `--persisted` fails when the committed manifest is missing or stale. |
| `explain` | Prints one document's artifact: source, hash, variables, keys, loading and pagination specs, and the printed `raw`. `--fragment <Name>` explains a fragment instead of an operation. |
| `refs` | Prints a fragment's definition and every spread of it, with file, line and column. |
| `init` | Creates `flamme.config.ts` when absent, adds `./.flamme/tsconfig.json` to the project `tsconfig.json` `extends`, and appends `.flamme/` to `.gitignore`. `--dry-run` prints the diff and writes nothing. |

Exit codes: `0` success, `1` compile errors, `2` config or usage error, `3` schema load failure,
`4` internal error. Diagnostics are printed as `file:line:col  FLMxxxx  message` (two spaces between
fields). `check` writes diagnostics to stdout; `generate` writes them to stderr. The
[agents and CI page](/agents-and-ci) has the scriptable surface.

## 5. The generated tree

Everything lands in `.flamme/` (`runtimeDir`). With documents `Info`, `SpriteInfo` and a
`Favorites` query, the tree is:

| Path | Contents |
| --- | --- |
| `artifacts/<Name>.ts` | One module per document: the artifact literal, `<Name>$artifact` and, for an operation, `<Name>$result`, `<Name>$input` and `<Name>$unmasked` (`<Name>$optimistic` as well for a mutation); for a fragment, `<Name>$data`, `<Name>$key` and the default document. |
| `index.ts` | The barrel you import documents from, plus the `DocumentMap` type and the `graphql()` overloads. |
| `runtime/index.ts` | `export * from '@flamme/runtime'`, the compiler and runtime versions, `cacheKeys` and `defaultKeys`. |
| `graphql/enums.ts` | `<Enum>$options` unions for every schema enum. |
| `graphql/inputs.ts` | An interface per input object type. |
| `ambient.d.ts` | `declare module '*/<Name>.gql'` per non-fragment document. Only `.gql` is declared, not `.graphql`. |
| `props.ts` | One runtime prop descriptor and validator per fragment for `defineProps(...)`; import from `$flamme/props`. Deliberately not re-exported from `index.ts`, so a project that never uses it pulls no `vue` type dependency. |
| `routes.ts` | The filesystem route table, written when a `src/pages/` tree exists (or `routing.pagesDir` points at one): `records` (flat), `routes` (nested), `pages` (file, path, params, documents), `pageQueries` and the `FlammeGeneratedRoutes` augmentation. See [routing.md](/routing). |
| `auto-routes.ts` | The three-line shim `createFlammeRouter()` imports when nothing has installed the generated table yet. |
| `schema.graphql` | Your SDL plus the compiler's directive and enum definitions. |
| `manifest.json` | Machine-readable index: `version`, `compiler`, `runtime`, `schemaHash`, `documents`, `lists`, `fragments`, `paginated`, `defaultKeys`. |
| `tsconfig.json` | The generated TypeScript project (see below). |

Writes are atomic (temp file then rename), unchanged files are skipped, and a failed run rolls back every
file it wrote. Artifacts under `artifacts/` that no longer correspond to a document are deleted.

::: tip Commit nothing from `.flamme/`
The directory is derived output. `flamme init` adds `.flamme/` to your `.gitignore`; regenerate it
in CI with `flamme check` (which writes nothing) and in the build with the Vite plugin.
:::

### The banner on every generated file

Every generated file that can carry a comment begins with the same line, so an open editor tab
answers the question on its own:

```ts
/** This file is automatically generated by Flamme. Do not edit. */
```

Four files in the tree cannot hold that line, and each for a reason: `manifest.json`,
`tsconfig.json` and `persisted.json` are JSON, parsed by `tsc`, by the CLI and by the runtime, and
`schema.graphql` is your own SDL passed through byte for byte. Those four identify themselves by
their contents instead: the two manifests name the `compiler` version that wrote them.

The full inventory, by who writes it and whether an edit survives:

| File under `.flamme/` | Written by | Edit it? |
| --- | --- | --- |
| `artifacts/<Name>.ts` | `flamme generate` (`@flamme/core`) | Never. One module per document, rewritten whenever the document changes. |
| `index.ts` | `flamme generate` | Never. The barrel and the typed `graphql()` overloads. |
| `runtime/index.ts` | `flamme generate` | Never. The runtime re-exports plus `cacheKeys` and `defaultKeys`. |
| `routes.ts` | the Vite plugin (`@flamme/vite`), or the CLI when `flammeRoutesPlugin()` is configured, from `src/pages/**` | Never. The route table and its loaders. |
| `auto-routes.ts` | the Vite plugin | Never. The shim `createFlammeRouter()` reads. |
| `props.ts` | `flamme generate` | Never. One runtime prop descriptor per fragment. |
| `graphql/enums.ts` | `flamme generate` | Never. One `<Enum>$options` union per schema enum. |
| `graphql/inputs.ts` | `flamme generate` | Never. One interface per input object type. |
| `ambient.d.ts` | `flamme generate` | Never. The `*.gql` module declarations. |
| `manifest.json` | `flamme generate` | Never. The machine-readable index, including the `compiler` and `runtime` versions that wrote it. No banner: it is JSON. |
| `persisted.json` | `flamme generate --persisted` | Never, and commit it: it is the one generated file that belongs in version control (see [Persisted queries](/persisted-queries)). No banner: it is JSON, and its `format` field identifies it. |
| `tsconfig.json` | `flamme generate`, and the Vite plugin's `config` hook when it is absent or stale | Never. The generated project `vue-tsc` extends. No banner: it is JSON. |
| `schema.graphql` | `flamme generate` | Never. Your SDL plus the compiler's own directive and enum definitions, passed through rather than printed. No banner. |

What stays yours, and is never rewritten:

- `flamme.config.ts`, the one configuration file.
- `src/pages/**`: the page and layout components, and the `+page.gql`, `+page.ts` and `+layout.gql`
  documents beside them.
- every component that declares a `graphql()` fragment, and every `.gql` document a component or a
  module imports.
- `src/main.ts`, `src/client.ts` and any other module of your app.

A regenerated file is skipped when its contents did not change, so a warm run leaves the tree
alone. An edit you make inside `.flamme/` is not a change at all: the next run that needs to write
that file overwrites it.

## 6. Read data in a component

`src/graphql/Species.gql`:

```graphql:src/graphql/Species.gql
query Species($id: Int!) {
  species(id: $id) {
    id
    name
  }
}
```

`src/App.vue`:

```vue:src/App.vue
<script setup lang="ts">
import { useQuery } from '@flamme/vue';
import { Species } from '$flamme';

const props = defineProps<{ id: number }>();

const { data, fetching, errors } = useQuery(Species, () => ({ id: props.id }));
</script>

<template>
  <p v-if="fetching">Loading</p>
  <p v-else-if="errors">{{ errors[0]?.message }}</p>
  <p v-else-if="data">{{ data.species?.name }}</p>
</template>
```

`useQuery` watches the variables getter, so changing `id` re-points the handle rather than
re-fetching through a new copy of the component. Its refs are `data`, `errors`, `fetching`,
`partial`, `stale`, `hasNext`, `deferred`, `source` and `variables`, plus the pagination surface
when the document is paginated. `refetch()` re-sends with `NetworkOnly` and replaces the data.

The same document can live in a `graphql()` template in a normal `.ts` file:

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

The tag is only recognised when `graphql` resolves to an import from `$flamme`. A `graphql` tag
bound to anything else is ignored with a warning (`FLM1011`).

That module holds a query. A **query** never lives in a component: an inline query is `FLM1027`,
because a query is a route contract and the router has to be able to find it. A fragment is declared
inline in the component that reads it, and a mutation or a subscription may be declared inline too,
since no route owns them. See [Core concepts](/concepts#where-a-document-is-declared) for the two
page-query surfaces and when to choose each one.

## 7. Install the client

`src/main.ts`:

```ts:src/main.ts
import { createApp } from 'vue';
import { createFetchTransport } from '@flamme/runtime';
import { createFlamme } from '@flamme/vue';
import { cacheKeys, defaultKeys } from '$flamme/runtime';
import App from './App.vue';

const flamme = createFlamme({
  fetch: createFetchTransport({ url: '/graphql' }),
  keys: cacheKeys,
  defaultKeys,
});

createApp(App).use(flamme.plugin).mount('#app');
```

`createFlamme` accepts either `{ client }` (an existing client it takes ownership of) or a client
factory plus config. It creates the client inside a detached `effectScope`, marks it raw so no
`reactive()` wrapper can deep-proxy the cache, provides it under `FLAMME_KEY` and as `$flamme`, and
disposes client and scope together on app unmount.

::: warning Pass the generated `cacheKeys`
`createAppClient()`-style wiring in the Pokedex passes `keys: cacheKeys` and `defaultKeys` from
`$flamme/runtime`. Without them the runtime computes record ids with the default `id` key, the
compiler's per-type key configuration is not honoured, and two records can collide or miss. The
generated module exists so the config is never duplicated by hand.
:::

Then run the dev server:

```bash
vite dev
```

(The example app in this repository is a workspace package, so its copy is run as
`pnpm --filter ./apps/pokedex dev`.)

## 8. Routing and data loading

`src/pages/**` is the route table. Create a page, put a query in it, and the loader is generated and
attached to the route for you: there is no route record to write and no `meta.loaders` to fill in.

```vue:src/pages/[[id]].vue
<script setup lang="ts">
import { usePageQuery } from '@flamme/router/auto';

// There is no argument: the composable reads the loader of the page
// currently rendering from the route's own records.
const { data, fetching, errors, loadNextPage, pageInfo } = usePageQuery();
</script>
```

The setup is two lines in `main.ts`, after the client exists:

```ts:src/main.ts
import { DataLoaderPlugin } from '@flamme/router';
import { createFlammeRouter } from '@flamme/router/auto';
import App from './pages/+layout.vue';

const flamme = createAppClient();
const { router, dataLoader } = await createFlammeRouter({ client: flamme.client });

app.use(flamme.plugin);
app.use(DataLoaderPlugin, dataLoader()); // before the router
app.use(router);
```

Three conventions do the wiring:

- **The file is the route.** `index.vue` is `/`, `about.vue` is `/about`, `[id].vue` is `/:id`,
  `[[id]].vue` is `/:id?`, `+layout.vue` wraps its directory, and `404.vue` is the catch-all.
- **The page's query is its own.** `+page.gql` in the page's directory, or `+page.ts` exporting
  `Page`: whichever it is, that document becomes the route's loader. You do not add `+page.gql` to
  `include`; the convention does that.
- **Params become variables by name**, coerced from the document's own variable types, so
  `$id: Int!` turns the URL's `"152"` into `152`.

::: tip Adding routing to an existing project
Nothing in the pages convention is required. A project with a hand-written route table keeps it: the
explicit `createRouteLoaders` / `queryLoader` / `useRouteQuery` API is documented on
[router.md](/router), and `prefetchFragment` is still how a hover warms a second document.
:::

[routing.md](/routing) has the conventions table, the coercion rules, the generated module shapes
and the request counts.

## 9. The `$flamme` alias

The Vite plugin injects two aliases into `resolve.alias`:

| Find | Replacement |
| --- | --- |
| `$flamme` | the absolute `runtimeDir` |
| `$flamme/*` | `<runtimeDir>/*` |

The alias is merged into whatever shape you already use: array form appends, object form merges with the
plugin's entries winning on a key collision. If you do not use the Vite plugin, add the same aliases
yourself, or rely on the generated `tsconfig.json` paths for type checking only.

Documents are imported from the barrel:

```ts
import { Info, SpriteInfo } from '$flamme';
import type { Info$result, SpriteInfo$key } from '$flamme';
```

Artifact modules are also reachable individually as `$flamme/artifacts/Info`.

## 10. Type checking and the generated `tsconfig.json`

`.flamme/tsconfig.json` is written with `baseUrl: "."`, `rootDirs: ["..", "."]`, the two
`$flamme` paths, and `include` entries for the generated files plus `../src/**/*.ts`,
`../src/**/*.vue`, `../test/**/*.ts` and `../vite.config.ts`. It has `noEmit: true`, the same strictness
as the repository base config, and a trailing newline.

`flamme init` adds one line to your project `tsconfig.json`:

```json:tsconfig.json
{
  "extends": ["./.flamme/tsconfig.json"]
}
```

If your `tsconfig.json` already extends something, `init` adds the generated config to the array and
keeps every existing entry.

Because the `paths` are declared in the generated config, `$flamme` resolves to
`.flamme/index.ts` for both `tsc` and `vue-tsc`. This is the whole type-checking story: there is no
editor language-service plugin in v1 and no `compilerOptions.plugins` entry. `vue-tsc` and `vize check`
are the authorities. Run `vue-tsc -p tsconfig.json` after codegen; the generated config also covers
`../src/**/*.vue`, so components are type checked against the artifacts in the same project.

If you do not extend the generated config, `vue-tsc` will not see the artifacts and `$flamme`
imports will fail to resolve.

::: note Why there is no editor plugin
`vue-tsc` ignores `compilerOptions.plugins`, so an editor-only language service would be invisible
to CI: the same document could pass in the editor and fail the build. The generated artifacts plus
`vue-tsc` are the single source of truth instead. See [limitations.md](/limitations) for the LSP
decision.
:::

## Where to go next

- [fragments.md](/fragments) for the concept the rest of the library is built on.
- [routing.md](/routing) for the conventions, the generated route table and the request counts.
- [tutorial-pokedex.md](/tutorial-pokedex) for the same setup inside a worked application.
- [cache.md](/cache) for record keys, layers and the four result flags.
- [errors.md](/errors) for the diagnostic table and CLI exit codes.
