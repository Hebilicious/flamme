# `houdini-vue` — design specification

Status: definitive design for the PoC at `apps/pokedex`. Binding decisions live in `spec/decisions.md`
(cited as D1–D11); requirements live in `spec/requirements.md` (cited as REQ-x.y). Every claim about
Houdini's behaviour is sourced from `research/*.md` with a report-section anchor. Terms that carry a
precise meaning in this document are defined in `spec/glossary.md`.

Conventions used below:

* `$houdini` is the runtime alias; `.houdini/` is the generated directory (same names as Houdini so our
  artifacts can be diffed against its golden files, per D2). This is a naming decision taken here; the
  research report leaves the name open and warns that `$graphql` collides with the common local binding
  `graphql` and `.graphql/` collides with the file extension `[extraction-and-vite.md §Naming convention]`.
* "artifact" = one generated `.ts` module describing one operation or fragment (D2).
* `readonly` in a type means the value is frozen (`Object.freeze`) or never mutated after construction.

---

## 1. Overview

### 1.1 The problem

Vue has no fragment-first GraphQL client. Every mainstream Vue binding hides fields in the *type system*
only: Apollo Vue's `useFragment` resolves an entity through `cache.identify()` and never reads a fragment
selection, `@urql/vue` has no fragment concept at all, villus has no fragment concept, and both gql.tada's
`maskFragments` and graphql-code-generator's generated `useFragment` are identity functions
`[vue-graphql-prior-art.md C1]`. Type-only masking is defeated by a cast, does not survive a refetch, and
gives no per-fragment reactivity. The two clients that do enforce masking at runtime do it by **projection**:
Relay reads `{__id, __fragments, __fragmentOwner}` and traverses the child's reader AST
`[vue-graphql-prior-art.md D1]`, and Houdini re-reads through its normalized cache with the fragment's own
selection `[fragments-first-class.md D]`. Neither has a Vue binding.

### 1.2 The model

Three commitments, in priority order:

1. **Compiler-first.** Documents are discovered in application source at build time, validated against the
   schema, compiled into artifact modules, and the source tag is rewritten to an artifact import. Nothing
   parses GraphQL at runtime; the browser never sees document text. This is REQ-2.1 and D7, and it removes
   the failure class where query identity depends on `print(document)` at runtime
   `[vue-graphql-prior-art.md C3, D3, D4]`.
2. **Fragment-first.** A fragment is the unit of data dependency, declared next to the component that reads
   it, spread by name from any parent document, and readable only by that component. Masking is enforced at
   runtime by `cache.read({ mask: true })`, which returns the parent's own selected fields plus the
   ` $fragments` marker and nothing else (D2, D3, REQ-2.2, REQ-2.3).
3. **Normalized cache as the single source of truth.** Everything reactive reads from one normalized,
   record-keyed, layered cache. Query results, fragment reads, pagination pages, mutation payloads and SSR
   hydration are all views over it; the router loader is a *seed*, not a copy (D4, D9).

### 1.3 Architecture

```
 1  document surfaces            ┌──────────────────────────────────────────────────────────┐
 2  graphql(``) · <gql> · .gql ─►│ @houdini-vue/core — compiler (framework-agnostic)         │
 3                               │ walk → extract offsets → Babel scan → validate → name →   │
 4                               │ print+hash → emit artifact(.ts)+types+tsconfig+manifest   │
 5                               └───────────────────────────┬──────────────────────────────┘
 6  @houdini-vue/vite: transform (tag → artifact import)      │  .houdini/artifacts/<Name>.ts
 7  @houdini-vue/cli:  same pipeline for CI                   ▼
 8  component  ◄── composables ◄──────── Client ──────► DocumentStore ──► plugin pipeline
 9     ▲           @houdini-vue/vue   @houdini-vue/runtime   (start|beforeNetwork|network|
10     │                 │                                     afterNetwork|end|cleanup)
11     │            shallowRef snapshot                              │
12     │                 │  ▲                                        ▼
13     │         (identity-gated computed) └── subscription ──► Cache: InMemoryStorage +
14     └──── re-render only when a fragment snapshot changes ◄──── layers, lists, pages, stale
15  @houdini-vue/router: loader/prefetch seeds the same cache (cache is the source of truth)
```

Data flow in one line: `document → compiler → artifact → Client → DocumentStore → cache → subscription → shallowRef → computed → component`.

### 1.4 Scope of v1

In: the six package layout of §2, the artifact format of §3, the compiler of §4, the runtime and cache of
§5–§6, the directive set of §7, the Vue API of §8, type generation of §9, the Vite/CLI/Vize integration of
§10, the router adapter of §11, the error taxonomy of §12 and the PoC of §14.

Out of v1 (declared and rejected with a clear compile error rather than silently ignored): `@defer`/`@stream`,
persisted-query manifests, subscriptions over `graphql-ws` beyond a pluggable `subscribe` transport, an
editor language-service plugin (D7 forbids it as the primary mechanism because `vue-tsc` ignores
`compilerOptions.plugins` `[extraction-and-vite.md D.2]`), and a second cache backend.

---

## 2. Package layout

### 2.1 Packages, exports, dependencies

| Package | Vue-aware | Runtime peer | Exports (public surface) |
|---|---|---|---|
| `@houdini-vue/core` | no | none | `defineConfig`, `loadConfig`, `resolveConfig`, `HoudiniVueConfig`, `ResolvedConfig`, `compileProject`, `validateProject`, `emitProject`, `SchemaIndex`, `loadSchema`, artifact types (`Artifact`, `SubscriptionSelection`, `FieldSpec`, `FragmentSpec`, `DirectiveSpec`, `RefetchSpec`, `PaginationSpec`, `ListSpec`, `LoadingSpec`, `InputObject`, `GraphQLValue`), `printDocument`, `hashDocument`, `fnv1a32`, error classes |
| `@houdini-vue/core/sfc` | compiler-only | `@vue/compiler-sfc` (optional), `@vizejs/native` (optional) | `analyzeVueSfc`, `SfcScriptBlock`, `SfcCustomBlock`, `SfcAnalyzer`, `createVueAnalyzer`, `createVizeAnalyzer` |
| `@houdini-vue/runtime` | no | none | `Client`, `createClient`, `ClientConfig`, `TransportFn`, `ClientPlugin`, `RequestContext`, `QueryResult`, `QueryLifecycle`, `DocumentStore`, `Cache`, `CachePolicy`, `InMemoryStorage`, `CacheSubscriptions`, `ListManager`, `StaleManager`, `GarbageCollector`, `Pending`, `PendingValue`, `LoadingType`, `isPending`, `fragmentKey`, `FragmentReference`, `marshalInputs`, `extractPageInfo`, `cursorHandlers`, `SerializedCache`, plugin factories (`cachePlugin`, `queryPlugin`, `fragmentPlugin`, `mutationPlugin`, `subscriptionPlugin`, `fetchPlugin`, `throwOnError`) |
| `@houdini-vue/vue` | yes | `vue@3.5.42` | `createHoudini`, `HoudiniVue`, `HOUDINI_KEY`, `useHoudini`, `useQuery`, `useFragment`, `useMutation`, `useSubscription`, `QueryHandle`, `FragmentHandle`, `MutationHandle`, `SubscriptionHandle`, `HoudiniOptions`, `HoudiniApp` |
| `@houdini-vue/vite` | yes (bundler layer) | `vite@8.3.0` | `houdiniVue(options)`, `HoudiniVuePluginOptions`, `runCodegen`, `virtualIds` (`\0houdini-vue:block`), `VIRTUAL_MODULE_ID` |
| `@houdini-vue/cli` | no | none | `run(argv, io)`, `generate`, `check`, `ExitCode`, `CliIo` (bin: `houdini-vue`) |
| `@houdini-vue/router` | yes | `vue-router@5.x` (pinned exact) | `queryLoader`, `prefetch`, `QueryLoaderOptions`, `HoudiniLoader` |

Example app: `apps/pokedex` (`@houdini-vue/pokedex`, `layer: application`).

### 2.2 Dependency direction

```
core/sfc ──► core            (@vue/compiler-sfc | @vizejs/native: optional peers, lazy import)
runtime  ──► core            (type-only import; erased at build)
vue      ──► runtime, vue    (vue is a peer, never bundled)
vite     ──► core, core/sfc, vite (peer)
cli      ──► core, core/sfc
router   ──► runtime, vue-router (peer)
pokedex  ──► vue, router, vite (dev), cli (dev)
```

Rules enforced by lint and by review:

1. **No cycles.** `core` has zero workspace dependencies. `runtime` imports `core` with `import type` only,
   so a published `runtime` bundle never contains compiler code.
2. **`core` must not import `runtime`.** The artifact types live in `core`; `runtime` re-exports them
   (`export type { Artifact, … } from '@houdini-vue/core'`) so app code has one import site for types.
3. **`runtime` must not import `vue`.** This is what keeps REQ-2.9 honest: the lifecycle, the cache and the
   subscription registry are plain TypeScript, and `@houdini-vue/vue` is the only place a `ref` exists.
4. **`vue-router/experimental` is imported in exactly one file**, `packages/router/src/loader.ts`
   (D9, `[router-loaders-and-rstore.md A.9]`).

Framework-agnostic packages: `core`, `core/sfc` (compiler-only, it never touches the Vue runtime), `runtime`,
`cli`. Vue-specific: `vue`, `vite`, `router`.

### 2.3 Package manifests (deltas from the scaffold)

The scaffold already provides the six package directories, `moon.yml` per project, `layer`, `tags`, and the
`vitest.config.ts` projects. Specified deltas:

| Project | Change |
|---|---|
| `packages/core` | add deps `graphql@16.x`; add optional peers `@vue/compiler-sfc`, `@vizejs/native`; add export `./sfc` |
| `packages/runtime` | dependency on `@houdini-vue/core` stays; no runtime deps |
| `packages/vue` | peer `vue@3.5.42`; dependency `@houdini-vue/runtime` |
| `packages/vite` | deps `@houdini-vue/core`, `@houdini-vue/core/sfc`; peer `vite@8.3.0`, optional peer `@vizejs/native`, `@vue/compiler-sfc` |
| `packages/cli` | deps `@houdini-vue/core`, `@houdini-vue/core/sfc`; add `"bin": { "houdini-vue": "./bin.js" }` |
| `packages/router` | peer `vue-router@5.0.0` (exact); dependency `@houdini-vue/runtime` |
| `apps/pokedex` | deps `@houdini-vue/vue`, `@houdini-vue/router`, `vue-router@5.0.0`; devDeps `@houdini-vue/vite`, `@houdini-vue/cli`, `vize` + `@vizejs/vite-plugin` (optional, second config uses `@vitejs/plugin-vue`) |

`.gitignore` gains `.houdini/`. `.prettierignore` and `.oxlintrc.json` `ignorePatterns` gain `.houdini/**`
(generated code is not ours to format or lint).
