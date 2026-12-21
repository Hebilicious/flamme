---
title: "Limitations"
group: "Operating"
order: 6
slug: "limitations"
---

# Limitations

This page documents known gaps in Flamme, what happens if you hit one today, and what closing it would require. Entries are removed as soon as a release resolves them.

For a side-by-side comparison with Houdini, Relay, urql, GraphQL Code Generator, and gql.tada, see [Comparison with other clients](/parity).

## Compiler

| Limitation                     | Current behavior                                                                                                                                                                                                                                                                          | What it would take                                                 |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Document-mutating plugin hooks | `afterExtract`, `transformDocument`, and `validate` cannot run because document compilation happens inside Rust. Configuring any of these hooks fails the build with `FLM2005` instead of silently ignoring the hook. Observation hooks and `beforeEmit` file contributors work normally. | Exposing a round-trip IR boundary between Rust and JS mid-compile. |

## Fragments and pagination

| Limitation                                                | Current behavior                                                                                                                                                                                                                                                                              | What it would take                                                               |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Paginated and refetchable fragments need a single key     | `@paginate` and `@refetchable` fragments resolve their owner through `Query.node(id: $id)` for `Node` types or a configured `types.<Type>.resolveQuery` root field for non-`Node` schemas (`FLM1047` otherwise). Composite multi-field keys are not yet mapped to multi-argument root fields. | Multi-argument `resolveQuery` key mapping for types with composite cache keys.   |
| Conflicting fragment bindings inside embedded types       | Aliased spreads (`@as`) alias argument-dependent fields on keyed records, but inline embedded objects without key fields keep their original field names. Two spreads passing different arguments to an embedded object's child field conflict on the wire (`FLM1007`).                       | Argument-aware response keys for nested inline objects inside parent records.    |
| Variables nested inside list or object fragment arguments | Writing `...F(filter: { term: $term })` fails with `FLM1054` because the parent write and child read would serialize the cache key differently. Pass either a literal list/object or a single variable directly.                                                                              | Canonical partial evaluation for cache keys on both write and read paths.        |
| Fragment arguments are always lowered at compile time     | Parameterized fragments are compiled into per-binding clones so standard GraphQL servers work without needing draft RFC support (graphql-spec PR #1224). There is no opt-in mode to emit raw fragment variables over the wire.                                                                | A native-syntax output mode for servers implementing the fragment-arguments RFC. |

## Rendering and runtime

| Limitation                                | Current behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | What it would take                                                                          |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| No SSR streaming for `@defer` / `@stream` | Incremental delivery works on the client, merging patches into the cache as they arrive. For servers that do not implement incremental delivery, set `defer: 'client'` in `flamme.config.ts` so `@defer` fragments are stripped from the wire operation and fetched automatically through their refetch companions. During SSR, route loaders settle on the first payload and render `@loading` / `<Deferred>` placeholders rather than streaming patches; await the document with `useAwaitedQuery` or `client.query()` when deferred data must appear in the initial server HTML. Nested `@defer` blocks resolve eagerly with their parent patch. | A server renderer protocol for streaming partial HTML chunks and incremental cache patches. |
| Single in-memory cache backend            | `Cache` always uses `InMemoryStorage`. Durable offline storage is handled at the snapshot layer by `@flamme-graphql/local` rather than by swapping the cache engine.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Exposing a custom storage adapter option on `Cache`.                                        |

## Editor tooling

| Limitation                             | Current behavior                                                                                                                                                                              | What it would take |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| `GraphQL<...>` type helper is rejected | Using `GraphQL<...>` with type arguments in a script block raises `FLM1022`. Put documents in colocated `.gql`/`.graphql` files (or `+page.ts` `Page` exports for programmatic page queries). | Not planned.       |

## Routing and pages

| Limitation                                | Current behavior                                                                                                                                                                                                                                                                                                                                                       | What it would take                                                                        |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `usePageQuery(Doc)` skips layout records  | `usePageQuery(Doc)` only reads page records (`meta.flamme !== 'layout'`) and verifies the active loader matches `Doc` (`FLM4010`) so nested components never suffer ambiguity between a layout query and a page query. Layouts read their own query with `useQuery(LayoutDoc)`, which still participates in route composition.                                         | Not planned; the separation is deliberate.                                                |
| Pathless root layout without a `/` page   | `/` resolves to a root `+page.vue`, a defaulted dynamic page (such as `[[id]]/+page.vue` with `$id: Int! = 1`), or a top-level sibling layout with its own index. If a root layout has only a required dynamic page, vue-router cannot match `/` to the layout directly: the page is promoted to a top-level record and the planner warns `FLM3019`.                   | Add a root `+page.vue` or defaulted dynamic page, or render the layout via `meta.layout`. |
| `vue-router@^5.4.0` DataLoader dependency | `@flamme-graphql/router` builds directly on Vue Router 5's `DataLoaderPlugin` and `vue-router/experimental` loader primitives so route data loading composes natively with Vue Router navigation guards and third-party loaders. Older `vue-router@4` apps can still use `@flamme-graphql/vue` with `useQuery` and `useAwaitedQuery` without `@flamme-graphql/router`. | Intentional design choice; Vue Router 4 support for route loaders is not planned.         |

## Related pages

- [Comparison with other clients](/parity) for how these tradeoffs compare across GraphQL clients.
- [Editor setup and LSP](/editor-setup) for configuring `flamme lsp` in VS Code, Neovim, Helix, and Zed.
- [Errors](/errors) for diagnostics mentioned here (`FLM1022`, `FLM1047`, `FLM2005`, `FLM3019`).
- [Routing](/routing) for route file conventions.
- [Persisted queries](/persisted-queries) for the server-side allowlist contract.
