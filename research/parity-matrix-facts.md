# Parity matrix facts

Checked **2026-09-14**. One section per project, one line per capability (numbered as in the brief),
each with a source. Sources are official documentation URLs, npm packages with version and publish
date, or files in this repository. `Unverified` means the evidence found does not settle the claim,
and the line says what would settle it.

Versions checked today: `relay-compiler` / `relay-runtime` / `react-relay` / `babel-plugin-relay`
21.0.1 (2026-05-27), `eslint-plugin-relay` 2.1.0 (2026-08-10); `houdini` 2.0.11, `houdini-svelte`
3.0.6, `houdini-react` 2.3.1 (2026-09-12), `houdini-lsp` 2.0.5 (2026-07-08), `houdini-core` 2.0.9;
`urql` 5.0.4 (2026-08-21), `@urql/core` 6.0.3 (2026-06-22), `@urql/vue` 2.1.1 and
`@urql/exchange-graphcache` 9.0.1 (2026-06-15), `@urql/exchange-persisted` 5.0.1 (2025-08-11);
`@graphql-codegen/client-preset` 6.2.0 (2026-09-13), `@graphql-codegen/cli` 7.4.1 (2026-09-10);
`gql.tada` 1.11.3 (2026-07-25), `@0no-co/graphqlsp` 1.17.5 (2026-08-21).

Measurements marked "measured here" were run on 2026-09-14 against those exact npm tarballs with
esbuild `--bundle --minify --format=esm --target=es2022 --define:process.env.NODE_ENV='"production"'`,
the stated framework packages external, then `gzip -9`. They are reproducible from the entry
described in each line.

---

## Relay (React)

1. **Compiler / codegen model.** Ahead-of-time Rust compiler shipped as prebuilt per-platform
   binaries inside npm `relay-compiler` 21.0.1 (2026-05-27); it reads `relay.config.json` /
   `relay.config.(js|ts)` / a `"relay"` key in `package.json`, runs `--watch` or `--validate`, and
   writes one generated module per document into `__generated__/` next to the source (or
   `artifactDirectory`), each holding the reader/normalization AST, the printed operation text in
   `params.text`, a `SignedSource` hash, and the generated types ([compiler guide](https://relay.dev/docs/guides/compiler/),
   [compiler config](https://relay.dev/docs/getting-started/compiler-config/); verified by running
   `relay-compiler` 21.0.1: it wrote `src/__generated__/{AppQuery,Used_user,Orphan_user}.graphql.ts`).
   Documents are not parsed at runtime: `babel-plugin-relay` 21.0.1 replaces each `graphql` tagged
   template with a require of that artifact, and without the transform the tag throws
   `graphql: Unexpected invocation at runtime` (`relay-runtime@21.0.1/query/GraphQLTag.js.flow:52`).

2. **Fragment masking.** Exists, enforced at runtime and in types. Runtime: a spread reads into
   `{__id, __fragments, __fragmentOwner}`, `useFragment` reads the child's own reader AST from the
   store, and the docs state "the `user` passed to `UsernameSection` ... doesn't actually contain any
   of the data declared by the child" ([fragments guide](https://relay.dev/docs/guided-tour/rendering/fragments/)).
   Types (verified generated output): the fragment reference is
   `X$key = { readonly " $data"?: X$data; readonly " $fragmentSpreads": FragmentRefs<"X"> }`, and the
   parent field carries `" $fragmentSpreads": FragmentRefs<"Used_user">`. Opt-outs are
   `@relay(mask: false)` (discouraged) and `@inline` with `readInlineData`
   ([directives](https://relay.dev/docs/api-reference/graphql-and-directives/)).

3. **Colocation and diagnostics.** Colocation is the documented pattern: fragment in the same module
   as the component, types imported from the generated `<name>.graphql` file ([fragments guide](https://relay.dev/docs/guided-tour/rendering/fragments/)).
   Diagnostics come from `eslint-plugin-relay` 2.1.0 (2026-08-10): `relay/unused-fields` ("statically
   detect unused GraphQL fields") and `relay/must-colocate-fragment-spreads` ([lint rules](https://relay.dev/docs/getting-started/lint-rules/)).
   The compiler has no diagnostic for a fragment that is defined and never spread: compiling a module
   whose only fragment had no spread produced artifacts with no diagnostic (measured with
   `relay-compiler` 21.0.1); its diagnostic set includes `UndefinedFragment` (spread of a missing
   fragment), not an unspread definition.

4. **Normalized cache.** Built into `relay-runtime` (`Store`, `RecordSource`, refcounted roots, GC,
   optimistic layers), no separate cache package. Record ids come from
   `defaultGetDataID(fieldValue, typeName)`, which returns `fieldValue.id` (with a Viewer special
   case) and nothing else (`relay-runtime@21.0.1/lib/store/defaultGetDataID.js`); overridable per
   environment with `getDataID` ([environment](https://relay.dev/docs/api-reference/relay-runtime/relay-environment/))
   and constrained at compile time by `schemaConfig.nodeInterfaceIdField` (default `"id"`) and
   `nonNodeIdFields` ([compiler config](https://relay.dev/docs/getting-started/compiler-config/)).
   There is no `_id` fallback.

5. **Lists and connections.** Connections are the list abstraction: `@connection(key:, filters:)` and
   `@stream_connection(key:, initial_count:)` ([pagination](https://relay.dev/docs/guided-tour/list-data/pagination/),
   [streaming pagination](https://relay.dev/docs/guided-tour/list-data/streaming-pagination/)).
   Imperative edits use `ConnectionHandler.getConnection` / `getConnectionID` / `insertEdgeAfter` /
   `insertEdgeBefore` / `createEdge` / `buildConnectionEdge`; declarative mutation directives are
   `@appendNode`, `@prependNode`, `@appendEdge`, `@prependEdge`, `@deleteEdge`, `@deleteRecord`
   ([updating connections](https://relay.dev/docs/guided-tour/updating-data/updating-connections/)).

6. **Pagination.** Cursor only, and **fragment/component level is the only level**: "Relay's
   pagination features only work with fragments, not entire queries. ... If you need to paginate
   something at the query level, refactor the connection field out into a fragment that is defined on
   the `Query` type" ([pagination](https://relay.dev/docs/guided-tour/list-data/pagination/)). The API
   is `usePaginationFragment(fragment, ref)` returning `data`, `loadNext`, `loadPrevious`, `hasNext`,
   `hasPrevious`, `isLoadingNext`, `isLoadingPrevious`, `refetch`; it requires `@connection` on the
   field and `@refetchable(queryName:)` on the fragment, which autogenerates the pagination query and
   only applies to fragments on `Viewer`, `Query`, or a type implementing `Node`
   ([usePaginationFragment](https://relay.dev/docs/api-reference/use-pagination-fragment/)). There is
   no offset pagination helper: an offset list is a plain field merged by an updater.
   `useRefetchableFragment` covers fragment-level refetch without pagination.

7. **Optimistic updates and rollback.** `useMutation` / `commitMutation` take `optimisticResponse`
   (written to an optimistic layer, "When the mutation succeeds or errors, the optimistic response
   will be rolled back") and `optimisticUpdater`; `applyOptimisticMutation` and `commitLocalUpdate`
   are exported ([mutations](https://relay.dev/docs/guided-tour/updating-data/graphql-mutations/)).
   An optimistic record can be created under a client id (`const id = `client:new_comment:${randomID()}``,
   `store.create(id, 'Comment')`, [updating connections](https://relay.dev/docs/guided-tour/updating-data/updating-connections/)),
   but no automatic temp-id-to-server-id remap is documented or present: the optimistic layer is
   discarded and the server payload is written, so a different id from the server creates a different
   record. What would settle a remap: a doc or runtime path transferring an optimistic key to a
   server key (none found in `relay-runtime` 21.0.1). One documented restriction: optimistic
   responses cannot be returned for operations using `@defer`, `@stream`, or `@stream_connection`
   (`relay-runtime@21.0.1/lib/store/OperationExecutor.js`).

8. **Subscriptions.** `useSubscription(config)` in `react-relay` (a thin wrapper over
   `requestSubscription`) and `requestSubscription` in `relay-runtime`
   ([useSubscription](https://relay.dev/docs/api-reference/use-subscription/)). No WebSocket
   transport ships: `Network.create(fetchFn, subscribeFn?)` takes the subscribe function from you
   (`relay-runtime@21.0.1/network/RelayNetwork.d.ts`), `relay-runtime`'s only dependencies are
   `@babel/runtime`, `fbjs`, `invariant`, and the docs describe the network layer as the place to use
   "whatever transport (HTTP, WebSockets, etc)" ([network layer](https://relay.dev/docs/guides/network-layer/)).

9. **`@defer` / `@stream`.** Client half ships in the compiler and runtime; server half does not.
   Compiler: measured with `relay-compiler` 21.0.1, `@defer(label:)` and `@stream(initialCount:)`
   compile only when the schema declares both directives, and then emit internal labels
   (`AppQuery$defer$age`, `AppQuery$stream$users`) and two operation texts; the compiler config
   exposes `schemaConfig.deferStreamInterface` for the directive and argument names ([compiler config](https://relay.dev/docs/getting-started/compiler-config/)).
   Runtime: `OperationExecutor` has a `loading_incremental` state, `_processIncrementalResponses`,
   and a dev warning when an operation containing `@defer`/`@stream` is "executed in non-streaming
   mode"; the expected input is one `GraphQLResponse` per patch carrying `label` and `path`
   (`relay-runtime@21.0.1/network/RelayNetworkTypes.d.ts`), so parsing `multipart/mixed` is the
   network layer's job: "Features like `@stream`, `@defer` or Persisted Queries will require
   additional logic be added to your `fetchQuery` function" ([network layer](https://relay.dev/docs/guides/network-layer/)).
   Boundary components are React Suspense ([loading states](https://relay.dev/docs/guided-tour/rendering/loading-states/)).
   `deferDeduplicatedFields: true` exists because "Relay does not yet attempt to support the latest
   `@defer` spec proposal" ([environment](https://relay.dev/docs/api-reference/relay-runtime/relay-environment/)).
   Server-side HTML streaming: nothing ships, and `relay.dev/docs/guides/server-side-rendering/`
   returns 404 on v21.0.1.

10. **Persisted queries.** Build-time manifest and hashing ship on the client side only. In
    `relay.config`, `persistConfig` is either local `{ file, algorithm: "MD5" | "SHA1" | "SHA256" }`,
    which writes a JSON map of `operation_id => text`, or remote `{ url, params, headers,
    includeQueryText, includeSchemaText }`, which POSTs each operation to your persist endpoint; the
    compiler then replaces `params.text` with the hash (`id`) ([persisted queries](https://relay.dev/docs/guides/persisted-queries/),
    [compiler config](https://relay.dev/docs/getting-started/compiler-config/)). APQ is described as
    something you implement if you do not ship the map. The server half does not ship: the docs give
    an example `relayLocalPersisting.js` and point at the third-party
    `express-graphql-persisted-queries`.

11. **SSR.** No SSR guide and no built-in server renderer in v21 (the docs URL is 404). What ships is
    `loadQuery` / `usePreloadedQuery` outside React render, `fetchQuery`, `QueryResponseCache`, store
    serialization (`RelayRecordSource.toJSON()`), and an experimental RSC entry
    `react-relay/rsc_EXPERIMENTAL` with `serverFetchQuery`, `serverPreloadQuery`,
    `serverReadFragment`, `useQueryFromServer` ([loadQuery](https://relay.dev/docs/api-reference/load-query/),
    `react-relay@21.0.1/rsc_EXPERIMENTAL.d.ts`). Hydration is store-based with no documented
    protocol; `Unverified` for an official hydration model, settled by a documented SSR/hydration
    guide or a shipped server helper that is not marked experimental.

12. **Router integration.** Router agnostic: no router package, no adapters. `loadQuery` is
    documented for route navigation and the query reference is described as "provided by router"
    ([queries](https://relay.dev/docs/guided-tour/rendering/queries/)).

13. **Framework support.** React and React Native: `react-relay` 21.0.1 peers `react ^16.9 || ^17 ||
    ^18 || ^19`, `relay-runtime` is framework agnostic, and the tutorial states "Relay also works
    great with React Native" ([tutorial](https://relay.dev/docs/tutorial/intro/)). React Server
    Components support is experimental (`react-relay/rsc_EXPERIMENTAL`).

14. **Editor tooling.** A language server built into the compiler since v14 (diagnostics,
    autocomplete, hover, go-to-definition, quick fixes) plus the official VS Code extension
    `meta.relay` ([editor support](https://relay.dev/docs/editor-support/)); lint rules come from
    `eslint-plugin-relay` 2.1.0.

15. **Type inference source.** Compiler-generated types per document: `X$data`, `X$variables`, the
    opaque fragment reference `X$key`, and `FragmentRefs<...>` re-exported from `relay-runtime`
    (verified generated output); operations are `{ response, variables }`. `useFragment` infers the
    data type from the ref type, so no explicit generic is needed. An opt-in
    `featureFlags.emit_document_type_registry` switches to `graphql(...)` call form and infers types
    from the literal, with explicit generics becoming unnecessary ([compiler config](https://relay.dev/docs/getting-started/compiler-config/)).
    `TypedDocumentNode` is not used.

16. **Client bundle size.** Published figures from bundlephobia (webpack bundle of the package entry
    plus dependencies, minified and gzipped): `react-relay@21.0.1` **70,453 B gzip**,
    `relay-runtime@21.0.1` **50,419 B gzip** (bundlephobia API, checked 2026-09-14). Measured here,
    same versions: an entry re-exporting `graphql, useFragment, usePaginationFragment,
    useRefetchableFragment, useMutation, useSubscription, RelayEnvironmentProvider` from
    `react-relay`, `react` external, is **79,710 B gzip** (284,227 B minified); a `relay-runtime`
    entry (`Store, RecordSource, Network, ConnectionHandler, createOperationDescriptor, fetchQuery,
    requestSubscription`) is **56,206 B gzip** (200,891 B minified). Both include `relay-runtime` and
    its three dependencies.

**Partial (Relay).**
- Fragment diagnostics: Partial, colocation and unused-field lint ship but there is no compiler
  diagnostic for a fragment that is never spread.
- Pagination: Partial, fragment-level cursor pagination only, since query-level pagination is
  explicitly unsupported and there is no offset helper.
- Optimistic temp ids: Partial, a `client:` id can be created but no remap to a server id is
  documented, and optimistic responses are rejected outright for `@defer`/`@stream` operations.
- Subscriptions: Partial, hooks ship but the WebSocket transport is yours to supply.
- `@defer`/`@stream`: Partial, the client half ships but needs schema directive definitions and a
  multipart-parsing network layer, no server-side HTML streaming.
- Persisted queries: Partial, manifest, hashing, and APQ handshake are client side, the server half
  is yours.
- SSR: Partial, imperative building blocks and an experimental RSC entry only, no documented
  hydration protocol.

---

## Houdini (Svelte / React)

1. **Compiler / codegen model.** Build time only: the Vite plugin or `houdini generate` drives a Node
   orchestrator that runs Go plugins over WebSocket with SQLite as shared state, and writes
   `.houdini/artifacts/<Name>.ts` (one file per document), framework stores under
   `.houdini/plugins/<framework>/stores/`, typed `graphql()` overloads into `.houdini/runtime/index.ts`,
   `.houdini/graphql/{schema.graphql,documents.gql,enums.ts}`, and the persisted-query map
   (`queries.json`) ([architecture](https://houdinigraphql.com/svelte/v3/core/architecture/),
   [config](https://houdinigraphql.com/svelte/v3/core/config/)). Documents are not parsed at runtime:
   artifacts carry a precomputed `selection` plus `raw` and a sha256 `hash`, and `graphql()` throws
   "graphql template was invoked at runtime" when the preprocessor is missing.

2. **Fragment masking.** Exists and is runtime-enforced in the cache read through the `visible` flag
   ("skip masked fields when reading values"; `if (!visible && !ignoreMasking && !fullCheck) continue`,
   `packages/houdini/src/runtime/cache/index.ts`), on by default (`defaultFragmentMasking: "enable"`)
   and overridable per spread with `@mask_disable` / `@mask_enable`
   ([fragments](https://houdinigraphql.com/svelte/v3/loading-data/fragments/)). The fragment reference
   type is the fragment name itself,
   `X = { readonly "shape"?: X$data; readonly " $fragments": { "X": ... } }`, with the data shape
   `X$data`; there is no `$key` type (repo `packages/houdini-core/plugin/documents/artifacts/typescript/documents.go`).

3. **Colocation and diagnostics.** Fragments can live beside the component, inline in a `graphql()`
   tagged template in `.svelte` / `.tsx`, or in a `.gql` file ([fragments](https://houdinigraphql.com/svelte/v3/loading-data/fragments/)).
   No unused or unreachable fragment diagnostic exists: the compiler's complete validation rule list
   (`packages/houdini-core/plugin/validate.go`) has no reachability check, and the only unused
   diagnostic is `Variable '$x' is defined but never used`; what would settle it beyond the rule list
   is running `houdini generate` on a project containing an unspread fragment.

4. **Normalized cache.** Built into the `houdini` package runtime (`houdini/runtime/cache`), no
   separate package. Keys: `defaultKeys` defaults to `["id"]`, per-type `types: { User: { keys:
   [...], resolve: { queryField, arguments } } }`, and the built-in `Node` entry with
   `keys: ['id']` and `resolve.queryField: 'node'`
   ([config](https://houdinigraphql.com/svelte/v3/core/config/),
   [caching data](https://houdinigraphql.com/svelte/v3/updating-data/caching-data/)). No `_id`
   fallback exists in key resolution.

5. **Lists and connections.** `@list(connection: Boolean, name: "All_Items")` on a list field
   generates `<Name>_insert`, `_remove`, `_toggle`, `_upsert`, `_update`, `_delete` fragments for
   mutation responses, with `@prepend` / `@append` positions and `defaultListPosition`; also
   `@parentID`, `@listID`, `@includeListID`, `@allLists`, `@when`, `@when_not`, `@dedupe`
   ([updating lists](https://houdinigraphql.com/svelte/v3/updating-data/updating-lists/)).

6. **Pagination.** Cursor and offset both work, and the strategy is detected from the field's
   arguments (`first`/`after` versus `limit`/`offset`); `@paginate(name:, mode:)` is a field
   directive with `defaultPaginateMode: "Infinite" | "SinglePage"`, and the artifact carries
   `refetch: { path, method: 'cursor' | 'offset', pageSize, direction, mode, ... }`. Fragment or
   component level pagination **is supported in both bindings**: Svelte uses `paginatedFragment`
   with `data`, `loading`, `pageInfo`, `partial`, `loadNextPage`, `loadPreviousPage`
   ([Svelte pagination](https://houdinigraphql.com/svelte/v3/loading-data/pagination/)); React uses
   `useFragmentHandle` returning `{ data, loadNext, loadPrevious, pageInfo }`
   ([React pagination](https://houdinigraphql.com/react/v2/loading-data/pagination/)). A companion
   document `<FragmentName>_Pagination_Query` is generated (`plugins/graphql/conventions.go`,
   `PaginationQuerySuffix = "_Pagination_Query"`), `@refetchable` plus `@paginate` on one fragment is
   a compile error, the fragment must be on a type Houdini can re-resolve (`Node` or a configured
   `resolve`), and a paginated field cannot sit inside a `@list` field.

7. **Optimistic updates and rollback.** `mutate(variables, { optimisticResponse })` writes into an
   optimistic layer and "When the mutation resolves, the optimistic values are replaced with the real
   response. If the mutation fails, the optimistic changes are reverted and the promise rejects with
   the error" ([optimistic updates](https://houdinigraphql.com/svelte/v3/updating-data/optimistic-updates/)).
   `@optimisticKey` on an id field generates a temporary id, inserts the record immediately, and
   replaces it with the real id when the mutation resolves, with other mutations that reference the
   generated key blocking until it does (`packages/houdini-core/runtime/plugins/optimisticKeys.ts`).
   Documented limit: optimistic response types exclude fields from spread fragments, so those fields
   must be repeated in the mutation selection.

8. **Subscriptions.** Svelte: a subscription document plus `updates.listen({...})` in an `$effect`;
   React: `useSubscription` ([subscriptions](https://houdinigraphql.com/svelte/v3/loading-data/subscriptions/),
   [React useSubscription](https://houdinigraphql.com/react/v2/api-reference/useSubscription/)). No
   WebSocket transport ships: you pass a factory returning a `SubscriptionHandler` to the
   `subscription` plugin from `$houdini/plugins`, and the docs show `graphql-ws` or
   `subscriptions-transport-ws`, both user-installed (`graphql-ws` is not a dependency of `houdini`,
   `houdini-svelte`, or `houdini-react`).

9. **`@defer` / `@stream`.** Neither directive is supported. The registered directive set
   (`packages/houdini-core/plugin/schema/write.go`) has no `@defer`, no `@stream`, no `@pending`, and
   the runtime has no incremental or patch-merging path (`runtime/multipart.ts` is the multipart
   request spec for file uploads). Loading states use `@loading(count, cascade)` with the
   `PendingValue` sentinel and `isPending()`. Server-side HTML streaming ships on the React side only:
   `@loading` wraps the route in a Suspense boundary and `houdini-react` re-exports
   `renderToStream` from `react-streaming` ([loading states](https://houdinigraphql.com/react/v2/loading-data/loading-states/));
   Svelte has no equivalent.

10. **Persisted queries.** Build-time manifest, client side: `persistedQueriesPath` defaults to
    `<runtimeDir>/queries.json` and `houdini generate --output ./queries.json` writes it as "a JSON
    map of hash to query text" with SHA-256 hashes ([trusted documents](https://houdinigraphql.com/svelte/v3/guides/trusted-documents/),
    [CLI](https://houdinigraphql.com/svelte/v3/core/cli/)). APQ is not built in: the docs show a
    user-written retry plugin sending `extensions.persistedQuery.sha256Hash`. The server half does
    not ship ("Assuming you've made this list available to your server somehow").

11. **SSR.** Svelte/SvelteKit: codegen emits `load_<QueryName>` helpers plus `loadAll` that you call
    from your own universal `+page.ts` `load`, and `setClientStarted` is injected into the root
    layout's `onMount` ([queries](https://houdinigraphql.com/svelte/v3/loading-data/queries/)); there
    is no cache snapshot transfer in the Svelte binding and `initialValue` is an internal store
    option. React: `cache.serialize()` emits `window.__houdini__snapshot__` and the client hydrates
    with `window.__houdini__cache__.hydrate(...)` (`packages/houdini-react/runtime/hooks/useQueryHandle.ts`).

12. **Router integration.** React has a built-in filesystem router (`src/routes`, `+page.tsx`,
    `+layout.tsx`, `Link`, `useRoute`, `useNavigation`) plus deployment adapters
    `houdini-adapter-{auto,node,cloudflare,static}` 2.0.0 (2026-06-25) ([pages and layouts](https://houdinigraphql.com/react/v2/routing/pages-and-layouts/)).
    The Svelte binding uses SvelteKit's router through the Vite plugin and preprocessor.

13. **Framework support.** Svelte/SvelteKit and React from one monorepo, released together:
    `houdini-svelte` 3.0.6 and `houdini-react` 2.3.1 (both 2026-09-12). Svelte is the older line
    (`houdini` 1.0.0, 2023-02-10), React is newer (2.0.0, 2026-06-25) and documented as "a full-stack
    React framework". Whether either carries a formal stability label is `Unverified`; nothing in the
    docs marks them beta.

14. **Editor tooling.** `houdini-lsp` 2.0.5 (2026-07-08), an stdio language server installed as a dev
    dependency, plus the VS Code extension `houdinigraphql.houdini-graphql` on the Marketplace and
    Open VSX; the repo package is `houdini-graphql` 0.1.1 with `"private": true` and is not on npm
    ([IDE setup](https://houdinigraphql.com/svelte/v3/setup/ide-setup/)). Not type-checker only:
    editor diagnostics run the compiler pipeline.

15. **Type inference source.** Generated artifact types `<Name>$result`, `<Name>$input`,
    `<Name>$data`, `<Name>$optimistic`, plus per-document `graphql()` overloads injected into
    `.houdini/runtime/index.ts` (`export function graphql(str: `<document text>`): <Name>Store`)
    over a generic fallback. `TypedDocumentNode` appears nowhere.

16. **Client bundle size.** `Unverified`: no gzip figure exists in the docs, npm publishes no such
    metric, and bundlephobia does not return one for the main entry, which is build-time code that
    pulls `bun:sqlite` (recorded as a build error in `research/vue-graphql-prior-art.md`, Appendix 1);
    the `houdini` 2.0.11 tarball ships both the CLI/codegen and the runtime
    (`houdini/runtime`, `houdini/runtime/cache`). What would settle it: bundle an entry importing
    only the client runtime plus the framework store runtime with esbuild, `svelte` or `react`
    external, then `gzip -9`, and state the entries included.

**Partial (Houdini).**
- Diagnostics: Partial, colocation is supported but there is no unused or unreachable fragment
  check.
- Pagination: Partial, fragment pagination requires a `Node`-like type or a configured `resolve`,
  `@refetchable` cannot be combined with `@paginate`, and a paginated field cannot be inside a
  `@list` field.
- Optimistic responses: Partial, spread-fragment fields are excluded from the generated optimistic
  type and must be duplicated in the mutation selection.
- Subscriptions: Partial, no WebSocket transport ships.
- `@defer`/`@stream`: Partial, neither directive exists, and HTML streaming is React-only at
  `@loading` query boundaries.
- Persisted queries: Partial, manifest and hashing only, APQ and the server half are user built.
- SSR: Partial, React transfers a cache snapshot while the Svelte binding has no snapshot transfer.
- Router: Partial, React ships a router and adapters while Svelte depends on SvelteKit.
- Bundle size: Partial, no published figure, so the matrix cannot show one.

---

## urql + `@urql/exchange-graphcache`

1. **Compiler / codegen model.** No compiler and no urql-authored codegen. `gql` and `createRequest`
   parse strings at runtime with `@0no-co/graphql.web` and memoize parsed documents in a
   module-level `Map` keyed by the document key (`@urql/core@6.0.3`, `formatDocument` in
   `dist/urql-core.mjs`; docs `docs/api/core.md#gql`). The official codegen path is The Guild's
   client preset generating a typed `graphql()` function
   ([typescript integration](https://github.com/urql-graphql/urql/blob/main/docs/basics/typescript-integration.md)).

2. **Fragment masking.** Not a urql feature: no `useFragment`, no fragment option, and
   `maskTypename` was removed in `@urql/core` 5.0.0 (`packages/core/CHANGELOG.md`). Masking exists
   only if the project adds the client preset, whose `useFragment` is a types-only cast
   ([typescript integration](https://github.com/urql-graphql/urql/blob/main/docs/basics/typescript-integration.md)).

3. **Colocation and diagnostics.** Fragments are colocated in component files with `gql` or the
   generated `graphql()`. urql ships no diagnostic; unused-fragment and unused-field warnings come
   from external `@0no-co/graphqlsp` 1.17.5 (`shouldCheckForColocatedFragments`, `trackFieldUsage`)
   ([GraphQLSP](https://github.com/0no-co/GraphQLSP)).

4. **Normalized cache.** Opt in: core's `cacheExchange` is a document cache
   ([document caching](https://github.com/urql-graphql/urql/blob/main/docs/basics/document-caching.md));
   normalization is `@urql/exchange-graphcache` 9.0.1 (2026-06-15), which exports `cacheExchange` and
   `offlineExchange` (there is no `graphcacheExchange` export). Keys resolve through a `keys` config,
   else `id`, else `_id` ("Graphcache and Apollo assume that there may be an `id` or `_id` field"),
   and the API method is `cache.keyOfEntity` ([normalized caching](https://github.com/urql-graphql/urql/blob/main/docs/graphcache/normalized-caching.md)).

5. **Lists and connections.** None of Relay's list directives exist: `@pop`, `@push`, `@append`,
   `@prepend`, `@add`, `@remove`, `@toggle`, and `@connection` appear nowhere in urql docs or source.
   Graphcache's built-in local directives are `@_optional` and `@_required`, plus user-registered ones
   under the `directives` config; list edits are API calls (`cache.updateQuery`, `cache.link`,
   `cache.invalidate`, `cache.writeFragment`) ([local directives](https://github.com/urql-graphql/urql/blob/main/docs/graphcache/local-directives.md),
   [cache updates](https://github.com/urql-graphql/urql/blob/main/docs/graphcache/cache-updates.md)).

6. **Pagination.** `relayPagination()` and `simplePagination()` do **ship** in the
   `@urql/exchange-graphcache/extras` subpath, as field/type-level cache resolvers
   (`resolvers: { Query: { todos: relayPagination() } }`) or per document as local directives
   (`todos(first: 10) @_relayPagination(mergeMode: "outwards")`); cursor comes from
   `relayPagination` and offset/limit from `simplePagination`, and neither needs `@connection` or
   `@argumentDefinitions` ([local resolvers](https://github.com/urql-graphql/urql/blob/main/docs/graphcache/local-resolvers.md),
   [local directives](https://github.com/urql-graphql/urql/blob/main/docs/graphcache/local-directives.md)).
   There is no fragment or component-owned pagination: the documented component pattern renders one
   `useQuery` per page and reads the merged list from the document cache. Documented limits: the
   helpers are "not meant to implement infinite pagination for any app", "Deleting old pages from the
   cache selectively may be difficult", and a paginated type must consistently return nodes or edges.

7. **Optimistic updates and rollback.** `cacheExchange({ optimistic: { field(args, cache, info) {
   return { __typename, id, ... } } } })` writes an optimistic layer that is "reverted" once the API
   result arrives ([cache updates](https://github.com/urql-graphql/urql/blob/main/docs/graphcache/cache-updates.md)).
   No temp-id remap is documented or present: the docs instead have the client supply the id to the
   server (`createTodo(id: $todoId, ...)`) and link the returned record in an `updates` updater.
   `Unverified` for automatic temp-id-to-server-id remapping, settled by a doc or source path that
   transfers an optimistic key to a server key (none found in graphcache 9.0.1).

8. **Subscriptions.** `subscriptionExchange` is built into `@urql/core` and `useSubscription` ships in
   `urql` and `@urql/vue`, but the exchange "does not make any assumption over the transport protocol"
   and needs a user `forwardSubscription`; the docs recommend third-party `graphql-ws` or
   `subscriptions-transport-ws`, or `fetchSubscriptions: true` to stream through `fetchExchange`
   ([subscriptions](https://github.com/urql-graphql/urql/blob/main/docs/advanced/subscriptions.md)).
   No WebSocket transport package ships, and `@urql/exchange-subscriptions` does not exist on npm.

9. **`@defer` / `@stream`.** Core ships the client half: it sends `Accept: multipart/mixed`, detects
   and parses `multipart/mixed` boundaries, merges `incremental[].data` (`@defer`) and
   `incremental[].items` (`@stream`) through the exported `mergeResultPatch`, and sets `hasNext`
   (`@urql/core@6.0.3`, `dist/urql-core-chunk.mjs`; `hasNext` is documented only in TSDoc, not on the
   docs site). Graphcache **does** handle `@defer`: `isDeferred` marks deferred fragments, reads treat
   them as optional, `hasNext` is propagated and a layer reserved
   (`@urql/exchange-graphcache@9.0.1`, `ast/traversal.ts`, `operations/query.ts`); it has no
   `@stream`-specific code, and stream items reach it already merged by core. No server-side HTML
   streaming ships: the only deferred SSR behaviour is `ssrExchange` serializing `hasNext` and
   re-forwarding such operations ([SSR](https://github.com/urql-graphql/urql/blob/main/docs/advanced/server-side-rendering.md)).

10. **Persisted queries.** `persistedExchange` from `@urql/exchange-persisted` 5.0.1 (2025-08-11) is
    client-side APQ: SHA-256 at runtime by default (WebCrypto, Node crypto fallback), with
    `generateHash(query, document)` for build-time hashes, `enforcePersistedQueries`,
    `preferGetForPersistedQueries` (default `'within-url-limit'`), and handling for
    `PersistedQueryNotFound` / `PersistedQueryNotSupported` ([persistence and uploads](https://github.com/urql-graphql/urql/blob/main/docs/advanced/persistence-and-uploads.md)).
    There is no build-time manifest and no server half.

11. **SSR.** `ssrExchange` ships in core with `{ isClient, initialState, staleWhileRevalidate,
    includeExtensions }`, server `extractData()`, client `restoreData()` / `initialState`, and each
    serialized result replaying once ([SSR](https://github.com/urql-graphql/urql/blob/main/docs/advanced/server-side-rendering.md)).
    Documented paths use non-streaming `renderToString` (React with `react-ssr-prepass`, Vue with
    `@vue/server-renderer`); no streaming renderer ships.

12. **Router integration.** Router agnostic: no router, no adapter. Router-adjacent official packages
    are framework integrations, `@urql/next` 2.0.1 (2026-06-15) and `@urql/solid-start` 0.2.0
    (2026-04-01).

13. **Framework support.** React and Preact share `urql` 5.0.4 (2026-08-21), Vue is `@urql/vue`
    2.1.1 (2026-06-15), plus `@urql/svelte` 5.0.0, `@urql/solid` 1.0.1 (2026-01-25), `@urql/next`
    2.0.1, `@urql/storage-rn` 1.1.2 (2026-01-23); the core is framework agnostic.

14. **Editor tooling.** No first-party language server or VS Code extension; urql's only editor
    statement is that TSDoc is kept in the published packages
    (`docs/api/refocus-exchange.md`). Diagnostics come from external `@0no-co/graphqlsp` 1.17.5 or
    the "GraphQL: Language Feature Support" VS Code extension; urql's docs name neither.

15. **Type inference source.** `TypedDocumentNode` is first class:
    `DocumentInput = string | DocumentNode | TypedDocumentNode<Result, Variables>`
    (`@urql/core` 6.0.3), so codegen output types `data` and `variables`. Documents are passed as
    `args.query` (`useQuery({ query: doc, variables })`) with explicit generics on the hook; `gql`
    takes caller-supplied generics only and does no type-level parsing. The Vue binding's `data` is
    `Ref<T | undefined>` with separate `fetching` / `stale` booleans, so partial data is not
    expressible in the type.

16. **Client bundle size.** urql's own docs claim "Base Bundle Size 10kB (11kB with bindings)"
    (`docs/comparison.md`). Published bundlephobia figures (each package's entry plus its
    dependencies, minified and gzipped, shared dependencies counted per package so they are not
    additive): `@urql/core@6.0.3` 10,313 B, `@urql/vue@2.1.1` 1,753 B,
    `@urql/exchange-graphcache@9.0.1` 9,690 B. Measured here: `createClient, cacheExchange,
    fetchExchange` from `@urql/core` plus `useQuery, useSubscription, useMutation` from `@urql/vue`,
    `vue` external, is **10,851 B gzip** (30,962 B minified); the same entry with graphcache's
    `cacheExchange` replacing core's plus `relayPagination` and `simplePagination` from
    `/extras` is **20,311 B gzip** (59,362 B minified).

**Partial (urql).**
- Fragment masking: Partial, only via the client preset's types-only `useFragment`, with nothing
  enforced by urql itself.
- Fragment diagnostics: Partial, unused-fragment and unused-field checks come from external
  GraphQLSP.
- Normalized cache: Partial, core ships only a document cache and normalization needs the separate
  graphcache exchange.
- Pagination: Partial, shipped helpers exist but they are field-level resolvers with documented
  page-deletion limits and no fragment or component-owned connection API.
- Optimistic temp ids: Partial, layers roll back but no temp-id remap exists, so ids must come from
  the client or from an updater.
- Subscriptions: Partial, exchange and hooks ship but the transport is third-party.
- `@defer`/`@stream`: Partial, core handles both, graphcache handles `@defer` only, and no SSR patch
  streaming ships.
- Persisted queries: Partial, client exchange only.
- SSR: Partial, `ssrExchange` capture and replay only, with no streaming renderer.
- Editor tooling: Partial, no first-party LSP or extension.
- Bundle size: Partial, no official figure and the matrix numbers are not reproducible.

---

## graphql-codegen client preset

1. **Compiler / codegen model.** The `graphql-codegen` CLI 7.4.1 (2026-09-10) writes a directory
   (`preset: 'client'`): `graphql.ts` (all types plus every document constant), `gql.ts` (a
   string-to-document overload map), `fragment-masking.ts`, `index.ts`, and optionally
   `persisted-documents.json`; watch mode is `--watch` and needs `@parcel/watcher`
   ([preset docs](https://the-guild.dev/graphql/codegen/plugins/presets/preset-client),
   [development workflow](https://the-guild.dev/graphql/codegen/docs/getting-started/development-workflow)).
   Nothing is parsed at runtime: generated `graphql(source)` is
   `return (documents as any)[source] ?? {}`, an exact-string lookup; `documentMode: 'string'` emits
   `new TypedDocumentString(...)`, a class extending `String`.

2. **Fragment masking.** Exists, on by default, type-level only: generated
   `FragmentType<T> = { ' $fragmentRefs'?: { [key in TKey]: TType } }`, generated `useFragment` is
   `return fragmentType as any`, and `makeFragmentData` is a cast. `{}` satisfies `FragmentType<T>`
   in strict TypeScript because the brand is optional, so the brand is not a soundness guarantee;
   runtime data is never stripped ([preset docs](https://the-guild.dev/graphql/codegen/plugins/presets/preset-client)).

3. **Colocation and diagnostics.** Colocation is the documented pattern (fragment beside the
   component in the same file). The preset ships no diagnostics: its exports are `preset`,
   `babelOptimizerPlugin`, and `addTypenameSelectionDocumentTransform`. Diagnostics come from
   `@0no-co/graphqlsp` 1.17.5 (`shouldCheckForColocatedFragments` default true, `trackFieldUsage`)
   or `@graphql-eslint/eslint-plugin` 4.4.1 (2026-08-03) with `no-unused-fragments`,
   `no-one-place-fragments`, `no-unused-fields` ([no-unused-fragments](https://the-guild.dev/graphql/eslint/rules/no-unused-fragments)).
   The CLI validates documents at build time and fails hard.

4. **Normalized cache.** None. The preset exports no cache and no client; its only cache text is the
   "Normalized Caches (urql and Apollo Client)" section, which recommends
   `addTypenameSelectionDocumentTransform`.

5. **Lists and connections.** None. The only `connection` token in the preset source is
   `CONNECTION_DIRECTIVE_NAME = 'connection'`, used to strip Apollo's `@connection` when printing
   persisted documents.

6. **Pagination.** None at either level: no `pageInfo`, `cursor`, or `offset` occurrence in the
   preset docs or source, and no pagination helper; `pageInfo` and `cursor` types appear only if the
   schema and document select them.

7. **Optimistic updates and rollback.** None: no API, no doc mention, nothing in the exports. The
   chosen client supplies it (Apollo `optimisticResponse`, urql graphcache layers).

8. **Subscriptions.** Typed operations only: generated `XSubscription` types plus
   `TypedDocumentNode` constants. No transport and no websocket mention in the preset docs.

9. **`@defer` / `@stream`.** `@defer` emits `__meta__: { hash, deferredFields: { Fragment: [fields] } }`
   and types the ref as `Incremental<T>`; `isFragmentReady(queryNode, fragmentNode, data)` is a
   **runtime** predicate shipped in the generated output that reads `__meta__.deferredFields` and
   checks `field in data`. There is no payload merging and no `incrementalDelivery` option, so the
   client must enable defer itself. `@stream` has no support: the directive survives into the emitted
   AST but produces no `__meta__.streamedFields` and no `Incremental` wrapping. Fragment arguments
   (`experimentalFragmentVariables`) are unsupported by the preset; Apollo's `@unmask` is supported
   via `customDirectives: { apolloUnmask: true }` (default false).

10. **Persisted queries.** `presetConfig.persistedDocuments: true` adds `persisted-documents.json`
    keyed `sha256:<hex>` with normalized printed documents as values; the hash is SHA-256 by default
    (`hashAlgorithm` overridable) over the executable document after stripping `@client` and
    `@connection`, operations print with their referenced fragments, the hash is also embedded as
    `__meta__.hash`, and `mode: 'replaceDocumentWithHash'` drops `kind`/`definitions` from operation
    documents ([preset docs](https://the-guild.dev/graphql/codegen/plugins/presets/preset-client)).
    No server half: `@graphql-codegen/persisted-documents` is 404 on npm and the docs state the
    server must resolve the hash.

11. **SSR.** No runtime and no SSR support; nothing to render or hydrate. The only server-adjacent
    content is the Next.js SWC plugin config for bundle-size optimization.

12. **Router integration.** None: no router, Next.js routing, Nuxt, React Router, or Remix
    integration in the docs or exports.

13. **Framework support.** Framework agnostic. The docs' compatibility list is React (Apollo,
    urql, graphql-request, react-query, swr) and Vue (`@vue/apollo-composable`, `villus`,
    `@urql/vue`); the Vue guidance is the preset plus `FragmentType<typeof FilmFragment>` in
    `defineProps` and `useFragment` inside `<script setup>`. Wrapper generators are separate plugins,
    `@graphql-codegen/typescript-vue-urql` 4.0.1 and `@graphql-codegen/typescript-vue-apollo` 5.0.1
    (both 2026-04-19); there is no first-party Svelte client-preset wrapper.

14. **Editor tooling.** `@0no-co/graphqlsp` 1.17.5 (2026-08-21) is the companion TypeScript language
    service plugin (registered under `compilerOptions.plugins`) plus a VS Code extension. Without it,
    generated types alone degrade: `gql.ts` ships `export function graphql(source: string): unknown`
    ("The query argument is unknown! Please regenerate the types."), so an edited document loses
    precision and there is no schema validation of the string until regeneration.

15. **Type inference source.** Generated `graphql.ts` types plus the `gql.ts` overload map keyed on
    the exact source string: identifiers `TypedDocumentNode`, `DocumentTypeDecoration`, `ResultOf`,
    `VariablesOf` from `@graphql-typed-document-node/core` 3.2.0 (typings only, no runtime entry).
    `ResultOf` is not re-exported from `fragment-masking.ts`; it is imported from the core package.

16. **Client bundle size.** The build-time CLI figure is verified: bundlephobia returns
    `@graphql-codegen/cli` 7.4.1 (2026-09-10) at **501,156 B gzip** (1,853,572 B minified, browser
    bundle of the package plus its 35 dependencies). That is build tooling and never ships to an
    app. No published gzip figure exists for the preset's generated runtime; a measurement in this
    session of a generated `src/gql/index.ts` for a 6-operation project (esbuild `--bundle --minify
    --format=esm`, `gzip -9`) gave 1,021 B gzip, which is project-specific and `Unverified` as a
    general figure.

**Partial (client preset).**
- Fragment masking: Partial, type-level only and `{}` satisfies `FragmentType<T>`.
- Diagnostics: Partial, none ship with the preset and unused or unreachable fragments need
  GraphQLSP or graphql-eslint.
- `@defer`: Partial, types plus one generated runtime predicate, no payload assembly or
  incremental-delivery plumbing.
- `@stream`: Partial, the directive reaches the emitted AST with no metadata and no typing.
- Persisted queries: Partial, `persisted-documents.json` and `__meta__.hash` only, with server-side
  resolution left to you.
- Type safety after a document edit: Partial, an unregenerated document degrades to `unknown`
  rather than a precise error.
- Svelte support: Partial, no first-party wrapper and the docs point at an unmaintained community
  plugin.
- Bundle size: Partial, the published figure is the CLI, not app runtime.

---

## gql.tada

1. **Compiler / codegen model.** The TypeScript plugin `gql.tada/ts-plugin` (or the CLI) writes one
   schema/introspection typings file, `graphql-env.d.ts`, which declares `introspection` and merges
   `interface setupSchema`; there are no per-document files
   ([installation](https://gql-tada.0no.co/get-started/installation),
   [typed documents](https://gql-tada.0no.co/guides/typed-documents)). CLI paths include `generate
   output`, `generate turbo`, `generate persisted`, `generate schema`, `init`, `check`, `doctor`,
   `scan`; `turbo` writes one shared `.d.ts` type cache keyed per document string. The runtime still
   parses: `graphql()` calls `parse()` from `@0no-co/graphql.web` 1.3.4 and returns a `DocumentNode`
   (`gql.tada@1.11.3`, `src/api.ts`, published `dist/gql-tada.mjs`), with no cache.

2. **Fragment masking.** Exists, type-level only. The masked reference is
   `{ [$tada.fragmentRefs]: { Name: 'Type' } }` (`src/namespace.ts`), `FragmentOf<T>` is
   `makeFragmentRef<T>`, and `readFragment` is the identity function
   (`return args.length === 2 ? args[1] : args[0]`, `src/api.ts`); `maskFragments` from
   `gql.tada/testing` is also identity. `@_unmask` or `disableMasking: true` removes the brand
   ([fragment colocation](https://gql-tada.0no.co/guides/fragment-colocation),
   [API](https://gql-tada.0no.co/reference/gql-tada-api)).

3. **Colocation and diagnostics.** Fragments can sit beside the component
   ([fragment colocation](https://gql-tada.0no.co/guides/fragment-colocation)). The unused
   co-located fragment warning is `graphqlsp` code 52003,
   `Unused co-located fragment definition(s) "<name>" in <module>`, controlled by
   `shouldCheckForColocatedFragments` (default on)
   ([config format](https://gql-tada.0no.co/reference/config-format#shouldcheckforcolocatedfragments)).
   The numeric codes live only in GraphQLSP source: 52001 semantic validation, 52003 unused
   co-located fragment, 52004 deprecated field, 52005 unused field (`trackFieldUsage`), 52006
   misconfiguration, 52007 mode mismatch, 52008 unknown schema, 52009 dynamic interpolation,
   520100-520103 persisted-document checks.

4. **Normalized cache.** None. The documented API is `graphql()`, `graphql.scalar()`,
   `graphql.persisted()`, `readFragment()`, `initGraphQLTada()` plus testing helpers; caching is the
   client's job ([API](https://gql-tada.0no.co/reference/gql-tada-api)).

5. **Lists and connections.** None. No connection helper exists in the docs or exports; `graphqlsp`
   merely whitelists the directive names `connection`, `refetchable`, `_relayPagination`,
   `_simplePagination` so validation ignores them (GraphQLSP `src/diagnostics.ts`).

6. **Pagination.** None: no pagination or connection helper in the docs tree or source, at either
   the query or the fragment level.

7. **Optimistic updates and rollback.** None: no such API in the docs or exports; mutations only get
   typed results ([writing GraphQL](https://gql-tada.0no.co/get-started/writing-graphql)).

8. **Subscriptions.** No client API and no WebSocket transport. Subscription documents get types;
   the transport belongs to the client (the docs show urql with `enableForSubscriptions`,
   [persisted documents](https://gql-tada.0no.co/guides/persisted-documents)).

9. **`@defer` / `@stream`.** `@defer` is type-level only: `isOptional` treats `include|skip|defer` as
   optional, so deferred fields become `T | {}` (`src/selection.ts`, test
   `src/__tests__/selection.test-d.ts`). No `Incremental`, `hasNext`, or `incremental` identifier
   exists in the package, there is no multipart merge, and no HTML streaming. `@stream` has zero
   mentions in docs or source; `Unverified` whether `graphqlsp` reports an unknown-directive error
   for it, settled by running the plugin or `gql-tada check` on a document using `@stream`.

10. **Persisted queries.** Yes, client side: `graphql.persisted(id, doc?)` returns
    `{ kind: DOCUMENT, definitions, documentId }` (`src/api.ts`), the CLI `gql-tada generate
    persisted` writes a JSON manifest of id to document string
    ([CLI](https://gql-tada.0no.co/reference/gql-tada-cli#generate-persisted)), and `graphqlsp`
    offers a SHA-256 hash code action with outdated-hash diagnostic 520103. No server half: you
    register the manifest with your API ([persisted documents](https://gql-tada.0no.co/guides/persisted-documents)).

11. **SSR.** No SSR or execution runtime. The runtime is document authoring (`graphql()` and
    `readFragment`), and execution, transport, and rendering belong to a GraphQL client; the docs
    mention no SSR.

12. **Router integration.** None. Framework agnostic, integrating only with GraphQL clients and the
    TypeScript language server.

13. **Framework support.** `.ts` / `.tsx` are first class through the TS plugin. For `.vue` and
    `.svelte` the TS plugin "won't be able to run"; the CLI `check` command supports them after
    installing `@gql.tada/vue-support` or `@gql.tada/svelte-support` (both 1.0.3, 2026-06-12), with
    no editor hints ([installation](https://gql-tada.0no.co/get-started/installation#vue-and-svelte-support)).
    The 2024-04-26 devlog calls the CLI-only path experimental; current docs drop the label.

14. **Editor tooling.** `@0no-co/graphqlsp` 1.17.5 (2026-08-21), registered as
    `gql.tada/ts-plugin` (or `@0no-co/graphqlsp` on TS below 5.5): hover, diagnostics, autocomplete,
    quick fixes, find-references and rename for fragments, and the "Extract to fragment" refactor
    ([GraphQLSP](https://github.com/0no-co/GraphQLSP)). It does not run in `.vue` or `.svelte`. The
    in-repo `vscode-graphqlsp` 0.1.0 is `"private": true` and its Marketplace presence is
    `Unverified` (the item 404s).

15. **Type inference source.** Type-level parsing over the `graphql-env.d.ts` introspection type,
    with identifiers `setupSchema`, `setupCache`, `parseDocument`, `initGraphQLTada`,
    `TadaDocumentNode`, `ResultOf`, `VariablesOf`, `FragmentOf`. The docs state "no files are
    automatically generated per GraphQL document" ([typed documents](https://gql-tada.0no.co/guides/typed-documents))
    and warn that type checking slows as documents accumulate, which `gql-tada turbo`
    pre-evaluates against ([workflows](https://gql-tada.0no.co/get-started/workflows)).

16. **Client bundle size.** No official figure, and the matrix's 2,639 B gzip is not reproducible.
    Measured here: an entry re-exporting `{ graphql, readFragment }` from `gql.tada@1.11.3` bundles
    to **2,761 B gzip** (7,736 B minified) and includes `@0no-co/graphql.web` 1.3.4; `graphql` alone
    is 2,746 B and `export *` is 2,816 B under the same method. An independent check reported
    2,765 B for the same entry. What would settle the 2,639 B figure is the exact entry, bundler,
    and compression used for it.

**Partial (gql.tada).**
- Codegen model: Partial, one schema file rather than per-document artifacts, `turbo` adds a
  per-document type cache, and `graphql()` re-parses the string at runtime.
- Fragment masking: Partial, enforced by the type checker only, with `readFragment` and
  `maskFragments` as runtime identities.
- Diagnostics: Partial, the numeric codes are undocumented on the docs site and the co-located
  check only works for call expressions.
- `@defer`: Partial, deferred selections are only made optional in types.
- `@stream`: Partial, no evidence of any support.
- Persisted queries: Partial, client marker, CLI manifest, and editor hash tooling with no server
  half.
- Framework support: Partial, Vue and Svelte are CLI-check only.
- Editor tooling: Partial, `.ts` / `.tsx` only.
- Bundle size: Partial, no official figure.

---

## Corrections to `docs/parity.md`

1. **urql pagination is not "resolvers you write".** `relayPagination` and `simplePagination` ship in
   `@urql/exchange-graphcache/extras` and can be used as resolvers or as `@_relayPagination` /
   `@_simplePagination` document directives; the partial mark stands for the documented limits
   (field-level, page deletion difficult, nodes-or-edges consistency), not for missing helpers
   ([local resolvers](https://github.com/urql-graphql/urql/blob/main/docs/graphcache/local-resolvers.md)).
2. **"graphcache skips `@defer`" is wrong.** graphcache marks deferred fragments (`isDeferred`),
   treats them as optional on read, propagates `hasNext`, and reserves an optimistic layer; only
   `@stream` has no graphcache-specific code, and core merges `incremental[].items` before graphcache
   sees them (`@urql/exchange-graphcache@9.0.1`, `@urql/core@6.0.3`).
3. **gql.tada's `@defer` cell describes the wrong mechanism.** `__meta__.deferredFields`,
   `isFragmentReady`, and `Incremental<T>` belong to the graphql-codegen client preset; gql.tada
   only makes deferred selections optional in the type system (`src/selection.ts`), and has no
   `Incremental` identifier at all.
4. **The client preset's `@defer` cell says "types only", which is imprecise.** Its generated output
   includes a runtime predicate, `isFragmentReady`, which reads `__meta__.deferredFields`; what is
   missing is payload assembly, not the predicate.
5. **gql.tada persisted queries are not `Unverified`.** `graphql.persisted()`, the CLI
   `generate persisted` manifest, and GraphQLSP hash diagnostics 520100-520103 exist; only the
   server half is absent ([persisted documents](https://gql-tada.0no.co/guides/persisted-documents)).
6. **Houdini page mentions `serialize` / `hydrate` for both bindings; only React has them.** The
   Svelte binding emits `load_<QueryName>` helpers and carries no cache snapshot, and `initialValue`
   is an internal store option ([queries](https://houdinigraphql.com/svelte/v3/loading-data/queries/)).
7. **Houdini's reachability diagnostic question is settled: there is none.** The compiler's rule
   list contains no fragment-reachability check, so the Houdini cell should read No with that limit,
   not "not recorded in the notes here".
8. **Houdini fragment pagination is confirmed and is richer than the matrix implies.** Both bindings
   support `@paginate` inside a fragment (`paginatedFragment`, `useFragmentHandle`) with a generated
   `<FragmentName>_Pagination_Query`, subject to a `Node`-like type or configured `resolve`, with
   `@refetchable` disallowed on the same fragment.
9. **Relay is fragment-level pagination only.** Query-level pagination is explicitly unsupported and
   there is no offset helper, so a Relay cell must not read as query plus fragment support.
10. **gql.tada bundle size 2,639 B gzip is not reproducible** (2,761 B measured here, 2,765 B
    independently for the same entry); urql's 10,683 B is 2.7 percent under a 10,851 B measurement of
    the same packages, and 17,986 B with graphcache is below every measurement made here (19,609 to
    21,980 B depending on bundler and entry); the codegen CLI figure, 501,156 B gzip, is verified but
    is build tooling; Houdini's `Unverified` stands, with the settling measurement named above.
