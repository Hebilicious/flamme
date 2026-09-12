# Getting started

This page takes you from an empty Vue project to a first compiled query. Every step is runnable.

## 1. Install

Inside this monorepo, add the packages to your app with workspace protocol dependencies:

```sh
pnpm --filter ./apps/pokedex add @houdini-vue/vue @houdini-vue/runtime
pnpm --filter ./apps/pokedex add -D @houdini-vue/vite @houdini-vue/cli @houdini-vue/core
```

For a compiler-only setup (`npx houdini-vue generate` in CI, no Vite integration) you need only
`@houdini-vue/cli` and `@houdini-vue/vue`; the CLI pulls in `@houdini-vue/core`.

All packages are currently `"private": true` at version `0.0.0`, so `pnpm add @houdini-vue/vue` from a
registry does not resolve on this branch. Use the workspace form above, or `link:`/`file:` dependencies.

## 2. Write `houdini-vue.config.ts`

The config file is a TypeScript module with a default export. `defineConfig` is an identity helper that
gives you completion and full type checking. It is the only thing you need to import from
`@houdini-vue/core`.

```ts
import { defineConfig } from '@houdini-vue/core';

export default defineConfig({
  schemaPath: './schema.graphql',
  include: ['src/**/*.{vue,ts,tsx,graphql,gql}'],
});
```

The file is imported directly by the compiler. Node 22.18 and newer strip the types, so no build step is
needed. `houdini-vue.config.ts` and `graphql.config.ts` are searched in that order; pass `--config <path>`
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
| `runtimeDir` | `string` | `.houdini-vue` | Generated directory, resolved against the project root. Absolute paths are kept. |
| `scalars` | `Readonly<Record<string, ScalarConfig>>` | `{}` | Custom scalar mapping. |
| `types` | `Readonly<Record<string, TypeConfig>>` | `{}` | Per-type cache-key configuration. |
| `defaultKeys` | `readonly string[]` | `['id']` | Fallback key fields for every type. |
| `defaultCachePolicy` | `CachePolicy` | `'CacheOrNetwork'` | Cache policy baked into every query artifact. |
| `defaultPartial` | `boolean` | `false` | The `partial` flag baked into every query artifact. |
| `defaultPaginateMode` | `'SinglePage' \| 'Infinite'` | `'SinglePage'` | `mode` for a bare `@paginate`. |
| `defaultListPosition` | `'first' \| 'last'` | `'last'` | Position of a generated list insert without `@prepend`. |
| `defaultListTarget` | `'all' \| 'single'` | `'single'` | Target of a generated list operation. `@listTarget` is reserved, so this is currently always the value used. |
| `defaultFragmentMasking` | `'enable' \| 'disable'` | `'enable'` | Project-wide fragment-masking default. |
| `logLevel` | `'error' \| 'warn' \| 'info' \| 'debug'` | `'info'` | Verbosity of the compiler's own reporting. |
| `plugins` | `readonly CompilerPlugin[]` | `[]` | Compiler plugin hooks. Node only. |

`ScalarConfig` is `{ type: string; module?: string; default?: boolean }`. `TypeConfig` is
`{ keys?: readonly string[] }`.

`CachePolicy` is `'CacheOrNetwork' | 'NetworkOnly' | 'CacheAndNetwork' | 'CacheOnly'`. See
[cache.md](cache.md).

### Schema source precedence

1. `schemaPath` when set.
2. Otherwise `schema`: a path to an introspection JSON file, an introspection object, or SDL text.
3. Otherwise `url`, which is introspected with `headers`.
4. Otherwise `./schema.graphql` when it exists.
5. Otherwise a config error (`HV2001`).

### Validation rules worth knowing

- `runtimeDir` must not be inside `include`. The default `exclude` hides the generated directory from
  discovery, so allowing the overlap would make every document under it invisible while the emitter
  overwrote your barrel. The config throws `HV2001` instead.
- An async config (a default export that is a Promise) is rejected with `HV2004` rather than silently
  falling back to defaults.
- Every enum-like option is checked against its literal set at load time.

## 3. Wire the Vite plugin

```ts
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';
import { houdiniVue } from '@houdini-vue/vite';

export default defineConfig({
  plugins: [houdiniVue(), vue()],
});
```

`houdiniVue()` returns two plugins, in this order:

1. `vite:houdini-vue:transform`, with `enforce: 'pre'`, which rewrites documents in `.vue` and script
   files before the Vue compiler sees them.
2. `vite:houdini-vue`, which owns the `config`, `configResolved`, `buildStart`, `configureServer`,
   `resolveId`, `load`, `hotUpdate` and `buildEnd` hooks.

`houdiniVue()` must come first. If a Vue compiler plugin is listed before it, the rewrite would see
compiled JavaScript instead of SFC source, so the plugin warns once via `configResolved`. When a `<gql>`
block cannot be served, `buildEnd` fails the build rather than dropping the block.

### Plugin options

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `config` | `HoudiniVueConfig` | `undefined` | Inline config overrides. Merged over the config file and used as the fallback when no file exists. |
| `configFile` | `string` | `<root>/houdini-vue.config.ts` | Explicit config file path. |
| `sfc` | `'auto' \| 'vize' \| 'vue-compiler'` | `'auto'` | SFC analyzer. `'auto'` picks Vize when `@vizejs/native` is installed and a `vize()` plugin is present, otherwise `@vue/compiler-sfc`. |
| `skipCodegen` | `boolean` | falsy | Skip codegen entirely, for example when CI already ran the CLI. The plugin then reads `.houdini-vue/manifest.json` instead. |

### Environment escape hatch

Set `HOUDINI_VUE_SKIP_GENERATE=1` (or `=true`) to skip codegen without changing the config. Only those
two exact strings count. The plugin then loads the artifact index from `.houdini-vue/manifest.json`.

### Vite behavior summary

- The `config` hook injects the `$houdini-vue` alias, writes `.houdini-vue/tsconfig.json`, and adds
  `**/.houdini-vue/**` and `**/*.houdini_tmp` to `server.watch.ignored`, keeping any ignores you set.
- The `configResolved` hook loads the config, chooses the SFC analyzer, logs
  `houdini-vue: SFC analyzer: <name> (<reason>)` at info level, and checks plugin order.
- In a dev server (`serve`), codegen runs in `configureServer`, then the HMR runner is wired.
- In a build, codegen runs in `buildStart`; a `CompileError` is reported through Vite's error overlay.
- Files whose content contains `$houdini-vue` are watched. On change, the plugin regenerates, invalidates
  changed artifact modules, and sends two websocket messages: a `js-update` for each artifact and a
  custom `houdini-vue:artifact-update` event. Debounce is 50 ms.

## 4. Generate

With the Vite plugin, codegen runs on `vite dev` and `vite build`; you do not need a separate step in
normal development. To generate on its own:

```sh
npx houdini-vue generate
```

From the workspace you can also run the CLI through its project task, or directly:

```sh
moon run pokedex:typecheck
pnpm --filter @houdini-vue/cli exec houdini-vue generate
```

### CLI commands

```text
houdini-vue generate [--config <path>] [--watch] [--force] [--silent]
houdini-vue check    [--config <path>]
houdini-vue init     [--dry-run]
```

| Command | What it does |
| --- | --- |
| `generate` | Compiles and writes the tree. `--watch` rebuilds on change. `--force` clears the runtime directory first. `--silent` prints nothing on success. |
| `check` | Compiles without writing. Warnings are allowed; any error diagnostic exits 1. |
| `init` | Creates `houdini-vue.config.ts` when absent, adds `./.houdini-vue/tsconfig.json` to the project `tsconfig.json` `extends`, and appends `.houdini-vue/` to `.gitignore`. `--dry-run` prints the diff and writes nothing. |

Exit codes: `0` success, `1` compile errors, `2` config or usage error, `3` schema load failure,
`4` internal error. Diagnostics are printed as `file:line:col  HVxxxx  message` (two spaces between
fields). `check` writes diagnostics to stdout; `generate` writes them to stderr.

## 5. The generated tree

Everything lands in `.houdini-vue/` (`runtimeDir`). With documents `Info`, `SpriteInfo` and a
`Favorites` query, the tree is:

| Path | Contents |
| --- | --- |
| `artifacts/<Name>.ts` | One module per document: the artifact literal, `<Name>$result`, `<Name>$input`, `<Name>$unmasked`, `<Name>$artifact`, and for fragments `<Name>$data`, `<Name>$key` and the default document. |
| `index.ts` | The barrel you import documents from, plus the `DocumentMap` type and the `graphql()` overloads. |
| `runtime/index.ts` | `export * from '@houdini-vue/runtime'`, the compiler and runtime versions, `cacheKeys` and `defaultKeys`. |
| `graphql/enums.ts` | `<Enum>$options` unions for every schema enum. |
| `graphql/inputs.ts` | An interface per input object type. |
| `ambient.d.ts` | `declare module '*/<Name>.gql'` per non-fragment document. Only `.gql` is declared, not `.graphql`. |
| `schema.graphql` | Your SDL plus the compiler's directive and enum definitions. |
| `manifest.json` | Machine-readable index: `version`, `compiler`, `runtime`, `schemaHash`, `documents`, `lists`, `fragments`, `paginated`, `defaultKeys`. |
| `tsconfig.json` | The generated TypeScript project (see below). |

Writes are atomic (temp file then rename), unchanged files are skipped, and a failed run rolls back every
file it wrote. Artifacts under `artifacts/` that no longer correspond to a document are deleted.

### Passing credentials to the runtime

Pass the generated `cacheKeys` and `defaultKeys` to your client so the runtime computes record ids the
same way the compiler did:

```ts
import { createClient } from '@houdini-vue/runtime';
import { cacheKeys, defaultKeys } from '$houdini-vue/runtime';
import { createFetchTransport } from '@houdini-vue/runtime';

export const client = createClient({
  fetch: createFetchTransport({ url: '/graphql' }),
  keys: cacheKeys,
  defaultKeys,
});
```

## 6. The `$houdini-vue` alias

The Vite plugin injects two aliases into `resolve.alias`:

| Find | Replacement |
| --- | --- |
| `$houdini-vue` | the absolute `runtimeDir` |
| `$houdini-vue/*` | `<runtimeDir>/*` |

The alias is merged into whatever shape you already use: array form appends, object form merges with the
plugin's entries winning on a key collision. If you do not use the Vite plugin, add the same aliases
yourself, or rely on the generated `tsconfig.json` paths for type checking only.

Documents are imported from the barrel:

```ts
import { Info, SpriteInfo } from '$houdini-vue';
import type { Info$result, SpriteInfo$key } from '$houdini-vue';
```

Artifact modules are also reachable individually as `$houdini-vue/artifacts/Info`.

## 7. The generated `tsconfig.json` and `vue-tsc`

`.houdini-vue/tsconfig.json` is written with `baseUrl: "."`, `rootDirs: ["..", "."]`, the two
`$houdini-vue` paths, and `include` entries for the generated files plus `../src/**/*.ts`,
`../src/**/*.vue`, `../test/**/*.ts` and `../vite.config.ts`. It has `noEmit: true`, the same strictness
as the repository base config, and a trailing newline.

`houdini-vue init` adds one line to your project `tsconfig.json`:

```json
{
  "extends": "./.houdini-vue/tsconfig.json"
}
```

Because the `paths` are declared in the generated config, `$houdini-vue` resolves to
`.houdini-vue/index.ts` for both `tsc` and `vue-tsc`. This is the whole type-checking story: there is no
editor language-service plugin in v1 and no `compilerOptions.plugins` entry. `vue-tsc` and `vize check`
are the authorities. Run `vue-tsc -p tsconfig.json` after codegen; the generated config also covers
`../src/**/*.vue`, so components are type checked against the artifacts in the same project.

If you do not extend the generated config, `vue-tsc` will not see the artifacts and `$houdini-vue`
imports will fail to resolve.

## 8. A first query in a `.vue` component

`src/graphql/Species.gql`:

```graphql
query Species($id: Int!) {
  species(id: $id) {
    id
    name
  }
}
```

`src/App.vue`:

```vue
<script setup lang="ts">
import { useQuery } from '@houdini-vue/vue';
import { Species } from '$houdini-vue';

const props = defineProps<{ id: number }>();

const { data, fetching, errors } = useQuery(Species, () => ({ id: props.id }));
</script>

<template>
  <p v-if="fetching">Loading</p>
  <p v-else-if="errors">{{ errors[0]?.message }}</p>
  <p v-else-if="data">{{ data.species?.name }}</p>
</template>
```

The same document can live in a `graphql()` template in a normal `.ts` file:

```ts
import { graphql } from '$houdini-vue';

export const SpeciesDoc = graphql(`
  query Species($id: Int!) {
    species(id: $id) {
      id
      name
    }
  }
`);
```

The tag is only recognised when `graphql` resolves to an import from `$houdini-vue`. A `graphql` tag
bound to anything else is ignored with a warning (`HV1011`). A `<gql>` block also works, but typed access
requires importing the document name explicitly, otherwise you get `HV1018` (warning). See
[limitations.md](limitations.md).

## 9. Install the client

`src/main.ts`:

```ts
import { createApp } from 'vue';
import { createFetchTransport } from '@houdini-vue/runtime';
import { createHoudini } from '@houdini-vue/vue';
import { cacheKeys, defaultKeys } from '$houdini-vue/runtime';
import App from './App.vue';

const houdini = createHoudini({
  fetch: createFetchTransport({ url: '/graphql' }),
  keys: cacheKeys,
  defaultKeys,
});

createApp(App).use(houdini.plugin).mount('#app');
```

`createHoudini` accepts either `{ client }` (an existing client it takes ownership of) or a client
factory plus config. It creates the client inside a detached `effectScope`, marks it raw so no
`reactive()` wrapper can deep-proxy the cache, provides it under `HOUDINI_KEY` and as `$houdiniVue`, and
disposes client and scope together on app unmount.

Then run the dev server:

```sh
pnpm --filter ./apps/pokedex dev
# or, from the app directory
vite dev
```

## Next steps

- [fragments.md](fragments.md) for colocated fragments and masking.
- [directives.md](directives.md) for `@loading`, `@paginate` and `@list`.
- [cache.md](cache.md) for record keys, layers and the four result flags.
- [errors.md](errors.md) for the diagnostic table and CLI exit codes.
- [ssr.md](ssr.md) for a per-request client.
