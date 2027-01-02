---
title: "Compatibility"
description: "Supported versions of Vue, TypeScript, Vite, Vue Router, Nuxt, GraphQL, Effect, and Node, plus which packages and typecheck commands to pair."
group: "Start here"
order: 3
slug: "compatibility"
---

# Compatibility

Flamme supports both the zero-codegen Vue 3.6 Vapor + TypeScript 7.1 stack and standard Vue 3.5 + TypeScript 5.x / 6.x apps using `vue-tsc`. Pick the preset that matches the Vue, TypeScript, and framework versions in your project.

## Choose your stack

| Stack                           | Vue           | TypeScript    | `<fragment>` typing                                                 | Typecheck command                                        |
| ------------------------------- | ------------- | ------------- | ------------------------------------------------------------------- | -------------------------------------------------------- |
| **Vue 3.6 Vapor + TS 7.1**      | `^3.6.0-rc.0` | `>=7.1.0`     | `@vue/content-mapper` + `@flamme-graphql/content-mapper/vue-plugin` | `flamme typecheck` (or `tsc --runExternalCode --noEmit`) |
| **Vue 3.5 VDOM + TS 5.x / 6.x** | `^3.5.0`      | `5.x` / `6.x` | `@flamme-graphql/vue/volar` (`vue-tsc` v2 or v3)                    | `flamme generate && vue-tsc --noEmit`                    |
| **Nuxt 5 + Nitro 3**            | `^3.6.0-rc.0` | `>=7.1.0`     | Registered automatically by `@flamme-graphql/nuxt`                  | `flamme typecheck`                                       |

Standard Vue VDOM apps (`createApp`, `createSSRApp`, `<script setup>`) also run on Vue 3.6, and Vue 3.5 apps can opt into TypeScript 7.1 content mappers if they want zero-codegen typing without Vapor mode.

### Vue 3.6 Vapor + TypeScript 7.1 (zero codegen)

```bash
pnpm add @flamme-graphql/vue @flamme-graphql/runtime @flamme-graphql/router vue@rc vue-router graphql
pnpm add -D @flamme-graphql/vite @flamme-graphql/content-mapper @flamme-graphql/cli @flamme-graphql/core @vue/content-mapper typescript@7.1.2
```

Use `flamme check` and `flamme typecheck` in CI (keep `tsc --runExternalCode --noEmit` for `--watch` or composite `tsc -b`). See [Getting started](/getting-started) and [Editor setup and LSP](/editor-setup#_1-typescript-content-mappers).

### Vue 3.5 (VDOM) + TypeScript 5.x / 6.x (`vue-tsc` / Volar)

```bash
pnpm add @flamme-graphql/vue @flamme-graphql/runtime @flamme-graphql/router vue vue-router graphql
pnpm add -D @flamme-graphql/vite @flamme-graphql/cli @flamme-graphql/core vue-tsc typescript@^5.9.0
```

Run `flamme init` so `tsconfig.json` extends `./.flamme/tsconfig.json` and registers `vueCompilerOptions.plugins: ["@flamme-graphql/vue/volar"]`. Generate artifacts with `flamme generate` before running `vue-tsc --noEmit`. See [Editor setup and LSP](/editor-setup#vue-35-and-typescript-5x--6x-vue-tsc--volar) and [Types](/types#vue-35-and-typescript-5x--6x-vue-tsc--volar).

### Nuxt 5 + Nitro 3

```bash
pnpm add @flamme-graphql/nuxt nuxt@5x nitro vue@rc vue-router
pnpm add -D @flamme-graphql/cli @flamme-graphql/content-mapper @vue/content-mapper typescript@7.1.2
```

`@flamme-graphql/nuxt` targets Nuxt 5 (`^5.0.0-alpha.0`) and Nitro 3. Nuxt 4 is not supported because the module builds directly on Nitro 3 / H3 v2 streaming SSR middleware (wrapping Web `Response` streams for `@defer` patch chunks), Vue Router 5 (`^5.7.0`) data loaders (`DataLoaderPlugin`), and Vite 7 or 8. Upgrading an existing Nuxt 4 app to Nuxt 5 is trivial with LLMs, and upgrading to Nuxt 5 is the recommended path rather than maintaining a separate Nitro 2 and Vue Router 4 compatibility layer. See [Nuxt](/nuxt).

## Support matrix

Every version range below mirrors the published `engines` and `peerDependencies` manifests of the Flamme packages.

| Dependency               | Version range                       | Packages                                                                                                                                         | Notes                                                                                                                                |
| ------------------------ | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `node`                   | `>=24.0.0`                          | All `@flamme-graphql/*` packages                                                                                                                 | Required runtime for CLI, compiler, Vite plugin, and SSR                                                                             |
| `vue`                    | `^3.5.0 \|\| ^3.6.0-rc.0`           | `@flamme-graphql/vue`, `@flamme-graphql/router`, `@flamme-graphql/nuxt`, `@flamme-graphql/local` (optional), `@flamme-graphql/effect` (optional) | Standard VDOM works on 3.5+; Vapor mode requires 3.6 RC                                                                              |
| `@vue/compiler-sfc`      | `^3.5.0 \|\| ^3.6.0-rc.0`           | `@flamme-graphql/core` (optional), `@flamme-graphql/vite` (optional)                                                                             | Parses Vue SFC `<fragment>` blocks during compilation and Vite transforms                                                            |
| `typescript`             | `>=7.1.0`                           | `@flamme-graphql/content-mapper`                                                                                                                 | Required for zero-codegen content mappers and `flamme typecheck`; TS 5.x and 6.x use `@flamme-graphql/vue/volar` + `vue-tsc` instead |
| `vite`                   | `^7.0.0 \|\| ^8.0.0`                | `@flamme-graphql/vite`, `@flamme-graphql/pothos` (optional)                                                                                      | Serves `virtual:flamme/*` modules, SFC `<fragment>` transforms, route loaders, and Pothos schema sync                                |
| `@vizejs/native`         | `^0.419.0`                          | `@flamme-graphql/vite` (optional)                                                                                                                | Optional native Vue SFC and Vapor compiler                                                                                           |
| `vue-router`             | `^5.7.0`                            | `@flamme-graphql/router`, `@flamme-graphql/nuxt`, `@flamme-graphql/effect` (optional)                                                            | Optional when filesystem routing is unused; keep a single lockfile copy for `DataLoaderPlugin`                                       |
| `nuxt`                   | `^5.0.0-alpha.0`                    | `@flamme-graphql/nuxt`                                                                                                                           | Pairs with Nitro 3; Nuxt 4 is not targeted                                                                                           |
| `graphql`                | `^15.0.0 \|\| ^16.0.0 \|\| ^17.0.0` | `@flamme-graphql/core`                                                                                                                           | Compiler schema and document validation peer dependency                                                                              |
| `graphql`                | `^16.0.0 \|\| ^17.0.0`              | `@flamme-graphql/router`, `@flamme-graphql/local` (optional), `@flamme-graphql/pothos`                                                           | Router, local-first, and Pothos schema execution peer dependency                                                                     |
| `@pothos/core`           | `^4.0.0`                            | `@flamme-graphql/pothos`                                                                                                                         | Code-first Pothos GraphQL schema builder integration                                                                                 |
| `effect`                 | `^4.0.0-rc.115`                     | `@flamme-graphql/effect`                                                                                                                         | Effect v4 RC integration (`Context.Service` layers and tagged errors)                                                                |
| `@effect/atom-vue`       | `^4.0.0-rc.115`                     | `@flamme-graphql/effect` (optional)                                                                                                              | Required only for `@flamme-graphql/effect/vue` atoms                                                                                 |
| `@envelop/core`          | `^5.0.0`                            | `@flamme-graphql/local` (optional)                                                                                                               | Optional local GraphQL execution plugin pipeline                                                                                     |
| `@flamme-graphql/router` | `matching release`                  | `@flamme-graphql/vite` (optional)                                                                                                                | Optional peer for Vite filesystem route loader integration                                                                           |
| `@flamme-graphql/local`  | `matching release`                  | `@flamme-graphql/vue` (optional), `@flamme-graphql/nuxt` (optional)                                                                              | Optional peer for local-first cache persistence and offline mutations                                                                |

## Optional packages and native binaries

Core apps only need `@flamme-graphql/vue`, `@flamme-graphql/runtime`, `@flamme-graphql/vite`, `@flamme-graphql/cli`, and `@flamme-graphql/core` (plus either `@flamme-graphql/content-mapper` or `vue-tsc`). Add optional packages only when the feature is used:

- **`@flamme-graphql/router`:** filesystem route loaders (`+page.gql`, `+layout.gql`) and explicit Vue Router prefetching ([Routing and route loaders](/routing)).
- **`@flamme-graphql/local`:** IndexedDB/localStorage cache persistence, optimistic offline queue, and local mutations ([Local-first](/local-first)).
- **`@flamme-graphql/effect`:** Effect v4 services, typed errors, and reactive Vue atoms ([Effect](/effect)).
- **`@flamme-graphql/pothos`:** Pothos GraphQL plugin (`FlammePlugin`), deterministic `@key`-preserving SDL sync, and Vite dev plugin ([Pothos](/pothos)).
- **`@flamme-graphql/nuxt`:** Nuxt 5 module wiring SSR payload hydration, route conventions, and auto-imports ([Nuxt](/nuxt)).

`@flamme-graphql/core` ships prebuilt native Rust binaries through platform optional dependencies and falls back automatically to WASI when no native target matches:

- **Native N-API targets:** `@flamme-graphql/core-darwin-arm64`, `@flamme-graphql/core-darwin-x64`, `@flamme-graphql/core-linux-arm64-gnu`, `@flamme-graphql/core-linux-arm64-musl`, `@flamme-graphql/core-linux-x64-gnu`, `@flamme-graphql/core-linux-x64-musl`, `@flamme-graphql/core-win32-x64-msvc`.
- **Portable fallback:** `@flamme-graphql/core-wasm32-wasi`.
