# @flamme-graphql/router

## 0.1.0 (2027-01-02)

### Features

- Migrate @flamme-graphql/cli to AcidCat with JSON-first output by default and an MCP stdio server (`flamme mcp`), remove `--watch` / watch mode, drop internal CLI package exports, and bump minimum Node.js support to >=24.0.0. ([#154](https://github.com/Hebilicious/flamme/pull/154), [`ddccdd4`](https://github.com/Hebilicious/flamme/commit/ddccdd4d0b112200ced1fd74d22d63cc6f641f5d))
- Add DEV-only causal request observability, requestLog(client) in testing subpaths, and Vue DevTools causality with 0-byte production builds. ([#230](https://github.com/Hebilicious/flamme/pull/230), [`bcaf4b3`](https://github.com/Hebilicious/flamme/commit/bcaf4b309a4e0e9d316d618a36e2ed5551f605ad))
- Add targeted per-label retry for failed @defer occurrences in useDeferred and <Deferred>, clearing MissingFieldBatcher attempt tracking without refetching the parent query. ([#223](https://github.com/Hebilicious/flamme/pull/223), [`da566f0`](https://github.com/Hebilicious/flamme/commit/da566f0fcbedaee45a4766135f3c041ccb184033))
- Adopt _.page.{gql,graphql,ts} and static app/layouts/_.layout.{gql,graphql,ts} query composition in Nuxt routing while keeping plain .gql files standalone. ([#246](https://github.com/Hebilicious/flamme/pull/246), [`f5dace4`](https://github.com/Hebilicious/flamme/commit/f5dace49cb5a08b190af79998f5f8fe422029000))
- Support .ts/.tsx/.js/.jsx/.mts/.mjs Nuxt pages with generated Flamme loaders and static layout composition ([#254](https://github.com/Hebilicious/flamme/pull/254), [`ee4bb17`](https://github.com/Hebilicious/flamme/commit/ee4bb175636ab2055d359d04b01de71ac4ba40d2))
- Add opt-in browser-only flamme.local option to @flamme-graphql/nuxt and preserve fresher SSR _ROOT_ fields/links on local cache restore ([#255](https://github.com/Hebilicious/flamme/pull/255), [`227aecc`](https://github.com/Hebilicious/flamme/commit/227aeccabb812deeccafb2129656a31ac2b07c58))
- Add @flamme-graphql/content-mapper for TypeScript 7.1 native .gql/.graphql mapping backed by Rust, fragmentProp() Vue runtime prop helper, and document-checked usePageQuery(Doc). ([#124](https://github.com/Hebilicious/flamme/pull/124), [`295818a`](https://github.com/Hebilicious/flamme/commit/295818a0f3390d0ca7f266ddc45bf86159997ac6))
- Enforce 1:1 fragment-to-component ownership (FLM1075/FLM1076), default @flamme-graphql/vite to in-memory virtual mode, default include globs to .gql/.graphql, require usePageQuery(Doc), add transitive $fragments propagation in content-mapper, and adopt component subfolders across all apps. ([#130](https://github.com/Hebilicious/flamme/pull/130), [`3038640`](https://github.com/Hebilicious/flamme/commit/3038640d17f80b0f3f8d292257499b47f214ab48))
- Upgrade workspace to Vue 3.6.0-rc.20 (Vapor), Vue Router 5.7.6, and Nuxt 5.0.0-alpha.0 + Nitro 3. Migrate apps/pokedex, apps/storefront, and apps/docs to pure Vue Vapor without vaporInteropPlugin, and enable Nuxt 5 Vapor mode in apps/nuxt-pokedex. ([#131](https://github.com/Hebilicious/flamme/pull/131), [`908c396`](https://github.com/Hebilicious/flamme/commit/908c3966684ff087149142e276e31622e2297794))

### Improvements

- Speed up `flamme generate` by loading fewer core modules at startup and validating independent documents in parallel while preserving diagnostic order. ([#190](https://github.com/Hebilicious/flamme/pull/190), [`38262cb`](https://github.com/Hebilicious/flamme/commit/38262cbe801e2dff464fbd6cb425b875d4867809))
- Reduce generation time and peak memory on large projects by writing the generated files from native code (measured on Linux). On Windows, writing them now blocks the event loop until it is done. ([#191](https://github.com/Hebilicious/flamme/pull/191), [`088c564`](https://github.com/Hebilicious/flamme/commit/088c564490c565dff492b7beeb85a272f01f9df4))
- Freeze spec/spec.md as v1/alpha archive, thin package READMEs to canonical entry cards, and add CI readme-sync check. ([#338](https://github.com/Hebilicious/flamme/pull/338), [`6d51bd6`](https://github.com/Hebilicious/flamme/commit/6d51bd6f1fc5ca7a153f3d30ad69c930fa1c9940))
- Trim internal classes and helpers from public @flamme-graphql/* package barrels before freezing the 0.1.0 API surface. ([#119](https://github.com/Hebilicious/flamme/pull/119), [`fe33a63`](https://github.com/Hebilicious/flamme/commit/fe33a63a8dfdfecdc44aa1e5d36526f4694e112f))
- Upgrade workspace toolchain to TypeScript 7.1.2 and @vue/content-mapper, drop removed baseUrl from emitted tsconfigs, and keep all packages compatible with strict TS 7.1 checks. ([#123](https://github.com/Hebilicious/flamme/pull/123), [`d5fa01b`](https://github.com/Hebilicious/flamme/commit/d5fa01bf2da2a94054d34d2385e6fe247aa2a507))

### Fixes

- Skip unchanged Flamme query loaders on query-only router.replace and expose usePendingNavigation(). ([#97](https://github.com/Hebilicious/flamme/pull/97), [`2499e80`](https://github.com/Hebilicious/flamme/commit/2499e80cfdc0b332f9185fe185884468b03656fa))
- Keep composedRequestInFlight active across arbitration and streaming @defer patches and skip partial-recovery refetches on setup-only stores so composed @defer routes issue one HTTP request. ([#113](https://github.com/Hebilicious/flamme/pull/113), [`eace1a3`](https://github.com/Hebilicious/flamme/commit/eace1a3cb159203344fd38af6cdbeeef568e3283))

### Updated dependencies

- Updated dependency `@flamme-graphql/core@0.1.0`
- Updated dependency `@flamme-graphql/runtime@0.1.0`
- Updated dependency `@flamme-graphql/vue@0.1.0`
