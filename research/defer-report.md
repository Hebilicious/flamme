# `@defer` end to end (and `@stream` on the same transport)

Slice: `slice/contracts`. Scope: `packages/core/**`, `packages/runtime/**`, `packages/vue/**`,
`packages/router/**` (one line, the handle's new members), `apps/pokedex/**`. `docs/**` is untouched:
the page the docs agent must write is at the end of this report.

Verdict in one line: `@defer` compiles, travels over `multipart/mixed`, merges into the normalized
cache at fragment granularity, renders through a `<Deferred>` boundary that falls back while a label
is pending, and leaves every non-incremental path byte-identical; `@stream` reused the whole
transport and needed a list-splice merge plus one extra state rule.

---

## 1. Directive semantics as compiled

Both directives are **real GraphQL the server must see**, so unlike `@loading`/`@list` they stay in
`raw`. They are the third group the §7 introduction describes: pass-through with recorded metadata.

| | `@defer` | `@stream` |
| --- | --- | --- |
| Locations | `FRAGMENT_SPREAD`, `INLINE_FRAGMENT` | `FIELD` whose type is a list |
| Arguments | `if: Boolean = true`, `label: String` | `if: Boolean = true`, `label: String`, `initialCount: Int = 0` |
| In `raw` | yes, verbatim | yes, verbatim |
| In `directives` | recorded on the contributed fields (`@stream` too, next to `@include`/`@skip`) | yes, on the field |
| Artifact metadata | `FragmentSpec.defer` on the spread, `FieldSpec.defer` on every field the inline fragment contributes, and one `Artifact.deferred[]` entry | `FieldSpec.defer` (`kind: 'list'`) + the `deferred[]` entry |
| Nested defers | a defer inside a deferred selection is delivered eagerly by its parent's patch (documented) | — |

`DeferredSpec` (runtime contract, `packages/runtime/src/artifact.ts`):

```ts
export interface DeferredSpec {
  readonly label: string;                 // `label:` or a derived name
  readonly path: readonly string[];       // response-key path: the enclosing object / the list field
  readonly kind: 'fragment' | 'list';
  readonly if?: GraphQLValue;             // evaluated by the client too, so a disabled target is never awaited
  readonly fragment?: string;             // the spread's fragment, when the defer is on a spread
  readonly initialCount?: number;         // `@stream(initialCount:)`, default 0
}
export type DeferredStatus = 'pending' | 'ready';
export type DeferredState = Readonly<Record<string, DeferredStatus>>;
```

Emitting side (`packages/core/src/ir.ts`): the spread's fields are marked with the `DeferredSpec`
(`markSpread`, merged through `mergeFieldSpec`/`mergeFragmentSpec` like `@when`/`@required`), the
inline fragment's fields are marked *on the branch selection too* (so the §9.2 abstract union does not
leave a deferred field required), and `state.deferred` collects one entry per directive in source
order. Labels: the explicit `label:` wins; otherwise the fragment name, or `defer_<path>` /
`stream_<path>`, disambiguated with a numeric suffix so two unlabelled targets can never collide.
Duplicate explicit labels are **FLM1026**.

Schema: `SCHEMA_DIRECTIVE_DEFINITIONS` now injects

```graphql
directive @defer(if: Boolean = true, label: String) on FRAGMENT_SPREAD | INLINE_FRAGMENT
directive @stream(if: Boolean = true, label: String, initialCount: Int = 0) on FIELD
```

so `graphql.validate` accepts a document that uses them (an unknown directive is FLM1007) and the
generated `schema.graphql` lets an editor complete the arguments. Diagnostics: FLM1026 for a
duplicate label, `@stream` on a non-list field, and a non-literal `initialCount`; FLM1008 for either
directive **inside a fragment definition** (a fragment has no request of its own, so the compiler
cannot know which operation's response would carry the patch).

Real excerpt from the frozen golden (`packages/core/test/golden/tree/artifacts/Deferred.ts.golden`):

```ts
    "deferred": [
        { "label": "preview", "kind": "fragment", "path": ["species"], "fragment": "SpeciesPreview" },
        { "label": "flavor",  "kind": "fragment", "path": ["species"] },
        { "label": "chain",   "kind": "list",     "path": ["species", "evolution_chain"], "initialCount": 1 },
    ],
```

and the same document's `raw` keeps both directives exactly as written
(`evolution_chain @stream(initialCount: 1, label: "chain") { … }`, `... @defer(label: "flavor") { … }`).

## 2. The wire format

**Chosen request header** (verified against the 20220824 specification Apollo Client's
`Defer20220824Handler` implements — <https://raw.githubusercontent.com/apollographql/apollo-client/main/src/incremental/handlers/defer20220824.ts>,
which sets `accept: multipart/mixed;deferSpec=20220824`):

```
accept: multipart/mixed; deferSpec=20220824, application/json
```

The parameter selects the **20220824** payload shape. The normal `application/json` fallback is
appended so a server that ignores the parameter still answers a single part. The header is sent
**only** when the artifact declares a defer (`artifact.deferred` non-empty), so every other request is
byte-identical to the pre-defer behaviour.

Real request/response pair, captured from the browser run (`playwright-cli request 5` against
`vite preview`):

```
#5 [POST] http://127.0.0.1:4193/graphql
  status: 200   duration: 1614ms   mimeType: multipart/mixed
  accept: multipart/mixed; deferSpec=20220824, application/json
  content-type: application/json
→ response headers
  content-type: multipart/mixed; boundary="-"
  transfer-encoding: chunked
  cache-control: no-cache
```

and the raw body the fixture writes (a real `curl` capture against the same server):

```
---
content-type: application/json; charset=utf-8

{"data":{"species":{"id":1,"name":"Bulbasaur"}},"hasNext":true}

---
content-type: application/json; charset=utf-8

{"incremental":[{"data":{"evolution_chain":[{"id":1,"name":"Bulbasaur"},{"id":2,"name":"Ivysaur"},{"id":3,"name":"Venusaur"}]},"path":["species"],"label":"chain"}],"hasNext":false}

-----
```

Rules the parser and the merge implement:

* The **first part** is the initial payload (`data`, `errors`, `extensions`, `hasNext`). A response
  that is not `multipart/mixed`, or is not `ok`, goes through the pre-existing JSON path unchanged.
* Every later part is `{ incremental: [{ data | items, path, label?, errors? }], hasNext }`.
* `@defer` patch: `data` is an object of the deferred selection's response keys, merged into the
  object at `path` (`[]` is the document root). `path` is the **enclosing object**, so
  `species { ...F @defer }` patches at `["species"]`.
* `@stream` patch: `items` is the tail of the list, and `path` ends in the index of the first item it
  carries (`["species","evolution_chain",1]`). An index-less `path` (the older/2020 spelling) appends.
* **Both payload shapes are parsed.** The 2024 working draft (`pending: [{id,path,label}]`,
  `incremental: [{id,data|items,subPath?}]`, `completed: [{id,errors?}]`) is resolved through its ids
  and normalized to the same `IncrementalPatch`, so a graphql-js 17 server works without a flag.
* Legacy top-level `{ data, path, hasNext }` parts are read as one patch.

## 3. Runtime: state, merge, error paths

`QueryResult` gains two orthogonal members (still "four independent flags" plus incremental state):

```ts
readonly hasNext: boolean;                       // the transport still has patches for this result
readonly deferred: Readonly<Record<string, DeferredStatus>>;  // label → pending | ready
```

The store starts from `cacheDeferredState(cache, artifact, variables)`: a target is `ready` when the
keys its patch would deliver are *already in the cache*, `pending` otherwise, and `hasNext` is true
while any label is pending. That single rule makes hydration agree with the server's HTML (see §5)
and makes the very first render of a deferred page show the fallback instead of flashing content.

Merge rules (`packages/runtime/src/incremental.ts`):

1. **A patch merges, it never replaces.** `Cache.write` only touches the keys a payload carries, so a
   partial payload cannot delete a field, and a deferred fragment's ` $fragments` marker survives its
   fields arriving. This is the requirement "the reference must exist before the fields do": the
   marker is written by the *read* of the parent record (which exists after the first payload), so
   `useFragment` returns `partial: true` with the fields absent, then `partial: false` once the patch
   lands — asserted at the runtime level and in the app.
2. **Path resolution** walks the artifact selection from `_ROOT_` through the storage's links,
   `evaluateKey(keyRaw, variables)` per step, and a numeric step indexes a link array (a deferred
   fragment inside a list). A path that does not resolve is a *missing path*, never a throw: the write
   is skipped, a DEV warning names the label and path, the target still completes, and `partial`
   reports the absent fields.
3. **`@stream`** resolves the list field, reads the current value through the cache, splices the items
   at the index the server sent (appending when there is no index or the index is past the end, so an
   out-of-order patch cannot make a hole) and writes the whole array back. Links and inline arrays both
   work.
4. **Label attribution** matches the patch's `label` when the server echoed one, otherwise the target
   at that path and kind — so an unlabelled patch still completes the right target.
5. **Completion**: a `@defer` patch completes its label; a `@stream` patch does not, because more items
   may follow — a list target completes on the payload whose `hasNext` is `false`.
6. **`if:` is evaluated client-side too** (`evaluateValue`), so a target the document switched off is
   never awaited, and a store that will not fetch (`enabled: false`, `CacheOnly`, a cached
   `CacheOrNetwork` hit) settles every label at once: nothing is coming.

Decided error paths (each has a test):

| Situation | What happens |
| --- | --- |
| A patch carries `errors` | its `data` is still merged when it has any, and the errors are appended to `result.errors`; `hasNext`/`deferred` follow the patch |
| Patches arrive out of order | each names its own path and is applied independently; two targets, and two elements of one target under a list, do not depend on each other |
| A patch names a path the cache no longer holds | dropped with a DEV warning; the label completes; `partial: true` reports the absent fields |
| The stream is torn (transport rejects mid-body) | patches already merged stay, the failure is appended to `errors`, `hasNext` becomes `false`, and every target that never arrived stays `pending` — with `hasNext: false` that is how the boundary tells "failed" from "still coming" |
| The client is disposed mid-stream | the request is aborted, no further commit lands, the store reports `hasNext: false` with the pending labels still pending |
| The server ignores the directives (one part) | `hasNext` is absent, so `initialDeferredState(..., false)` marks every label `ready` and the boundary renders content |

## 4. Generated types

`Incremental<T>` is exported from `@flamme/runtime` (the graphql-codegen shape, with ` $fragments`
kept required in the partial variant because the marker exists before the fields do):

```ts
export type Incremental<T> = T | {
  [P in keyof T]?: P extends ' $fragments' | '__typename' ? T[P] : never;
};
```

A deferred selection's fields are **optional** in every type that can read them (mode-independent, one
`?` in `renderField`), and each document with defers emits two predicates per label, modelled on
codegen's `isFragmentReady`/`__meta__.deferredFields` pair. Real excerpt, the Pokedex's own generated
`Info` (`apps/pokedex/.flamme/artifacts/Info.ts`):

```ts
export type Info$result = { /* … */
		... @defer(label: "evolutionChain") {
			readonly evolution_chain?: ReadonlyArray<{ /* … */ }>;
		}
}

/** `true` once the incremental data for `@defer(label: "evolutionChain")` has been merged into … */
export function isEvolutionChainReady(result: QueryResult<Info$result>): boolean {
	return result.deferred["evolutionChain"] === 'ready';
}

/** `true` when every key `@defer(label: "evolutionChain")` delivers is present on the object at `species`. … */
export function hasEvolutionChain(
	value: Incremental<NonNullable<Info$unmasked["species"]>>,
): value is NonNullable<Info$unmasked["species"]> & {
	readonly evolution_chain: NonNullable<NonNullable<Info$unmasked["species"]>["evolution_chain"]>;
} {
	return value["evolution_chain"] !== undefined;
}
```

* `is<Label>Ready(result)` answers from the label alone (the label literal is compiler-checked, so a
  typo cannot pass). The artifact module stays **pure data plus types**: no runtime value import.
* `has<Label>(value)` accepts the incremental view (`Incremental<T>`, what a read produces before the
  patch) and narrows it to the loaded one. It is emitted for every target whose fields the document
  can read; a **masked** spread keeps them out of the parent's `$result` by construction, and
  `$unmasked`/`is<Label>Ready` are the two ways to see them.
* The `d.ts` proof runs inside `core:test`'s golden test, which writes the generated tree and calls
  `tsc -p` on a `check.ts` containing the deferred document:

```ts
// @ts-expect-error the deferred inline fragment's field is optional until its patch lands
export const badFlavor: string = deferredSpecies.flavor_text
/** The readiness predicate narrows the optional field back to a present one. */
export function readFlavor(value: DeferredSpecies): number {
  return hasFlavor(value) ? value.flavor_text.length : 0
}
```

The `@ts-expect-error` is a live assertion: removing the optionality makes it unused (TS2578) and the
golden test fails; a `has<Label>` that did not narrow makes `value.flavor_text.length` fail.

## 5. The Vue boundary

```ts
export interface DeferredSource {          // a result, or a handle: both carry these two members
  readonly deferred: MaybeRefOrGetter<DeferredState>;
  readonly hasNext: MaybeRefOrGetter<boolean>;
}
export type DeferredInput = DeferredSource | (() => QueryResult | DeferredSource);

export interface DeferredBoundary {
  readonly status: ComputedRef<DeferredStatus>;
  readonly pending: ComputedRef<boolean>;
  readonly ready: ComputedRef<boolean>;
  readonly failed: ComputedRef<boolean>;   // still pending when the stream is over
}
export function useDeferred(input: DeferredInput, label: string): DeferredBoundary;
export const Deferred: Component;          // <Deferred :result label> default / #fallback
```

```vue
<Deferred :result="query" label="evolutionChain">
  <EvolutionChain :species="species" />
  <template #fallback="{ failed }">…skeleton, or an error hint when failed…</template>
</Deferred>
```

`useQuery`/`useRouteQuery` handles gained `hasNext` and `deferred`; `useFragment` gained `partial`
(the signal a deferred fragment reports before its fields land). A `DeferredSource` with a missing
value is treated as "no incremental target" and renders its content, so the boundary is total.

Granularity: the boundary's computed reads only `deferred[label]` and `hasNext`, so a patch for a
*different* label cannot re-render it, and the parent's data identity is untouched when the spread is
masked. The Vue test counts the page's renders across the patch and asserts it grows by at most one
(the slot flip), while the fragment child re-renders from its own cache subscription.

## 6. SSR decision: **the server waits, the client defers**

The transport resolves the request only after the last patch (`hasNext: false`), so an entry point
that awaits the query — a route loader, or an SSR loader — has the complete result before it renders.
On the client the same transport commits each patch as it arrives, so the boundary renders its
fallback first and the data after. One transport, two observable behaviours, no server-specific mode.

`packages/vue/test/ssr-defer.test.ts` proves both halves with a real `renderToString`:

* the server test awaits the store's `send`, observes the two commits (`{"chain":"pending"}` then
  `{"chain":"ready"}`), renders, and asserts the HTML contains `<ul id="chain">Ivysaur` and **no**
  fallback;
* the no-wait test renders while the stream is open, asserts the server HTML shows the fallback, and
  then mounts the same component on the client and asserts *its* first render is the fallback too —
  which is what keeps hydration consistent.

Hydration of a server-rendered deferred page works because the store's initial state is read from the
cache (`cacheDeferredState`, §3): a payload that already holds the deferred keys starts `ready`, one
that does not starts `pending`, matching whatever the server rendered.

## 7. The Pokedex demonstration

`apps/pokedex/src/pages/[[id]].vue` now defers the evolution chain:

```graphql
species(id: $id, delay: 500) {
  id
  pokedexNumber
  name
  flavor_text
  favorite
  ...SpriteInfo
  ... @defer(label: "evolutionChain") {
    evolution_chain @loading(count: 3) { id ...SpeciesPreview }
  }
  moves(first: 1) @paginate(mode: SinglePage) { … }
}
```

`SpeciesPanel` wraps the chain row in `<Deferred :result="props.result" label="evolutionChain">`, whose
fallback is the three placeholders the panel already drew while loading (plus a failed hint).
`species-types.ts` names the now-optional field (`NonNullable<InfoSpecies['evolution_chain']>[number]`),
and the app's own transport (`src/client.ts`) sends the accept header for a deferred document and hands
a `multipart/mixed` response to `readMultipartResponse`.

Evidence:

* `apps/pokedex/test/deferred.test.ts` — the app mounted at `/1` with the page's own read
  (`loaders: false`) against a transport that splits the fixture payload into the initial part and one
  parked patch. It asserts the **first** paint has the species (`dex-number` = 1, flavour text, no chain
  links, the fallback present), then releases the patch and asserts the chain links are
  `['/1','/2','/3']`, the fallback is gone, and **`infoRequests === 1`**. RED was captured against the
  pre-change tree (`AssertionError: expected false to be true`), GREEN after.
* The fixture server (`apps/pokedex/server/incremental.ts` + `handler.ts`) answers the same wire format:
  `@defer` executes the pruned document first and each target as its own follow-up operation rooted at
  its path (splitting a target under a list into one patch per element), `@stream` slices the executed
  list and sends the tail as `items`. Without the accept header, or without a directive, the response is
  byte-identical to before (asserted). 24 server tests cover it.
* Browser (`playwright-cli -s=defer` against `vite preview` on port 4193, output above): **one**
  `multipart/mixed` request per page load carrying the accept header, `duration: 1614ms` (the fixture's
  500 ms species delay plus the 600 ms `deferDelayMs` the preview server configures), the chain on
  screen as three links (`['/1','/2','/3']`).
* **What the deferred part does visually in the loaded app: nothing.** The generated router loader
  awaits the store's `send`, and `send` resolves after the last patch, so the navigation does not
  complete until the chain has arrived: a MutationObserver over `document.body` recorded exactly two
  states of the chain row across an in-app navigation, `{links: 3, fallback: false, dex: "1"}` →
  `{links: 3, fallback: false, dex: "2"}`, and never a fallback. The deferred *rendering* is visible
  when the page owns its read (the app test above, and `loaders: false` in general), not behind the
  loader. Making it visible in the app as shipped would mean resolving `send` at the first payload and
  having SSR await the stream explicitly; that trade is described under "not done".

## 8. What `@stream` required beyond `@defer`

Shared with `@defer`: the accept header, the multipart parser both ways, the artifact metadata, the
`deferred`/`hasNext` result state, the boundary, the fixture server's multipart writer, and the
`is<Label>Ready`/`has<Label>` helper pair.

New, and only for `@stream`:

1. **A list splice instead of an object merge.** A defer patch writes `data` against the selection at
   its path; an items patch resolves the *field*, reads the current array through the cache, splices at
   the server's index and writes the whole array back (`insertItems`). The generic write path cannot
   express "insert at index": `mergeLinkArray` only appends, and it only appends under
   `@paginate`'s `updates: ['append']`, which a re-fetch would then duplicate.
2. **A second completion rule.** A defer target completes on its patch; a list target completes only on
   the payload whose `hasNext` is `false`, because each `items` patch may be followed by another.
3. **No optionality change.** A streamed list is present from the first payload with `initialCount`
   items, so `FieldSpec.defer.kind === 'list'` deliberately does *not* make the field optional (only a
   fragment defer does); the element count is simply not final.
4. **A server-side slice.** The follow-up document for a stream is the original one; the initial payload
   has the list truncated to `initialCount` and the tail becomes one `items` patch.

Stated limit: the fixture emits `@stream` only for a list whose path does not cross another list (a
streamed list inside a list element would need one patch per element). The **client** merge already
handles index-carrying paths, so such a server would work; the fixture does not produce them.

## 9. RED → GREEN

RED was captured by stashing the implementation (`packages/core/src`, `packages/runtime/src`,
`packages/vue/src`, `apps/pokedex/src`, `apps/pokedex/server/{handler,schema}.ts`, and moving the new
`server/incremental.ts` aside) while keeping every new test file, then running each suite:

```
CORE      Tests  12 failed | 1 passed (13)
          + "FLM1007 src/Page.gql:4:21 Unknown directive "@defer"."
          AssertionError: expected '// GENERATED by @flamme/core …' not to contain 'readonly name: string;'
RUNTIME   Tests  43 failed (43)     TypeError: parseMultipart is not a function
                                    TypeError: applyIncrementalPatch is not a function
VUE       Tests  6 failed (6)       TypeError: useDeferred is not a function
                                    Error: Cannot call text on an empty DOMWrapper.
SERVER    Tests  14 failed | 1 passed (15)   (the planner module did not exist)
APP       Tests  1 failed (1)       AssertionError: expected false to be true
```

The stash was popped, the planner restored, and the same files re-run:

```
GREEN  core    2 files | 21 passed      runtime  1 file | 43 passed
       vue     2 files |  7 passed      server   2 files | 24 passed
       app     1 file  |  1 passed
```

## 10. Gates

Requested list (`--concurrency 1 --force`), exit 0:

```
moon run core:lint core:typecheck core:test core:build \
         runtime:lint runtime:typecheck runtime:test runtime:build \
         vue:lint vue:typecheck vue:test vue:build \
         pokedex:lint pokedex:typecheck pokedex:test pokedex:build
→ Tasks: 21 completed / Time: 3m 37s
   core 289 tests | runtime 482 tests | vue 102 tests | pokedex 148 tests (app + 61 server)
   core 0 warnings 0 errors | runtime 0/0 | vue 0/0 | pokedex 0/0
   coverage: runtime 93.88 stmts / 85.75 branch; pokedex 98.7 / 89.25
```

Repo-wide gate, exit 0:

```
moon run :lint :typecheck :test :build --concurrency 1 --force
→ Tasks: 30 completed / Time: 2m 10s
   core 289 | runtime 482 | vue 102 | router 141 | vite 167 | cli 119 | pokedex 148 tests
   every :lint 0 warnings 0 errors
```

One change outside the feature's files, disclosed: `packages/cli/test/cli.test.ts`'s `--force` case
asserted `stat(artifact).ino` changed, which flakes when the filesystem hands the same inode back after
`--force` deletes the tree (measured: 1 failure in 3 isolated runs, the same inode number each time). It
now damages the artifact and asserts the generated bytes come back, which is what `--force` means and
is deterministic (4/4 green afterwards). No source file in `packages/cli` changed.

Goldens were regenerated from the emitter only (`UPDATE_GOLDENS=1 vitest run --project core golden`):
`schema.graphql.golden` (the two injected directive definitions), `manifest.json.golden` (the new
document and the schema hash), `index.ts.golden`, `ambient.d.ts.golden`, and the new
`artifacts/Deferred.ts.golden`. Every other golden is byte-identical.

## 11. Docs the docs agent must write

A full page, `docs/defer.md` (plus a row in `docs/limitations.md` and the §7 tables).

> # `@defer` and `@stream`
>
> `@defer` and `@stream` are real GraphQL directives, so the server sees them: Flamme keeps them in the
> printed document (like `@include`/`@skip`) and records what it needs to merge the answer.
>
> ## Syntax
>
> ```graphql
> query SpeciesPage($id: Int!) {
>   species(id: $id) {
>     id
>     name
>     ... @defer(label: "evolutionChain") {      # an inline fragment, or …
>       evolution_chain { id ...SpeciesPreview }
>     }
>     ...EvolutionChain @defer(label: "chain")   # … a fragment spread
>     moves @stream(initialCount: 2, label: "moves") { name }
>   }
> }
> ```
>
> `@defer` goes on a fragment spread or an inline fragment, `@stream` on a list field. `if:` (default
> `true`) switches a target off, and a target that is off is never awaited. `label:` names the target
> in the patches; without one the compiler derives a name (the fragment name, or `defer_<path>`), and
> two explicit labels that collide are FLM1026. Neither directive is allowed inside a fragment
> definition: a fragment has no request of its own, so put the directive on the spread in the
> operation. A `@defer` on a field is FLM1007 (`@stream` on a non-list field is FLM1026).
>
> ## What happens on the wire
>
> A request whose document declares one of them carries
> `accept: multipart/mixed; deferSpec=20220824, application/json` and the response is
> `multipart/mixed; boundary="-"`: the initial payload (`{"data":…,"hasNext":true}`), then one part per
> patch, then the terminating boundary. A deferred fragment arrives as
> `{"incremental":[{"data":{…},"path":["species"],"label":"chain"}]}` — the fields merged into the
> object at `path`. A streamed list arrives in pieces: the initial payload keeps `initialCount` items
> and each later part carries the rest as `{"items":[…],"path":["species","moves",2]}`. Documents
> without the directives, and servers that ignore them, are unchanged: one JSON part and `hasNext`
> absent, which Flamme reads as "everything is already here".
>
> ## The result tells you where each part stands
>
> `useQuery(...)` and every other handle expose `hasNext` (the transport still has patches) and
> `deferred`, a `label → 'pending' | 'ready'` record. `useFragment` exposes `partial`, which is true
> while a deferred fragment's reference exists but its fields do not. A document that declares a
> `@defer` starts `pending` when the cache does not already hold the deferred keys, so the first render
> shows your fallback instead of flashing content.
>
> ## The fallback pattern
>
> ```vue
> <script setup lang="ts">
> const query = useQuery(SpeciesPage, { id: 1 })
> </script>
>
> <template>
>   <Deferred :result="query" label="evolutionChain">
>     <EvolutionChain :species="query.data?.species" />
>     <template #fallback="{ failed }">
>       <ChainSkeleton v-if="!failed" />
>       <p v-else>the evolution chain could not be loaded</p>
>     </template>
>   </Deferred>
> </template>
> ```
>
> `<Deferred>` renders its default slot once the label is `ready` and its `#fallback` slot until then;
> the fallback receives `{ pending, failed }`, where `failed` means the stream ended without the data
> (an error, or a server that dropped the selection). `useDeferred(result, label)` gives the same three
> refs (`pending`, `ready`, `failed`, plus `status`) when you would rather branch in script. Because the
> boundary reads only its own label, a patch for another target does not re-render it, and a fragment
> child under it re-renders from its own cache subscription.
>
> ## The readiness helper
>
> Every generated artifact for a document with a defer carries two predicates:
>
> ```ts
> import { hasEvolutionChain, isEvolutionChainReady } from '$flamme'
>
> isEvolutionChainReady(result)            // the label has been delivered
> if (hasEvolutionChain(species)) {        // every field the patch delivers is present
>   species.evolution_chain.length
> }
> ```
>
> `has<Label>` accepts the incremental view (`Incremental<T>`) and narrows it to the loaded one, which
> is what makes a deferred field's `?` in the generated types usable without a cast. The fields a masked
> spread defers are not part of the parent's `$result` at all (that is what masking means); read them
> through the child's `useFragment` or from `$unmasked`.
>
> ## SSR
>
> The server **waits**: the request resolves only after the last patch, so a route loader or an SSR
> loader that awaits the query renders the complete data. A render that does not wait (no loader, or a
> component-owned read that has not settled) renders the boundary's fallback, and hydration agrees
> because the client's first render reads the same cache: deferred keys present → content, absent →
> fallback, then the patches fill it in. There is no server-side streaming of patches.
>
> ## Limits
>
> Incremental delivery is a hint the server may ignore (then everything is `ready` at once). A patch
> whose path the cache no longer holds is dropped with a development warning and its fields stay
> absent. Nested `@defer`s are delivered by their parent's patch. `@stream` is emitted for a list whose
> path does not cross another list. A store that joined an in-flight request shares the leader's
> incremental state.

Also: add a `docs/directives.md` row for `@defer`/`@stream` pointing at the new page; replace the
`docs/limitations.md` row "`@defer` and `@stream` | Not supported" with the residual limits above
(router loaders await the whole stream; no SSR streaming; nested defers eager; `@stream` under a list
in the fixture); mention the accept header in `docs/cache.md`'s transport section; and note in
`docs/ssr.md` that the server waits.

## 12. Deliberately not done

* **No SSR streaming of patches.** Chosen: the server waits. Streaming HTML patches would need a
  server-side store and a renderer protocol no framework ships.
* **`send()` resolves at the end of the stream.** The consequence is that a route loader also waits, so
  the deferral is invisible in the loaded app (measured in the browser, §7). The alternative — resolve
  at the first payload, keep streaming in the background and make SSR await explicitly — needs the
  in-flight dedupe registry to fan patches out to joined stores and a rule for when `fetching` clears;
  the joiner case is already fixed for the current semantics and the demo test proves the two-render
  behaviour for a component-owned read.
* **Nested `@defer`.** A defer inside a deferred selection is delivered eagerly by the parent's patch;
  the fixture server strips nested directives in the follow-up.
* **`@stream` under a list** in the fixture (the client merge supports it) and `@stream(initialCount:)`
  driven type changes (a streamed list's element type is unchanged; only the length is unfinalised).
* **No per-fragment `@defer` in a fragment definition** (FLM1008) and no `label`-less wire echo: an
  unlabelled target is matched by path and kind on the client.
* **No `@defer` on mutations or subscriptions.** The pipeline's incremental path is the query path;
  a mutation's streaming is the spec's separately-declared `MutationOptions.stream`, still unimplemented.
