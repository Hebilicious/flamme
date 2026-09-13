---
title: "Comparison"
---

# Comparison

A feature matrix for Flamme against the tools a Vue team is likely to weigh it against: **Houdini**
(Svelte and React), **urql** (with `@urql/exchange-graphcache`), **graphql-codegen**'s client preset
and **gql.tada**.

Three things make this page worth reading. It marks partial support as partial and links to the
limitation that explains it. It separates a feature the tool implements from a feature its ecosystem
provides as a separate package. And it ends with the gaps worth closing, ranked, and with the answer
to the question a reader of the other tools will ask: does Flamme implement fragment masking and
type safety itself, or does it reuse graphql-codegen or gql.tada?

## The matrix

`Yes` means implemented and shipped in the tool or its own packages. `Partial` means implemented
with a named limit, or provided by an optional companion package. `No` means not provided.
`Unverified` means this repository's notes do not settle it, which is not a claim either way.

| Capability | Flamme | Houdini | urql | codegen client preset | gql.tada |
| --- | --- | --- | --- | --- | --- |
| **Compiler / codegen model** | Yes: `@flamme/core` compiles documents to `.flamme/**` artifacts, driven by the Vite plugin or the CLI | Yes: a Go compiler over a SQLite IR writes `.houdini/artifacts/**` plus `queries.json` | No compiler: documents are runtime values | Yes: emits `graphql.ts`, `gql.ts`, `fragment-masking.ts`, optionally `persisted-documents.json` | Partial: no per-document files, one `graphql-env.d.ts` schema file and type-level parsing in the checker |
| **Fragment masking** | Yes, runtime-enforced: a masked read projects only the parent's own fields plus a `FragmentRef`, and `<Name>Prop` validates a real reference | Yes, runtime: the artifact marks contributed fields `visible: false`, the fragment store re-reads the cache | No: no fragment concept and no `useFragment` | Partial, type-level only: an optional ` $fragmentRefs` brand, which `{}` also satisfies, and `useFragment` is a cast | Partial, type-level only: a required symbol-keyed brand, but `readFragment` is the identity function |
| **Fragment colocation and reachability diagnostics** | Yes: `graphql()` in the component's `<script setup>`; `FLM1001` unknown spread, `FLM1002` fragment no operation reaches, `FLM1023` non-addressable type, plus `flamme refs` | Yes colocation; the reachability check is not recorded in the notes here | No: silent | No: generated types only | Yes: diagnostic 52003, unused co-located fragment definitions, which the project notes call the highest-value DX check for a fragment-first library |
| **Normalized cache** | Yes: `Type:key` records and a read subscription; one in-memory storage backend | Yes: records, field keys and layers | Partial: the core has no cache; `@urql/exchange-graphcache` adds one | No: caching is the client's job | No: caching is the client's job |
| **Key configuration** | Yes: schema `@key`, then `types: { <Type>: { keys } }`, then `defaultKeys`, then `['id']`; emitted as `cacheKeys` | Yes: `types[<Type>].keys`, falling back to `defaultKeys` and `['id']` | Yes in graphcache: `keys`, else `id`, else `_id` | No | No |
| **Lists and connections** | Yes: `@list(name:)`, `@paginate`, and `_toggle` / `_insert` / `_remove` list fragments; `defaultListTarget` is fixed at `single` and `@append` has no branch of its own | Yes: `@list`, `@paginate`, list operations and `@append` / `@prepend` | Partial: graphcache pagination resolvers, and edge dedupe needs the schema | No | No |
| **Cursor and offset pagination** | Partial: query-level `@paginate` with connection cursors and `mode: SinglePage`; `@paginate` inside a fragment is `FLM1008` | Yes: `refetch.method: 'cursor'` or `'offset'`, with cursor and offset handlers | Partial: resolvers you write (`relayPagination` / `simplePagination`) | No | No |
| **Optimistic updates and rollback** | Partial: `useMutation({ optimistic })` writes an optimistic layer and rolls it back on error; `@optimisticKey` is reserved (`FLM1008`) and `Artifact.optimisticKeys` has no writer | Yes: optimistic layers plus `optimisticKeys` id remapping | Yes: graphcache layers with rollback | No | No |
| **Subscriptions** | Partial: subscription artifacts, `useSubscription`, `client.subscribe` and the kind plugin are implemented; no transport ships, so you pass `subscribe` | Yes: a subscription store and a websocket plugin | Partial: `useSubscription` with a transport you supply | No | No |
| **`@defer` / `@stream`** | Partial: implemented end to end client-side (multipart accept, patches merged into the cache, `<Deferred>`, `useDeferred`, `is<Label>Ready`, `Incremental<T>`); SSR does not stream patches and a route loader awaits the whole stream | No | Partial: the core parses multipart and exposes `hasNext`; graphcache skips `@defer` and does not handle `@stream` | Partial: `__meta__.deferredFields`, `isFragmentReady` and `Incremental<T>` are types only | No |
| **Persisted queries** | Partial: `.flamme/persisted.json`, `flamme generate --persisted`, `flamme check --persisted` (`FLM1025`) and Apollo-style APQ with the not-found retry; the server half and the Vue plugin's forwarding do not exist | Yes: `queries.json` with one sha256 per artifact, read by the server | Partial: re-hashes per operation at runtime, with no build-time manifest | Yes: emits `persisted-documents.json` | Unverified: the notes here disagree about `graphqlsp`'s persisted-document support |
| **SSR** | Yes: one client per request, loaders run in the server navigation, `serialize()` / `hydrate()` carry the cache; deferred patches do not stream | Yes: SvelteKit `load` plus `initialValue`; `serialize` / `hydrate` are wired in the React bindings | Yes: `ssrExchange` | Tooling only: no runtime | Tooling only: no runtime |
| **Router integration** | Yes: `src/pages/**` is the route table, generated loaders land in `meta.loaders`, `usePageQuery()` reads the page's own, and the explicit API covers the rest | Yes: a built-in router with deployment adapters | No: router-agnostic, and a route loader is yours to write | No | No |
| **Framework support** | Vue only | Svelte and React | Vue and React (framework-agnostic core) | Framework-agnostic; wrapper generators exist for Vue Apollo and Vue urql | `.ts` / `.tsx`; the Vue and Svelte CLI paths are experimental and the editor support for them does not exist |
| **Editor tooling** | Partial: no language server, deliberately (see [Limitations](/limitations)); `vue-tsc` and `vize check` are the type authorities, and a `.gql` import is declared in `ambient.d.ts` | Yes: `houdini-lsp` and a VS Code extension | Partial: `graphqlsp` works on `graphql()` tags in `.ts`, not in `.vue` | Partial: generated types are consumed by the editor, with no plugin of its own | Yes for `.ts` / `.tsx`: diagnostics 52001/52003/52004/52006, rename and extract-fragment |
| **Type inference source** | Generated per-document artifacts: `$data`, `$key`, `$result`, `$input`, `$unmasked`, plus `props.ts` descriptors | Generated artifact types (`$result`, `$input`, `$data`, `$optimistic`) | `TypedDocumentNode`, whose inference is unreliable without codegen | `graphql.ts` types plus the `gql.ts` string-to-document overload map | Type-level parsing over the `graphql-env.d.ts` introspection type |
| **Bundle size (client)** | Measured here: **32,466 B gzip** for `@flamme/runtime` + `@flamme/vue` + `@flamme/router` bundled, minified ESM, with `vue` and `vue-router` external | Unverified: the notes could not get a gzip figure | 10,683 B gzip for core + vue; 17,986 B with graphcache | Build-time only: the CLI is 501,156 B, and the runtime is whatever client you already use | 2,639 B gzip runtime |

Notes on the method, because a matrix like this is easy to over-read:

- The Flamme numbers are the runtime packages only. The compiler is Node-side and ships nothing to
  the browser, which is the point of a compiler-first design. The measurement is
  `esbuild --bundle --minify --format=esm` over an entry that re-exports `@flamme/runtime`,
  `@flamme/vue`, `@flamme/router` and `@flamme/router/auto`, with `vue` and `vue-router` external,
  then `gzip -9`. It is reproducible from this repository and it is not a comparison with a real
  app bundle, where tree shaking and code splitting change every number.
- The Houdini, urql, codegen and gql.tada figures come from the notes in `research/`, which took
  them from published package analyses. The Houdini gzip figure could not be verified there, so the
  cell says so.
- `Partial` cells are the ones to read down. Flamme's own are itemised in
  [Limitations](/limitations), which is the authority for every partial row here.

## Gaps worth closing, ranked

The owner asked which features are missing. This is the list, ordered by what the work buys per unit
of work. Each cost is an estimate for one person who knows this codebase, tests included.

1. **Show `@defer` behind a route loader.** Today the loader awaits the whole multipart stream, so
   the deferral is invisible in the app as shipped and the fallback only appears when a page owns
   its own read. Resolving the loader at the first payload and fanning patches out to every store
   that joined the request makes the flagship directive visible everywhere.
   *Cost: one runtime change in the incremental path plus a store join, about three days.*
2. **Fragment-level pagination.** `@paginate` inside a fragment is rejected with `FLM1008`, and its
   companion document name (`<FragmentName>_Pagination_Query`) is already reserved. This is the
   single biggest gap for list-heavy UIs, because a paginated list inside a component cannot own its
   own page.
   *Cost: a generated companion query, a per-slot subscription and a page store composable, one to
   two weeks.*
3. **`@optimisticKey`.** An optimistic create cannot remap the temporary record id to the server's,
   which is what makes "add a row" optimistic updates correct rather than merely fast. The artifact
   field exists and no compiler path writes it.
   *Cost: one compiler pass plus a runtime remap on commit, about two days.*
4. **A subscription transport.** The document kind, the composable and the transport seam are all
   implemented; nothing opens a GraphQL-over-websocket or SSE connection, so every user writes one.
   *Cost: one transport module against the existing seam, about two days.*
5. **`@append` and `@listTarget`.** Both are reserved, and today `@append` silently behaves like the
   configured default position. Either implement the list positions or drop the reserved names.
   *Cost: one compiler branch plus a runtime list position, about a day.*
6. **An awaited `useQuery` for SSR.** A document with no route loader starts its request at setup on
   the server and the render drops it, so the HTML carries a loading frame. An awaited variant would
   let a component-level query render on the server without a loader.
   *Cost: a server-aware store mode plus a `renderToString` integration, about four days.*
7. **Several queries per page.** The convention generates one loader per page directory, so a page
   with two independent documents needs the explicit API. A second declared document could get its
   own loader instead.
   *Cost: a generator change plus a per-page loader list in `usePageQuery`, about three days.*
8. **Lazy route components.** Generated records import page components eagerly. Lazy routes need
   `definePage()` in each page or a build-time wrapper around the import.
   *Cost: one generator change plus a build-time transform, about three days.*
9. **Server-side streaming of deferred patches.** The residual item on the `@defer` row: it needs a
   server renderer protocol no framework ships, so it stays behind items 1 to 8.
   *Cost: weeks, and it depends on Vue's streaming SSR internals.*
10. **Editor tooling for `graphql()` in `.vue`.** No language server ships, and the position in
    [Limitations](/limitations) is that `vue-tsc` and `vize check` are the authorities because an
    editor-only mechanism is invisible to CI. Revisit only on funded demand.
    *Cost: a Volar plugin plus a virtual-file story, weeks.*
11. **A second cache backend and a devtools panel.** The storage interface is internal and the data
    a panel needs already exists in the subscription registry, so both are additive.
    *Cost: a storage module each, about two days for the backend and four for the panel.*

## graphql-codegen and gql.tada: reuse or reimplementation?

Flamme implements fragment masking and type safety itself. It does not depend on
`@graphql-codegen/client-preset` or on `gql.tada`, and neither is in any package's dependencies. The
pieces Flamme ships are:

- a compiler that extracts, validates and prints each document, and emits **one artifact module per
  document** into `.flamme/artifacts/`;
- generated `$data`, `$key`, `$result`, `$input` and `$unmasked` types per document, from the schema
  and the flattened selection;
- runtime masking in the cache read, where a masked spread writes a ` $fragments` entry instead of
  the spread's fields;
- `.flamme/props.ts`, the generated runtime prop descriptor and validator for each `$key`, so a
  component can reject a lookalike object rather than render empty.

What that owes to the two projects, and what it deliberately left behind, is recorded in
`research/fragments-first-class.md`. In short:

**Adopted.** From the client preset's model (which follows Houdini's): per-document artifacts
carrying a name, kind, hash, raw document, root type and selection, with the TypeScript types built
at compile time rather than in the checker. From gql.tada: the **required** brand. The preset's
` $fragmentRefs` is optional, so `{}` satisfies it and nothing stops a caller from handing raw query
data to a component as if it were a fragment reference; a required key makes "this prop must come
from a spread of this fragment" a compile error. Also from gql.tada: one generated schema typing
file with declaration merging, and the colocated-fragment diagnostic, which is `FLM1002` here. From
the preset's `@defer` support: the readiness shape, `__meta__.deferredFields` and
`isFragmentReady`, which Flamme emits as `is<Label>Ready` / `has<Label>` and types as
`Incremental<T>`.

**Rejected.** Type-level document parsing as the primary mechanism, gql.tada's `parseDocument`:

> We already pay for a compiler; re-deriving every document's type in the checker duplicates that
> work, makes editor latency proportional to document count, and cannot produce a runtime selection
> tree, which is exactly what runtime masking and cache writes need.

Masking as a type-only convention, which both projects use:

> Our differentiator is Houdini-style runtime masking; if `useFragment` is identity we are strictly
> worse than the alternatives because we would also carry a compiler.

A definition-level `@_unmask` in favour of the spread-level `@mask_disable`, because the spread is
where the decision is visible in review and a definition-level switch would silently unmask every
use site.

**So, is Flamme feature-complete against them?** For what they provide, yes on the type-safety
surface and further on the masking surface: the same generated `$data` and fragment-reference types,
plus a runtime mask and a runtime validator that neither ships. The deliberate loss is zero-codegen
type inference. gql.tada derives types with no build step; Flamme requires one, and in exchange the
browser never parses a document and the cache has a real selection tree to read.

## How these rows were checked

- `research/houdini-architecture.md` and `research/vue-graphql-prior-art.md` for Houdini, urql,
  graphql-codegen and gql.tada.
- `research/fragments-first-class.md` for the adopted and rejected mechanisms, quoted above.
- `research/defer-report.md` for the `@defer` / `@stream` rows, including the SSR behaviour.
- The code in this repository for every Flamme cell: `packages/core/src/config.ts` (keys),
  `packages/runtime/src/network/transport.ts` and `packages/runtime/src/plugins/subscription.ts`
  (transports), `packages/router/src/auto.ts` and `packages/router/src/routes-plan.ts` (routing),
  `packages/core/src/emit.ts` (the generated types and `props.ts`).
- [Limitations](/limitations) for every partial Flamme row, which is where each one is itemised with
  what it would take.
