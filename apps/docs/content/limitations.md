---
title: "Limitations"
group: "Operating"
order: 6
slug: "limitations"
---

# Limitations

Known boundaries in Flamme today and what closing each one would require. For a stack comparison, see [Comparison with other clients](/parity).

## Compiler and fragments

| Limitation                                   | Current behavior                                                         | What would close it                             |
| -------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------- |
| Document-mutating plugin hooks               | `afterExtract`, `transformDocument`, `validate` fail with `FLM2005`      | Mid-compile Rust <-> JS IR bridge               |
| Composite keys on `@paginate`/`@refetchable` | Requires single-key `Node` or `types.<Type>.resolveQuery` (`FLM1047`)    | Multi-argument `resolveQuery` key mapping       |
| Conflicting args on embedded types           | `@as` aliases keyed records; unkeyed inline objects conflict (`FLM1007`) | Argument-aware response keys for inline objects |
| Nested variables in fragment arguments       | `...F(filter: { term: $term })` fails (`FLM1054`); pass a variable       | Canonical partial evaluation on write and read  |
| Lowered fragment arguments on wire           | Parameterized fragments always clone per binding for standard servers    | Opt-in native RFC wire output                   |
| `GraphQL<...>` type helper                   | Rejected with `FLM1022`; use `<fragment>` or `.gql` files                | Not planned                                     |

## Rendering, cache, and routing

| Limitation                          | Current behavior                                                                                              | What would close it                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| No SSR HTML streaming for `@stream` | `@defer` streams via `@flamme-graphql/vue/ssr` (`streamDeferredHtml`); `@stream` list chunks await completion | Incremental list-item SSR chunk protocol        |
| Single in-memory cache engine       | `Cache` uses `InMemoryStorage`; persistence lives in `@flamme-graphql/local`                                  | Pluggable `Cache` storage backend               |
| `usePageQuery(Doc)` skips layouts   | Reads only page records (`FLM4010`); layouts use `useQuery(LayoutDoc)`                                        | Deliberate separation                           |
| Root layout without a `/` page      | Required dynamic child promotes to top-level with warning `FLM3019`                                           | Add root `+page.vue` or defaulted `[[id]]` page |
| Vue Router 5 `DataLoaderPlugin`     | `@flamme-graphql/router` requires `vue-router@^5.7.0` (`@flamme-graphql/vue` works standalone)                | Deliberate; Vue Router 4 loaders not planned    |

## Related pages

- [Comparison with other clients](/parity), [Editor setup and LSP](/editor-setup), [Errors](/errors), [Routing](/routing), and [Persisted queries](/persisted-queries).
