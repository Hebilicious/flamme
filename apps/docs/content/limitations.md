---
title: "Limitations"
group: "Operating"
order: 6
slug: "limitations"
---

# Limitations

This page lists what does not work, and nothing else. Every row is something you can reasonably
expect to do and cannot: a real gap, stated with what happens instead and what closing it would take.
A row that a release has made false is deleted rather than kept for history, because a reader who
plans around a limitation that is gone is worse served than one who finds no row at all.

[Comparison with other clients](/parity) puts each row next to Houdini, Relay, urql, the client
preset and gql.tada, so a gap reads as a difference from the alternative rather than as an absolute.

## The compiler

| Limitation | What happens today | What it would take |
| --- | --- | --- |
| The TypeScript backend is a parity oracle, not a second product | The shipped backend is the Rust compiler (`compiler: 'rust'`, the default). `compiler: 'ts'` (or `FLAMME_COMPILER=ts`) selects the TypeScript compiler, which is developed to agree with Rust on the corpus and does not implement the newest surface: a fragment `@paginate` is `FLM1008` there, an offset-paginated list field is rejected, and `@listID`, `@includeListID` and `@allLists` are refused as reserved. A project that needs those stays on the default. | Porting each surface to TypeScript, or dropping the oracle. A project that a plugin forces onto the TypeScript pipeline prints `flamme: the Rust compiler cannot run plugin "<name>" defines transformDocument yet; using the TypeScript compiler for this project.` (or the same sentence naming `validate`, `afterExtract` or `schema`), because the Rust backend builds the IR inside Rust and those hooks read it in TypeScript. |
| `OverlappingFieldsCanBeMergedRule` is not ported | The Rust backend does not implement it, so a document whose selections conflict (`{ name, name: id }`) compiles, and a generated artifact is emitted for a query a GraphQL server rejects. The TypeScript oracle does implement it and reports `FLM1007`, so `flamme check` on the two backends disagrees on that document. | Porting the rule, a field-pair can-merge analysis of roughly 900 lines in `graphql/validation/rules`. Until then, a conflicting selection is caught by the server rather than by the compiler. |
| The plugin `validate` hook sees one document at a time | It runs once per compiled document, and only when no earlier error diagnostic exists. A plugin cannot inspect a project that failed extraction or validation, and cannot make a decision that depends on another document's diagnostics. | A project-level validation pass after every document's own, with its own hook name. |

## Fragments and pagination

| Limitation | What happens today | What it would take |
| --- | --- | --- |
| A paginated fragment needs a `Node` owner | `@paginate` inside a fragment generates a companion query rooted at `node(id: $id)`, so the fragment's type condition has to be re-resolvable from its key alone: an `id` key field, a type that is a possible type of `Node`, and a `node` field on the query root. A condition that fails any of the three is `FLM1047`, naming the type and the two ways out (implement `Node`, or remove `@paginate` from the fragment). Query-level `@paginate` has no such requirement. | A per-type resolve query in the config, which would let a type that is not a `Node` re-resolve itself from its own key fields. Houdini's `resolve_query` is the same seam. |
| The `__id` a list stamp carries has no generated type | `@includeListID` on a `@list` or `@paginate` field makes the read stamp the opaque list id onto the value as `__id`, and `@listID(value: $id)` accepts it. The stamp is runtime data, so the generated selection type does not carry the member and reading `list.__id` in TypeScript is an error, even though the value is there. | Putting `__id` on the generated list type whenever the field declares `@includeListID`. |

## Rendering and the client

| Limitation | What happens today | What it would take |
| --- | --- | --- |
| No server-side streaming of deferred patches | `@defer` and `@stream` are client-side: the transport asks for incremental delivery and each patch merges into the cache as it arrives, but a server render waits for the whole response, so an awaiting loader renders complete data and the client hydrates from that cache state. There is no HTML patch streaming, and a nested `@defer` is delivered eagerly by its parent's patch. | A server-side store and a renderer protocol that ships partial HTML and patches it. No framework ships one, which is why the semantics are "server waits, client defers". |
| One cache backend | `InMemoryStorage` only, and `Cache` constructs it: the storage class is exported but an app cannot supply a different one. Persistence is `@flamme/local`'s job, which snapshots and restores that store rather than replacing it. | A storage interface on `Cache`'s options, so a second backend can be added without touching the cache facade. The local-first layer already proves the snapshot boundary is enough for durability. |
| No Vue DevTools panel | Nothing in the packages registers with the DevTools API, so the cache, the fragments and the in-flight requests of a store are visible through the app's own code and nowhere else. | A DevTools integration reading the subscription registry, which already holds the record, the fragment key and the subscriber for every live read. |

## The editor

| Limitation | What happens today | What it would take |
| --- | --- | --- |
| No editor language service | The type authorities are `vue-tsc` against the generated artifacts and `flamme check` on the project. There is no completion, hover or error squiggle inside a document as you type it. | An LSP whose diagnostics are the compiler's. The obstacle is not the protocol but the split: `vue-tsc` ignores the editor-plugin mechanism, so an editor-only checker would disagree with CI, and a document could pass in the editor and fail the build. The non-interactive surfaces (`flamme check --json`, `flamme explain`, `flamme refs`) are where that investment went instead. |
| `GraphQL<...>` is not a document surface | A `GraphQL<...>` type reference with type arguments in a script block is `FLM1022`. A bare `GraphQL` reference is ignored. | Nothing planned: a document is a `.gql` or `.graphql` file, or a `graphql()` template, and both are what the compiler extracts, types and emits. |

## Routing and pages

| Limitation | What happens today | What it would take |
| --- | --- | --- |
| A layout record is not a page query | `usePageQuery()` reads page records only. It skips a record whose `meta.flamme` is `'layout'`, deliberately: a layout and a page may each declare a query, and no call site should have to say which one it means. A layout reads its own document with `useQuery(Chrome)`, which is the same document and the same composed request. | Nothing planned. Giving layouts a `usePageQuery()` surface would make the composable's answer depend on which nesting level called it, which is the ambiguity the skip exists to remove. |
| A root layout with no page for `/` does not own the URL | `/` resolves to the root page that has a static spelling: a static sibling, a sibling layout, or a dynamic page at its variable default (`[[id]].vue` with `$id: Int! = 1` is `/1`). A root page whose only spelling is dynamic and has no default leaves the layout with no record, the page is promoted to a top-level record, and the generator warns `FLM3001`. | Both are consequences of vue-router matching, which cannot give a pathless layout the root URL on its own. Add an `index.vue` or a defaulted dynamic page, or keep the promotion and let the page render the layout through `meta.layout`. |

## Related pages

- [parity.md](/parity) for the same gaps measured against other clients.
- [errors.md](/errors) for the codes named here: `FLM1007`, `FLM1008`, `FLM1022`, `FLM1047`,
  `FLM3001`.
- [routing.md](/routing) for the conventions a route follows.
- [persisted-queries.md](/persisted-queries) for the server half of the persisted-query contract,
  which is the one piece of that feature a client library cannot ship for you.
