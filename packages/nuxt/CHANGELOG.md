# @flamme-graphql/nuxt

## 0.1.0 (2027-01-02)

### Features

- Migrate @flamme-graphql/cli to AcidCat with JSON-first output by default and an MCP stdio server (`flamme mcp`), remove `--watch` / watch mode, drop internal CLI package exports, and bump minimum Node.js support to >=24.0.0. ([#154](https://github.com/Hebilicious/flamme/pull/154), [`ddccdd4`](https://github.com/Hebilicious/flamme/commit/ddccdd4d0b112200ced1fd74d22d63cc6f641f5d))
- Integrate streaming SSR @defer in @flamme-graphql/nuxt: defer per-request disposal past app:rendered when deferred streams remain pending, forward CSP nonces via H3 v2 / Nitro 3 streaming middleware, listen to Web Request.signal on disconnect, and auto-attach attachDeferredStream on app:mounted. ([#237](https://github.com/Hebilicious/flamme/pull/237), [`c001ebb`](https://github.com/Hebilicious/flamme/commit/c001ebb29575fb1c2edbf66057d5a436c1d4a54b))
- Add reactive useFragments composable with deduplicated subscriptions, zero-churn reorder, tick-batched fetchMissing, and batched NetworkOnly refetch; wire bindClient, generated client bindings, and Nuxt auto-imports; migrate Pokédex FavoritesContainer. ([#244](https://github.com/Hebilicious/flamme/pull/244), [`c18a02a`](https://github.com/Hebilicious/flamme/commit/c18a02a70c6727aa5d814c0af5a2294fce760e71))
- Adopt _.page.{gql,graphql,ts} and static app/layouts/_.layout.{gql,graphql,ts} query composition in Nuxt routing while keeping plain .gql files standalone. ([#246](https://github.com/Hebilicious/flamme/pull/246), [`f5dace4`](https://github.com/Hebilicious/flamme/commit/f5dace49cb5a08b190af79998f5f8fe422029000))
- Support .ts/.tsx/.js/.jsx/.mts/.mjs Nuxt pages with generated Flamme loaders and static layout composition ([#254](https://github.com/Hebilicious/flamme/pull/254), [`ee4bb17`](https://github.com/Hebilicious/flamme/commit/ee4bb175636ab2055d359d04b01de71ac4ba40d2))
- Add opt-in browser-only flamme.local option to @flamme-graphql/nuxt and preserve fresher SSR _ROOT_ fields/links on local cache restore ([#255](https://github.com/Hebilicious/flamme/pull/255), [`227aecc`](https://github.com/Hebilicious/flamme/commit/227aeccabb812deeccafb2129656a31ac2b07c58))
- Stream @stream list chunks incrementally during SSR across runtime, Vue SSR, and Nuxt, and remove Current limitations from Nuxt docs ([#256](https://github.com/Hebilicious/flamme/pull/256), [`e01a571`](https://github.com/Hebilicious/flamme/commit/e01a571b9fb690f52c3ff24e5fb3e2a55baffa27))
- Add Vue DevTools inspector and operations timeline plugin to @flamme-graphql/vue (tree-shaken to 0 bytes in production builds) with Nuxt DevTools integration in @flamme-graphql/nuxt and cache/local layer inspection metadata. ([#111](https://github.com/Hebilicious/flamme/pull/111), [`c020e31`](https://github.com/Hebilicious/flamme/commit/c020e317a047ff1771b4d4d33e2dae28d4f1013f))
- Enforce 1:1 fragment-to-component ownership (FLM1075/FLM1076), default @flamme-graphql/vite to in-memory virtual mode, default include globs to .gql/.graphql, require usePageQuery(Doc), add transitive $fragments propagation in content-mapper, and adopt component subfolders across all apps. ([#130](https://github.com/Hebilicious/flamme/pull/130), [`3038640`](https://github.com/Hebilicious/flamme/commit/3038640d17f80b0f3f8d292257499b47f214ab48))
- Upgrade workspace to Vue 3.6.0-rc.20 (Vapor), Vue Router 5.7.6, and Nuxt 5.0.0-alpha.0 + Nitro 3. Migrate apps/pokedex, apps/storefront, and apps/docs to pure Vue Vapor without vaporInteropPlugin, and enable Nuxt 5 Vapor mode in apps/nuxt-pokedex. ([#131](https://github.com/Hebilicious/flamme/pull/131), [`908c396`](https://github.com/Hebilicious/flamme/commit/908c3966684ff087149142e276e31622e2297794))

### Improvements

- Freeze spec/spec.md as v1/alpha archive, thin package READMEs to canonical entry cards, and add CI readme-sync check. ([#338](https://github.com/Hebilicious/flamme/pull/338), [`6d51bd6`](https://github.com/Hebilicious/flamme/commit/6d51bd6f1fc5ca7a153f3d30ad69c930fa1c9940))
- Upgrade workspace toolchain to TypeScript 7.1.2 and @vue/content-mapper, drop removed baseUrl from emitted tsconfigs, and keep all packages compatible with strict TS 7.1 checks. ([#123](https://github.com/Hebilicious/flamme/pull/123), [`d5fa01b`](https://github.com/Hebilicious/flamme/commit/d5fa01bf2da2a94054d34d2385e6fe247aa2a507))

### Fixes

- Install the Flamme client in the browser on Nuxt 5: the runtime plugin now takes $fetch from #build/fetch instead of a global Nuxt 5 no longer defines. ([#155](https://github.com/Hebilicious/flamme/pull/155), [`7690491`](https://github.com/Hebilicious/flamme/commit/7690491f91f1b339e123b7e5c1a34175485fb4ff))

### Updated dependencies

- Updated dependency `@flamme-graphql/core@0.1.0`
- Updated dependency `@flamme-graphql/router@0.1.0`
- Updated dependency `@flamme-graphql/runtime@0.1.0`
- Updated dependency `@flamme-graphql/vite@0.1.0`
- Updated dependency `@flamme-graphql/vue@0.1.0`
