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

| Limitation                                                | Current behavior                                                                                                                                                                                                                                                                         | What it would take                                                                                       |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Paginated fragments require `Node`                        | `@paginate` inside a fragment generates a companion query rooted at `node(id: $id)`. The fragment's type must have an `id` key field, implement `Node`, and have a `node` field on `Query`. Otherwise the compiler reports `FLM1047`. Query-level `@paginate` has no `Node` requirement. | A per-type `resolveQuery` config option (similar to Houdini's `resolve_query`) for types outside `Node`. |
| `__id` from `@includeListID` is untyped                   | `@includeListID` stamps an opaque `__id` property onto list values at runtime (for passing to `@listID(value: $id)`), but the generated TypeScript type does not declare `__id`. Reading `list.__id` produces a TypeScript error even though the value exists at runtime.                | Emitting `__id: string` on generated list types whenever `@includeListID` is present.                    |
| Conflicting fragment bindings inside embedded types       | Aliased spreads (`@as`) alias argument-dependent fields on keyed records, but inline embedded objects without key fields keep their original field names. Two spreads passing different arguments to an embedded object's child field conflict on the wire (`FLM1007`).                  | Argument-aware response keys for nested inline objects inside parent records.                            |
| Variables nested inside list or object fragment arguments | Writing `...F(filter: { term: $term })` fails with `FLM1054` because the parent write and child read would serialize the cache key differently. Pass either a literal list/object or a single variable directly.                                                                         | Canonical partial evaluation for cache keys on both write and read paths.                                |
| Fragment arguments are always lowered at compile time     | Parameterized fragments are compiled into per-binding clones so standard GraphQL servers work without needing draft RFC support (graphql-spec PR #1224). There is no opt-in mode to emit raw fragment variables over the wire.                                                           | A native-syntax output mode for servers implementing the fragment-arguments RFC.                         |

## Rendering and runtime

| Limitation                                | Current behavior                                                                                                                                                                                                                                                     | What it would take                                                                          |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| No SSR streaming for `@defer` / `@stream` | Incremental delivery works on the client, merging patches into the cache as they arrive. During SSR, loaders wait for the full response so initial HTML contains complete data and hydrates cleanly. Nested `@defer` blocks resolve eagerly with their parent patch. | A server renderer protocol for streaming partial HTML chunks and incremental cache patches. |
| Single in-memory cache backend            | `Cache` always uses `InMemoryStorage`. Durable offline storage is handled at the snapshot layer by `@flamme-graphql/local` rather than by swapping the cache engine.                                                                                                 | Exposing a custom storage adapter option on `Cache`.                                        |
| No Vue DevTools plugin                    | Cache records, fragment subscriptions, and in-flight operations are inspected through code rather than a dedicated Vue DevTools tab.                                                                                                                                 | A DevTools plugin wired to the client's subscription registry.                              |

## Editor tooling

| Limitation                             | Current behavior                                                                                                                                                                                                                   | What it would take                                                                                                        |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| No dedicated GraphQL LSP               | Type checking runs through `vue-tsc` against generated artifacts, and GraphQL validation runs through `flamme check` and the Vite plugin. There are no live inline GraphQL autocomplete or hover tooltips inside template strings. | A language server backed by the same Rust compiler so editor diagnostics never diverge from `flamme check` and `vue-tsc`. |
| `GraphQL<...>` type helper is rejected | Using `GraphQL<...>` with type arguments in a script block raises `FLM1022`. Put documents in `.gql`/`.graphql` files, `graphql()` tags, or `+page.ts` `Page` exports.                                                             | Not planned.                                                                                                              |

## Routing and pages

| Limitation                              | Current behavior                                                                                                                                                                                                                                                                                                                                     | What it would take                                                                        |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `usePageQuery()` skips layout records   | `usePageQuery()` only reads page records (`meta.flamme !== 'layout'`) so nested components never suffer ambiguity between a layout query and a page query. Layouts read their own query with `useQuery(LayoutDoc)`, which still participates in route composition.                                                                                   | Not planned; the separation is deliberate.                                                |
| Pathless root layout without a `/` page | `/` resolves to a root `+page.vue`, a defaulted dynamic page (such as `[[id]]/+page.vue` with `$id: Int! = 1`), or a top-level sibling layout with its own index. If a root layout has only a required dynamic page, vue-router cannot match `/` to the layout directly: the page is promoted to a top-level record and the planner warns `FLM3001`. | Add a root `+page.vue` or defaulted dynamic page, or render the layout via `meta.layout`. |

## Related pages

- [Comparison with other clients](/parity) for how these tradeoffs compare across GraphQL clients.
- [Errors](/errors) for diagnostics mentioned here (`FLM1022`, `FLM1047`, `FLM2005`, `FLM3001`).
- [Routing](/routing) for route file conventions.
- [Persisted queries](/persisted-queries) for the server-side allowlist contract.
