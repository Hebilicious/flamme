---
title: "API reference"
group: "Operating"
order: 5
slug: "api-reference"
---

# API reference

Complete public 0.1.0 API reference for every `@flamme-graphql/*` package and subpath entry,
generated directly from the TypeScript source declarations so every signature stays in sync with
the shipped packages.

::: api-index

## Reading this reference

- `type` and `interface` entries are type-only. Under `verbatimModuleSyntax`, import them with
  `import type { ... }`.
- Each declaration is documented in full under the package that declares it. Re-exporting
  packages link to the declaring package rather than duplicating the signature.
- When two packages declare distinct types with the same name (such as
  `@flamme-graphql/runtime` `ClientConfig` and `@flamme-graphql/core` `ClientConfig`), each
  package page documents its own declaration in full.
- Only the package roots and subpath entries listed here are part of the public 0.1.0 API.
  Direct imports into internal files or `dist/` paths are unsupported.
- Fetch `/api-reference/<package>.md` directly for plain Markdown (for example
  `/api-reference/runtime.md`).

Export counts: `@flamme-graphql/core` 212, `@flamme-graphql/content-mapper` 37, `@flamme-graphql/runtime` 262, `@flamme-graphql/vue` 190, `@flamme-graphql/vite` 18, `@flamme-graphql/cli` 6, `@flamme-graphql/router` 88, `@flamme-graphql/effect` 63, `@flamme-graphql/pothos` 19, `@flamme-graphql/local` 73, `@flamme-graphql/nuxt` 13. Total 981.

## Related pages

- [Getting started](/getting-started) for installation and first query setup.
- [Routing and route loaders](/routing) for `@flamme-graphql/router/auto` file conventions.
- [Errors](/errors) for compiler diagnostic codes and runtime error classes.
- [Limitations](/limitations) for current constraints and unsupported patterns.
