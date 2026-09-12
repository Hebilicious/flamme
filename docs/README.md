# houdini-vue documentation

`@houdini-vue/*` is a compiler-first, fragment-first GraphQL client for Vue, modelled on
[Houdini](https://houdini.dev). You write GraphQL documents next to the components that use them.
A Vite plugin or the CLI compiles them into typed artifacts under `.houdini-vue/`. At runtime a
framework-agnostic client (`@houdini-vue/runtime`) fetches, normalizes and caches the data, and a small
set of Vue composables (`@houdini-vue/vue`) read that cache reactively.

The 30-second version:

1. Install `@houdini-vue/vue`, `@houdini-vue/runtime` and the compiler side (`@houdini-vue/vite` or
   `@houdini-vue/cli`).
2. Write `houdini-vue.config.ts` pointing at your schema.
3. Put `query Info($id: Int!) { … }` in a `.gql` file, a `graphql()` template, or a `<gql>` block.
4. Run codegen (Vite does it for you) and read the result with `useQuery(Info, () => ({ id }))`.
5. Child components receive a masked reference and read their own fields with `useFragment`.

## Package map

| Package | Role | Workspace dependencies | Peer dependencies |
| --- | --- | --- | --- |
| `@houdini-vue/core` | Compiler: config, schema indexing, extraction, validation, IR and the generated tree. Node only. | `@houdini-vue/runtime` | none (bundles `graphql`, `@babel/parser`, `@vue/compiler-sfc`) |
| `@houdini-vue/runtime` | Client, document store, plugin pipeline and normalized cache. Framework-agnostic and free of workspace dependencies. | none | none |
| `@houdini-vue/vue` | The app plugin (`createHoudini`) and the four composables (`useQuery`, `useFragment`, `useMutation`, `useSubscription`). | `@houdini-vue/runtime` | `vue` |
| `@houdini-vue/vite` | One `houdiniVue()` call returning two Vite plugins: an `enforce: 'pre'` SFC rewrite and the codegen/HMR plugin. | `@houdini-vue/core`, `@houdini-vue/runtime` | `vite`, optional `@vue/compiler-sfc`, optional `@vizejs/native` |
| `@houdini-vue/cli` | `houdini-vue generate`, `houdini-vue check` and `houdini-vue init`. | `@houdini-vue/core` | none |
| `@houdini-vue/router` | vue-router data-loader adapter. **Placeholder only on this branch**; see [router.md](router.md). | `@houdini-vue/runtime` | none yet |
| `@houdini-vue/pokedex` (app) | The example application under `apps/pokedex`. **Placeholder shell on this branch**; see [tutorial-pokedex.md](tutorial-pokedex.md). | compiler and runtime | none |

Dependency direction is enforced by convention and reviewed: `runtime` imports nothing from the
workspace, `core` depends on `runtime` for types only, `vue` depends on `runtime`, `vite` and `cli`
depend on `core`.

## Documentation index

| Page | What it covers |
| --- | --- |
| [getting-started.md](getting-started.md) | Install, config file, the Vite plugin, codegen, the generated tree, the `$houdini-vue` alias, the generated `tsconfig.json`, and a first query. |
| [fragments.md](fragments.md) | Colocation, reuse, `useFragment`, the ` $fragments` marker, the `$key` prop, runtime masking, nested fragments and mask directives. |
| [cache.md](cache.md) | Record keys, embedded types, layers and optimistic updates, invalidation, structural sharing, lists, pagination, `serialize`/`hydrate`, and the `QueryResult` flags. |
| [directives.md](directives.md) | Every directive the compiler accepts, its arguments, where it may appear and its runtime effect. |
| [errors.md](errors.md) | The `HVxxxx` code table and the runtime error classes, including how errors reach a component. |
| [ssr.md](ssr.md) | The per-request client, `serialize`/`hydrate`, module-level hazards and a worked server-render example. |
| [router.md](router.md) | The vue-router data-loader integration. Design only on this branch. |
| [api-reference.md](api-reference.md) | Every public export of every package with its signature, grouped by package. |
| [limitations.md](limitations.md) | The declared v1 limitations plus the stubs and unimplemented surfaces found in the code. |
| [tutorial-pokedex.md](tutorial-pokedex.md) | The end-to-end Pokedex walkthrough, written against the app spec because `apps/pokedex` is still a placeholder shell. |

## What exists on this branch

This documentation was written against branch `slice/contracts`. The compiler, runtime, Vue bindings,
Vite plugin and CLI are implemented and tested. Two areas are not:

- `@houdini-vue/router` exports only `PlaceholderRouteStore`, `RouteLoader` and `createRouteLoader`.
- `apps/pokedex` is a placeholder shell (`App.vue`, `main.ts`, `counter.ts`); the fixture GraphQL
  server under `apps/pokedex/server/` and the dataset under `apps/pokedex/data/` are real.

Both are marked inline on their pages rather than documented as if they existed.

## Import discipline

| You need | Import from |
| --- | --- |
| Generated documents, `graphql()`, generated types | `$houdini-vue` |
| `createHoudini`, `HoudiniVue`, `useQuery`, `useFragment`, `useMutation`, `useSubscription`, `useHoudini` | `@houdini-vue/vue` |
| `Client`, cache types, error classes, `Pending`, `isPending`, `isLoaded` | `@houdini-vue/runtime` |
| `houdiniVue` | `@houdini-vue/vite` |
| `defineConfig` | `@houdini-vue/core` |
| Route loaders | `@houdini-vue/router` (not yet implemented) |

## Toolchain

The repository pins its toolchain in `.prototools` and drives every task through
[moon](https://moonrepo.dev):

| Tool | Version |
| --- | --- |
| node | `22.23.2` |
| pnpm | `11.7.0` |
| moon | `2.5.4` |

`moon run :build`, `moon run :typecheck`, `moon run :test` and `moon run :lint` run across the
workspace; scope one project with `moon run core:test`.
