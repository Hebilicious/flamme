---
title: "Limitations"
---

# Limitations

This page lists what v1 does not do. Every item is either a declared design gap or something found in the
code that is declared but not wired. Each states what happens today and what it would take. The
"Landed" table is the exception: it records surfaces that were once gaps and are now implemented, so
no row on this page is stale.

A gap on its own is half the picture. [Comparison with other clients](/parity) puts every row here
next to Houdini, urql, graphql-codegen's client preset and gql.tada, so a limitation reads as a
difference from the alternative rather than as an absolute.

## Declared v1 limitations

| Limitation | Behavior in v1 | Why, and what it would take |
| --- | --- | --- |
| Fragment-level pagination | `@paginate` inside a fragment definition is rejected at compile time with `FLM1008`, and the message names the companion document it would generate, `<FragmentName>_Pagination_Query`. Query-level pagination works and is what the Pokedex uses. | A paginated fragment needs a generated companion query artifact, a per-slot subscription and a page store composable. The naming is reserved now so enabling it later changes no generated path or type name. |
| Editor language-service plugin (LSP) | Not shipped, and deliberately not on the roadmap. `vue-tsc` and `vize check` are the type authorities. | `vue-tsc` ignores `compilerOptions.plugins`, so an editor-only mechanism would be invisible to CI: the same document could pass in the editor and fail the build. An LSP is also editor sugar an agent cannot consume, and this project's reviewers are agents. The investment went into the non-interactive surfaces instead: `flamme check --json`, `flamme explain`, `flamme refs`. Revisit only on funded human-DX demand. |
| The `@defer` first-payload path, and SSR streaming | The directives are implemented client-side (see the "Landed" table), and a route loader resolves at the **first payload of its own response**: the navigation commits while the patches are still on the wire and each patch repaints the same store. What is left is on the runtime side, and it is specific: `parseMultipart` emits a part only when the delimiter that follows it arrives, so the loader cannot resolve before the server starts writing the patch (the Pokedex fixture writes one empty part after the initial payload so the demonstration is possible at all); `deferredPresent` counts a missing `@loading(count:)` field as a delivered key, so a store created after the first payload reports the label `ready` and `<Deferred>` renders its **default** slot, which is why the `#fallback` slot does not render for that page; and a store that joins an in-flight request copies the leader's result once, so it does not see per-patch commits. There is no server-side streaming of HTML patches either, so a server render still waits for the whole response. A nested `@defer` is delivered eagerly by its parent's patch. `@stream` is emitted for a list whose path does not cross another list, and a streamed list's element type is unchanged. `@defer`/`@stream` inside a fragment definition is `FLM1008` (a fragment has no request of its own), and a duplicate label is `FLM1026`. | Three runtime changes plus the store join, all named in `research/parity-router-report.md`; a first-payload signal on `client.query` would let the router drop its transport wrapper. SSR streaming of HTML patches would need a server-side store and a renderer protocol no framework ships, which is why the chosen semantics are "server waits, client defers". |
| Persisted-query transport | Shipped, with a server contract. The compiler writes `.flamme/persisted.json` (`flamme generate --persisted`), the runtime sends Apollo's APQ shape (`createClient({ persistedQueries: true })`) and retries once with the full document on `PersistedQueryNotFound`, and `flamme check --persisted` fails CI with `FLM1025` when the committed manifest is missing or stale. What is missing is the **server** side: nothing here registers ids with a GraphQL server or serves the manifest. The Vue plugin also forwards a fixed set of client options and does not include `persistedQueries`, so a Vue app passes a client it built or a `createClient` factory. See [Persisted queries](/persisted-queries). | The client half is the half a client library owns. For a server, either enable Apollo-style APQ or load `persisted.json` in the request pipeline and reject a document whose `sha256(raw)` is not in it; [the server contract](/persisted-queries#the-server-contract) lists the five steps, including the not-found retry and the refusal that turns APQ into an allowlist. |
| A named document's basename must be unique across the project | A page surface declares one **primary** query document (the `+page.gql` of its directory, or the `Page` export of its `+page.ts`) plus any number of named ones, `+page.<handle>.gql`, each with its own loader. The named file is still a document filename, so `FLM1010` rejects two files that share a basename: two routes that each declare `+page.moves.gql` are an error today, even though the handle is scoped to its route. Two **primary** documents on one surface are `FLM3004`; a directory that declares both `+page.gql` and `+page.ts` is `FLM1030`. | The convention's pattern (`+page.*.<ext>`, `+layout.*.<ext>`) needs the `indexProject` basename exemption that the exact `+page.gql` / `+layout.gql` names already have. Nothing else about the multi-document convention is missing. |
| Catch-alls are top-level | `404.vue` and `[...rest].vue` always produce a **top-level** record with the route's own absolute path, so they match every path in the app rather than the subtree they sit in. | vue-router only matches a `*` parameter at the end of a path, so nesting a catch-all under a layout produces a record that never matches, which is worse than a flat one. A subtree's not-found page needs an explicit guard or the explicit API. |
| A root layout with no index page redirects `/` | `/` redirects to the root page that owns a static spelling: a static sibling, a sibling layout, or a dynamic page at its variable default (`[[id]].vue` with `$id: Int! = 1` is `/1`). A root page whose only spelling is dynamic **and** has no default leaves the layout with no record: the page becomes top-level and renders the layout through `meta.layout`, and the generator warns `FLM3001`. | Both are consequences of vue-router's own matching. A pathless layout with no index child cannot be the record for `/` on its own, and `meta.layout` is the escape that keeps the page rendering its layout. Give the root either an `index.vue` or a defaulted dynamic page to avoid the warning. |
| No validator for an unmarked value | A `@mask_disable` spread and a fragment on a non-addressable embedded type write no ` $fragments` marker, so `<Name>Prop`'s validator rejects them and the generated `$key` type rejects them too. A child of such a parent takes the parent's own type (`$unmasked`). | The validator checks that a real `{ parent, variables }` reference exists, which is exactly what `useFragment` needs. Accepting an unmarked value would mean accepting an object that cannot resolve to a record. This is a property of masking rather than of the descriptors, and it is stated in the emitted module's own JSDoc. |
| Reserved directives | The set in [directives.md](/directives) is rejected with `FLM1008`. | Each one changes what is fetched or written. Silently ignoring one would under-fetch. |
| Second cache backend | None. `InMemoryStorage` only. | The storage interface is internal, so a backend can be added without touching the cache facade. |
| Devtools | No Vue DevTools panel. | The data a panel needs (record, fragment key, subscribers) already exists in the subscription registry. |

## Landed (rows replaced, not carried)

Six rows used to sit here claiming a placeholder router, a placeholder app shell, unwired Pokedex
codegen, an unemitted persisted-query manifest, no agent-facing compiler queries and reserved
`@required`/`@when`. All six are implemented, and a stale row on this page is worse than a missing
one, so they are replaced by what the code now does. Six more surfaces followed, and the table now
carries them too: `@optimisticKey`, the list positions and `@listTarget`, the subscription transport,
the awaited SSR read, named documents beside a page's primary query, and lazy route components. The
table also carries the surfaces that were removed rather than fixed:

| Area | State | What exists |
| --- | --- | --- |
| `@flamme/router` | Implemented. | Filesystem routing with automatic loaders (`createFlammeRouter`, `usePageQuery`, `defineFlammeRoutes`, `createPageLoader` from `@flamme/router/auto`; the conventions and emitters from `@flamme/router/codegen`) plus the explicit `createRouteLoaders`, `queryLoader`, `useRouteQuery`, `prefetch`, `prefetchFragment`, `QueryLoaderError`, `reroute` and a re-exported `DataLoaderPlugin`. A page may declare several documents (one loader each, read by handle or index) and a generated record lazy-imports its page and layout components. `apps/pokedex` has no hand-written route table: `src/pages/**` is the route table and `src/main.ts` is one `createFlammeRouter` call. See [routing.md](/routing) and [router.md](/router). |
| `apps/pokedex` UI | Implemented, 122 tests. | The full app: `flamme.config.ts`, `src/client.ts`, `src/pages/+layout.vue`, `src/pages/[[id]]/+page.gql` (the page's query), `src/pages/[[id]].vue` (the page component, which reads it with `usePageQuery()`), `src/documents/Favorites.gql`, 18 components under `src/components/`, and the generated route table carrying the `Info` loader. The seven acceptance behaviours in `spec/spec.md` §14.1 are exercised by `test/integration.test.ts`. See [tutorial-pokedex.md](/tutorial-pokedex). |
| Pokedex codegen wiring | Implemented. | `apps/pokedex/package.json` has a `codegen` script (`flamme generate`) whose output is `.flamme/**`; `test`, `typecheck` and `build` in this repository run it first. `.flamme/` is generated and gitignored. |
| Persisted-query manifest | Emitted. | `flamme generate --persisted` writes `.flamme/persisted.json` (`format`, `version`, `idRule: "sha256(raw)"`, `operations: [{ id, name, type, body }]`) and `flamme check --persisted` fails when it is missing or stale. The runtime's APQ mode is `createClient({ persistedQueries: true })`. |
| Agent-facing compiler queries | Implemented. | `flamme check --json`, `flamme explain <Document>` (or `--fragment <Name>`) and `flamme refs <Fragment>`; `@flamme/core` exports the underlying `explainDocument`, `explainDocumentOf`, `findReferences`, `findFragmentReferences` and the persisted-manifest helpers. See [agents-and-ci.md](/agents-and-ci). |
| Inline documents in a component | Removed, for queries. | A page query is a route contract, so it is declared in `+page.gql` or `+page.ts` where the router can find it; a query written in a component is `FLM1027`. A fragment is declared inline in the component that reads it, and a mutation or a subscription may be declared inline as well, because no route owns them. |
| Filesystem routing | Implemented. | `src/pages/**` is the route table; a page's loader is generated from its `+page.gql` or its `+page.ts`, attached to the route in `meta.loaders`, and read with `usePageQuery()`. Params become variables by name, coerced from the document's own variable types. The CLI path is covered by `flammeRoutesPlugin()`. See [routing.md](/routing). |
| Runtime prop descriptors | Emitted. | `.flamme/props.ts` carries `is<Name>Key(value)` and `<Name>Prop` per fragment for `defineProps(...)`, backed by `hasFragment` from `@flamme/runtime`. See [fragments.md](/fragments). |
| `@required`, `@when` / `@when_not` | Implemented. | `@required` makes a nullable field non-null in the generated types and writes `FieldSpec.required`; the null a missing value produces bubbles to the marked-nullable parent, with `partial: true` and a DEV warning (an abstract parent reads `REQUIRED_MISSING_TYPENAME` instead). `@when`/`@when_not` gate a spread's fields on a boolean variable at read time, and `raw` prints the equivalent `@include`/`@skip`. See [directives.md](/directives). |
| `@defer`, `@stream` | Implemented client-side. | Both directives compile and stay in the printed document, because the server must see them; `Artifact.deferred` records every target and the transport asks for incremental delivery (`accept: multipart/mixed; deferSpec=20220824, application/json`). Each patch merges into the normalized cache, `useQuery`/`useRouteQuery` expose `hasNext` and `deferred`, `useFragment` exposes `partial`, and `<Deferred :result label>` plus `useDeferred(input, label)` render a fallback until a label is ready. Each target also gets an `is<Label>Ready(result)` predicate, and `has<Label>(value)` when the target's fields are reachable from an unmasked type. A route loader resolves at the **first payload of its own response**, so the navigation commits and the page paints while the patches are still on the wire, and each patch repaints the same store; the runtime residue that keeps the `#fallback` slot from rendering is in the table above. SSR is "server waits, client defers": the request resolves after the last patch, so an awaiting loader renders complete data, and the client hydrates from the same cache state. The residual limits are in the table above. |
| `@optimisticKey` | Implemented. | `id @optimisticKey` marks the field that will hold a created record's server id; the compiler writes `FieldSpec.optimisticKey` and `Artifact.optimisticKeys` and the emitter carries both into the artifact. The runtime stamps `@@optimistic:<n>` into an unresolved optimistic payload, writes the record, its list membership and its links under it, and on confirmation remaps the record and every reference to the server id, with the confirmed values winning. A rollback drops the temporary record; a confirmation that leaves the key unresolved, or whose temporary record is gone, is reported with a DEV warning. `isOptimisticId` and `OPTIMISTIC_ID_PREFIX` are exported so an app can render a pending row. See [directives.md](/directives). |
| `@append`, `@prepend`, `@listTarget` | Implemented. | The spread's own `@append` / `@prepend` decides the insert position whatever `defaultListPosition` says (`'last'` and `'first'`); `@listTarget(name: "ListName")` pins a list-operation spread to a list declared somewhere in the project and makes its target `single`, and `FLM1016` reports a name nothing declares. See [directives.md](/directives). |
| Subscription transport | Shipped. | `createWebSocketTransport` speaks `graphql-transport-ws` over the platform `WebSocket` with `createClient({ subscribe })`: reconnection with exponential backoff and full jitter, resubscription of every open subscription under its original id, subscriptions queued while the socket is down, `NetworkError` (FLM3001) for a socket that is gone for good (wrapped as `SubscriptionTransportError`, FLM3004, by the plugin), operation errors delivered on the result without closing the socket, and `dispose()`. No new dependency. See [errors.md](/errors). |
| Awaited SSR read | Shipped. | `useAwaitedQuery` awaits a document's request during `setup` on the server, so `renderToString` renders the data and the client hydrates from the payload with no second request; on the client it is `useQuery` unchanged. It is for a document no route loader covers. `QueryHandle.settled()` is the primitive underneath. See [ssr.md](/ssr). |
| Several documents per page | Implemented. | One primary query document per surface plus any number of named ones: `+page.<handle>.gql` (and `+layout.<handle>.gql`), handle `[A-Za-z0-9_]+`. Each named document gets its own generated loader, ordered after the primary one, and is read with `usePageQuery({ document: '<handle>' })`. See [routing.md](/routing). |
| Lazy route components | Implemented. | A generated record imports its page and layout components with a dynamic `import()`, and `defineFlammeRoutes` wraps each in `defineAsyncComponent`, so a route is a separate chunk. The loader factories stay eager, so `meta.loaders` is complete before the first navigation. See [routing.md](/routing). |

## Declared but not wired

These are surfaces the code declares but does not use (for `MutationOptions.stream`, the declaration is
in the spec rather than the code). They are safe to rely on only after they are wired.

| Surface | State |
| --- | --- |
| Fragment arguments | Standard GraphQL does not allow arguments on a spread, and `@arguments`/`@with` are reserved (`FLM1008`). `FragmentSpec.arguments` exists but the compiler always writes `{}`. `cloneFragmentName(name, args)` and `canonicalJson(value)` are exported from `@flamme/core` for a future clone-naming scheme, but no compiler path calls them. |
| `Artifact.operations` | Declared as `readonly ListOperation[]`, never written by the emitter. Only `FieldSpec.operations` (from a mutation payload's list pseudo-fragments) is produced. |
| `Artifact.stripVariables` | Always emitted as `[]`. |
| `InputObject.runtimeScalars` | Always emitted as `{}`. |
| `ListSpec.includeListID` | Declared and documented as reserved for `@includeListID`, which is `FLM1008`. It is never `true` in v1. `FieldSpec.required`, `FieldSpec.abstractHasRequired`, `FieldSpec.optimisticKey` and `Artifact.optimisticKeys` are no longer in this group: `@required` and `@optimisticKey` write them. |
| `MaskedFieldReadError` (`FLM4007`) | Exported with the JSDoc "throws in DEV; returns `undefined` in production", but thrown nowhere in `packages/runtime/src`. A masked read omits the field, so the parent sees `undefined` at runtime and a type error at compile time. |
| `FrozenSnapshotError` (`FLM4008`) | Exported with the JSDoc "throws in every build", but thrown nowhere in `packages/runtime/src`. The code itself is not dormant: `@flamme/vue` reuses `FLM4008` for the server-side "one client per SSR request" warning (`client.ts`). |
| `MutationOptions.stream` | `spec/spec.md` §5.1 declares `readonly stream?: boolean` ("streamed into the layer when the response arrives with `hasNext`"), but the runtime's `MutationOptions` (`client.ts`) has no such field and nothing reads one, so a caller cannot pass it. Either the field is implemented or §5.1 drops it. |
| `CacheMessage` `kind: 'refetch'` | Consumed by the query plugin, which re-sends with `NetworkOnly`, but emitted by nothing in the runtime. |
| `AnalyzerReason` `'vize-not-installed'` | Declared in the Vite analyzer, never returned by any branch. The reachable reasons are `forced-vize`, `forced-vue-compiler`, `vize-installed`, `vize-not-in-plugin-list` and `vize-load-failed`. |
| `ConfigError` code `'FLM2002'` | Part of the class's code union, but no `ConfigError` is thrown with it. Schema failures throw `SchemaError`. |

## Behavioral gaps

| Gap | Detail |
| --- | --- |
| Incremental compilation still validates the whole project | An incremental run reuses per-file extraction and per-document IR, so an edit on a 400-document corpus costs 145-190 ms instead of the 549 ms a full warm run costs. The residue is `validateProject`, which re-validates every document (53-59% of the tick), the directory walk plus the mtime check (24-28%), and the write of the changed files. The compiler's share of a real loop is small: 29 ms against a 9-11 s `vue-tsc` run and a 4.7 s production build. | Making validation incremental is the first item in the compiler's own performance notes (`research/compiler-perf-report.md`), and every option there stays in TypeScript. |
| Only `.gql` gets an ambient declaration | `ambient.d.ts` declares `declare module '*/<Name>.gql'` for non-fragment documents. Importing a `.graphql` file has no ambient declaration. |
| `GraphQL<...>` is not a document surface | A `GraphQL<...>` type reference with type arguments in a script block is `FLM1022`. A bare `GraphQL` reference is ignored. Use a `.gql` file or a `graphql()` template. |
| CLI command set | `generate`, `check`, `explain`, `refs` and `init`. `commands/report.ts` and `commands/project.ts` are internal helper modules, not commands. |
| Deep imports beyond the declared entries are unsupported | `@flamme/core` declares `.` and `./sfc`; `@flamme/router` declares `.`, `./auto` and `./codegen`; the other four packages declare only `.`. Helpers exported from a module but not re-exported from one of those entries are not reachable through a supported import. |
| Registry availability | `@flamme/cli` is `"private": true` with no publish configuration, so `npx flamme` only works with the package installed or linked in the workspace. |
| Compiler plugin `validate` runs per IR document | The `CompilerPlugin.validate` hook is invoked once per compiled document and only when no earlier error diagnostic exists, so a plugin cannot see a project that already failed extraction or validation. |

## Pokedex fixture divergences

- The fixture dataset has 151 species and 38 moves. The source Houdini example described 151 species and
  165 moves. The fixture generator is an independent reimplementation with its own fixed seed, so the
  move set differs by design.
- The React example's `types: { SpeciesMove: { keys: ['name'] } }` is a verified no-op in this codebase:
  `SpeciesMove` has no `name` field and no document selects one. Correct move paging rests on the page
  cache, not on that entry.
- The fixture resolver throws `GraphQLError("No Pokémon found with id <n>")` for an out-of-range id. There
  is no configurable error-injection hook for transport or HTTP failures.

## Related pages

- [architecture.md](/architecture) for how the pieces fit together.
- [parity.md](/parity) for the same gaps measured against Houdini, urql, the client preset and
  gql.tada.
- [concepts.md](/concepts) for the vocabulary these rows use: loader, page query, route query.
- [persisted-queries.md](/persisted-queries) for the manifest, the wire shape and the server
  contract.
- [errors.md](/errors) for the codes and classes named here.
- [router.md](/router) for the adapter's API and its install order.
- [tutorial-pokedex.md](/tutorial-pokedex) for the app these behaviours are verified against.
