# @flamme-graphql/vite

## 0.1.0 (2026-12-26)

### Features

- Migrate @flamme-graphql/cli to AcidCat with JSON-first output by default and an MCP stdio server (`flamme mcp`), remove `--watch` / watch mode, drop internal CLI package exports, and bump minimum Node.js support to >=24.0.0. ([#154](https://github.com/Hebilicious/flamme/pull/154), [`ddccdd4`](https://github.com/Hebilicious/flamme/commit/ddccdd4d0b112200ced1fd74d22d63cc6f641f5d))
- Ship @flamme-graphql/runtime/testing and @flamme-graphql/vue/testing subpath testing harness with createMockClient, mockFragment, mountWithFlamme, and createFlammeTestingPlugin. ([#224](https://github.com/Hebilicious/flamme/pull/224), [`0deefae`](https://github.com/Hebilicious/flamme/commit/0deefae65661da3d10757953ef126754768f463e))
- Add DEV-only causal request observability, requestLog(client) in testing subpaths, and Vue DevTools causality with 0-byte production builds. ([#230](https://github.com/Hebilicious/flamme/pull/230), [`bcaf4b3`](https://github.com/Hebilicious/flamme/commit/bcaf4b309a4e0e9d316d618a36e2ed5551f605ad))
- Adopt _.page.{gql,graphql,ts} and static app/layouts/_.layout.{gql,graphql,ts} query composition in Nuxt routing while keeping plain .gql files standalone. ([#246](https://github.com/Hebilicious/flamme/pull/246), [`f5dace4`](https://github.com/Hebilicious/flamme/commit/f5dace49cb5a08b190af79998f5f8fe422029000))
- Add Vue DevTools inspector and operations timeline plugin to @flamme-graphql/vue (tree-shaken to 0 bytes in production builds) with Nuxt DevTools integration in @flamme-graphql/nuxt and cache/local layer inspection metadata. ([#111](https://github.com/Hebilicious/flamme/pull/111), [`c020e31`](https://github.com/Hebilicious/flamme/commit/c020e317a047ff1771b4d4d33e2dae28d4f1013f))
- Add virtual: true in-memory .gql/.graphql serving and content-hashed HMR in @flamme-graphql/vite, Node ESM loader (@flamme-graphql/content-mapper/register), and flamme generate --declarations. ([#125](https://github.com/Hebilicious/flamme/pull/125), [`e0e9784`](https://github.com/Hebilicious/flamme/commit/e0e97848bded6271b8e0c17c62aa07e5e4e5ad7e))
- Enforce 1:1 fragment-to-component ownership (FLM1075/FLM1076), default @flamme-graphql/vite to in-memory virtual mode, default include globs to .gql/.graphql, require usePageQuery(Doc), add transitive $fragments propagation in content-mapper, and adopt component subfolders across all apps. ([#130](https://github.com/Hebilicious/flamme/pull/130), [`3038640`](https://github.com/Hebilicious/flamme/commit/3038640d17f80b0f3f8d292257499b47f214ab48))
- Upgrade workspace to Vue 3.6.0-rc.20 (Vapor), Vue Router 5.7.6, and Nuxt 5.0.0-alpha.0 + Nitro 3. Migrate apps/pokedex, apps/storefront, and apps/docs to pure Vue Vapor without vaporInteropPlugin, and enable Nuxt 5 Vapor mode in apps/nuxt-pokedex. ([#131](https://github.com/Hebilicious/flamme/pull/131), [`908c396`](https://github.com/Hebilicious/flamme/commit/908c3966684ff087149142e276e31622e2297794))
- Add first-class <fragment lang="graphql"> and <fragment lang="gql"> Vue SFC block support across the Rust compiler, flamme-lsp, @flamme-graphql/content-mapper/vue-plugin (@vue/content-mapper), and @flamme-graphql/vite while preserving standalone .gql fragment files. ([#137](https://github.com/Hebilicious/flamme/pull/137), [`4de8ded`](https://github.com/Hebilicious/flamme/commit/4de8ded6204987fb403b88e0defd3900f1e903f6))

### Improvements

- Speed up `flamme generate` by loading fewer core modules at startup and validating independent documents in parallel while preserving diagnostic order. ([#190](https://github.com/Hebilicious/flamme/pull/190), [`38262cb`](https://github.com/Hebilicious/flamme/commit/38262cbe801e2dff464fbd6cb425b875d4867809))
- Reduce generation time and peak memory on large projects by writing the generated files from native code (measured on Linux). On Windows, writing them now blocks the event loop until it is done. ([#191](https://github.com/Hebilicious/flamme/pull/191), [`088c564`](https://github.com/Hebilicious/flamme/commit/088c564490c565dff492b7beeb85a272f01f9df4))
- Trim internal classes and helpers from public @flamme-graphql/* package barrels before freezing the 0.1.0 API surface. ([#119](https://github.com/Hebilicious/flamme/pull/119), [`fe33a63`](https://github.com/Hebilicious/flamme/commit/fe33a63a8dfdfecdc44aa1e5d36526f4694e112f))
- Upgrade workspace toolchain to TypeScript 7.1.2 and @vue/content-mapper, drop removed baseUrl from emitted tsconfigs, and keep all packages compatible with strict TS 7.1 checks. ([#123](https://github.com/Hebilicious/flamme/pull/123), [`d5fa01b`](https://github.com/Hebilicious/flamme/commit/d5fa01bf2da2a94054d34d2385e6fe247aa2a507))

### Fixes

- Export the fragment by default from a .gql file whose fragment has a refetch or pagination query: the file exported that generated query instead. ([#182](https://github.com/Hebilicious/flamme/pull/182), [`d08796e`](https://github.com/Hebilicious/flamme/commit/d08796e5cfe84d6d0c6719ef1ec58c8db3d531d1))

### Updated dependencies

- Updated dependency `@flamme-graphql/core@0.1.0`
- Updated dependency `@flamme-graphql/router@0.1.0`
- Updated dependency `@flamme-graphql/runtime@0.1.0`
