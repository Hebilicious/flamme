---
title: "Comparison"
pageClass: parity-page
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
| **Lists and connections** | Yes: `@list(name:)`, `@paginate`, `_toggle` / `_insert` / `_remove` list fragments, `@append` / `@prepend` positions and `@listTarget(name:)` | Yes: `@list`, `@paginate`, list operations and `@append` / `@prepend` | Partial: graphcache pagination resolvers, and edge dedupe needs the schema | No | No |
| **Cursor and offset pagination** | Partial: query-level `@paginate` with connection cursors and `mode: SinglePage`; `@paginate` inside a fragment is `FLM1008` | Yes: `refetch.method: 'cursor'` or `'offset'`, with cursor and offset handlers | Partial: resolvers you write (`relayPagination` / `simplePagination`) | No | No |
| **Optimistic updates and rollback** | Yes: `useMutation({ optimistic })` writes an optimistic layer and rolls it back on error, and `@optimisticKey` writes an unresolved record under a generated id that the confirmation remaps, list membership and links included | Yes: optimistic layers plus `optimisticKeys` id remapping | Yes: graphcache layers with rollback | No | No |
| **Subscriptions** | Yes: subscription artifacts, `useSubscription`, `client.subscribe`, the kind plugin, and a `graphql-transport-ws` WebSocket transport (`createWebSocketTransport`) with reconnection, resubscription and the [error taxonomy](/errors) | Yes: a subscription store and a websocket plugin | Partial: `useSubscription` with a transport you supply | No | No |
| **`@defer` / `@stream`** | Partial: implemented end to end client-side (multipart accept, patches merged into the cache, `<Deferred>`, `useDeferred`, `is<Label>Ready`, `Incremental<T>`); the route loader resolves at its own first payload, so the deferral is visible during a navigation, and SSR does not stream patches | No | Partial: the core parses multipart and exposes `hasNext`; graphcache skips `@defer` and does not handle `@stream` | Partial: `__meta__.deferredFields`, `isFragmentReady` and `Incremental<T>` are types only | No |
| **Persisted queries** | Partial: `.flamme/persisted.json`, `flamme generate --persisted`, `flamme check --persisted` (`FLM1025`) and Apollo-style APQ with the not-found retry; the server half and the Vue plugin's forwarding do not exist | Yes: `queries.json` with one sha256 per artifact, read by the server | Partial: re-hashes per operation at runtime, with no build-time manifest | Yes: emits `persisted-documents.json` | Unverified: the notes here disagree about `graphqlsp`'s persisted-document support |
| **SSR** | Yes: one client per request, loaders run in the server navigation, `serialize()` / `hydrate()` carry the cache, and `useAwaitedQuery` awaits a document no loader covers during the server render; deferred patches do not stream | Yes: SvelteKit `load` plus `initialValue`; `serialize` / `hydrate` are wired in the React bindings | Yes: `ssrExchange` | Tooling only: no runtime | Tooling only: no runtime |
| **Router integration** | Yes: `src/pages/**` is the route table, generated records lazy-import their components, a directory may declare several documents (one loader each, read by handle or index), and the explicit API covers the rest | Yes: a built-in router with deployment adapters | No: router-agnostic, and a route loader is yours to write | No | No |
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

1. **Finish the first-payload path in the runtime.** The router half landed: a loader resolves at the
   first payload of its own response, so the deferral is visible during a navigation. Three runtime
   items still separate that from a boundary whose `#fallback` slot renders, and they are named
   precisely in `research/parity-router-report.md`: `parseMultipart` emits a part only when the
   delimiter after it arrives, `deferredPresent` counts a missing `@loading(count:)` field as a
   delivered key, and a store that joins an in-flight request copies the leader's result once instead
   of following its commits. A first-payload signal on `client.query` is the cleaner seam for the
   first and the third.
   *Cost: three runtime changes, days each; the store join is the largest.*
2. **Fragment-level pagination.** `@paginate` inside a fragment is rejected with `FLM1008`, and its
   companion document name (`<FragmentName>_Pagination_Query`) is already reserved. This is the
   single biggest gap for list-heavy UIs, because a paginated list inside a component cannot own its
   own page.
   *Cost: a generated companion query, a per-slot subscription and a page store composable, one to
   two weeks.*
3. **Server-side streaming of deferred patches.** The residual item on the `@defer` row: the deferral
   is now visible behind a loader, but the HTML still waits for the whole response, so a server render
   cannot paint the pending state first. It needs a server renderer protocol no framework ships.
   *Cost: weeks, and it depends on Vue's streaming SSR internals.*
4. **Editor tooling for `graphql()` in `.vue`.** No language server ships, and the position in
   [Limitations](/limitations) is that `vue-tsc` and `vize check` are the authorities because an
   editor-only mechanism is invisible to CI. Revisit only on funded demand.
   *Cost: a Volar plugin plus a virtual-file story, weeks.*
5. **A second cache backend and a devtools panel.** The storage interface is internal and the data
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
  `packages/core/src/{ir,emit}.ts` (list positions, `@listTarget`, `@optimisticKey`),
  `packages/runtime/src/network/websocket.ts` (the subscription transport),
  `packages/runtime/src/optimistic.ts` (the generated id and its remap),
  `packages/vue/src/ssr.ts` (`useAwaitedQuery`),
  `packages/router/src/{routes-plan,routes-module,loader}.ts` (named documents, lazy components and
  the first-payload loader), `packages/router/src/auto.ts` and `packages/router/src/routes-plan.ts`
  (routing), `packages/core/src/emit.ts` (the generated types and `props.ts`).
- [Limitations](/limitations) for every partial Flamme row, which is where each one is itemised with
  what it would take.
