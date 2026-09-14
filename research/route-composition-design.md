# Route composition: one composed operation per navigation

Design for replacing Flamme's one-request-per-document navigation with one composed
operation, while every document keeps its own artifact for reads and masking.

Implementable as written. Every claim about current behaviour carries a `file:line`.

## 0. The problem, measured

Today a navigation runs one loader per matched record's document.

- `packages/router/src/routes-plan.ts:650-680` (`loadersOf`) gives each record exactly
  one loader, from the record's own primary query document. A layout record and a page
  record are separate records, so a layout document and a page document are two loaders.
- `packages/router/src/define.ts:243-268` materialises those factories into
  `meta.loaders` per record.
- vue-router's loader guard unions every matched record's loader set into one
  navigation set and runs the set concurrently:

  ```
  dist/navigation-guard-Csroba8S.js:182   to.meta[LOADER_SET_KEY] = new Set();
  dist/navigation-guard-Csroba8S.js:188   for (const loader of record.meta[LOADER_SET_KEY]) to.meta[LOADER_SET_KEY].add(loader);
  dist/navigation-guard-Csroba8S.js:201   const loaders = Array.from(to.meta[LOADER_SET_KEY]);
  dist/navigation-guard-Csroba8S.js:205   return Promise.all(loaders.map((loader) => {
  ```

  (vue-router 5.3.1, installed at
  `node_modules/.pnpm/vue-router@5.3.1_.../node_modules/vue-router/dist/`.)
- Each of those loaders calls `client.query` (`packages/router/src/loader.ts:228`), so
  N documents is N requests. `docs/routing.md:475` states the count as "2, one per
  document"; `docs/limitations.md:56` states it for route groups as "1 per record".
- The concurrency lives in the loader guard, not in vue-router's guard queue:
  `dist/vue-router.js:1554-1556` is `guards.reduce((promise, guard) => promise.then(...))`,
  strictly sequential. The `Promise.all` above is the only parallel step, which is why
  composition is enough to collapse the requests.

Comparison targets, checked in the installed/cloned sources:

- **Houdini** keeps one document per layout and one per page and issues them
  concurrently. `packages/houdini/src/router/manifest.ts:188` stores a page's query list
  as `[...newLayoutQueries, pageQuery.name]` (layouts first, page last), and the React
  router plugin builds the same list at `packages/houdini-react/plugin/manifest.go:262-283`
  (`allQueries := clone(newLayoutQueries)` then `allQueries = append(allQueries, pageDoc.name)`).
  `packages/houdini-react/plugin/runtime.go:853-873` emits that list verbatim as the
  page's `documents` map, one artifact import and one variable map per entry.
  `packages/houdini-react/runtime/routing/Router.tsx:856` comments "in order to avoid
  waterfalls, we need to kick off APIs requests in parallel", and `:862-898` calls
  `load_query` for every document with no `await` between iterations. The project's own
  docs state the topology: "All queries in the chain (the page query, the layout query,
  any ancestor layout queries) run in parallel before the route renders"
  (`docs/react/03-loading-data/01-queries.mdx:79`). So a Houdini navigation with a layout
  document and a page document is two requests.
  One nuance that matters for the comparison: Houdini does not refetch a layout whose
  variables did not change. `Router.tsx:833-853` evicts a document only when the
  variables **that document declares** differ, and `:893-898` sends only artifacts that
  are absent from `data_cache`; the default `CacheOrNetwork` policy then resolves a
  cached read without a request (`packages/houdini-core/runtime/plugins/cache.ts:115-125`).
  `e2e/react/src/routes/delayed-loading/test.ts:43-53` asserts it: on a slow page
  navigation the layout's `#chrome` never flips to loading. So Houdini's param-only change
  is one request, and its layout-plus-page navigation is two.
- **Relay** composes fragments into one route query at build time, so one request per
  navigation, with no layout documents at all. The Houdini tree contains no discussion of
  that model (the only Relay mentions are pagination and nullability,
  `docs/svelte/03-loading-data/04-pagination.mdx:10`,
  `docs/shared/_partials/nullability.mdx:43`), so the Relay comparison here rests on the
  stated design rather than on a source citation. This design keeps Relay's request
  topology and Houdini's per-document artifacts.

One Houdini finding is a direct precedent for the mechanism in section 3.4. Houdini
inlines every fragment's fields into its parent document at build time
(`packages/houdini-core/plugin/documents/artifacts/merge.go:248-315`) and then has a child
component read that wider document through the **fragment's own selection**
(`packages/houdini-react/runtime/hooks/useFragment.ts:85-90`), with masking carried as
artifact metadata only (`merge.go:266-287`, `artifacts/selection.go:1221-1226`, and
`print.go` never consults `Visible`). That is the same shape this design uses: one wide
document on the wire, narrower per-document selections for reads.

Houdini also shows what to avoid. Its flattening keys fields by response key and keeps the
first occurrence (`merge.go:179`, `merge.go:527` `local := *f.Field.Clone(false)`), and no
overlapping-fields rule is registered, so two selections of one response key with
different arguments collapse silently. This design reports `FLM3013` instead
(section 2.1).

## 1. What participates

### 1.1 The unit of composition is a route record, not a navigation

"One composed operation per navigation" is implemented as one composed operation per
record: a record's composed document is the merge of its own document with every
ancestor record's document. The runtime then keeps the deepest matched record's
composition, which is a superset of every other matched record's, so the navigation
issues one request (section 3.2).

Composition is per record rather than per navigation because a navigation's matched set
is a runtime fact (`to.matched`, `dist/vue-router.js:710-721`) while the artifact set
must exist on disk before the app runs.

### 1.2 Participants

For a record `R`, with `chain(R)` the records from the root down to `R` inclusive:

- the participants are, in `chain` order, the **primary query document** of each record
  in `chain` that declares one. Each record declares at most one, because
  `loadersOf` returns `[loader]` and reports `FLM3004` when the surface yields several
  (`routes-plan.ts:664-679`).
- a route group is a record of its own with `parent` pointing at the enclosing route
  (`routes-plan.ts:1267-1321`), so its chain includes the enclosing page's document and
  the group's own document. A group's composed document therefore carries both, which is
  what removes the group's second request.
- a record with no document of its own still participates as a carrier: a page with no
  `+page.gql` under a layout that has `+layout.gql` has the non-empty chain
  `[layoutDocument]` and gets a composed loader for it.

### 1.3 A participant that is not a query

Non-query documents never participate. `loadersOf` already filters to
`candidate.document.kind === 'query' && queryOperationName(candidate.document) !== undefined`
(`routes-plan.ts:657-663`), and `loaderOf` re-checks the kind and the operation type
(`routes-plan.ts:604-609`). Consequences:

- a `+layout.gql` that declares only a mutation or a subscription contributes no loader
  today and contributes nothing to the composed document. A record whose whole chain
  holds no query has an **empty chain**, gets no composed loader, and keeps
  `loaders: []` exactly as today (`packages/router/src/routes-module.ts:334-335`).
- a fragment-only `+page.gql` is the same case: no loader, no participant. The compiler
  still emits its artifact; nothing about it changes.
- a group whose document carries no query keeps `FLM3006`
  (`routes-plan.ts:1247-1260`). Composition does not change that diagnostic.

### 1.4 Naming and hashing

The composed operation and the composed artifact share one name:

```
<Name> = Route<Sanitized(recordName)>_<base36(fnv1a32(recordName), 6)>
```

- `Sanitized` replaces every character outside `[A-Za-z0-9_]` with `_`, so `[id]` becomes
  `_id_` and `[[id]]/(types)` becomes `__id___types_`.
- the 6-character suffix is `fnv1a32` over the **record name alone**
  (`crates/flamme-core/src/naming.rs:13,23`; `packages/core/src/naming.ts:14,26`), the
  same construction `cloneFragmentName` uses for fragment-argument clones
  (`packages/core/src/naming.ts:80-86`, `naming.rs:126-128`). Hashing the record name
  only is deliberate: the name must not change when an unrelated route is added, or every
  previously persisted id would drift.
- `Route` + sanitized + `_` + 6 alphanumerics is always a usable TypeScript identifier
  and never a reserved word, so `is_usable_document_name` (`naming.rs:160`) and
  `is_identifier` (`naming.rs:136`) always hold.
- collision with a user document name is `FLM1032` (error), see section 5.2.
- the hash is not a new scheme: the composed document is compiled like any other, so
  `raw` is the printed document and `hash = sha256(raw)`
  (`crates/flamme-core/src/ir.rs:205`, `crates/flamme-core/src/hash.rs:8-17`), the same
  value `client.query` keys the in-flight table by
  (`packages/runtime/src/requests.ts:148-153`) and the same value the persisted manifest
  records (`crates/flamme-core/src/persisted.rs:71`).

### 1.5 A synthetic document with a real artifact module

Two separate questions, two separate answers.

**The document is synthetic.** It has no `.gql` file on disk. The composer builds it in
memory between the route planner and the compiler as a synthetic compiler input:

```ts
interface ComposedDocumentSource {
  readonly name: string;        // §1.4
  readonly raw: string;         // the composed GraphQL text, printed once by the composer
  readonly relativePath: string;// '<runtimeDir-relative>/composed/<Name>.composed.gql'
  readonly absolute: string;    // the same path under <projectDir>, used for messages only
  readonly participants: readonly string[]; // participant document names, chain order
  readonly record: string;      // the route record name this composition belongs to
}
```

It is delivered to the compiler through a new request member (section 4.1), not through
the filesystem: `runtimeDir` must stay outside `include` (`packages/core/src/config.ts`
`FLM2002`, "runtimeDir is inside include"), the walk deletes stale `runtimeDir` files
(`removeStaleArtifacts`, `packages/core/src/generate.ts:904-925`), and a full run makes the Rust session walk the
project itself (`crates/flamme-core/src/session.rs:120-121` `files: Option<Vec<SourceFile>>`),
so an on-disk file would be either rejected or deleted.

A new `DocumentSurface::Composed` variant (`crates/flamme-core/src/extract.rs:41-50`)
marks it. Effects: `FLM1010` (two standalone documents share a basename,
`crates/flamme-core/src/validate.rs:547-586`) skips it, `FLM1019` (unusable identifier)
skips it, and the artifact emitter can tell it apart when it needs to.

**The artifact module is real.** Written by the ordinary path at
`<runtimeDir>/artifacts/<Name>.ts` (`packages/core/src/plugins/artifacts.ts:31-34`,
`crates/flamme-core/src/emit.rs:765`). It must be, because:

- `packages/runtime/src/plugins/fetch.ts:46` sends `query: ctx.artifact.raw`, and
  `packages/runtime/src/client.ts:36-58` defines `hash` as `sha256(query)` and sends it as
  the persisted id. A composed operation is a real operation on the wire.
- `manifest.json` (`crates/flamme-core/src/emit.rs:2398-2470`) and the persisted check
  (`packages/core/src/plugins/persisted.ts:39-56`) enumerate the artifact set; an
  operation that can be sent but is absent from the manifest would break the persisted
  guarantee.
- the generated routes module imports artifacts by the `$flamme/artifacts/<Name>`
  specifier (`packages/router/src/routes-module.ts:162`), which the Vite alias resolves to
  `<runtimeDir>/artifacts/<Name>` (`packages/vite/src/aliases.ts:13-16`). A module that is
  not on disk is `FLM1017`.

It is **excluded from the app's public artifact surface**: not in the `$flamme` barrel
(`emit_index`, `crates/flamme-core/src/emit.rs:2076-2113`) and not in the `.gql` ambient
declarations (`emit_ambient`, `emit.rs:2344-2396`). Both are driven by
`context.documents` in `packages/core/src/plugins/artifacts.ts:36-37`; the filter is
`document.surface !== DocumentSurface::Composed`. It **is** in `manifest.json`, because it
is a real operation.

## 2. Merging rules

The composer produces one query operation whose root selection set is the concatenation
of the participants' root selection sets in chain order, with each participant's root
selections copied verbatim, and whose variable definitions are the merged union
(section 2.2). Fragment definitions are not copied: the composed operation spreads
fragments by name and the existing printer appends every transitively referenced
fragment (`crates/flamme-core/src/ir.rs:1866-1896`, `packages/core/src/ir.ts:1498-1520`).
That keeps fragment handling, `@mask_*`, and the fragment-parity suite untouched.

The composed document is then compiled by the ordinary pipeline: extract, validate, IR,
emit. Composition adds no second IR or printer, and every rule the compiler already
enforces applies to the union for free.

### 2.1 Response-key conflicts

Rule, in order of application:

| case | rule |
| --- | --- |
| same response key, same field name, byte-identical printed arguments | merge recursively; the sub-selections union in first-occurrence order |
| same response key, same field name, different printed arguments | response-key conflict (`FLM3013`) |
| same response key, different field names | response-key conflict (`FLM3013`) |
| different response keys (an alias in one participant, none in the other) | both occurrences are copied; no conflict |
| `__typename` | injected at every non-root level by the IR (`ir.rs:638-641`) and merged idempotently (`merge_selection`, `ir.rs:1631-1637`); an explicit `__typename` in a participant is the same key |

Recursive merge is exactly what the compiler already does inside one document
(`merge_field_spec`, `crates/flamme-core/src/ir.rs:1496-1542`), so identical arguments
merge without new code.

**Aliasing is rejected as a resolution.** When two participants want the same response
key with different arguments, the composed document could rename one occurrence, but the
cache field key is computed from the field name plus arguments
(`computeKey`, `packages/runtime/src/cache/keys.ts:26-36`; `evaluateKey`, `keys.ts:39-88`)
and the participant's own artifact reads the **unaliased** key. An alias in the composed
document would write the cache under a key the participant never reads, so the
participant would miss its own data. Aliasing would also require rewriting the
participant artifact, which would change its hash and defeat "keep per-document
artifacts" (`packages/router/src/loader.ts:70` `readonly artifact`, used as the read
handle at `packages/router/src/query.ts:67`).

**Rejected: dropping one participant and keeping a second request.** A mixed route (some
records composed, some not) has no checkable request-count guarantee and needs a second
runtime code path. The conflict falls the whole route back to today's topology instead
(section 3.5).

Detection: the composer compares the printed argument list, which is the same comparison
`graphql.validate`'s `OverlappingFieldsCanBeMerged` performs
(`crates/flamme-core/src/validate.rs:810-846`, raised as `FLM1007`). The composer reports
`FLM3013` naming both participant files and both declarations, so the message is
actionable; the composed document is then not compiled for that record.

### 2.2 Variables

The composed operation's variable list is the union of the participants'
`VariableDefinition` nodes, in chain order, first occurrence per name. Defaults and type
nodes are copied verbatim from the AST, so no re-printing of a type or default is
involved.

| case | rule | why |
| --- | --- | --- |
| same name, same printed type, no default in either | keep the first | identical either way |
| same name, same printed type, default in one | keep the default | a default makes the variable omittable. `marshalInputs`/`resolveRouteVariables` drop an absent or uncoercible param so the document's default applies (`packages/router/src/variables.ts:266-279`, `loader.ts:188`). Dropping the default would turn today's "falls back to the default" into a missing required variable |
| same name, same printed type, different defaults | keep the first participant's default, warn `FLM3013` | the two defaults disagree; the request can only send one, and the first is the outermost layout's, which is the more stable choice |
| same name, different printed type | composition impossible for the route: `FLM3011` (warning), fall back | there is no type that satisfies both declarations, and coercing one side changes the other side's server-visible argument |
| a variable no participant uses | cannot occur, no rule | an unused variable is `FLM1007` (NoUnusedVariables) at the participant level, so a participant never carries one. The composer never invents a variable |

Route params and `FLM3003` are unchanged and stay per participant:
`loaderOf` warns `FLM3003` when a document reads a variable no param supplies and the
document has no default (`routes-plan.ts:613-631`). The composed loader's own param list
is the deduped union of the participants' `RouteParamSource`s, computed by the existing
`paramSources` (`packages/router/src/variables.ts:230-257`).

### 2.3 `@defer` / `@stream` labels

`FLM1026` requires labels unique within one document
(`crates/flamme-core/src/validate.rs:712-742`: `The @<directive> label "<label>" is used
twice in "<name>"; labels must be unique across a document so a patch can be
attributed.`). Two participants each carrying a label is therefore a real conflict.

- **Explicit labels.** If two participants declare the same explicit label, composition
  is impossible for the route: `FLM3012` (warning) naming both files and the label, then
  fall back. Explicit labels are not rewritten: the label is the author's handle and the
  generated `has<Label>` predicate and `deferred` helpers are keyed by it
  (`crates/flamme-core/src/emit.rs:958-989`).
- **Derived labels.** A target with no `label:` gets a derived name
  (`crates/flamme-core/src/ir.rs:84` `deferred_labels`, `emit.rs:968`
  `deferred_helper_name`). Two participants can derive the same name. The composer
  **rewrites every unlabelled `@defer`/`@stream` in a participant to an explicit
  `label: "<ParticipantDocumentName>_<n>"`**, where `n` is the 1-based index of the
  unlabelled target within that participant in source order. Deterministic, stable per
  participant, unique across the composed document.
  This is safe because patch attribution runs against the **request's** artifact
  (`matchDeferred(specs, patch)`, `packages/runtime/src/incremental.ts:236-251`), which is
  the composed one, and because a participant's own read derives its deferred state from
  the cache rather than from labels (`cacheDeferredState`,
  `packages/runtime/src/incremental.ts:116-133`, and `deferredPresent`, `:145-160`).
  A participant read cannot join the composed request to inherit a live state: the
  in-flight table is keyed by `(hash, variables)` (`requests.ts:148-153`) and the hashes
  differ. `matchDeferred` also falls back to path-plus-kind matching when the server omits
  labels (`incremental.ts:246-250`), so a label-dropping server still works.
- **`@stream(initialCount:)`** is copied verbatim; the same rewrite applies, and the
  literal is checked by `FLM1026` at the participant (`validate.rs:2456-2471`).
- **Two `@stream` targets on one merged field**: the printed document keeps both
  occurrences, the IR keeps one `defer` spec (`ir.rs:1521-1524`), and the composed
  artifact's `deferred` list can then hold two specs with the same path and different
  labels. Both are completed by label, so this is benign. No rule needed.

### 2.4 `@paginate`

At most one `@paginate` across the whole composed document. The compiler already enforces
this per document and reports the second with **`FLM1009`**:

```
crates/flamme-core/src/validate.rs:2399-2413
  ctx.paginated += 1;
  if ctx.paginated == 1 { ctx.first_paginated = Some(response_key.clone()) }
  else { diagnostics.push(DiagnosticInput::error("FLM1009",
    "Document \"{}\" paginates two fields (\"{}\", \"{}\"); only one paginated field per document is supported.", ...)) }
```

Because the composed document is compiled as a normal document, a second `@paginate` from
a second participant fires this automatically. The composer additionally pre-checks the
count across participants so the diagnostic can name both participant files (rather than
the synthetic composed name), and falls the route back. `FLM1008` for `@paginate` inside a
fragment (`validate.rs:2414-2423`) is unchanged: spreads are copied verbatim.

The composed artifact's `refetch` is derived from the single paginated field
(`crates/flamme-core/src/ir.rs:171,212`) and emitted (`emit.rs:696-713`), but nothing reads
it: pagination still runs against the **participant** artifact, because `usePageQuery()`
resolves the participant as its handle (`section 3.3`) and `client.fetchNextPage(artifact,
variables)` (`packages/runtime/src/client.ts:423`) re-sends that artifact. Pagination is
therefore a per-document request, and it is not a navigation request, so the guarantee in
section 3.4 is unaffected. Leaving the field in the composed artifact is deliberate
silence, not a feature.

### 2.5 `@list` names

Names are global and validated once across the project
(`register_lists`, `crates/flamme-core/src/validate.rs:1077-1140`; a name on two element
types is `FLM1012`, `validate.rs:1110-1136`). Composition changes nothing about the name:

- two participants declaring the same `@list(name:)` on the same element type is
  tolerated by the index (`validate.rs:1130-1133` returns early when the type matches), so
  the composed document declares the same list twice and the runtime's list registry,
  which is keyed by name, sees one list. Same behaviour as today with two documents.
- **list operation spreads are deduped.** `...<List>_insert` / `_remove` / `_toggle` are
  resolved by `list_fragment_action` in the IR (`crates/flamme-core/src/ir.rs:659-683`)
  and accumulate one `ListOperation` per spread at a selection path. Copying the same
  operation spread from two participants would emit two identical inserts into the same
  list. Rule: the composer drops a list-operation spread whose `(fragmentName, enclosing
  response-key path)` pair was already copied into this composed document. Spreads at
  different paths are different operations and are both kept.

### 2.6 `@include` / `@skip` / `@required` / `@when`

- `@include` / `@skip` are pass-through directives
  (`crates/flamme-core/src/validate.rs:35` `PASS_THROUGH_DIRECTIVES`) and are copied
  verbatim with their conditions intact. Both occurrences print, so the server applies
  each occurrence's own condition (GraphQL `CollectFields` semantics). The IR's merge is
  stricter: a side with no conditional entry is unconditional and clears the condition
  list (`merge_field_directives`, `ir.rs:1589-1595`). That stricter merge affects only the
  composed artifact's own selection, which only the cache write uses, and the writer
  stores the keys the payload actually carries (`writeSelection`,
  `packages/runtime/src/cache/write.ts:29`), so it cannot store a field the server
  omitted. No rule needed beyond "copy verbatim".
- `@required` merges as a union and forces the merged key non-null
  (`ir.rs:1516-1520`, `as_required` `:1545-1550`). On the composed artifact this only
  changes the composed artifact's generated types, which no app code imports (section
  1.5). The participant keeps its own flag and its own runtime behaviour
  (`packages/runtime/src/required.ts`). Rule: keep the union, report nothing.
- `@when` / `@when_not` are compiler-only on a fragment spread and print as
  `@include` / `@skip` (`docs/directives.md:66-67`). Copied per spread; two participants
  spreading one fragment under different conditions produce two printed spreads, which is
  legal, and the IR unions the `when` lists (`merge_fragment_spec`, `ir.rs:1602-1622`).
- `@mask_enable` / `@mask_disable` never reach the wire: supported directives are stripped
  from `raw` (spec §7.1; `SUPPORTED_DIRECTIVES`, `validate.rs:23-38`). They affect
  `visible` flags in each artifact's own selection and merge as a visibility union
  (`ir.rs:1500-1506`). No interaction with composition.

### 2.7 Directives that cannot be merged

Operation-level directives need one merged value, because there is now one operation.

| directive | rule |
| --- | --- |
| `@cache(policy:)` | one directive on the composed operation, carrying the **maximum** of the participants' effective policies, ordered `CacheOnly < CacheOrNetwork < CacheAndNetwork < NetworkOnly` |
| `@cache(partial:)` | one directive carrying the **OR** of the participants' values |
| `@dedupe` | if exactly one participant declares it, copy it; if two declare different values, the composed operation carries none (the runtime default `match: 'variables'`, `cancelFirst: false`) and the composer warns `FLM3014` |
| `@loading` (definition level) | copied onto the composed operation when any participant has one; field-level `@loading` travels on the copied fields |
| reserved directives (`RESERVED_DIRECTIVES`, `validate.rs:44-57`) | already `FLM1008` at the participant; nothing to merge |

Justification for the policy maximum: `requiresNetwork` returns false only for
`CacheOnly` and for a complete, fresh `CacheOrNetwork` read; `NetworkOnly` and
`CacheAndNetwork` always fetch (`packages/runtime/src/plugins/cache.ts:52-63`). A weaker
composed policy could suppress a request a participant needs, while a stronger one only
costs a request that some participant would have made anyway. `policy_of` and `partial_of`
(`ir.rs:328-352`) give the participants' values.

Justification for dropping a conflicting `@dedupe`: it is a property of a request and
there is now one request. A `cancelFirst: true` copied from one participant would abort
the whole composed request, which is not a behaviour any author asked for.

The composed operation carries no `@cache` copied verbatim from any single participant,
which is what makes the table above necessary rather than optional.

## 3. What the runtime does

### 3.1 Which loader issues the request

One new factory in `packages/router/src/define.ts`, next to `createPageLoader`:

```ts
export function createComposedPageLoader<A extends Artifact<'query'>>(
  client: Client,
  artifact: A,
  params: readonly RouteParamSource[],
  chain: readonly string[],
): RouteQueryLoader<ArtifactData<A>>
```

It is `queryLoader` (`packages/router/src/loader.ts:145`) with the client deduped through
`deduped()` (`define.ts:166-193`), variables from `resolveRouteVariables` over the union
of param sources, and one extra behaviour: the longest-chain arbitration of section 3.2.
Everything else is inherited: the cache subscription (`loader.ts:187-218`), the
first-payload settle for `@defer` (`loader.ts:159-179, 232-243`), the error mapping
(`loader.ts:244-263`), and the `errors: true` opt-in that keeps a failed read from
cancelling the navigation (`loader.ts:265-270`).

The generated module puts that factory in the record's `loaders` array, which
`defineFlammeRoutes` materialises into `meta.loaders` (`define.ts:247`, `:264`), which is
what the guard reads (`dist/navigation-guard-Csroba8S.js:188`). `defineFlammeRoutes`
itself does not change.

### 3.2 Exactly one composed request per navigation

vue-router unions the loader sets of **all** matched records
(`dist/navigation-guard-Csroba8S.js:188`), so if every record carried its composed loader,
a two-level navigation would issue two composed requests. The nested chains are
supersets, so the fix is arbitration, not a static rule:

```ts
// inside the loader body, before any await
register(route, chain);            // sync write to route.meta[COMPOSED_KEY]
await Promise.resolve();           // let every sibling loader register in the same tick
if (!ownsLongest(route)) return view.value;   // a longer chain covers this one
```

Why this is deterministic: `Promise.all(loaders.map(...))` (`navigation-guard-Csroba8S.js:205`)
invokes every loader body synchronously in matched order. `loaders` is
`Array.from(to.meta[LOADER_SET_KEY])`, a `Set` filled by iterating `to.matched` in order
(`navigation-guard-Csroba8S.js:188`), and `defineBasicLoader`'s `load` reaches
`Promise.resolve(loader(to, ...))` with no `await` before it
(`dist/experimental/index.js:991`), so each loader's synchronous prologue, including
`register`, runs in matched order before any body resumes. The owner is the longest
chain, and the longest chain in a matched set is the deepest record's, whose participant
list is a superset of every other matched record's by construction
(`chain(R) = chain(parent(R)) + own documents`, section 1.2). A losing loader sends
nothing and returns its own cache view; it has already called `attach()`, so its cache
subscription exists if something later reads through it.

`route.meta` is the right place because vue-router builds a fresh merged meta object per
navigation (`dist/vue-router.js:721`, `mergeMetaFields`, `:802-804`), which is exactly
what the loader plugin itself relies on for `LOADER_SET_KEY`
(`navigation-guard-Csroba8S.js:182-183`).

This removes any dependence on static analysis of vue-router's matcher. In particular the
ambiguous cases (a catch-all child whose `:pathMatch(.*)*` can match the parent's own URL;
a layout whose own path is also claimed by a sibling index record,
`routes-plan.ts:1108-1116`) are handled by arbitration rather than by a guess.

If a route is not composed, its record keeps today's `loaders` array and no composed
loader exists, so nothing arbitrates and nothing changes.

### 3.3 What the per-document loaders become

They are materialised into `meta.pageLoaders` instead of `meta.loaders`, unchanged in
every other respect, including their cache policy.

The mechanism already exists. `FlammeRoute.unattachedLoaders` is "the loader factories the
record keeps but the navigation guard must not run", and `defineFlammeRoutes` materialises
it into `meta.pageLoaders` (`define.ts:261-268`). `usePageQuery()` reads
`meta.pageLoaders[0]` **before** `meta.loaders[0]` (`packages/router/src/auto.ts:209-221`).
So:

- the document loaders are not in the guard's set and never run during navigation;
- `usePageQuery()` still resolves the record's **own** document as its artifact, because
  `loaderOfRecord` prefers `pageLoaders` and `useRouteQuery` then reads
  `loader.artifact` (`packages/router/src/query.ts:67`). Masking is therefore preserved:
  a page component reads the page's artifact and cannot see the layout's fields.
- `useRouteQuery().refetch()` and `loadNextPage()` still send the participant artifact
  (`packages/vue/src/query.ts:334` sends `NetworkOnly`; `client.ts:423` sends the
  pagination request), so per-document refresh remains available.

**Why not `CacheOnly`.** A document loader's policy is left alone. `requiresNetwork`
returns false for `CacheOrNetwork` on a complete, fresh read
(`packages/runtime/src/plugins/cache.ts:52-63`), so after the composed write the
component-level read costs no request. Keeping the policy also preserves today's
behaviour for a component mounted with a cold cache (a unit test, an app that bypassed the
guard, a server render that skipped it): it fetches, as it does now. Forcing `CacheOnly`
would silently return `null` there.

One consequence must be reported at build time: a participant whose artifact bakes
`NetworkOnly` or `CacheAndNetwork` always fetches, so a component-level read of it after
the composed navigation issues a second request. That is `FLM3014` (warning), naming the
document and the route.

Layout components keep reading their document with `useQuery(Chrome)` as they do today
(`apps/docs/src/pages/+layout.vue`, "this read finds the cache warm on every navigation").
After composition the cache is warm from the composed write instead of from the layout's
own loader, and the read is still free.

### 3.4 The cache write, and the guarantee

The composed request is an ordinary `client.query` of the composed artifact, so the cache
plugin writes the whole composed selection (`cache.ts` `afterNetwork` ->
`writeDocument`). The cache is normalized: records are keyed by `Type:id` and fields by
`computeKey`/`evaluateKey` (`packages/runtime/src/cache/keys.ts:26-88`), and a participant
read traverses its own selection from `_ROOT_`
(`packages/runtime/src/cache/read.ts:58`). A participant therefore finds its own fields
because the composed selection contains a merge-compatible occurrence of every field it
selects, which is true by construction (the composed selection is the union, section 2).

` $fragments` markers are written by the same composed write for every spread the composed
selection carries, so `useFragment` and `readFragment` are unaffected
(`packages/runtime/src/artifact.ts:328-341`).

**Guarantee.** A completed navigation of a route that composes issues exactly one GraphQL
request from Flamme's route machinery: the composed one. Revalidating a route the cache
already answers issues zero, because `requiresNetwork` is false for a complete, fresh
`CacheOrNetwork` read. Component-level traffic is outside the guarantee and unchanged:
`useQuery`, `useMutation`, `useSubscription`, `refetch()`, `loadNextPage()`, and any
loader an app exports from a route component (vue-router adds those from `record.mods`,
`navigation-guard-Csroba8S.js:189-197`).

Two mechanisms keep the count honest:

- a composed loader is idempotent for identical `(hash, variables)` through
  `deduped(client)` (`define.ts:166-193`), which matters because vue-router can ask the
  same record's loader twice for one navigation (`record.meta[LOADER_SET_KEY]` keeps what
  a previous navigation put there, described at `define.ts:156-160`);
- a losing composed loader (section 3.2) returns without a request.

Today's counts in `docs/routing.md:475` and `docs/limitations.md:56` become: one, and the
per-document numbers survive only for routes that fail to compose and for
`routing.compose: 'document'`.

### 3.5 When composition is impossible

Per record, all-or-nothing. `planComposition` returns for each record either a composed
document or a fallback. A fallen-back record's generated entry is **byte-identical to
today's**: `loaders: [document loaders]`, no `unattachedLoaders`, no composed artifact
import. The runtime needs no new path, because a fallen-back route is a route from the
current release.

The author sees one warning naming the record, both participant files and the offending
declaration (section 5.2). A warning, not an error, because each participant is valid on
its own and the fallback is correct; failing the build would make a previously working
project uncompilable. `flamme check` reports it, so CI can promote it to a failure if a
project wants the guarantee enforced.

## 4. The compile/runtime interface

### 4.1 What the compiler emits, and what changes to get there

New request member, additive in both directions:

```ts
// packages/core/src/generate.ts, GenerateOptions
readonly routeDocuments?: readonly ComposedDocumentSource[];   // §1.5

// packages/core/src/rust-backend.ts, the native request (both `compile` and `compileProject`)
readonly routeDocuments?: readonly {
  readonly name: string;
  readonly relativePath: string;
  readonly absolute: string;
  readonly raw: string;
}[];

// crates/flamme-core/src/session.rs, SessionRequest
pub route_documents: Option<Vec<SourceFile>>,   // appended to `sources` after the walk
```

The Rust session appends them to `sources` (`session.rs:143-300`) before extraction, so
the composed documents are validated, IR'd, emitted and manifested exactly like
discovered ones. `packages/core/src/generate.ts`'s TypeScript pipeline appends them to
`extraction.documents` at the same point, so the oracle and the native compiler see the
same input; that is the whole parity obligation for this feature.

Pipeline order changes only where composition is on. Today
(`packages/vite/src/codegen.ts:93-112`) it is `generate(...)` then `generateRoutes(...)`.
With composition:

1. `extraction = await extractProject(config, {})` (already reused by `runCodegen`)
2. `plan0 = planRoutes({ config, projectDir, runtimeDir, files, documents: extraction.documents })`
   with `artifacts` omitted, because the artifact list does not exist yet
3. `composition = planComposition(plan0, extraction.documents, config)`
4. `result = await generate(config, { routeDocuments: composition.documents })`
5. `plan = planRoutes({ ..., artifacts: result.artifacts.map((a) => a.name) })`, which is
   what restores `FLM3002` (`routes-plan.ts:1373-1385`). `planRoutes` is pure and cheap
   (`routes-plan.ts:5-7`), so planning twice is the cheapest way to keep `generate()`'s
   single-pass contract.
6. `emitRoutesModule(plan, composition)`

Composed artifacts and the incremental cache: `can_reuse` compares the document's own
`raw` and the bytes of every fragment it reaches (`session.rs:683-708`). The composed
source text is derived deterministically from the participants' texts, so a participant
edit changes the composed text and forces a rebuild; a fragment edit is covered by the
existing fragment fingerprint even though the composed text is unchanged. No new cache
key is required, and no composed artifact can be reused after a participant changed.

Emit routing: the composed documents flow through `emit_tree_filtered`
(`emit.rs:2592`) and therefore get artifact modules; `emit_index` and `emit_ambient` skip
`DocumentSurface::Composed`; `emit_manifest` and the persisted plugin include them.
Stale composed modules are deleted by the existing stale sweep
(`removeStaleArtifacts`, `packages/core/src/generate.ts:904-925`) as long as the composed
names are part of the file set the run reports, which they are because they are emitted
like any artifact.

### 4.2 Artifact fields the router reads

The router reads only what any loader reads, plus the record's chain:

| field | read by | use |
| --- | --- | --- |
| `raw` | `packages/runtime/src/plugins/fetch.ts:46` | the request body |
| `hash` | `requests.ts:148-153`, `client.ts:36-58` | in-flight dedupe key, persisted id |
| `rootType`, `selection` | `cache.subscribe` (`loader.ts:192-213`), cache write | the cache read and write |
| `input` | `marshalInputs`, `resolveRouteVariables` | variable marshalling and defaults |
| `policy`, `partial` | `client.query`, `loader.ts:244` | the merged policy of section 2.7 |
| `deferred` | `incremental.ts:116-160, 236-251` | patch attribution, `hasNext` state |
| the chain | `createComposedPageLoader`'s `chain` argument | arbitration, section 3.2 |

`Artifact` (`packages/runtime/src/artifact.ts:26-72`) gains **no** field. The chain lives
on the generated record, not on the artifact, because the artifact contract is frozen
(D2) and the chain is a routing fact.

### 4.3 `createPageLoader` and `FlammableRoute`

- `createPageLoader(client, artifact, params, policy?)` (`define.ts:118-130`) is unchanged
  and keeps being generated for the document loaders.
- `createComposedPageLoader(client, artifact, params, chain)` is new (section 3.1) and is
  generated only for composed records.
- `FlammeRoute` (`packages/router/src/define.ts:46-101`, the type the prompt calls
  `FlammableRoute`) gains one optional field:

  ```ts
  /** Participant document names, chain order. `undefined` when the record does not compose. */
  readonly composedChain?: readonly string[] | undefined;
  ```

  and one optional meta member `meta.composed: true`, written by `defineFlammeRoutes`,
  for observability and for `usePageQuery()`'s error text. `meta.flamme`, `meta.loaders`,
  `meta.pageLoaders`, `parent`, `segment`, `layout` and `redirect` are untouched.
- `defineFlammeRoutes` gains one line: it reads `composedChain` only to set
  `meta.composed`. It does not otherwise consume the chain, because the generated `load:`
  closure already closes over it.

### 4.4 The config switch

```ts
// packages/core/src/config.ts, RoutingConfig
readonly compose?: 'route' | 'document';
```

Validated in `assertRouting` (`packages/core/src/config.ts:385-424`):
`assertOneOf(compose, 'routing.compose', ['route', 'document'])`. Default resolved in
`resolveRoutingConfig` (`packages/router/src/routes-plan.ts:313-322`).

**Default: `'route'`.** Justification:

- one request per navigation is the product claim this work exists to make, and a
  non-default feature ships undogfooded and unproven in the app that matters;
- the persisted manifest is generated by the same compile that emits the artifacts
  (`packages/core/src/plugins/persisted.ts:39-45`, `crates/flamme-core/src/persisted.rs:118-152`),
  so flipping the default does not require hand-editing operation ids. It requires
  re-running codegen, re-committing the manifest, and redeploying the server's allowlist.
  `docs/agents-and-ci.md:482` already documents the CI gate that keeps the committed
  manifest current;
- the escape is exact: `routing.compose: 'document'` reproduces the current generated
  modules byte for byte, which is the documented answer for a project with a frozen
  server-side allowlist.

Additivity is preserved in both directions, which is the part that needs to be stated
precisely: a new generated module read by today's `@flamme/router` still works, because
today's `defineFlammeRoutes` already materialises `unattachedLoaders` into
`meta.pageLoaders` (`define.ts:261-268`) and today's `usePageQuery()` already prefers
`pageLoaders` (`auto.ts:213`). The composed loader lands in `meta.loaders` and runs; the
document loaders land in `pageLoaders` and are read. No field of `FlammeRoute` or
`FlammeRouteMeta` is required for that to hold.

## 5. Migration and the docs

### 5.1 What changes for an existing app

Source changes: none. `routing.compose` defaults to `'route'`.

Generated changes after the next codegen run:

- `<runtimeDir>/artifacts/Route<...>.ts` files appear, one per composing record.
- `<runtimeDir>/routes.ts` gains those imports, moves each record's document loaders into
  `unattachedLoaders`, and keeps `records`, `pages` and `pageQueries` in their current
  shapes.
- `<runtimeDir>/manifest.json` gains the composed operations, so their ids change.
- `$flamme`'s barrel and `ambient.d.ts` are unchanged: composed artifacts are not app
  API.

Operator actions: re-run codegen; re-commit `persisted.json` if it is committed
(`flamme generate --persisted`, `docs/agents-and-ci.md:482`); update a server-side
operation allowlist; or set `routing.compose: 'document'` to keep today's operations.

Behaviour that does not change: `usePageQuery()` returns the calling record's own
document (`auto.ts:141-194`); masking is unchanged; `refetch()` and `loadNextPage()` send
the participant artifact; layout components keep reading their document with
`useQuery`; a page or group with `NetworkOnly` still fetches when its component reads it.

### 5.2 Diagnostics

New codes, all in the existing namespaces (route-table findings are `FLM3001`-`FLM3010`,
`docs/errors.md:104`; `FLM1031` is the deprecation warning):

| code | severity | message (template) | raised when |
| --- | --- | --- | --- |
| `FLM3011` | warning | `The route "<record>" composes "<a>" and "<b>", which declare $<name> as <T1> and <T2>; the route keeps one request per document (FLM3011). Rename one variable or give the two documents the same type.` | same variable name, different printed type across participants |
| `FLM3012` | warning | `The route "<record>" composes "<a>" and "<b>", which both use the @<directive> label "<label>"; the route keeps one request per document (FLM3012). Rename one label, or drop the explicit label so the compiler derives one.` Related: the two declaration sites. | duplicate explicit `@defer`/`@stream` label across participants |
| `FLM3013` | warning | `The route "<record>" composes "<a>" and "<b>", which both select the response key "<key>" for different fields or arguments ("<left>" and "<right>"); the route keeps one request per document (FLM3013). Alias one of the two selections.` Related: both declaration sites. Also raised for two different defaults on one variable. | response-key conflict, or two conflicting variable defaults |
| `FLM3014` | warning | `The route "<record>" composes "<doc>", whose @cache policy is <policy>; a component-level read of it after the navigation issues its own request (FLM3014). Change the document to CacheOrNetwork, or read it through the route loader.` Also raised for two participants declaring different `@dedupe` values. | a participant is `NetworkOnly`/`CacheAndNetwork`, or `@dedupe` conflicts |
| `FLM1032` | error | `The composed document name "<name>" collides with the document "<file>"; rename that document (FLM1032).` | a user document already owns the composed name |

Existing codes the composer deliberately reuses, with the participant file as the
location:

- `FLM1009` (error), a second `@paginate` (`validate.rs:2404`).
- `FLM1026` (error), a duplicate label that escaped the composer's own check, as defence
  in depth (`validate.rs:724`).
- `FLM1007` (error), the GraphQL merge rule (`validate.rs:810-846`), if a conflict reaches
  validation.

Safety net: the composer's checks are for message quality. Every composed document is
still compiled through the ordinary pipeline, so a rule the composer did not model cannot
silently produce a broken artifact. If the composed compile reports any diagnostic the
composer did not, that diagnostic is re-reported at the record's page file with the
composed document name and participant list appended, and the record falls back to
per-document loaders. This is why the composed document needs no source-offset mapping
back into its participants: no composed diagnostic is ever shown as a position inside the
synthetic file.

### 5.3 `@flamme/router`'s loader surface after

```ts
// @flamme/router/auto: one new export
export { createComposedPageLoader } from './define.js';
export type { FlammeRoute } from './define.js';          // unchanged shape + composedChain

// @flamme/router: unchanged
export { queryLoader, createRouteLoaders, useRouteQuery, useRouteLoaders, routeLoadersKey,
         prefetch, prefetchFragment, QueryLoaderError, DataLoaderPlugin, reroute };

// @flamme/router/codegen: two new exports
export { planComposition } from './compose-documents.js';
export type { RouteComposition, ComposedDocumentSource } from './compose-documents.js';
```

`QueryLoaderOptions`, `RouteQueryDefinition`, `QueryLoader`, `RouteQueryLoader`,
`QueryDefinitionOptions` and `RouteLoaders` are unchanged: the composed loader is the
same shape, which is what lets the guard, `useRouteQuery` and `usePageQuery` treat it as
an ordinary loader.

### 5.4 Documentation claims, and the check each one needs

Four claims, each with the test that proves it and nothing weaker.

1. **One request per navigation, for every route that composes.** Proof: a counting
   transport (`docs/routing.md:471` describes the existing one) over a generated fixture
   with a root `+layout.gql`, a nested `+layout.gql`, a page `+page.gql` and a route group
   `(types)/+page.gql`: assert exactly 1 request, and assert that the layout component's
   `useQuery(Chrome)` and the page's `usePageQuery()` both resolve without adding one.
   Second assertion in the same test: navigating back and forward adds 0.
2. **Per-document reads and masking survive.** Proof: extend the existing masking suite
   with a fixture where the layout selects `site { name }` and the page selects
   `site { name tagline }`; assert the page's `data` has no layout-only field, assert the
   layout's `useQuery` sees the server's value, and assert `useFragment` on a
   page-colocated fragment still resolves through the composed write. This is the claim
   that would break first if composition ever replaced the participant artifact as the
   read handle.
3. **A conflict degrades to today's topology, loudly.** Proof: a fixture whose layout and
   page select the same response key with different arguments. Assert the build emits
   exactly `FLM3013` at both participant files with no error-severity diagnostic, and
   assert the navigation issues exactly 2 requests carrying the two participant hashes.
   The same test runs with `routing.compose: 'document'` and asserts no `FLM3013` and the
   same 2 requests, which is the escape hatch's proof.
4. **Persisted ids are the composed operation's, and CI notices drift.** Proof: a test
   that reads the emitted `artifacts/<ComposedName>.ts`, computes `sha256(artifact.raw)`,
   and asserts equality with the entry in `persisted.json`; plus the existing
   `flamme check --persisted` gate (`packages/core/src/plugins/persisted.ts:42-55`)
   against a fixture whose page document changed while the committed manifest did not,
   asserting `FLM1025`.

A fifth claim that must **not** be written yet: anything about `@defer` across
participants settling correctly on a real multipart transport. See section 7.

## 6. Cost

Estimates for one engineer, in days. "d" is a working day.

| # | step | est. |
| --- | --- | --- |
| 1 | `routing.compose` config, `assertRouting`, `ResolvedRoutingConfig`, `RoutePlan` fields | 0.5 |
| 2 | `planComposition` skeleton: chain computation from `parent` links, per-record composed-vs-fallback decision, `FLM3013`-style conflict detection over root selections | 1.0 |
| 3 | The composer proper: AST union, variable merge, argument comparison, label rewrite, list-operation dedupe, policy/partial/`@dedupe` merge, deterministic printing, operation naming (`fnv1a32` + sanitize), `FLM1032` | 2.5 |
| 4 | Pipeline reorder in `packages/vite/src/codegen.ts`, `routeDocuments` through `GenerateOptions`, `rust-backend.ts` and `SessionRequest`, `DocumentSurface::Composed` in both backends | 1.5 |
| 5 | Emit routing: composed modules, `emit_index`/`emit_ambient` filter, manifest inclusion, stale sweep | 0.5 |
| 6 | Runtime: `createComposedPageLoader` with arbitration, `composedChain` on `FlammeRoute`, `meta.composed`, `emitRoutesModule` (`unattachedLoaders`, composed import, registry typed from the record's own document) | 1.5 |
| 7 | Parity fixtures and the composed-document parity test (Rust vs TS: identical `raw`, identical `hash`, identical diagnostics) | 1.0 |
| 8 | Request-count suite, conflict fixtures, fallback fixtures, masking extension | 1.0 |
| 9 | Diagnostics table, `docs/routing.md`, `docs/errors.md`, `docs/limitations.md`, migration notes | 0.5 |
| | **total** | **10** |

**Riskiest step: 3**, and specifically the interaction of deterministic printing with
parity. Everything downstream assumes the composed document is byte-stable and that the
Rust and TypeScript backends agree on its `raw` and therefore its `hash`. A one-character
divergence is not a cosmetic bug: it changes the persisted id, splits the in-flight table
key and breaks `flamme check --persisted`. The variance is real because the composer
builds text in TypeScript while `raw` is re-printed by each backend
(`packages/core/src/ir.ts:1498`, `crates/flamme-core/src/ir.rs:1868`), so any argument
comparison that is sensitive to whitespace or node identity can pick a different
occurrence on each side.

**The test that de-risks it first:** a golden parity test, written before the rest of step
3, over one fixture route tree with a three-document chain (two layouts and a page) that
includes: a shared response key with identical arguments, an aliased duplicate, a shared
variable with a default in one participant, an unlabelled `@defer` in two participants,
one `@include`, and one `@list`. The test runs `flamme generate` once per backend and
asserts (a) byte-identical `raw` for every composed artifact, (b) identical `hash`, (c)
identical diagnostics including codes, messages and locations, (d) identical bytes across
two consecutive runs of the same backend. If that passes, naming, printing, hashing and
diagnostic remapping are proven together; if it fails, it fails on the smallest possible
fixture, before the runtime work exists to obscure the cause.

Second test to write early, because it proves the product claim rather than the
plumbing: the step 8 request-count test on the single-layout-plus-page fixture. It is the
smallest thing that can falsify "one composed operation per navigation", and it needs
steps 2, 4 and 6 to exist, so it is the natural first integration target.

## 7. Left to follow-up

Stated with the reason each is not settled here.

1. **`@defer`/`@stream` across participants on a real multipart transport.** The design's
   label rewriting and the cache-derived participant state are argued from
   `incremental.ts:116-160` and `:236-251`, but no test in this repo drives a
   multi-participant composed document through `network/sse.ts` or the multipart path. A
   measurement is needed (does the page's boundary show its fallback, does the layout's
   deferred field fill in, does `hasNext` settle). No design decision is expected to
   change; the claim is simply not provable from the code alone.
2. **SSR snapshot contents and size.** The composed write widens what the server render
   puts in the cache, and `packages/vue/src/ssr.ts` serializes the cache. Snapshot
   versioning is unaffected: it is a compiler-major check raised by `Cache.hydrate`
   (`packages/runtime/src/cache/index.ts:368-370`, `SnapshotVersionMismatchError` with
   `FLM4005` at `packages/runtime/src/errors.ts:136-138`). But the snapshot grows to the
   union. This needs a
   measurement and a decision about trimming, which is a serialization question rather
   than a composition one.
3. **Hand-written routes.** `composeFlammeRoutes` (`packages/router/src/compose.ts`) merges
   records at runtime, so a hand-written record has no build-time composition and keeps
   per-document loaders. Extending composition to hand-written records would need a
   GraphQL printer in the browser bundle, which `@flamme/router/auto` exists to avoid
   (`packages/router/src/auto.ts:26-31`). Deliberately out of scope.
4. **`@list` operation dedupe across participants.** Section 2.5 gives the rule; it
   should be confirmed against the list manager with a test where two participants spread
   `...Favorites_insert` at different paths, because the list registry's behaviour under
   two operations in one payload is the part I inferred from
   `crates/flamme-core/src/ir.rs:659-683` rather than observed.
5. **Stale composed artifacts when a route disappears.** `emit_tree`'s stale sweep covers
   `runtimeDir` (`removeStaleArtifacts`, `packages/core/src/generate.ts:904-925`), and the composed names
   are part of the emitted file set, so deletion should follow. The first stale-set test should
   cover deleting a `+layout.gql` and assert its composed module is gone.
6. **A composed document for a route with exactly one participant.** One participant needs
   no merge, so composition could be skipped and the participant's artifact used directly
   as the guard's loader. That saves an artifact per single-document route, but it changes
   the request topology for single-document routes when a second participant appears
   later (the loader would move from "the document" to "a composed document", changing the
   persisted id). Emitting a composed document uniformly keeps ids stable as routes grow,
   which is worth more than the artifact count. Recorded here because it is a real trade,
   not because it is open.
