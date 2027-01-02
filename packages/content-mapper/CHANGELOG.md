# @flamme-graphql/content-mapper

## 0.1.0 (2027-01-02)

### Features

- Migrate @flamme-graphql/cli to AcidCat with JSON-first output by default and an MCP stdio server (`flamme mcp`), remove `--watch` / watch mode, drop internal CLI package exports, and bump minimum Node.js support to >=24.0.0. ([#154](https://github.com/Hebilicious/flamme/pull/154), [`ddccdd4`](https://github.com/Hebilicious/flamme/commit/ddccdd4d0b112200ced1fd74d22d63cc6f641f5d))
- Add @flamme-graphql/content-mapper for TypeScript 7.1 native .gql/.graphql mapping backed by Rust, fragmentProp() Vue runtime prop helper, and document-checked usePageQuery(Doc). ([#124](https://github.com/Hebilicious/flamme/pull/124), [`295818a`](https://github.com/Hebilicious/flamme/commit/295818a0f3390d0ca7f266ddc45bf86159997ac6))
- Add virtual: true in-memory .gql/.graphql serving and content-hashed HMR in @flamme-graphql/vite, Node ESM loader (@flamme-graphql/content-mapper/register), and flamme generate --declarations. ([#125](https://github.com/Hebilicious/flamme/pull/125), [`e0e9784`](https://github.com/Hebilicious/flamme/commit/e0e97848bded6271b8e0c17c62aa07e5e4e5ad7e))
- Enforce 1:1 fragment-to-component ownership (FLM1075/FLM1076), default @flamme-graphql/vite to in-memory virtual mode, default include globs to .gql/.graphql, require usePageQuery(Doc), add transitive $fragments propagation in content-mapper, and adopt component subfolders across all apps. ([#130](https://github.com/Hebilicious/flamme/pull/130), [`3038640`](https://github.com/Hebilicious/flamme/commit/3038640d17f80b0f3f8d292257499b47f214ab48))
- Add first-class <fragment lang="graphql"> and <fragment lang="gql"> Vue SFC block support across the Rust compiler, flamme-lsp, @flamme-graphql/content-mapper/vue-plugin (@vue/content-mapper), and @flamme-graphql/vite while preserving standalone .gql fragment files. ([#137](https://github.com/Hebilicious/flamme/pull/137), [`4de8ded`](https://github.com/Hebilicious/flamme/commit/4de8ded6204987fb403b88e0defd3900f1e903f6))

### Improvements

- Freeze spec/spec.md as v1/alpha archive, thin package READMEs to canonical entry cards, and add CI readme-sync check. ([#338](https://github.com/Hebilicious/flamme/pull/338), [`6d51bd6`](https://github.com/Hebilicious/flamme/commit/6d51bd6f1fc5ca7a153f3d30ad69c930fa1c9940))
- Migrate all apps to colocated .gql files with @flamme-graphql/content-mapper and fragmentProp(), flatten FlammeFragmentRegistry keys for multi-fragment merging, fix leaf-list @loading types, and update docs and API reference. ([#126](https://github.com/Hebilicious/flamme/pull/126), [`82a1807`](https://github.com/Hebilicious/flamme/commit/82a180724a6e24200e6fccfdd77c732e56de566b))
- Optimize scalar cache reads, in-place optimistic rollback history compaction, and fast-path JSON/default content-mapper startup; add declaration emitter coverage and TS 7.1 benchmark results. ([#127](https://github.com/Hebilicious/flamme/pull/127), [`f9ee25e`](https://github.com/Hebilicious/flamme/commit/f9ee25ebbda81fde3022a37b51196820e61ff550))

### Fixes

- Type <fragment> blocks that pass fragment arguments or alias a spread with @as(name:): the Vue plugin dropped every type of such a block. ([#171](https://github.com/Hebilicious/flamme/pull/171), [`efa1a44`](https://github.com/Hebilicious/flamme/commit/efa1a44427cf0188af3cde1e2b223886b18d4c0f))

### Updated dependencies

- Updated dependency `@flamme-graphql/core@0.1.0`
