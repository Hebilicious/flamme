# @flamme-graphql/local

## 0.1.0 (2027-01-02)

### Features

- Migrate @flamme-graphql/cli to AcidCat with JSON-first output by default and an MCP stdio server (`flamme mcp`), remove `--watch` / watch mode, drop internal CLI package exports, and bump minimum Node.js support to >=24.0.0. ([#154](https://github.com/Hebilicious/flamme/pull/154), [`ddccdd4`](https://github.com/Hebilicious/flamme/commit/ddccdd4d0b112200ced1fd74d22d63cc6f641f5d))
- Add maxAge persistence lifetimes and maxBytes LRU eviction budgets with pending mutation durability guarantees to @flamme-graphql/local. ([#96](https://github.com/Hebilicious/flamme/pull/96), [`37452ca`](https://github.com/Hebilicious/flamme/commit/37452ca3e10154ab771e42ab06d4b8929f913a57))
- Add embedded value-object merging (types.<Type>.merge: true / cacheMerge), root @loading frame branding, field-scoped optimistic-overlay warnings, typed createFragmentRef keys accepted by readFragment and fetchMissingFields, and aborted-request deduplication. ([#211](https://github.com/Hebilicious/flamme/pull/211), [`c7df99a`](https://github.com/Hebilicious/flamme/commit/c7df99a4d2b4feff8086f3f5c9dcc0d991b60570))
- Add DEV-only causal request observability, requestLog(client) in testing subpaths, and Vue DevTools causality with 0-byte production builds. ([#230](https://github.com/Hebilicious/flamme/pull/230), [`bcaf4b3`](https://github.com/Hebilicious/flamme/commit/bcaf4b309a4e0e9d316d618a36e2ed5551f605ad))
- Add Vue DevTools inspector and operations timeline plugin to @flamme-graphql/vue (tree-shaken to 0 bytes in production builds) with Nuxt DevTools integration in @flamme-graphql/nuxt and cache/local layer inspection metadata. ([#111](https://github.com/Hebilicious/flamme/pull/111), [`c020e31`](https://github.com/Hebilicious/flamme/commit/c020e317a047ff1771b4d4d33e2dae28d4f1013f))
- Enforce 1:1 fragment-to-component ownership (FLM1075/FLM1076), default @flamme-graphql/vite to in-memory virtual mode, default include globs to .gql/.graphql, require usePageQuery(Doc), add transitive $fragments propagation in content-mapper, and adopt component subfolders across all apps. ([#130](https://github.com/Hebilicious/flamme/pull/130), [`3038640`](https://github.com/Hebilicious/flamme/commit/3038640d17f80b0f3f8d292257499b47f214ab48))
- Upgrade workspace to Vue 3.6.0-rc.20 (Vapor), Vue Router 5.7.6, and Nuxt 5.0.0-alpha.0 + Nitro 3. Migrate apps/pokedex, apps/storefront, and apps/docs to pure Vue Vapor without vaporInteropPlugin, and enable Nuxt 5 Vapor mode in apps/nuxt-pokedex. ([#131](https://github.com/Hebilicious/flamme/pull/131), [`908c396`](https://github.com/Hebilicious/flamme/commit/908c3966684ff087149142e276e31622e2297794))

### Improvements

- Freeze spec/spec.md as v1/alpha archive, thin package READMEs to canonical entry cards, and add CI readme-sync check. ([#338](https://github.com/Hebilicious/flamme/pull/338), [`6d51bd6`](https://github.com/Hebilicious/flamme/commit/6d51bd6f1fc5ca7a153f3d30ad69c930fa1c9940))
- Upgrade workspace toolchain to TypeScript 7.1.2 and @vue/content-mapper, drop removed baseUrl from emitted tsconfigs, and keep all packages compatible with strict TS 7.1 checks. ([#123](https://github.com/Hebilicious/flamme/pull/123), [`d5fa01b`](https://github.com/Hebilicious/flamme/commit/d5fa01bf2da2a94054d34d2385e6fe247aa2a507))

### Updated dependencies

- Updated dependency `@flamme-graphql/runtime@0.1.0`
