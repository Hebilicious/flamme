---
name: flamme
description: 'Use when building or modifying a Vue or Nuxt app with Flamme (@flamme-graphql/*): setup, .gql queries, <fragment lang="graphql"> SFC blocks, cache/directives/pagination, routing, SSR/Nuxt, local-first/Effect, testing, or flamme CLI/MCP diagnostics.'
---

# Flamme

Flamme connects Vue, GraphQL, and TypeScript directly through native content mappers and Vite virtual modules. You get strict end-to-end types with no codegen watcher before `vite dev`, no required generated barrels, and no browser GraphQL parser.

## Workflow

1. Read the matching topic reference under `references/` before changing `flamme.config.ts`, `tsconfig.json`, `.gql` files, `<fragment lang="graphql">` blocks, or runtime calls.
2. Run `flamme check` (MCP: `project_check`) after editing GraphQL documents or config to verify syntax, schema rules, and 1:1 fragment ownership (`FLM1075`, `FLM1076`).
3. Run `flamme typecheck` (MCP: `project_typecheck`) to validate TypeScript 7.1 types and `FLM1079` unread fragment fields in one pass.
4. Use `flamme fix --dry-run` / `flamme fix` for safe automated fixes, and `explain`, `fixture`, `refs`, `usage`, `impact`, or `diff` before refactors or schema changes.

## CLI and MCP commands

| CLI                          | MCP tool            | Purpose                                                                                                                                                 |
| ---------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flamme check`               | `project_check`     | Validate GraphQL documents and schema without writing generated files.                                                                                  |
| `flamme diff`                | `operations_diff`   | Compare current compiled operations against a git merge-base (in-memory compile or base persisted.json) and report static list-cardinality regressions. |
| `flamme explain <name>`      | `document_explain`  | Inspect a compiled GraphQL operation or fragment, including its hash, keys, types, and wire document.                                                   |
| `flamme fix`                 | `project_fix`       | Apply proven-safe, AST-span-backed diagnostic quick fixes atomically across project source files.                                                       |
| `flamme fixture <name>`      | `document_fixture`  | Generate a deterministic JSON test fixture from the compiled IR of an operation or fragment for @flamme-graphql/runtime/testing.                        |
| `flamme generate`            | `project_generate`  | Compile GraphQL documents and write generated artifacts or declarations.                                                                                |
| `flamme impact <nextSchema>` | `schema_impact`     | Compare the current workspace schema against a proposed next schema and optional deployed persisted.json manifests.                                     |
| `flamme init`                | `project_init`      | Create flamme.config.ts, extend tsconfig.json, and ignore .flamme/ in .gitignore.                                                                       |
| `flamme lsp`                 | CLI only            | Run the Flamme GraphQL Language Server over stdio.                                                                                                      |
| `flamme mcp`                 | CLI only            | Serve Flamme capabilities to an agent over MCP through standard input and output.                                                                       |
| `flamme refs <fragment>`     | `fragment_refs`     | Find the definition and every spread site of a GraphQL fragment.                                                                                        |
| `flamme typecheck`           | `project_typecheck` | Run TypeScript 7.1 --noEmit diagnostics and default-on FLM1079 unread-fragment-field warnings in one shared session.                                    |
| `flamme usage [<type>]`      | `schema_usage`      | Index authored GraphQL usage of schema types, fields, enums, inputs, and unions, plus optional same-client Query root overlaps.                         |

## Topic references

Each topic below is generated from Flamme documentation. Over `flamme mcp`, read `skill://flamme/SKILL.md` or `skill://flamme/references/<topic>.md` via `resources/list` and `resources/read`.

### Start here

- [Getting started](references/getting-started.md): Set up Flamme with Vue, Vite, and TypeScript content mappers and run your first compiled query in a few minutes, with no codegen step before `vite dev`.
- [Architecture](references/architecture.md): Flamme splits GraphQL work cleanly across build time and runtime: a native Rust compiler validates and compiles your documents into typed artifacts and selection trees, while a compact zero-parser TypeScript runtime (see Client benchmarks for measured bundle sizes) manages a normalized cache, reactive Vue subscriptions, and route loaders.

### Core concepts

- [Core concepts](references/concepts.md): Flamme builds on nine ideas. Once you know how they connect, every composable and compiler rule makes immediate sense.
- [Fragments](references/fragments.md): A fragment declares the exact GraphQL fields one Vue component renders, either inside a `<fragment lang="graphql">` block in the `.vue` file or in a colocated `.gql` file owned by that component. Parents spread the fragment by name in their own `.gql` file and pass down an opaque `$key` reference without gaining access to the child's fields.
- [Types](references/types.md): Flamme types GraphQL documents directly inside TypeScript through `@flamme-graphql/content-mapper` and `@flamme-graphql/content-mapper/vue-plugin`. Every `.gql` file and `<fragment lang="graphql">` SFC block exports its typed artifact handle alongside `$result`, `$input`, `$unmasked`, `$optimistic`, `$data`, `$key`, and `@defer`/`@stream` guards with zero codegen step before development.
- [Cache](references/cache.md): Every query, fragment, mutation, and subscription in Flamme shares one normalized cache. Responses split into keyed records, and each component subscribes only to the exact `(record, field)` pairs it read. When a mutation updates a record, every list, card, and detail page showing it updates automatically with zero refetches.
- [Local-first](references/local-first.md): Local-first mode renders from on-device storage on reload, applies mutations immediately while offline, and replays them in order when connectivity returns. Enable it with one option on `createFlamme`: your queries, fragments, mutations, and routes stay identical.
- [Directives](references/directives.md): Flamme uses GraphQL directives to control masking, nullability, caching, loading skeletons, incremental delivery, pagination, and declarative list updates. Hover any `@directive` badge below to inspect its exact GraphQL signature.

### Guides

- [Routing and route loaders](references/routing.md): With Flamme's file-based routing, `src/pages/**` defines your route table and every route loads its GraphQL query before the page renders. Place `+page.gql` next to `+page.vue`, import it directly, and pass it to `usePageQuery(PageDoc)`.
- [Router integration (explicit API)](references/router.md): Build custom Vue Router tables, mix hand-written routes with generated routes, and trigger route, query, or fragment prefetching manually.
- [Server rendering](references/ssr.md): Render Flamme routes on the server with an isolated per-request client, serialize the normalized cache into HTML, and hydrate on the client with zero duplicate requests.
- [Effect](references/effect.md): Integrate Flamme with Effect v4 via Context.Service layers, typed Data.TaggedError operations, and reactive @effect/atom-vue atoms.
- [Nuxt](references/nuxt.md): `@flamme-graphql/nuxt` integrates Flamme with Nuxt 5, Nitro 3, and Vue Vapor. It compiles your `.gql` files and `<fragment lang="graphql">` blocks, registers `@flamme-graphql/content-mapper` in Nuxt's generated `tsconfig.json`, isolates clients per SSR request, hydrates via Nuxt's payload, auto-imports composables, and wires `vue-router` data loaders onto Nuxt pages.
- [Multiple clients](references/clients.md): When an app talks to more than one independent GraphQL schema (such as a storefront API and a headless CMS), configure a `clients` map in `flamme.config.ts`. Each client owns its own schema, normalized cache, transport, and virtual runtime keys.
- [Authentication](references/auth.md): Flamme keeps authentication at the transport boundary so queries, fragments, mutations, and cache subscriptions stay free of credential plumbing. Both `createFetchTransport` and `createWebSocketTransport` accept per-request or per-connection credential callbacks, and `createFlamme` coordinates auth holds and account switches automatically in local-first mode.
- [DevTools](references/devtools.md): `@flamme-graphql/vue` registers a Flamme GraphQL inspector and Flamme Operations timeline in Vue DevTools during development, with 0 bytes included in production builds.
- [GraphQL over REST](references/graphql-over-rest.md): Execute compiled Flamme operations locally in your application against a schema.graphql and REST resolvers behind a custom TransportFn, without adding GraphQL execution to Flamme's runtime.
- [Testing](references/testing.md): Test Flamme queries, fragments, mutations, subscriptions, and Vue components without a GraphQL server using `@flamme-graphql/runtime/testing` and `@flamme-graphql/vue/testing`. Both subpath exports declare `sideEffects: false` and stay completely outside production application bundles (0 bytes).

### Operating

- [Errors](references/errors.md): Every `FLM` code is unique across compiler, config, route, and runtime subsystems. Select any code below for message templates and fixes, hover any `FLMxxxx` badge across the docs for a quick card, or fetch `/errors/<CODE>.md` as plain Markdown.
- [For agents and CI](references/agents-and-ci.md): Every compiler check that Vite runs in development has a non-interactive CLI equivalent built on AcidCat: JSON-first output by default, stable exit codes, and an MCP stdio server (`flamme mcp`) exposing the same capabilities to coding agents without scraping terminal output.
- [Plugins](references/plugins.md): Extend Flamme through CompilerPlugin, ClientPlugin, and FlammeVitePlugin hooks with ordered execution and virtual file emission.
- [Persisted queries](references/persisted-queries.md): Persisted queries replace full GraphQL query strings on the wire with a 64-character SHA-256 hash (`artifact.hash`), shrinking request payloads and letting your server enforce a strict operation allowlist.
- [Limitations](references/limitations.md): Known boundaries in Flamme today and what closing each one would require. For a stack comparison, see Comparison with other clients.
- [Editor setup and LSP](references/editor-setup.md): Configure TypeScript 7.1 content mappers and the Rust-backed flamme lsp GraphQL language server in VS Code, Neovim, and other editors.
- [Offline and the service worker](references/offline.md): Combine a versioned precaching service worker with @flamme-graphql/local storage so pages reload offline, hydrate cleanly, and update across deployments.

## Online API and error references

- Per-package API reference Markdown (10 packages: `core`, `runtime`, `vue`, `vite`, `cli`, `router`, `effect`, `local`, `nuxt`, `content-mapper`): `https://flamme.hebilicious.workers.dev/api-reference/<package>.md`
- Per-code diagnostic Markdown (138 codes): `https://flamme.hebilicious.workers.dev/errors/<CODE>.md` (index in [Errors](references/errors.md))
