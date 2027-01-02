---
name: flamme
description: 'Use when building or modifying a Vue or Nuxt app with Flamme (@flamme-graphql/*): setup, .gql queries, <fragment lang="graphql"> SFC blocks, cache/directives/pagination, routing, SSR/Nuxt, local-first/Effect, testing, or flamme CLI/MCP diagnostics.'
---

# Flamme

Flamme connects Vue, GraphQL, and TypeScript directly through native content mappers and Vite virtual modules. You get strict end-to-end types with no codegen watcher before `vite dev`, no required generated barrels, and no browser GraphQL parser.

## Workflow

1. Verify GraphQL documents, types, and unread fragment fields with `flamme check` and `flamme typecheck` ([headless verification loop](https://flamme.hebilicious.workers.dev/agents-and-ci.md#headless-verification-loop)).
2. Inspect compiled wire queries, cache keys, and fragment spreads with `flamme explain <name>` and `flamme refs <fragment>`.
3. When `flamme mcp` is connected, read full offline topic docs via `resources/read` (`skill://flamme/references/<topic>.md`).

## Quick reference

- **Client setup:** Create the client with `createFlamme({ fetch, keys: cacheKeys, defaultKeys })` from `@flamme-graphql/vue` and `virtual:flamme/runtime`, and install `flamme.plugin` via `app.use(flamme.plugin)`.
- **Queries and mutations:** Import `.gql` files directly as default exports and pass them to `useQuery(Doc, variables?)` or `useMutation(Doc)` from `@flamme-graphql/vue`. For optimistic updates with automatic rollback on error, pass `optimistic` to `mutate({ variables, optimistic })`.
- **Colocated fragments and fragment arguments:** Define component fragments in a `<fragment lang="graphql">` SFC block or a sibling `ComponentName.gql` file (1:1 ownership per component). Parameterized fragments use native GraphQL fragment arguments (`fragment Foo($limit: Int = 2) on Book { ... }`, spread with `...Foo(limit: 3)`). Accept masked references with `defineProps({ prop: fragmentProp(Fragment) })` and unmask with `useFragment(() => props.prop, Fragment)`.
- **Declarative list updates:** Annotate list fields with `@list(name: "MyList")` and spread `...MyList_insert`, `_remove`, `_upsert`, or `_toggle` (with optional `@prepend` / `@append`) inside a mutation's returned record selection so the cache updates without refetching.
- **Pagination:** Annotate Relay connection or offset fields with `@paginate` (or `@paginate(name: "...")`) in the query so `useQuery` exposes `loadNextPage()` and `loadingNextPage` (plus `loadPreviousPage()`, `hasNextPage`, `hasPreviousPage`, `loadingPreviousPage`, and `pageInfo` for cursor connections). Inspect compiled wire queries with `flamme explain <name>` when schemas restrict connection arguments.
- **SSR and hydration:** Create a fresh `createFlamme()` per request and call `flamme.dispose()` in `finally`. Prefetch with `await flamme.client.query(Doc)` (or `useAwaitedQuery`) before `renderToString(app)`, serialize with `flamme.client.serialize()`, and hydrate in the browser via `createFlamme({ ..., hydrate: snapshot })` so initial mount issues 0 requests.
- **Testing:** Use `createMockClient` and `mockFragment` from `@flamme-graphql/runtime/testing`, or import them alongside `mountWithFlamme` from `@flamme-graphql/vue/testing`.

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
| `flamme inspect`             | `project_inspect`   | Inspect enabled and pruned compiler-detected runtime capabilities with first-cause file and directive attribution.                                      |
| `flamme lsp`                 | CLI only            | Run the Flamme GraphQL Language Server over stdio.                                                                                                      |
| `flamme mcp`                 | CLI only            | Serve Flamme capabilities to an agent over MCP through standard input and output.                                                                       |
| `flamme refs <fragment>`     | `fragment_refs`     | Find the definition and every spread site of a GraphQL fragment.                                                                                        |
| `flamme typecheck`           | `project_typecheck` | Run TypeScript 7.1 --noEmit diagnostics and default-on FLM1079 unread-fragment-field warnings in one shared session.                                    |
| `flamme usage [<type>]`      | `schema_usage`      | Index authored GraphQL usage of schema types, fields, enums, inputs, and unions, plus optional same-client Query root overlaps.                         |

## Topic references

Read each topic offline via `flamme mcp` (`skill://flamme/references/<topic>.md`) or online as Markdown:

### Start here

- [Getting started](https://flamme.hebilicious.workers.dev/getting-started.md): Set up Flamme with Vue, Vite, and TypeScript content mappers and run your first compiled query in a few minutes, with no codegen step before `vite dev`.
- [Compatibility](https://flamme.hebilicious.workers.dev/compatibility.md): Supported versions of Vue, TypeScript, Vite, Vue Router, Nuxt, GraphQL, Effect, and Node, plus which packages and typecheck commands to pair.
- [Architecture](https://flamme.hebilicious.workers.dev/architecture.md): Flamme splits GraphQL work cleanly across build time and runtime: a native Rust compiler validates and compiles your documents into typed artifacts and selection trees, while a compact zero-parser TypeScript runtime (see Client benchmarks for measured bundle sizes) manages a normalized cache, reactive Vue subscriptions, and route loaders.

### Core concepts

- [Core concepts](https://flamme.hebilicious.workers.dev/concepts.md): Flamme builds on nine ideas. Once you know how they connect, every composable and compiler rule makes immediate sense.
- [Fragments](https://flamme.hebilicious.workers.dev/fragments.md): A fragment declares the exact GraphQL fields one Vue component or TypeScript composable reads, either inside a `<fragment lang="graphql">` block in the `.vue` file or in a colocated `.gql` file owned by that component or composable. Parents spread the fragment by name in their own `.gql` file and pass down an opaque `$key` reference without gaining access to the child's fields.
- [Types](https://flamme.hebilicious.workers.dev/types.md): Flamme types GraphQL documents directly inside TypeScript through `@flamme-graphql/content-mapper` and `@flamme-graphql/content-mapper/vue-plugin`. Every `.gql` file and `<fragment lang="graphql">` SFC block exports its typed artifact handle alongside `$result`, `$input`, `$unmasked`, `$optimistic`, `$data`, `$key`, and `@defer`/`@stream` guards with zero codegen step before development.
- [Cache](https://flamme.hebilicious.workers.dev/cache.md): Every query, fragment, mutation, and subscription in Flamme shares one normalized cache. Responses split into keyed records, and each component subscribes only to the exact `(record, field)` pairs it read. When a mutation updates a record, every list, card, and detail page showing it updates automatically with zero refetches.
- [Local-first](https://flamme.hebilicious.workers.dev/local-first.md): Local-first mode renders from on-device storage on reload, applies mutations immediately while offline, and replays them in order when connectivity returns. Enable it with one option on `createFlamme`: your queries, fragments, mutations, and routes stay identical.
- [Directives](https://flamme.hebilicious.workers.dev/directives.md): Flamme uses GraphQL directives to control masking, nullability, caching, loading skeletons, incremental delivery, pagination, and declarative list updates. Hover any `@directive` badge below to inspect its exact GraphQL signature.

### Guides

- [Routing and route loaders](https://flamme.hebilicious.workers.dev/routing.md): With Flamme's file-based routing, `src/pages/**` defines your route table and every route loads its GraphQL query before the page renders. Place `+page.gql` next to `+page.vue`, import it directly, and pass it to `usePageQuery(PageDoc)`.
- [Router integration (explicit API)](https://flamme.hebilicious.workers.dev/router.md): Build custom Vue Router tables, mix hand-written routes with generated routes, and trigger route, query, or fragment prefetching manually.
- [Server rendering](https://flamme.hebilicious.workers.dev/ssr.md): Render Flamme routes on the server with an isolated per-request client, serialize the normalized cache into HTML, and hydrate on the client with zero duplicate requests.
- [Effect](https://flamme.hebilicious.workers.dev/effect.md): Integrate Flamme with Effect v4 via Context.Service layers, typed Data.TaggedError operations, and reactive @effect/atom-vue atoms.
- [Nuxt](https://flamme.hebilicious.workers.dev/nuxt.md): `@flamme-graphql/nuxt` integrates Flamme with Nuxt 5, Nitro 3, and Vue Vapor. It compiles your `.gql` files and `<fragment lang="graphql">` blocks, registers `@flamme-graphql/content-mapper` and `@flamme-graphql/content-mapper/vue-plugin` (alongside `@vue/content-mapper` when installed) in Nuxt's generated `tsconfig.json`, isolates clients per SSR request, hydrates via Nuxt's payload, auto-imports composables, and wires `vue-router` data loaders onto Nuxt pages.
- [Multiple clients](https://flamme.hebilicious.workers.dev/clients.md): When an app talks to more than one independent GraphQL schema (such as a storefront API and a headless CMS), configure a `clients` map in `flamme.config.ts`. Each client owns its own schema, normalized cache, transport, and virtual runtime keys.
- [Pothos](https://flamme.hebilicious.workers.dev/pothos.md): Pair Pothos GraphQL with Flamme using @flamme-graphql/pothos, deterministic schema.graphql sync, @pothos/plugin-relay, @pothos/plugin-errors, persisted operations, and Nuxt 5.
- [Authentication](https://flamme.hebilicious.workers.dev/auth.md): Flamme keeps authentication at the transport boundary so queries, fragments, mutations, and cache subscriptions stay free of credential plumbing. Both `createFetchTransport` and `createWebSocketTransport` accept per-request or per-connection credential callbacks, and `createFlamme` coordinates auth holds and account switches automatically in local-first mode.
- [DevTools](https://flamme.hebilicious.workers.dev/devtools.md): `@flamme-graphql/vue` registers a Flamme GraphQL inspector and Flamme Operations timeline in Vue DevTools during development, with 0 bytes included in production builds.
- [GraphQL over REST](https://flamme.hebilicious.workers.dev/graphql-over-rest.md): Execute compiled Flamme operations locally in your application against a schema.graphql and REST resolvers behind a custom TransportFn, without adding GraphQL execution to Flamme's runtime.
- [Testing](https://flamme.hebilicious.workers.dev/testing.md): Test Flamme queries, fragments, mutations, subscriptions, and Vue components without a GraphQL server using `@flamme-graphql/runtime/testing` and `@flamme-graphql/vue/testing`. Both subpath exports declare `sideEffects: false` and stay completely outside production application bundles (0 bytes).

### Operating

- [Errors](https://flamme.hebilicious.workers.dev/errors.md): Every `FLM` code is unique across compiler, config, route, and runtime subsystems. Select any code below for message templates and fixes, hover any `FLMxxxx` badge across the docs for a quick card, or fetch `/errors/<CODE>.md` as plain Markdown.
- [For agents and CI](https://flamme.hebilicious.workers.dev/agents-and-ci.md): Every compiler check that Vite runs in development has a non-interactive CLI equivalent built on AcidCat: JSON-first output by default, stable exit codes, and an MCP stdio server (`flamme mcp`) exposing the same capabilities to coding agents without scraping terminal output.
- [Plugins](https://flamme.hebilicious.workers.dev/plugins.md): Extend Flamme through CompilerPlugin, ClientPlugin, and FlammeVitePlugin hooks with ordered execution and virtual file emission.
- [Persisted queries](https://flamme.hebilicious.workers.dev/persisted-queries.md): Persisted queries replace full GraphQL query strings on the wire with a 64-character SHA-256 hash (`artifact.hash`), shrinking request payloads and letting your server enforce a strict operation allowlist.
- [Limitations](https://flamme.hebilicious.workers.dev/limitations.md): Known boundaries in Flamme today and what closing each one would require. For a stack comparison, see Comparison with other clients.
- [Editor setup and LSP](https://flamme.hebilicious.workers.dev/editor-setup.md): Configure TypeScript 7.1 content mappers and the Rust-backed flamme lsp GraphQL language server in VS Code, Neovim, and other editors.
- [Offline and the service worker](https://flamme.hebilicious.workers.dev/offline.md): Combine a versioned precaching service worker with @flamme-graphql/local storage so pages reload offline, hydrate cleanly, and update across deployments.

## API and error references

- Per-package API reference Markdown (11 packages: `core`, `runtime`, `vue`, `vite`, `cli`, `router`, `effect`, `pothos`, `local`, `nuxt`, `content-mapper`): `https://flamme.hebilicious.workers.dev/api-reference/<package>.md`
- Per-code diagnostic Markdown (139 codes): `https://flamme.hebilicious.workers.dev/errors/<CODE>.md` (index: [Errors](https://flamme.hebilicious.workers.dev/errors.md))
