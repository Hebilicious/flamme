# `flamme` — design specification

Status: definitive design for the PoC at `apps/pokedex`. Binding decisions live in `spec/decisions.md`
(cited as D1–D11); requirements live in `spec/requirements.md` (cited as REQ-x.y). Every claim about
Houdini's behaviour is sourced from `research/*.md` with a report-section anchor. Terms that carry a
precise meaning in this document are defined in `spec/glossary.md`.

Conventions used below:

* `$flamme` is the public document alias; `.flamme/` is the generated directory. The generated
  artifacts keep Houdini's *shapes* (so they can be diffed against its golden files, per D2) but not its
  names: `$graphql` would collide with the ubiquitous local binding `graphql`, and `.graphql/` is confusable
  with the `.graphql` document extension `[extraction-and-vite.md §Naming convention]`. Exact wiring: §2.4.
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
 2  graphql(``) · .gql · +page.ts ─►│ @flamme-graphql/core — compiler (framework-agnostic)      │
 3                               │ walk → extract offsets → Babel scan → validate → name →   │
 4                               │ print+hash → emit artifact(.ts)+types+tsconfig+manifest   │
 5                               └───────────────────────────┬──────────────────────────────┘
 6  @flamme-graphql/vite: transform (tag → artifact import)      │  .flamme/artifacts/<Name>.ts
 7  @flamme-graphql/cli:  same pipeline for CI                   ▼
 8  component  ◄── composables ◄──────── Client ──────► DocumentStore ──► plugin pipeline
 9     ▲           @flamme-graphql/vue   @flamme-graphql/runtime   (start|beforeNetwork|network|
10     │                 │                                     afterNetwork|end; §5.2)
11     │            shallowRef snapshot                              │
12     │                 │  ▲                                        ▼
13     │         (identity-gated computed) └── subscription ──► Cache: InMemoryStorage +
14     └──── re-render only when a fragment snapshot changes ◄──── layers, lists, pages, stale
15  @flamme-graphql/router: loader/prefetch seeds the same cache (cache is the source of truth)
```

Data flow in one line: `document → compiler → artifact → Client → DocumentStore → cache → subscription → shallowRef → computed → component`.

### 1.4 Scope of v1

In: the six package layout of §2, the artifact format of §3, the compiler of §4, the runtime and cache of
§5–§6, the directive set of §7, the Vue API of §8, type generation of §9, the Vite/CLI/Vize integration of
§10, the router adapter of §11, the error taxonomy of §12 and the PoC of §14.

Out of v1 (declared and rejected with a clear compile error rather than silently ignored): `@defer`/`@stream`,
fragment-level pagination (§14.3), persisted-query manifests, subscriptions over `graphql-ws` beyond a
pluggable `subscribe` transport, an editor language-service plugin (D7 forbids it as the primary mechanism
because `vue-tsc` ignores `compilerOptions.plugins` `[extraction-and-vite.md D.2]`), and a second cache
backend. Each of these is listed in `apps/docs/content/limitations.md` (§13.8).

---

## 2. Package layout

### 2.1 Packages, exports, dependencies

| Package | Vue-aware | Runtime peer | Exports (public surface) |
|---|---|---|---|
| `@flamme-graphql/core` | no | none | `defineConfig`, `loadConfig`, `resolveConfig`, `FlammeConfig`, `ResolvedConfig`, `compileProject`, `validateProject`, `emitProject`, `CodegenResult`, `SchemaIndex`, `loadSchema`, `printDocument`, `hashDocument`, `cloneFragmentName`, `fnv1a32`, the compiler plugin host (`definePlugin`, `createCompilerHost`, `defaultPlugins`, the six built-in factories `artifactsPlugin`/`propsPlugin`/`schemaPlugin`/`tsconfigPlugin`/`runtimePlugin`/`persistedPlugin`, `CompilerPlugin`, `PluginContext`, `EmitBag`, `PLUGIN_ERROR_CODE`), error classes. **No artifact or runtime types** (they live in `runtime`, including `CacheConfig`; core imports them `import type` only, §2.2 rule 2) |
| `@flamme-graphql/core/sfc` | compiler-only | `@vue/compiler-sfc` (optional), `@vizejs/native` (optional) | `analyzeVueSfc`, `SfcScriptBlock`, `SfcCustomBlock`, `SfcAnalysis`, `SfcAnalyzer`, `createVueAnalyzer`, `createVizeAnalyzer`, `SfcAnalyzerName` |
| `@flamme-graphql/runtime` | no | none | **All artifact and runtime types, and §5/§6 are the authoritative lists** (this row is the summary): types `Artifact`, `ArtifactKind`, `ArtifactData`, `ArtifactInput`, `ArtifactKey`, `SubscriptionSelection`, `FieldSpec`, `FragmentSpec`, `DirectiveSpec`, `GraphQLValue`, `LoadingSpec`, `ListSpec`, `ListOperation`, `PaginationSpec`, `RefetchSpec`, `InputObject`, `CachePolicy`, `DataSource`, `QueryResult`, `QueryLifecycle`, `QueryLifecycleOptions`, `DefaultQueryLifecycle`, `SerializedCache`, `StorageSnapshot`, `FragmentReference`, `FragmentRef`, `FrameKey`, `FragmentKey`, `RecordId`, `Variables`, `FragmentMarker`, `CacheConfig`, `CacheLayer`, `ReadOptions`, `ReadResult`, `WriteOptions`, `WriteResult`, `SubscriptionSpec`, `CacheMessage`, `ListHandle`, `ListSnapshot`, `PageInfo`, `ConnectionSnapshot`, `DocumentStoreOptions`, `SendOptions`, `ObserveOptions`, `QueryOptions`, `MutationOptions`, `ClientConfig`, `ResolvedClientConfig`, `TransportRequest`, `TransportResponse`, `GraphQLResponseError`, `TransportFn`, `SubscribeFn`, `PipelineStage`, `RequestContext`, `ClientPlugin`; values `Client`, `createClient`, `createQueryLifecycle`, `DocumentStore`, `Cache`, `GarbageCollector`, `Pending`, `PendingValue`, `LoadingType`, `isPending`, `isLoaded`, `fragmentKey`, `marshalInputs`, `extractPageInfo`, `cursorHandlers`, plugin factories (`cachePlugin`, `queryPlugin`, `fragmentPlugin`, `mutationPlugin`, `subscriptionPlugin`, `fetchPlugin`, `throwOnError`), and the runtime error classes (`NetworkError`, `HttpError`, `GraphQLHttpError`, `SubscriptionTransportError`, `MissingRecordError`, `MissingFragmentSpreadError`, `UnknownListError`, `UnknownPaginationError`, `SnapshotVersionMismatchError`, `ClientDisposedError`, `SnapshotScopeMismatchError`, `SnapshotLimitExceededError`). Cache internals (`InMemoryStorage`, `CacheSubscriptions`, `ListManager`, `StaleManager`, `DisposalStack`, `RequestRegistry`) are internal to `Cache` and `Client` and are not exported from the public barrel. |
| `@flamme-graphql/vue` | yes | `vue@3.5.42` | `createFlamme`, `FlammePlugin`, `FLAMME_KEY`, `useFlamme`, `useQuery`, `useFragment`, `useFragments`, `useMutation`, `useSubscription`, `QueryHandle`, `UseQueryOptions`, `FragmentHandle`, `FragmentsHandle`, `MutationHandle`, `MutateOptions`, `SubscriptionHandle`, `FlammeOptions`, `FlammePluginOptions`, `FlammeApp`, `DeepPartial`, `ReactiveQueryLifecycle` (re-exports `isPending`, `isLoaded`, `Pending`, `LoadingType` for template use) |
| `@flamme-graphql/vite` | yes (bundler layer) | `vite@^7.0.0 || ^8.0.0` | `flamme(options)`, `FlammePluginOptions`, `runCodegen`, `virtualIds` (`\0flamme:manifest`, `\0flamme:auto-routes`) |
| `@flamme-graphql/cli` | no | `@acid-cat/core-ts`, `@acid-cat/spec-ts` | `flamme` (AcidCat App), `run(argv, io)`, `cliVersion`, `CliIo`, `RunOptions` (bin: `flamme`) |
| `@flamme-graphql/router` | yes | `vue-router@5.x` (pinned exact) | `queryLoader`, `prefetch`, `QueryLoaderOptions`, `QueryLoader` |

Example app: `apps/pokedex` (`@flamme/pokedex`, `layer: application`).

### 2.2 Dependency direction

```
runtime  ──► (nothing in the workspace)
core     ──► runtime            IMPORT TYPE ONLY, erased at build
core/sfc ──► core               (@vue/compiler-sfc | @vizejs/native: optional peers, lazy import)
vue      ──► runtime, vue       (vue is a peer, never bundled)
vite     ──► core, runtime (types), core/sfc, vite (peer)
cli      ──► core, runtime (types), core/sfc
router   ──► runtime, vue-router (peer)
pokedex  ──► vue, router, core (dev: `defineConfig` in flamme.config.ts), vite (dev), cli (dev)
```

Rules enforced by lint and by review:

1. **Artifact and runtime type definitions live in `@flamme-graphql/runtime`.** Generated artifacts import
   their helpers and types from `@flamme-graphql/runtime` directly, exactly as Houdini's artifacts import from
   `flamme/runtime` `[houdini-architecture.md G]`. User code imports *documents* from `$flamme`.
2. **`core` imports `runtime` with `import type` only.** The allowed edge is `core → runtime`
   (type-only, erased); `runtime` never imports `core`. This keeps the graph acyclic and keeps compiler code
   out of the runtime bundle. Verified by a test that asserts `packages/core/dist/index.js` and
   `packages/core/dist/sfc.js` contain no `@flamme-graphql/runtime` specifier.
3. **`runtime` must not import `vue` and must not import `core`.** This is what keeps REQ-2.9 honest: the
   lifecycle, the cache and the subscription registry are plain TypeScript, and `@flamme-graphql/vue` is the
   only place a `ref` exists.
4. **`@flamme-graphql/vue` may not depend on `core`** (nor may `router`). The Vue layer has no compiler
   knowledge; it consumes artifact *values* and runtime *types* only.
5. **`vue-router/experimental` is imported in exactly one file**, `packages/router/src/loader.ts`
   (D9, `[router-loaders-and-rstore.md A.9]`).

Framework-agnostic packages: `runtime`, `core`, `core/sfc` (compiler-only, it never touches the Vue
runtime), `cli`. Vue-specific: `vue`, `vite`, `router`.

### 2.3 Package manifests (deltas from the scaffold)

The scaffold already provides the six package directories, `moon.yml` per project, `layer`, `tags`, and the
`vitest.config.ts` projects. Specified deltas:

| Project | Change |
|---|---|
| `packages/runtime` | **remove** the `@flamme-graphql/core` dependency; no deps at all |
| `packages/core` | add deps `graphql@16.x` and `@flamme-graphql/runtime` (type-only imports); add optional peers `@vue/compiler-sfc`, `@vizejs/native`; add export `./sfc`; **add `"types": ["node"]` to `tsconfig.json`/`tsconfig.build.json` and `@types/node` as a devDependency** (the compiler does file I/O and hashing) |
| `packages/vue` | peer `vue@3.5.42`; dependency `@flamme-graphql/runtime` only; keeps `"types": []` (it must stay environment-neutral) |
| `packages/vite` | deps `@flamme-graphql/core`, `@flamme-graphql/runtime` (types), `@flamme-graphql/core/sfc`; peer `vite@^7.0.0 || ^8.0.0`; optional peers `@flamme-graphql/router`, `@vizejs/native`, `@vue/compiler-sfc`; **`"types": ["node"]` + `@types/node` devDependency** |
| `packages/cli` | deps `@flamme-graphql/core`, `@flamme-graphql/runtime` (types), `@flamme-graphql/core/sfc`; **`"types": ["node"]` + `@types/node` devDependency**; add `"bin": { "flamme": "./dist/bin/bin.js" }` with the source at `packages/cli/src/bin.ts` compiled by the package build (REQ-1.2 forbids a hand-written `.js` entry) |
| `packages/router` | peer `vue-router@5.0.0` (exact); dependency `@flamme-graphql/runtime`; `vue-router` must be installed in the workspace (it is currently absent, `research/scaffold-verification.md` "Missing tooling") |
| `apps/pokedex` | deps `@flamme-graphql/vue`, `@flamme-graphql/router`, `vue-router@5.0.0`; devDeps `@flamme-graphql/core` (for `defineConfig`), `@flamme-graphql/vite`, `@flamme-graphql/cli`, `vize` + `@vizejs/vite-plugin` (the second, bundler-neutrality config uses `@vitejs/plugin-vue`, D8) |
| root | `@vue/test-utils` devDependency, `@vitejs/plugin-vue` registered in `vitest.config.ts` (§13.7), and `typescript/no-explicit-any` + `typescript/ban-ts-comment` set to `error` in `.oxlintrc.json` (REQ-1.5 enforcement) |

The scaffold's `tsconfig.base.json` sets `"types": []`, which is correct for `runtime`/`vue` but makes
`node:fs`, `node:path`, `node:crypto` and `process` unusable in `core`, `vite` and `cli`; the three
Node-side packages re-add node types explicitly rather than weakening the base
(`research/scaffold-verification.md` MAJOR 3).

The generated tree and the alias are gitignored; `.oxfmtrc.json` and `.oxlintrc.json` `ignorePatterns`
gain `.flamme/**` (generated code is not ours to format or lint):

```gitignore
# generated GraphQL artifacts
.flamme/
```

### 2.4 The `$flamme` alias: three surfaces

A bare specifier must resolve in three places, and all three are generated or plugin-injected so the user
edits nothing beyond one `extends` line `[extraction-and-vite.md E.1, D.1]`:

1. **Vite dev/build.** `flamme()` injects `resolve.alias`, handling both the object form and the array
   form of `userConfig.resolve.alias` (Vite 8 allows either; Houdini handles both and breaks consumers who
   use the array form if it does not `[extraction-and-vite.md E.1]`):

```ts
const aliases = {
  '$flamme': runtimeDir,                  // <root>/.flamme
  '$flamme/*': path.join(runtimeDir, '*'),
}
```

2. **TypeScript.** Declared as `paths` in the **generated** `.flamme/tsconfig.json`; the app's
   tsconfig is a one-line `extends` of it. Relative `baseUrl`/`paths`/`include` resolve relative to the file
   that declares them, so the app does not have to restate anything.

3. **Generated-code-internal imports.** Generated modules import each other by *relative* path inside
   `.flamme/` (`./artifacts/Info`) and import runtime helpers from the real specifier
   `@flamme-graphql/runtime`. They never import through `$flamme` themselves, which keeps them resolvable
   by plain `tsc` even when the alias is not configured.

Exact generated `.flamme/tsconfig.json`:

```json
{
  "compilerOptions": {
    "baseUrl": ".",
    "paths": {
      "$flamme": ["./index.ts"],
      "$flamme/*": ["./*"]
    },
    "rootDirs": ["..", "."],
    "target": "ES2023",
    "lib": ["ES2023"],
    "module": "ESNext",
    "moduleResolution": "bundler",
    "moduleDetection": "force",
    "resolveJsonModule": true,
    "types": [],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noImplicitOverride": true,
    "noImplicitReturns": true,
    "noFallthroughCasesInSwitch": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "useUnknownInCatchVariables": true,
    "verbatimModuleSyntax": true,
    "isolatedModules": true,
    "noEmit": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true
  },
  "include": [
    "ambient.d.ts",
    "index.ts",
    "runtime/index.ts",
    "artifacts/**/*.ts",
    "graphql/**/*.ts",
    "../src/**/*.ts",
    "../src/**/*.vue",
    "../test/**/*.ts",
    "../vite.config.ts"
  ]
}
```

Notes on the generated tsconfig:

* `include` **must** list the generated declarations explicitly: generated `.d.ts`/`.ts` files are only
  visible to `tsc` when reachable from `include` or imported, which is exactly why Houdini generates the
  tsconfig and has the app extend it rather than asking the user to add globs
  `[extraction-and-vite.md D.2]`.
* `rootDirs: ["..", "."]` is declared for the route-types extension point (Houdini's `$types` mechanism,
  which merges `.houdini/types/` with the project root `[extraction-and-vite.md D.1]`). It is inert in v1
  because the PoC generates no per-route types; it is present so that adding them is not a breaking change
  to every app's tsconfig.
* `skipLibCheck: true` matters: the artifact modules are part of the program (159 documents in the PoC
  fixture), and checking the generated declarations again costs time without adding information.
* No `declare module '*.vue'` shim is generated. `vue-tsc` resolves `.vue` imports itself, and a wildcard
  shim would make them `any` under plain `tsc` and mask real errors `[extraction-and-vite.md E.2]`.

`apps/pokedex/tsconfig.json` becomes a two-line file. `extends` takes an array (TypeScript 5.0+; the repo
pins 5.9.3): the repo base first, the generated config second so it wins. Neither `include` nor `exclude` is
restated, so the generated config's `include` applies to the app:

```json
{
  "extends": ["../../tsconfig.base.json", "./.flamme/tsconfig.json"],
  "compilerOptions": {
    "lib": ["ES2023", "DOM", "DOM.Iterable"],
    "types": ["vite/client"]
  }
}
```

`paths`, `include` and `rootDirs` are neither inherited-and-restated nor duplicated in the app with
`vite-tsconfig-paths`: the plugin injects the Vite alias and the generated config owns the TypeScript side
`[extraction-and-vite.md E.1]`. `vue-tsc` invoked from the app directory therefore picks up the generated
program with no extra arguments, and `include` is not restated anywhere (a derived tsconfig inherits
`include`/`files`/`exclude` from its base when it does not declare them, which is exactly how Houdini's
one-line app tsconfig works `[extraction-and-vite.md D.1]`).

---

## 3. The artifact format

Houdini's artifact is one TS/JS module per document carrying the printed document, a content hash, a
normalized selection tree, the variables spec and the argument metadata, with **no separate `.d.ts`**
(`ArtifactTypePath` returns the same path) `[houdini-architecture.md B.3, B.4]`. We adopt that shape (D2),
emit `.ts` instead of `.js` + `.d.ts` (D2, REQ-1.2), and use lowercase `kind` strings.

### 3.1 The module contract

Every artifact module has exactly this shape:

```ts
const artifact = { /* literal, `as const` */ } as const   // one object literal, no imports at runtime

export default document                                    // the typed handle: Artifact<K, $data, $input, $key>
export type <Name>$artifact = typeof artifact              // literal type (name + hash are literal types)
export type <Name> = Artifact<'query'|'fragment'|'mutation'|'subscription', <Name>$data, <Name>$input, <Name>$key>
export type <Name>$data = …                                // masked result (query/mutation/subscription) or own fields (fragment)
export type <Name>$unmasked = …                            // operations only: same selection with masking disabled
export type <Name>$input = …                               // variables; `never` for a fragment with no variables
export type <Name>$optimistic = …                          // mutations only
```

`<Name>$artifact` is `typeof artifact` (Houdini's form) so the *literal* `name`/`hash` are part of the type;
the runtime uses that for cache-type matching exactly as Houdini's `CacheTypeDef` tuple list does
`[houdini-architecture.md C, G]`. The default export is the same object **cast** to the handle type, so the
phantom carriers (`__data`, `__input`, `__key`) exist for inference only and never at runtime. This is the
`TypedDocumentNode` technique (`@graphql-typed-document-node/core` declares
`__apiType?: (variables: TVariables) => TResult`), used because a phantom *declared property* is what makes
`typeof import('./Info').default` usable as a hook argument.

Type-only imports are allowed at the top of an artifact (they are erased); **value imports are not** — an
artifact module must be evaluable standalone, which is what lets the CLI and the Vite plugin write it
independently and what keeps HMR scoped to one document.

### 3.2 Types

All of these are exported from `@flamme-graphql/runtime` — the canonical site for artifact and runtime types.
`@flamme-graphql/core` imports them with `import type` only (§2.2 rule 2), and generated artifacts import them
from `@flamme-graphql/runtime` directly.

```ts
/** The four document kinds. Lowercase deliberately (D2); Houdini's literals are HoudiniQuery, … */
export type ArtifactKind = 'query' | 'fragment' | 'mutation' | 'subscription'

/** Cache policies (D5). */
export type CachePolicy = 'CacheOrNetwork' | 'NetworkOnly' | 'CacheAndNetwork' | 'CacheOnly'

/** Where a cache read's data came from. */
export type DataSource = 'cache' | 'network' | 'partial' | 'optimistic'

/**
 * One compiler output. Framework-agnostic and frozen; the runtime never mutates an artifact.
 * `__data`, `__input` and `__key` are phantom carriers: they are declared here and added by the
 * generated cast, never present on the runtime object.
 */
export interface Artifact<
  K extends ArtifactKind = ArtifactKind,
  TData = unknown,
  TInput = unknown,
  TKey = unknown,
> {
  readonly name: string
  readonly kind: K
  /**
   * sha256 hex of the compiler's printed wire `raw` bytes (no `trim()`, no runtime
   * normalization). Fragment artifacts keep this deterministic hash while emitting `raw: ""`. §4.6.
   */
  readonly hash: string
  /** For operations: the minified wire document plus every transitively referenced fragment. For fragments: `""`. */
  readonly raw: string
  readonly rootType: string
  readonly selection: SubscriptionSelection
  readonly input?: InputObject
  /** Variables that survive printing but are unused by the operation. */
  readonly stripVariables: readonly string[]
  readonly refetch?: RefetchSpec
  /** Companion query statically attached for explicit `@refetchable(queryName:)` fragments. */
  readonly refetchArtifact?: Artifact<'query'>
  /** Lazy dynamic loader emitted for implicit `Node` / `resolveQuery` refetch companions. */
  readonly loadRefetchArtifact?: () => Promise<Artifact<'query'>>
  readonly refetchTarget?: RefetchTargetSpec
  readonly operations?: readonly ListOperation[]
  readonly pluginData: Readonly<Record<string, unknown>>
  /** Queries only. */
  readonly policy?: CachePolicy
  readonly partial?: boolean
  /** Present when the document or any selection carries `@loading`. */
  readonly enableLoadingState?: 'local' | 'global'
  readonly optimisticKeys?: boolean

  /** @internal phantom result carrier — never present at runtime. */
  readonly __data?: TData
  /** @internal phantom variables carrier — never present at runtime. */
  readonly __input?: TInput
  /** @internal phantom fragment-reference carrier — never present at runtime. */
  readonly __key?: TKey
}

export type ArtifactData<A> = A extends { readonly __data?: infer D } ? D : never
export type ArtifactInput<A> = A extends { readonly __input?: infer I } ? I : never
export type ArtifactKey<A> = A extends { readonly __key?: infer K } ? K : never

/** A normalized selection node: fields by response key, fragment spreads by name. */
export interface SubscriptionSelection {
  /** All field names in selection order when every field is an unconditional scalar keyed by its name. */
  readonly scalarKeys?: readonly string[]
  readonly fields?: Readonly<Record<string, FieldSpec>>
  readonly fragments?: Readonly<Record<string, FragmentSpec>>
  /** Inline fragments on abstract types, keyed by the concrete type condition. */
  readonly abstractFields?: Readonly<Record<string, SubscriptionSelection>>
  /** Aliased spreads (`@as(name:)`, §7.15) by alias: each is its own reference on the read. */
  readonly fragmentAliases?: Readonly<Record<string, FragmentAliasSpec>>
}

export interface FieldSpec {
  /** The GraphQL type name of the field's value, with modifiers stripped (`SpeciesMoveConnection`). */
  readonly type: string
  /**
   * The full GraphQL type string, `!` for non-null and one `]` per closed list level:
   * `Species`, `[Species!]!`, `SpeciesMoveConnection!`. List-ness and list depth are read from
   * here (§7.2 `depth` = number of `]`; §9.2 array types; §6.4 connection storage).
   */
  readonly modifiers: string
  /** Field name plus arguments, before variable interpolation; `::paginated` for Infinite pagination. */
  readonly keyRaw: string
  readonly selection?: SubscriptionSelection
  readonly abstractFields?: Readonly<Record<string, SubscriptionSelection>>
  /** `true` when the schema type is nullable (the outermost modifier is not `!`). */
  readonly nullable?: boolean
  /** Reserved: `@required` is rejected with FLM1008, so this is never `true` in v1. */
  readonly required?: boolean
  /** Included in masked reads. `false`/absent for injected internal fields (`__typename`). */
  readonly visible?: boolean
  /** The field's value type is an interface or union. */
  readonly abstract?: boolean
  /** Reserved, like `required`: `@required` is FLM1008. */
  readonly abstractHasRequired?: boolean
  readonly directives?: readonly DirectiveSpec[]
  /** Loading metadata. Absent when the field takes no part in a loading state. */
  readonly loading?: LoadingSpec
  /** `@list` specification. */
  readonly list?: ListSpec
  /** Arguments currently applied to a `@list` field, serialized for the list manager. */
  readonly filters?: Readonly<Record<string, GraphQLValue>>
  /** `@paginate` specification (at most one per document, see §7.3). */
  readonly pagination?: PaginationSpec
  /** Merge direction for a connection field under Infinite pagination. */
  readonly updates?: readonly ('append' | 'prepend')[]
  /** `@list` insert operations produced by a mutation payload at this field. */
  readonly operations?: readonly ListOperation[]
  /** Reserved: `@optimisticKey` is rejected with FLM1008, so this is never `true` in v1. */
  readonly optimisticKey?: boolean
}

export interface FragmentSpec {
  /**
   * The spread's bound arguments (§7.15) in GraphQL value form, in the enclosing document's scope:
   * a literal, or a variable of that document. `{}` when the fragment takes none.
   */
  readonly arguments: Readonly<Record<string, GraphQLValue>>
  /** The spread sits under a loading state: the reference is a placeholder while loading. */
  readonly loading?: boolean
  /** `@include`/`@skip` on the spread (§7.6): when they exclude it, the entry is `undefined`. */
  readonly directives?: readonly DirectiveSpec[]
}

/** One aliased spread (§7.15): a reference to `fragment` under the alias's own binding. */
export interface FragmentAliasSpec {
  readonly fragment: string
  readonly arguments: Readonly<Record<string, GraphQLValue>>
  readonly loading?: boolean
  readonly directives?: readonly DirectiveSpec[]
  /** The entries the fragment's own spreads contribute to the alias's marker. */
  readonly fragments?: Readonly<Record<string, FragmentSpec>>
}

export interface DirectiveSpec {
  readonly name: string
  readonly arguments: Readonly<Record<string, GraphQLValue>>
}

/**
 * A serialized GraphQL value. Deliberately flatter than Houdini's value nodes: a `Variable` carries
 * its name as a string rather than a nested `{kind:'Name', value}` node (see §14).
 */
export type GraphQLValue =
  | { readonly kind: 'Variable'; readonly name: string }
  | { readonly kind: 'IntValue' | 'FloatValue'; readonly value: string }
  | { readonly kind: 'StringValue' | 'EnumValue'; readonly value: string }
  | { readonly kind: 'BooleanValue'; readonly value: boolean }
  | { readonly kind: 'NullValue' }
  | { readonly kind: 'ListValue'; readonly values: readonly GraphQLValue[] }
  | { readonly kind: 'ObjectValue'; readonly fields: Readonly<Record<string, GraphQLValue>> }

/**
 * The frame discriminant every generated composite carries: `undefined` on the loaded branch,
 * `true` on a loading frame. Type-level only; the runtime marks frames with its own symbol (§8.7).
 */
export interface FrameKey {
  readonly ' $loadingFrame'?: undefined
}

/** `@loading`. `value` replaces the field with a Pending sentinel; `continue` descends into it. */
export interface LoadingSpec {
  readonly kind: 'value' | 'continue'
  /** Present for list fields under `@loading(count: n)`: `count` placeholders at `depth` list levels. */
  readonly list?: { readonly depth: number; readonly count: number }
}

/** `@list(name:)`. */
export interface ListSpec {
  readonly name: string
  /** `true` when the list field is a connection (edges/pageInfo) rather than a plain list. */
  readonly connection: boolean
  /** The element type name. */
  readonly type: string
  /** Reserved: `@includeListID` is rejected with FLM1008. */
  readonly includeListID?: boolean
}

/** A cache mutation carried by a mutation payload for a `@list`. */
export interface ListOperation {
  readonly action: 'insert' | 'remove' | 'delete' | 'toggle' | 'modify' | 'upsert'
  readonly list: string
  readonly position?: 'first' | 'last'
  readonly target?: 'all' | 'single'
  readonly path?: readonly string[]
}

/** `@paginate`. Attached to the paginated field; the artifact-level `refetch` is derived from it. */
export interface PaginationSpec {
  /** Field path from the artifact root to the connection field. */
  readonly path: readonly string[]
  readonly method: 'cursor' | 'offset'
  readonly mode: 'SinglePage' | 'Infinite'
  readonly pageSize: number
  /** `true` when the paginated field is inside the document's own selection (a fragment). */
  readonly embedded: boolean
  /** The type the page query is rooted at (`Query` for an operation, the owner type for a fragment). */
  readonly targetType: string
  /** The paginated field's value type is a connection. */
  readonly paginated: boolean
  readonly direction: 'forward' | 'backward' | 'both'
  readonly supportsForward: boolean
  readonly supportsBackward: boolean
  readonly cursorType?: string
}

/** The projection the runtime's page handlers consume; generated from `PaginationSpec`. */
export interface RefetchSpec {
  readonly path: readonly string[]
  readonly method: 'cursor' | 'offset'
  readonly mode: 'SinglePage' | 'Infinite'
  readonly pageSize: number
  readonly embedded: boolean
  readonly targetType: string
  readonly paginated: boolean
  readonly direction: 'forward' | 'backward' | 'both'
}

/** Variables spec. `fields` maps a variable name to its GraphQL type string. */
export interface InputObject {
  readonly fields: Readonly<Record<string, string>>
  /** Input object types reachable from the variables: type name → field name → type string. */
  readonly types: Readonly<Record<string, Readonly<Record<string, string>>>>
  /** Default values, already marshalled to plain JSON. */
  readonly defaults: Readonly<Record<string, unknown>>
  /** `@__runtimeScalar` variable mappings (reserved; emitted empty in v1). */
  readonly runtimeScalars: Readonly<Record<string, string>>
}

/** A normalized record id: `Type:id` (key fields joined by `__`) or `_ROOT_`. */
export type RecordId = string
/** A document's variables, already marshalled from `$input`. */
export type Variables = Readonly<Record<string, unknown>>
/** A fragment subscription key: `${RecordId}::${Artifact['hash']}` or `List:<name>::<hash>`. */
export type FragmentKey = string

/**
 * The payload stored under one ` $fragments` entry. This object plus its key is the entire coupling
 * between a parent's data and a child's fragment read (D2, houdini-architecture.md B.5).
 */
export interface FragmentReference {
  readonly parent: RecordId
  readonly variables: Variables
}

/**
 * The generated per-fragment alias for the payload above. A fragment's `$key` alias spells out one
 * member per spread so `defineProps<...>()` sees a plain object shape (D3, §8.9) and the emitted
 * literal is `FragmentReference` rather than a hand-written structural type.
 */
export type FragmentRef = FragmentReference

/**
 * The runtime shape of the marker key itself; `fragmentKey = ' $fragments'` (leading space): flat,
 * one entry per spread, `undefined` for a spread whose `@include`/`@skip` excludes it (§7.6). A
 * loading frame signals itself on the composite (`' $loadingFrame'`), not in the marker.
 */
export type FragmentMarker = Readonly<Record<string, FragmentReference | undefined>>
```

### 3.3 Worked example: `Info`

> **Reading the `selection` below.** The printed selection shows the result of the inlining and
> visibility rules of §3.5: every spread's fields appear at the position of the spread, marked
> `"visible": false` (they belong to the child fragment and a masked read must not return them),
> while the parent's own fields are `"visible": true`. The `raw` text keeps the spread. The
> abbreviated excerpts in this section show the rule rather than every inlined leaf; the byte-exact
> golden with all of them lives in `packages/core/test/golden/tree/artifacts/Info.ts.golden`.

The canonical document is the PoC's page query, verbatim from the React-final branch
(`research/pokedex-example-spec.md` C.1) with the Svelte branch's `@loading(count: 1)` placement on the
paginated connection's `edges` (C.4). The two branches differ in one place only: React writes
`...MoveDisplay` on the edge's `node` without a `@loading` placement, Svelte attaches
`@loading(count: 1)` to `edges`, and the compiled artifact is identical either way because the
document-level `@loading` cascades to the same fields and the `count` only changes what the *runtime*
frame materializes (§7.2).

```graphql
query Info($id: Int! = 1) @loading {
	species(id: $id, delay: 500) {
		id
		pokedexNumber
		name
		flavor_text
		favorite
		...SpriteInfo
		evolution_chain {
			id
			...SpeciesPreview
		}
		moves(first: 1) @paginate(mode: SinglePage) {
			edges @loading(count: 1) {
				node {
					...MoveDisplay
				}
			}
			pageInfo {
				hasNextPage
				hasPreviousPage
			}
		}
	}
}
```

with the three colocated fragments it references (transitively):

```graphql
fragment SpriteInfo on Species @loading { name sprites { front } }
fragment SpeciesPreview on Species @loading { name id pokedexNumber ...SpriteInfo }
fragment MoveDisplay on SpeciesMove @loading {
	learned_at
	method
	move { name accuracy power pp type }
}
```

The compiler resolves the transitive fragment set (per §4.4), strips compiler-only directives
(`@loading`, `@paginate`, `@list`, `@key`), injects `__typename` on every composite selection and the key
field (`id`, or the configured keys) on every composite that has one, injects the pagination fields
(`cursor` on each edge, `id` on the node, the four `pageInfo` fields), prints, sorts fields by response
key after `__typename` and definitions by name, and emits `.flamme/artifacts/Info.ts`.

The hash is `sha256(raw)` over the **exact** minified wire bytes emitted in the artifact (§4.6).
The illustrative snippet below shows the pretty-printed shape for readability; the compiler emits
minified single-line wire SDL and compact `_sel(...)`/`_sf(...)` selection descriptors:

```ts
/** This file is automatically generated by Flamme. Do not edit. */
// source: src/routes/[[id]]/+page.gql
import type { Artifact, LoadingType } from '@flamme-graphql/runtime'

const artifact = {
    "name": "Info",
    "kind": "query",
    "hash": "f2e3a6dce54cc74c801622b8e1d2a4dd63a0928b6b41c380bb9b4cc69295bf76",
    "raw": `query Info($id: Int! = 1) {
    species(id: $id, delay: 500) {
        __typename
        evolution_chain {
            __typename
            id
            ...SpeciesPreview
        }
        favorite
        flavor_text
        id
        moves(first: 1, after: null, last: null, before: null) {
            __typename
            edges {
                __typename
                cursor
                node {
                    __typename
                    ...MoveDisplay
                }
            }
            pageInfo {
                __typename
                endCursor
                hasNextPage
                hasPreviousPage
                startCursor
            }
        }
        name
        pokedexNumber
        ...SpriteInfo
    }
}

fragment MoveDisplay on SpeciesMove {
    __typename
    learned_at
    method
    move {
        __typename
        accuracy
        name
        power
        pp
        type
    }
}

fragment SpeciesPreview on Species {
    __typename
    id
    name
    pokedexNumber
    ...SpriteInfo
}

fragment SpriteInfo on Species {
    __typename
    name
    sprites {
        __typename
        front
    }
}
`,

    "rootType": "Query",
    "stripVariables": [] as Array<string>,

    "selection": {
        "fields": {
            "species": {
                "type": "Species",
                "modifiers": "Species",
                "keyRaw": "species(id: $id, delay: 500)",
                "nullable": true,

                "selection": {
                    "fields": {
                        "__typename": {
                            "type": "String",
                            "modifiers": "String!",
                            "keyRaw": "__typename",
                        },

                        "evolution_chain": {
                            "type": "Species",
                            "modifiers": "[Species!]!",
                            "keyRaw": "evolution_chain",

                            "selection": {
                                "fields": {
                                    "__typename": {
                                        "type": "String",
                                        "modifiers": "String!",
                                        "keyRaw": "__typename",
                                    },

                                    "id": {
                                        "type": "ID",
                                        "modifiers": "Int!",
                                        "keyRaw": "id",
                                        "loading": {
                                            "kind": "continue",
                                        },
                                        "visible": true,
                                    },
                                },

                                "fragments": {
                                    "SpeciesPreview": {
                                        "arguments": {},
                                        "loading": true,
                                    },
                                },
                            },

                            "loading": {
                                "kind": "continue",
                            },
                            "visible": true,
                        },

                        "favorite": {
                            "type": "Boolean",
                            "modifiers": "Boolean!",
                            "keyRaw": "favorite",
                            "loading": {
                                "kind": "value",
                            },
                            "visible": true,
                        },

                        "flavor_text": {
                            "type": "String",
                            "modifiers": "String!",
                            "keyRaw": "flavor_text",
                            "loading": {
                                "kind": "value",
                            },
                            "visible": true,
                        },

                        "id": {
                            "type": "ID",
                            "modifiers": "Int!",
                            "keyRaw": "id",
                            "loading": {
                                "kind": "value",
                            },
                            "visible": true,
                        },

                        "moves": {
                            "type": "SpeciesMoveConnection",
                            "modifiers": "SpeciesMoveConnection!",
                            "keyRaw": "moves(first: 1, after: null, last: null, before: null)",
                            "nullable": false,

                            "selection": {
                                "fields": {
                                    "__typename": {
                                        "type": "String",
                                        "modifiers": "String!",
                                        "keyRaw": "__typename",
                                    },

                                    "edges": {
                                        "type": "SpeciesMoveEdge",
                                        "modifiers": "[SpeciesMoveEdge!]!",
                                        "keyRaw": "edges",
                                        "loading": {
                                            "kind": "continue",
                                            "list": {
                                                "depth": 1,
                                                "count": 1,
                                            },
                                        },
                                        "visible": true,

                                        "selection": {
                                            "fields": {
                                                "__typename": {
                                                    "type": "String",
                                                    "modifiers": "String!",
                                                    "keyRaw": "__typename",
                                                },

                                                "cursor": {
                                                    "type": "String",
                                                    "modifiers": "String",
                                                    "keyRaw": "cursor",
                                                    "nullable": true,
                                                    "loading": {
                                                        "kind": "value",
                                                    },
                                                    "visible": false,
                                                },

                                                "node": {
                                                    "type": "SpeciesMove",
                                                    "modifiers": "SpeciesMove",
                                                    "keyRaw": "node",
                                                    "nullable": true,

                                                    "selection": {
                                                        "fields": {
                                                            "__typename": {
                                                                "type": "String",
                                                                "modifiers": "String!",
                                                                "keyRaw": "__typename",
                                                            },
                                                        },

                                                        "fragments": {
                                                            "MoveDisplay": {
                                                                "arguments": {},
                                                                "loading": true,
                                                            },
                                                        },
                                                    },

                                                    "loading": {
                                                        "kind": "continue",
                                                    },
                                                    "visible": true,
                                                },
                                            },
                                        },
                                    },

                                    "pageInfo": {
                                        "type": "PageInfo",
                                        "modifiers": "PageInfo!",
                                        "keyRaw": "pageInfo",

                                        "selection": {
                                            "fields": {
                                                "__typename": {
                                                    "type": "String",
                                                    "modifiers": "String!",
                                                    "keyRaw": "__typename",
                                                },

                                                "endCursor": {
                                                    "type": "String",
                                                    "modifiers": "String",
                                                    "keyRaw": "endCursor",
                                                    "nullable": true,
                                                    "loading": {
                                                        "kind": "value",
                                                    },
                                                    "visible": false,
                                                },

                                                "hasNextPage": {
                                                    "type": "Boolean",
                                                    "modifiers": "Boolean!",
                                                    "keyRaw": "hasNextPage",
                                                    "loading": {
                                                        "kind": "value",
                                                    },
                                                    "visible": true,
                                                },

                                                "hasPreviousPage": {
                                                    "type": "Boolean",
                                                    "modifiers": "Boolean!",
                                                    "keyRaw": "hasPreviousPage",
                                                    "loading": {
                                                        "kind": "value",
                                                    },
                                                    "visible": true,
                                                },

                                                "startCursor": {
                                                    "type": "String",
                                                    "modifiers": "String",
                                                    "keyRaw": "startCursor",
                                                    "nullable": true,
                                                    "loading": {
                                                        "kind": "value",
                                                    },
                                                    "visible": false,
                                                },
                                            },
                                        },

                                        "loading": {
                                            "kind": "continue",
                                        },
                                        "visible": false,
                                    },
                                },
                            },

                            "loading": {
                                "kind": "continue",
                            },
                            "visible": true,
                            "pagination": {
                                "path": ["species", "moves"],
                                "method": "cursor",
                                "mode": "SinglePage",
                                "pageSize": 1,
                                "embedded": false,
                                "targetType": "Species",
                                "paginated": true,
                                "direction": "both",
                                "supportsForward": true,
                                "supportsBackward": false,
                                "cursorType": "String",
                            },
                            "directives": [
                                {
                                    "name": "paginate",
                                    "arguments": {
                                        "mode": {
                                            "kind": "EnumValue",
                                            "value": "SinglePage",
                                        },
                                    },
                                },
                            ],
                        },

                        "name": {
                            "type": "String",
                            "modifiers": "String!",
                            "keyRaw": "name",
                            "loading": {
                                "kind": "value",
                            },
                            "visible": true,
                        },

                        "pokedexNumber": {
                            "type": "Int",
                            "modifiers": "Int!",
                            "keyRaw": "pokedexNumber",
                            "loading": {
                                "kind": "value",
                            },
                            "visible": true,
                        },
                    },

                    "fragments": {
                        "SpeciesPreview": {
                            "arguments": {},
                            "loading": true,
                        },

                        "SpriteInfo": {
                            "arguments": {},
                            "loading": true,
                        },
                    },
                },

                "loading": {
                    "kind": "continue",
                },
                "visible": true,
            },
        },
    },

    "input": {
        "fields": {
            "id": "Int!",
        },

        "types": {},

        "defaults": {
            "id": 1,
        },

        "runtimeScalars": {},
    },

    "refetch": {
        "path": ["species", "moves"],
        "method": "cursor",
        "mode": "SinglePage",
        "pageSize": 1,
        "embedded": false,
        "targetType": "Species",
        "paginated": true,
        "direction": "both",
    },

    "pluginData": {},
    "enableLoadingState": "global",
    "policy": "CacheOrNetwork",
    "partial": false
} as const

export type Info$artifact = typeof artifact

/** Runtime handle for `Info`. This is what a `.gql` import or the generated barrel yields. */
export type Info = Artifact<'query', Info$result, Info$input, never>

export type Info$result = {
	readonly species: {
		readonly id: number;
		readonly pokedexNumber: number;
		readonly name: string;
		readonly flavor_text: string;
		readonly favorite: boolean;
		readonly evolution_chain: ReadonlyArray<{
			readonly id: number;
			readonly " $fragments": {
				SpeciesPreview: FragmentRef;
				SpriteInfo: FragmentRef;
			};
		}>;
		readonly moves: {
			readonly edges: ReadonlyArray<{
				readonly node: {
					readonly " $fragments": {
						MoveDisplay: FragmentRef;
					};
				} | null;
			}>;
			readonly pageInfo: {
				readonly hasNextPage: boolean;
				readonly hasPreviousPage: boolean;
			};
		};
		readonly " $fragments": {
			SpeciesPreview: FragmentRef;
			SpriteInfo: FragmentRef;
		};
		readonly " $loadingFrame"?: undefined;
	} | null;
} | {
	readonly species: {
		readonly id: LoadingType;
		readonly pokedexNumber: LoadingType;
		readonly name: LoadingType;
		readonly flavor_text: LoadingType;
		readonly favorite: LoadingType;
		readonly evolution_chain: ReadonlyArray<{
			readonly id: LoadingType;
			readonly " $fragments": {
				SpeciesPreview: FragmentRef;
				SpriteInfo: FragmentRef;
			};
			readonly " $loadingFrame": true;
		}>;
		readonly moves: {
			readonly edges: ReadonlyArray<{
				readonly node: {
					readonly " $fragments": {
						MoveDisplay: LoadingType;
					};
					readonly " $loadingFrame": true;
				} | null;
			}>;
			readonly pageInfo: {
				readonly hasNextPage: LoadingType;
				readonly hasPreviousPage: LoadingType;
			};
			readonly " $loadingFrame": true;
		};
		readonly " $fragments": {
			SpeciesPreview: FragmentRef;
			SpriteInfo: FragmentRef;
		};
		readonly " $loadingFrame": true;
	};
};

export type Info$input = {
	readonly id?: number;
};

export type Info$unmasked = {
	readonly species: {
		readonly __typename: "Species";
		readonly id: number;
		readonly pokedexNumber: number;
		readonly name: string;
		readonly flavor_text: string;
		readonly favorite: boolean;
		readonly evolution_chain: ReadonlyArray<{
			readonly __typename: "Species";
			readonly id: number;
			readonly name: string;
			readonly pokedexNumber: number;
			readonly sprites: {
				readonly __typename: "SpeciesSprites";
				readonly front: string;
			};
		}>;
		readonly moves: {
			readonly __typename: "SpeciesMoveConnection";
			readonly edges: ReadonlyArray<{
				readonly __typename: "SpeciesMoveEdge";
				readonly cursor: string | null;
				readonly node: {
					readonly __typename: "SpeciesMove";
					readonly learned_at: number;
					readonly method: string;
					readonly move: {
						readonly __typename: "Move";
						readonly name: string;
						readonly accuracy: number | null;
						readonly power: number | null;
						readonly pp: number;
						readonly type: Type$options | null;
					};
				} | null;
			}>;
			readonly pageInfo: {
				readonly __typename: "PageInfo";
				readonly endCursor: string | null;
				readonly hasNextPage: boolean;
				readonly hasPreviousPage: boolean;
				readonly startCursor: string | null;
			};
		};
		readonly sprites: {
			readonly __typename: "SpeciesSprites";
			readonly front: string;
		};
	} | null;
};

const document: Info = artifact as unknown as Info

export default document
```

The ` $loadingFrame` key in the loading branch is the frame discriminant (§8.7): the loaded branch
declares it as `undefined` and every frame object sets it to `true`, which is what lets `isLoaded`
narrow the union. It is a type-level key only; the runtime marks frames with its own non-enumerable
symbol (§8.7 property 1) and the key is never read or written.

`SpeciesMove` (the edge's node) is an **embedded** type (it has no `id`, no `config.types` entry and no
`@key`), so it has no record id: the compiler injects no key field into it and the node is stored inline
inside its edge's connection record (§4.5, §6.1). `Move`, `SpeciesMoveConnection`, `SpeciesMoveEdge` and
`PageInfo` are embedded for the same reason. `Type$options` is imported from the generated
`graphql/enums.ts` (§9.1).

The `refetch` block is the projection of the single `@paginate` field (§7.3); `moves` also carries a
field-level `pagination` spec, and `Info$unmasked` inlines every spread because masking is disabled
there (§9.2).


### 3.4 Worked example: the `SpriteInfo` fragment artifact

`fragment SpriteInfo on Species @loading { name sprites { front } }` compiles to a *document* like any other
(`rootType` is the type condition) `[houdini-architecture.md C]`. Its `hash` is `sha256` of its minified
wire SDL (§4.6), while the emitted fragment artifact sets `raw: ""` and exports its shared wire chunk as `_r`
(the illustrative snippet below shows the conceptual structure):

```ts
/** This file is automatically generated by Flamme. Do not edit. */
// source: src/components/Sprite.vue
import type { Artifact, LoadingType } from '@flamme-graphql/runtime'

const artifact = {
    "name": "SpriteInfo",
    "kind": "fragment",
    "hash": "24dc349133e0fb906ce51acf439d49b0ef3eeb6b984df4a3422fd8b2fd810e2c",
    "raw": `fragment SpriteInfo on Species {
    name
    sprites {
        front
        __typename
    }
    __typename
}
`,

    "rootType": "Species",
    "stripVariables": [] as Array<string>,

    "selection": {
        "fields": {
            "__typename": {
                "type": "String",
                "modifiers": "String!",
                "keyRaw": "__typename",
            },

            "id": {
                "type": "ID",
                "modifiers": "Int!",
                "keyRaw": "id",
                "loading": {
                    "kind": "value",
                },
                "visible": true,
            },

            "name": {
                "type": "String",
                "modifiers": "String!",
                "keyRaw": "name",
                "loading": {
                    "kind": "value",
                },
                "visible": true,
            },

            "sprites": {
                "type": "SpeciesSprites",
                "modifiers": "SpeciesSprites!",
                "keyRaw": "sprites",

                "selection": {
                    "fields": {
                        "__typename": {
                            "type": "String",
                            "modifiers": "String!",
                            "keyRaw": "__typename",
                        },

                        "front": {
                            "type": "String",
                            "modifiers": "String!",
                            "keyRaw": "front",
                            "loading": {
                                "kind": "value",
                            },
                            "visible": true,
                        },
                    },
                },

                "loading": {
                    "kind": "continue",
                },
                "visible": true,
            },
        },
    },

    "pluginData": {},
    "enableLoadingState": "global"
} as const

export type SpriteInfo$artifact = typeof artifact

/**
 * The masked marker a parent must carry to hand this fragment to a child. A plain object shape
 * (no conditional/mapped type) because `defineProps<...>()` resolves through a fixed node set
 * (§8.4, §8.9), and a `FragmentReference` payload rather than gql.tada's all-optional brand, so
 * `{}` and a raw unmasked object are both rejected.
 */
export type SpriteInfo$key = {
	readonly " $fragments": {
		readonly SpriteInfo: FragmentRef;
	};
	/** Frame discriminant: `undefined` here, `true` on a loading frame (§8.7). */
	readonly " $loadingFrame"?: undefined;
};

/** The fragment's own view: what the component that declares it may read. */
export type SpriteInfo$data = {
	/** Injected key field: present and visible because `Species` has an `id` (§3.5, §6.1). */
	readonly id: LoadingType | number;
	readonly name: LoadingType | string;
	readonly sprites: {
		readonly front: LoadingType | string;
	};
	readonly " $loadingFrame"?: undefined;
};

export type SpriteInfo = Artifact<'fragment', SpriteInfo$data, never, SpriteInfo$key>

const document: SpriteInfo = artifact as unknown as SpriteInfo

export default document
```

A fragment with no variables gets `$input = never` `[houdini-architecture.md G]`. `$data` carries the union
`LoadingType | string` rather than a `normal | loading` union because a fragment read at fragment granularity
can legitimately mix a loaded field with a pending one (SSR hydration plus a later page append). The
injected key field (`id`) appears in `$data` with `visible: true`, exactly as it appears in a parent's
`$result` (§3.5, §9.2).

`SpeciesSprites` is an **embedded** type (no `id`, no configured keys), so no key field is injected
into it; `sprites` is stored as an inline object inside the `Species` record rather than as a link to a
record of its own (§4.5, §6.1).

### 3.5 What the compiler injects, and why

| Injection | Where | Why |
|---|---|---|
| `__typename` | every composite selection in `raw`, and in `selection.fields` (hidden on implicit concrete selections under default masking; `visible: true` when explicitly authored, on abstract selections with `abstractFields`, or on wire-injected composites/fragments under `defaultFragmentMasking: 'disable'`) | Normalization needs a concrete type to select key fields and resolve `abstractFields`; concrete masked reads hide implicit `__typename`, while explicit selections, abstract narrowing discriminants, and unmasked configs expose it at runtime and in `$result` `[houdini-architecture.md B.4]` |
| key field (`id`, else `config.types[T].keys`, else `@key`) | every composite that **has** key fields and lacks them in the selection; `visible: true`, `loading` metadata like any user field | A record id must be computable from any payload fragment, including a mutation payload; `$result` must expose it so a component can key a `v-for`. Injected key fields are part of `$result` and of `$data` (§9.2). Non-`id` and composite key sets are required by D4 and covered by unit tests; the example's `SpeciesMove: { keys: ['name'] }` entry is a verified no-op (`research/verification-findings.md` §2) and no PoC behaviour depends on it |
| nothing at all | a composite whose type has **no** key field available (embedded, §4.5) | The type is stored inline in its parent record and never gets a record id, so there is nothing to compute. Injecting a field that does not exist on the type would be a validation error, and injecting an arbitrary one would invent an identity the schema does not have |
| ` $fragments` marker (leading space, `fragmentKey`) | runtime, on every masked read of a selection that has `fragments` | The single channel between a parent's data and a child's fragment store; each entry is `{parent, variables}` `[houdini-architecture.md B.5, OPEN QUESTIONS #4]` |
| `fragments` map | every selection with a spread, with `arguments`, `loading` and the spread's `@include`/`@skip` | The parent's side of the fragment reference: at read time it becomes the ` $fragments` marker whose entries are `{parent, variables}` (`variables` = the evaluated `arguments`, §7.15), or `undefined` when the condition excludes the spread (§7.6), the only channel a child fragment needs. It does **not** carry the child's fields |
| `fragmentAliases` map | every selection with an aliased spread (`@as(name:)`) | One reference per alias, read as a property of the parent shaped like the fragment's `$key`, so one record can carry two bindings of one fragment (§7.15). An alias never propagates to an enclosing selection: it is the spreading document's own property |
| **clones** of a bound spread | `raw` only | GraphQL has no fragment variables, so each spread of a fragment that declares variables is printed as `<Name>_<hash>` with the bound values substituted (§4.6, §7.15); the parent's inlined fields carry the `keyRaw` the fragment's own read evaluates to |
| **spread inlining** | every spread, recursively: the fragment's fields are merged into the enclosing selection at the position of the spread | The wire document (`raw`) prints the spread, but the cache must be able to *write* what the server returns, and a masked read must still hide it. Inlining makes both true: the fields are stored, and `visible` decides whether a masked read returns them. Nested spreads inline at their own depth and emit their own `fragments` entry there; a fragment spread twice at different depths inlines and masks independently at each position |
| **`visible` flags** | every field: `true` for the parent's own selection (including explicitly authored `__typename`), abstract-selection `__typename`, and the injected key field; `false`, recursively, for fields that arrived through a masked spread, for implicit concrete `__typename` under default masking, and for injected `pageInfo`/`edges`/`cursor`; `true` for a spread carrying `@mask_disable` (or under `defaultFragmentMasking: 'disable'`, including wire-injected `__typename`), whose `fragments` entry is then omitted | `visible` is the entire runtime masking mechanism (§6.4): writes ignore it, masked reads honour it, `$result` excludes what it hides and `$unmasked` includes it. A user-selected `pageInfo` with its `hasNextPage`/`hasPreviousPage` is the user's own field and stays `visible: true`; only a `pageInfo` the compiler injected is invisible |
| `pageInfo` + `cursor` + `id` + `__typename` | injects into a `@paginate` connection | Cursor bookkeeping needs `pageInfo.{startCursor,endCursor,hasNextPage,hasPreviousPage}` and each edge's `cursor` even when the user did not write them `[houdini-architecture.md B.5]` |
| `::paginated` on `keyRaw` + `updates` | Infinite pagination only | All pages accumulate under one stable cache key; SinglePage keeps per-cursor keys so back-navigation is a cache hit (D4, `[houdini-architecture.md E.3]`) |
| `loading` metadata | every `visible` field (and every spread) under a loading state | Drives `getSelection({loading:true})` (which fields become `Pending`) and the generated loading variant (D3) |
| `pluginData: {}` | every artifact | Reserved extension channel for plugins; emitted as `{}` in v1 except for `dedupe` (§7.9) |

---

## 4. Compiler pipeline

The compiler lives in `@flamme-graphql/core` and is framework-agnostic; the only Vue-aware part is the SFC
analysis layer in `@flamme-graphql/core/sfc`, reached through the `SfcAnalyzer` interface. `@flamme-graphql/vite`
and `@flamme-graphql/cli` are thin drivers over the same `compileProject()` entry point, which is what makes
build-vs-CI output identical (REQ-2.9, D7).

### 4.1 Config: `flamme.config.ts`

One config file per app, at the app root, default-exported through `defineConfig`. TypeScript (`esm`) only:
the loader imports the `.ts` file directly, which works on the pinned Node 26.15.1 because type stripping is
enabled by default from Node 22.18. The config file therefore uses type annotations only — no `enum`,
`namespace` or decorator, because Node strips types without transforming them (`.mjs`/`.js` remain accepted).

```ts
import type { CachePolicy } from '@flamme-graphql/runtime'

export interface FlammeConfig {
  /** Path to an SDL file. Relative to `projectDir`. Mutually exclusive with `url`/`schema`. */
  readonly schemaPath?: string | readonly string[]
  /** Introspection JSON file path, or an in-memory SDL string. */
  readonly schema?: string
  /** Endpoint to introspect when no schema file exists. `/graphql` for the PoC fixture. */
  readonly url?: string
  readonly headers?: Readonly<Record<string, string>>
  /** Glob(s) to discover documents in. */
  readonly include?: readonly string[]
  readonly exclude?: readonly string[]
  /** App root. Defaults to the config file's directory. */
  readonly projectDir?: string
  /** Generated directory. Defaults to `<projectDir>/.flamme`. */
  readonly runtimeDir?: string
  /** Custom scalar mapping. `type` is the TS type; `module` emits an import. */
  readonly scalars?: Readonly<Record<string, ScalarConfig>>
  /** Per-type cache-key configuration. */
  readonly types?: Readonly<Record<string, TypeConfig>>
  /** Fallback key fields for every type. Default `['id']`. */
  readonly defaultKeys?: readonly string[]
  readonly defaultCachePolicy?: CachePolicy
  readonly defaultPaginateMode?: 'SinglePage' | 'Infinite'
  readonly defaultListPosition?: 'first' | 'last'
  readonly defaultListTarget?: 'all' | 'single'
  readonly defaultFragmentMasking?: 'enable' | 'disable'
  readonly inlineLeafFragments?: boolean
  readonly logLevel?: 'error' | 'warn' | 'info' | 'debug'
  /** Compiler plugin hooks. Node-only; see §4.1.2. */
  readonly plugins?: readonly CompilerPlugin[]
}

export interface ScalarConfig {
  /** TypeScript type of a parsed value. */
  readonly type: string
  /** Module to import `type` from (e.g. `decimal.js`); emitted as `import type { Decimal } from 'decimal.js'`. */
  readonly module?: string
  /** Import as a default export. */
  readonly default?: boolean
}

export interface TypeConfig {
  /** Fields that make up the record id, in order. */
  readonly keys?: readonly string[]
  /** Opts an unkeyed embedded value object into field-level merging (`cacheMerge` / `mergeTypes`). Cannot combine with non-empty `keys`. */
  readonly merge?: boolean
  /** Root `Query` field resolving one record of this type on schemas without `Query.node(id: ID!)`. */
  readonly resolveQuery?: string | { readonly field: string; readonly arg?: string; readonly key?: string; readonly batchField?: string; readonly batchArg?: string }
}

/** One extracted document surface, before parsing: `raw` is the document text, not yet validated. */
export interface RawDocument {
  /** Operation or fragment name; empty only before naming, which §4.1.2's hooks never see. */
  readonly name: string
  readonly kind: ArtifactKind
  /** The document text as written (no `raw` printing, no injections). */
  readonly raw: string
  /** Absolute path of the file the document came from. */
  readonly file: string
  /** Posix path relative to `projectDir`, the form every diagnostic uses. */
  readonly relativePath: string
  /**
   * Which surface it came from: `'file'` (a `.gql`/`.graphql` file), `'tag'`
   * (`graphql()` in a `.ts`/`.tsx` module, the `+page.ts` `Page` export included)
   * or `'script'` (inside a `.vue` component, where a **fragment** is legal and a
   * query is FLM1027).
   */
  readonly surface: 'file' | 'tag' | 'script'
}

/** The parsed, validated document plus everything the emitter will turn into an artifact. */
export interface CompiledDocument {
  readonly name: string
  readonly kind: ArtifactKind
  readonly raw: string
  readonly file: string
  readonly ast: import('graphql').DocumentNode
  readonly selection: SubscriptionSelection
  readonly input: InputObject
}

/** Where a plugin reports a diagnostic. Implemented by the pipeline; a plugin never throws one. */
export interface DiagnosticSink {
  report(diagnostic: Diagnostic): void
}

/** What `beforeEmit`/`afterEmit` receive: the resolved config, the documents and the output tree. */
export interface EmitContext {
  readonly config: ResolvedConfig
  readonly documents: readonly CompiledDocument[]
  readonly runtimeDir: string
  /** Files written by the emitter, relative to `runtimeDir`. `afterEmit` sees the final list. */
  readonly written: readonly string[]
}

export interface CompilerPlugin {
  readonly name: string
  /** `pre` runs before the built-ins, `post` after every plugin that declares neither. */
  readonly enforce?: 'pre' | 'post'
  /** Runs in `loadConfig`, before the config is resolved. May return a replacement config. */
  config?(config: FlammeConfig): FlammeConfig | undefined
  /** Once per run, on the resolved config. Observe only: use `config` to change it. */
  configResolved?(config: ResolvedConfig): unknown
  schema?(schema: SchemaIndex, projectDir: string): void
  /** After the schema, before discovery. A returned promise is awaited. */
  beforeExtract?(context: PluginContext): unknown
  /** @deprecated Unsupported in the Rust compiler (fails with `FLM2005`); extraction runs in Rust. */
  afterExtract?(documents: RawDocument[], context: PluginContext): unknown
  /** @deprecated Unsupported in the Rust compiler (fails with `FLM2005`); IR lives in Rust. */
  transformDocument?(
    document: IrDocument,
    context: PluginContext,
  ): IrDocument | undefined | Promise<IrDocument | undefined>
  /** @deprecated Unsupported in the Rust compiler (fails with `FLM2005`); validation runs in Rust. */
  validate?(document: IrDocument, diagnostics: DiagnosticSink): void
  beforeEmit?(context: PluginContext): unknown
  afterEmit?(context: PluginContext): unknown
}

/** The context every run-level hook receives. */
export interface PluginContext extends EmitContext {
  readonly documents: readonly IrDocument[]
  readonly rawDocuments: readonly RawDocument[]
  readonly schema: SchemaIndex | undefined
  readonly projectDir: string
  readonly options: CompilerRunOptions
  readonly diagnostics: readonly Diagnostic[]
  readonly hasErrors: boolean
  readonly emit: EmitBag
  report(diagnostic: Diagnostic): void
}

export function definePlugin(plugin: CompilerPlugin): CompilerPlugin
export function createCompilerHost(config: ResolvedConfig, options?: CompilerHostOptions): CompilerHost
export function defaultPlugins(options?: DefaultPluginsOptions): readonly CompilerPlugin[]
```
/** What `loadConfig` returns: every option resolved, no `undefined` left. */
export interface ResolvedConfig extends FlammeConfig {
  readonly projectDir: string
  readonly runtimeDir: string
  readonly include: readonly string[]
  readonly exclude: readonly string[]
  readonly types: Readonly<Record<string, TypeConfig>>
  readonly defaultKeys: readonly string[]
  readonly defaultCachePolicy: CachePolicy
  readonly plugins: readonly CompilerPlugin[]
}

export const defineConfig: (config: FlammeConfig) => FlammeConfig
export function loadConfig(projectDir: string): Promise<ResolvedConfig>
export function resolveConfig(config: FlammeConfig, projectDir: string): ResolvedConfig
```

Defaults (every option that has one):

| Option | Default | Why |
|---|---|---|
| `schemaPath` | `./schema.graphql` if it exists, else required | Houdini's convention-based fallback `[houdini-architecture.md F]` |
| `include` | `['src/**/*.{vue,ts,tsx,graphql,gql}']` | Houdini's default is `src/**/*`; we name extensions so a stray `README.md` is never scanned `[extraction-and-vite.md B.1]`. `walkFiles` also traverses explicit `../` monorepo sibling prefixes (matched only against explicit `../` patterns). |
| `exclude` | `['**/*.d.ts', '**/node_modules/**', '<runtimeDir>/**']` | Generated code must never be re-extracted; a feedback loop here is silent |
| `projectDir` | config file directory | Resolved relative to `dirname(configFile)` when explicitly set; must be a non-empty string (`FLM2001`). |
| `runtimeDir` | `.flamme` | §2.4 |
| `scalars` | `{}` plus built-ins (`String→string`, `ID→string`, `Int/Float→number`, `Boolean→boolean`) | Houdini's mapping, with `config.scalars` taking precedence `[houdini-architecture.md G]` |
| `types` | `{}` | |
| `defaultKeys` | `['id']` | Houdini's `keyFieldsForType` falls back to `defaultKeys ?? ['id']` `[houdini-architecture.md D]` |
| `defaultCachePolicy` | `CacheOrNetwork` | D4/D5 |
| `defaultPaginateMode` | `SinglePage` | Matches the PoC; Houdini's default is Infinite, see §14 |
| `defaultListPosition` | `last` | Houdini's `defaultListPosition` `[houdini-architecture.md F]` |
| `defaultListTarget` | `single` | Houdini's `defaultListTarget` |
| `defaultFragmentMasking` | `enable` | D3, REQ-2.3 |
| `inlineLeafFragments` | `false` | Inline eligible spreads on the wire (§4.4a). |
| `logLevel` | `info` | |
| `plugins` | `[]` | |

The PoC's config, verbatim:

```ts
import { defineConfig } from '@flamme-graphql/core'

export default defineConfig({
  schemaPath: './server/schema.graphql',
  url: '/graphql',
  include: ['src/**/*.{vue,ts,graphql,gql}'],
  exclude: ['server/schema.graphql'],
  // Reproduced for fidelity with Houdini's react-final config. VERIFIED NO-OP
  // (research/verification-findings.md §2): SpeciesMove has no `name` field and
  // no document selects one, so this changes nothing. The cache must support
  // non-`id` and composite keys (and §13.1 tests that), but the PoC does not
  // depend on this entry, and pagination is not built on it.
  types: {
    SpeciesMove: { keys: ['name'] },
  },
})
```

#### 4.1.2 Compiler plugin seam (REQ-2.9)

`plugins` is an ordered array of Node-side objects (`definePlugin` is the identity helper that gives one
full type checking). Every hook is optional, and one host function, `createCompilerHost(config, options)`,
owns the lifecycle: `generate()` creates it once per run and calls its stage methods in order. A plugin
cannot change the artifact shape (the emitter is closed), so the seam is the stages around it:

| Hook | When | What it may do |
|---|---|---|
| `config` | in `loadConfig`, before resolution | return a replacement config |
| `configResolved` | once per run, before the schema loads | observe the resolved config |
| `schema` | after the schema index is built, before extraction | observe the index |
| `beforeExtract` | after the schema, before discovery | observe; read the config |
| `afterExtract` | mid-compile AST stage | `@deprecated` — unsupported (`FLM2005`; runs in Rust) |
| `transformDocument` | mid-compile IR stage | `@deprecated` — unsupported (`FLM2005`; IR lives in Rust) |
| `validate` | mid-compile validation stage | `@deprecated` — unsupported (`FLM2005`; runs in Rust) |
| `beforeEmit` | once, before anything is written | add, replace or delete files in `ctx.emit`, or call `ctx.report()` |
| `afterEmit` | once, after the tree is on disk (not in check mode) | observe `ctx.written` |

`enforce: 'pre'` runs a plugin before the built-ins and `enforce: 'post'` after every plugin that
declares neither; everything else keeps the order the config file gives, and inside a stage the host
awaits a hook that returns a promise before it starts the next one. The built-ins are
`defaultPlugins({ persisted })`: `artifactsPlugin`, `propsPlugin`, `schemaPlugin`, `tsconfigPlugin` and
`runtimePlugin`, plus `persistedPlugin` under `--persisted`.

**Failure contract (FLM2005).** Registering an unsupported mid-compile hook (`afterExtract`,
`transformDocument`, `validate`) fails fast with `FLM2005` naming the plugin and hook. A plugin that
throws, or whose hook rejects, also fails the run with one `FLM2005` error diagnostic naming the
plugin and hook: `Compiler plugin "<name>" failed in <hook>: <message>`, located at
`flamme.config.ts:1:1`. Pre-emit errors stop the write so nothing is written and the previous tree
stays intact; `afterEmit` runs after the write and does not roll back already-written files. The host
is also the only writer of the generated tree (`beforeEmit` fills `EmitBag`, one stage writes it).

This seam is deliberately smaller than Houdini's Go plugin SDK, which proves the hooks are enough to
build a framework layer `[houdini-architecture.md F]`; a Vue framework layer does not need a plugin
because artifacts and types already exist.

### 4.2 Discovery

Step 1 of the six-step algorithm: a filesystem walk of `include` minus `exclude`, sorted by posix path so
the output is deterministic `[extraction-and-vite.md Appendix step 1]`. Four surfaces are recognized:

| Surface | Discovery | Offset basis |
|---|---|---|
| `.graphql` / `.gql` file | one definition, multiple fragments, or one operation plus helper fragments | each definition's UTF-16 `loc.start` offset (`0:0` for a single definition) `[extraction-and-vite.md B.1]` |
| `<fragment lang="graphql">` / `<fragment lang="gql">` SFC block in `.vue` | single GraphQL fragment per block; operations are FLM1027 | custom block inner `loc.start.offset` |
| `graphql()` tag or call in `.ts`/`.tsx` | Babel scan of the whole file | `0`, file text is the script |
| `graphql()` tag/call inside `<script setup>` / `<script>` | Oxc scan of the block; a **fragment** only, and queries are FLM1027 | `descriptor.scriptSetup.loc.start.offset` (or `descriptor.script.loc.start.offset`) |
| the `Page` export of `+page.ts` / `+layout.ts` | resolution over the scanned module (see §4.3) | the module's own offsets |

Other SFC custom blocks (such as `<gql>`, `<docs>`, or `<fragment lang="json">`) are not document surfaces and are ignored with no extraction, no rewriting, and no diagnostic. `<fragment>` blocks with omitted `lang`, `lang="graphql"`, or `lang="gql"` are typed natively in TypeScript 7.1 via `@flamme-graphql/content-mapper/vue-plugin` under `@vue/content-mapper`, stripped and bound to their compiled artifact by `@flamme-graphql/vite`, and served by `flamme-lsp`.

Files whose extension is in `include` but which contain no document are not an error. Files that contain a
document but are *not* in `include` are reported only when a `.gql` import resolves to them (FLM1017).

### 4.3 The six-step extraction algorithm, specialized to Vue

**Step 1 — walk.** As §4.2; paths are normalized to posix in one place and every generated import specifier
uses posix separators `[extraction-and-vite.md F risk 13]`.

**Step 2 — extract offsets.** For `.vue` we call `parse(source)` from the analyzer and take
`descriptor.scriptSetup` (falling back to `descriptor.script`). `loc` is built from `node.innerLoc`, so
`loc.start.offset` is the offset of the **first character of the script content**, not of the `<script>` tag,
and `content` is literally `source.slice(loc.start.offset, loc.end.offset)`. Therefore any offset `n` inside
`content` maps to `loc.start.offset + n` in the file with no line/column conversion
`[extraction-and-vite.md A.1]`. Our analyzer interface exposes exactly that:

```ts
export interface SfcScriptBlock {
  readonly kind: 'setup' | 'script'
  /** The script text, identical to `source.slice(loc.start.offset, loc.end.offset)`. */
  readonly content: string
  /** Absolute offset of `content[0]` in the .vue file. */
  readonly offset: number
  readonly lang: 'js' | 'jsx' | 'ts' | 'tsx'
  readonly attrs: Readonly<Record<string, string | true>>
}
export interface SfcAnalysis {
  readonly scripts: readonly SfcScriptBlock[]
}
export type SfcAnalyzerName = 'vize' | 'vue-compiler-sfc'
export interface SfcAnalyzer {
  readonly name: SfcAnalyzerName
  /** `filename` is required: diagnostics are mapped through it and `src` blocks resolve against its directory. */
  analyze(source: string, filename: string): SfcAnalysis
}
```

`analyze(source, filename)` takes **two** arguments, always: the SFC text and the absolute file path. Both
analyzers produce the same thing, the file's script blocks with `innerLoc`-style offsets
(`createVizeAnalyzer` recovers them from the source text, `createVueAnalyzer` reads them from
`@vue/compiler-sfc`), so the two implementations cannot drift. Custom blocks are not analyzed at all.

Two traps, both mandatory to handle:

* **The `pad` trap.** `parse()` has a `pad` option that prepends padding to `block.content` *without
  adjusting `loc`*; with padding enabled, `content` no longer begins at `loc.start.offset` and all offset
  arithmetic silently breaks. We never pass `pad` and never index `content` without its `offset`
  `[extraction-and-vite.md A.2, F risk 7]`.
* **`compileScript` / `genDefaultAs`.** `@vitejs/plugin-vue` does not expose `genDefaultAs` or
  `inlineTemplate` (its `Options.script` omits both), so nothing we can pass can steer how the script is
  compiled `[extraction-and-vite.md A.3]`. The consequence is a design constraint, not a bug: **all
  rewriting happens to the source text before plugin-vue sees it**, which is exactly what `enforce: 'pre'`
  on our transform plugin guarantees `[extraction-and-vite.md A.5]`. We therefore never call
  `compileScript`; `parse()` also does not populate `scriptAst`/`scriptSetupAst` (only `compileScript`
  does), so we Babel-parse the block ourselves `[extraction-and-vite.md A.1]`.

Additional rules:

* `<script setup>` wins over `<script>` when both exist; documents may appear in either. A document in
  `<script setup>` and one in `<script>` of the same file are separate documents in the same file.
  A `<script setup>`/`<script>` block with no content is not analyzed.
* `<script src="...">`: the block's content is empty and the real text lives elsewhere. We follow `src`
  through the analyzer when it resolves inside `projectDir`, otherwise fail with FLM1070
  (`[extraction-and-vite.md F risk 6]`).
* `<script setup generic="...">` needs no special handling (we do not use Svelte's blanking trick; Vue's
  `innerLoc` gives the bounds directly `[extraction-and-vite.md B.3]`).
* **A component declares fragments, not queries.** A `graphql()` tag whose definition is an **operation of
  kind `query`** inside a `.vue` file is **FLM1027** (error): a page's query belongs to `+page.gql` or to
  the `Page` export of `+page.ts`. Fragments stay colocated with the component that reads them, and
  mutations/subscriptions declared inline stay legal.

**The `Page` export of `+page.ts` / `+layout.ts`.** A page's query may be declared programmatically in the
module beside the page:

1. The module exports a binding named `Page` (`export const Page = …`, `export { Page }` or
   `export { X as Page }`); no such export is **FLM1028**.
2. `Page` resolves through local aliases to a `graphql()` tag declared in the module, or to an import.
   Anything else is **FLM1029**.
3. An import is followed to the document it names: a `.gql`/`.graphql` target is that file's document, and a
   code module is matched by the imported name (the generated `<Name>Document` spelling included) or, when
   it declares exactly one document, by that document. An unresolved or ambiguous import is **FLM1029**.
4. A directory that declares both `+page.gql` and `+page.ts` (or both `+layout.gql` and `+layout.ts`) is
   **FLM1030** (error): the document file is that page's loader. The convention adds
   `pagesDir/**/+page.ts` and `pagesDir/**/+layout.ts` to `include`, like the document files.

**Step 3 — scan.** Babel-parse the block with the block's own `lang` and walk the AST for
`TaggedTemplateExpression` whose tag is the `graphql` identifier and `graphql(...)` calls
`[extraction-and-vite.md Appendix step 3]`.

* **Not supported (v1):** the `GraphQL<\`...\`>` type-level property signature that Houdini's extractor
  also accepts. The build-integration slice verified that it is never extracted, no artifact is
  produced and no diagnostic fires, so it is removed from the supported surfaces rather than left as a
  silent gap. A `GraphQL<...>` reference that resolves to our `$flamme` import is now a diagnostic
  (see §4.5), because a document that produces no artifact must fail loudly (D8's argument applied to
  documents). `.graphql`/`.gql` files, `graphql()` tags, the `Page` export of `+page.ts` and a
  colocated fragment in a component are the supported surfaces; see §14.3.

* **Binding resolution is required.** Houdini matches the identifier *text* `graphql` in both its regex and
  its Babel walker, so any local variable named `graphql` is picked up; its own corpus asserts that matching
  inside a string literal is intended `[extraction-and-vite.md B.1, F risk 14]`. We do the opposite: the tag
  is ours only when the identifier resolves to an `ImportDeclaration` whose source is `$flamme` (or to
  a `require('$flamme')` binding). Unresolved `graphql` identifiers are ignored, and the compiler emits
  a `logLevel: 'warn'` diagnostic naming the file so a mis-import is visible rather than silent.
* Only a single `quasi` with no expressions is supported; `${…}` interpolation inside a document is an
  error (FLM1067 detail: "graphql`…` must be a static string").
* The template content is taken from `quasi.quasis[0].value.raw` (escaping preserved) and `\`` unescaped
  exactly as Houdini does `[extraction-and-vite.md B.1 step, B.2]`.
* Each string is parsed with `graphql.parse` (FLM1011 on syntax error) and must contain **exactly one**
  definition (or multiple fragments / one operation plus helper fragments in a standalone `.gql`/`.graphql` file; `FLM1064` otherwise), and every definition must be an operation or a fragment (`FLM1065` for type-system definitions, checked before `FLM1064`).

**Step 4 — parse, validate, name, emit.** §4.4–§4.7.

**Step 5 — rewrite.** In the `enforce: 'pre'` transform:

1. Replace the tag node with a reference to the artifact import: `graphql(\`…\`)` → the imported identifier
   (`InfoDocument`), `new`-free. Nothing else changes.
2. Insert `import InfoDocument from '$flamme/artifacts/Info'` with `ensure_imports`: walk existing
   `ImportDeclaration` specifiers, reuse a compatible local name, alias on collision, and `unshift` a new
   declaration when needed `[extraction-and-vite.md B.5]`.
3. In a `.vue`, rewrite **every** script block that produced a document, in one pass. A file may hold
   documents in `<script setup>` **and** in `<script>` (§4.3 rules), so the splices are applied in
   **descending offset order** and each rewrite is a replacement of exactly that block's content range:
   `source.slice(0, offset) + rewritten + source.slice(offset + content.length)`, iterated from the
   highest `offset` to the lowest so earlier offsets stay valid. With MagicString this is one
   `s.update(offset, offset + content.length, rewritten)` per block, which produces a single map. A test
   covers a fixture with a `graphql()` tag in both blocks and asserts that **both** are rewritten (the
   second block's tags are the failure mode: they would otherwise reach the bundler as raw text and fail
   at runtime, not at compile time).
4. Return `{ code, map }` with the sourcemap shifted by the number of lines before the script block **on
   both sides** (generated and original), per block. Houdini's own comment records a real bug where only
   the generated side was shifted; getting this wrong does not fail the build, it silently misroutes
   template errors and stack traces `[extraction-and-vite.md B.4, F risk 5]`. A test maps a generated
   position back to a known line inside `<script setup>` of a fixture that has template content before the
   script, and a second test does the same for the `<script>` block in a two-block file.
5. `this.addWatchFile(<abs artifact path>)` for each document so the artifact is a watched dependency of
   the module that referenced it `[extraction-and-vite.md B.5, C.4]`.

**Step 6 — incremental rebuild and HMR.** §4.8.

### 4.4 Fragments: injection, reachability, generation

Three separate mechanisms share the word "injection"; they are specified separately because they fail
differently.

**(a) Transitive inclusion into `raw`.** When an operation `D` spreads fragment `F`, `D`'s `raw` contains the
printed `F` definition and, transitively, every fragment `F` spreads. `raw` holds the minified single-line
operation plus all transitively referenced fragments, sorted by definition name and concatenated directly
with no separator or trailing newline; `hash` is the sha256 of the exact printed bytes `[houdini-architecture.md B.4]`.
Fragment artifacts emit `raw: ""` (while keeping their deterministic `hash` and exporting a shared wire SDL
string `_r` for operations to compose). Fragment *definitions are never textually injected into application source*:
the parent's source keeps `...SpriteInfo` and the artifact carries the resolved set. This is essential for
colocation, because the fragment lives in a component file the parent never imports.

With `inlineLeafFragments: true`, the printer can replace a field's sole spread with the
fragment's leaf fields when the type condition matches the declared field type. The spread and
fragment must be unbound and free of directives, and each leaf must be free of directives.
Pagination and operations requiring fragment argument resolution keep their normal wire form.
Only definitions still reachable after printing are included. Masking, source dependencies and
fragment artifacts use the original tree. The operation hash covers the resulting bytes.

**(b) Name resolution is project-global.** A fragment declared on any surface is visible to any document by
name; there is no import statement for fragments and no per-file scoping. Consequences:

* Two fragments with the same name in different files is FLM1004 DuplicateDocumentName (error), with both
  file locations and the original definition's location.
* A spread with no definition anywhere is FLM1001 UnknownFragment. The message includes the spread's
  `file:line:column`, computed from the document offset plus the block offset (`loc.start.offset + n`, then
  a line/column binary search over newline offsets, as Houdini does `[extraction-and-vite.md B.1]`).
* A fragment that no root operation can reach is FLM1002 UnusedFragment (warning, so standalone cache-only or `readFragment` fragments still emit artifacts while colocation dead fragments remain visible `[fragments-first-class.md F risk 8]`).
* Reachability is computed over the spread graph from every operation (query, mutation, subscription) in the
  project, following spreads inside fragments. A project with **zero** operations and at least one fragment
  reports every fragment as unreachable, with a hint naming the likely cause (`include` glob mismatch).

**(c) Generated list fragments.** `@list(name: "X")` makes three synthetic fragments available for
mutation payloads, named `X_insert`, `X_remove` and `X_toggle`, each on the list's element type and each
selecting the key field. The PoC's mutation spreads `...FavoriteSpecies_toggle`
`[pokedex-example-spec.md C.7]`. They are *not* artifacts and are not emitted as documents; they are
resolved during validation into list operations on the mutation artifact (§7.4). A spread of `X_toggle`
where `X` is not a registered list name is FLM1016 UnknownListFragment. Two `@list` directives with the same
name on different element types is FLM1012 ListNameCollision.

### 4.5 Validation

Schema validation runs `graphql.validate` with the standard rule set plus our rules; every diagnostic is
mapped back to a source position. Custom rules and their codes:

| Code | Condition | Message template |
|---|---|---|
| FLM1001 | spread with no matching fragment | `Unknown fragment "SpriteInfo" spread by "Info" at src/routes/Info.gql:4:18.` |
| FLM1002 | fragment unreachable from any operation | `Fragment "FavoritePreview" (src/components/FavoritePreview.vue:11:1) is never spread by an operation; add it to a query or delete it.` |
| FLM1003 | operation without a name | `Anonymous operations are not supported; name the query at src/routes/+page.gql:1:1.` |
| FLM1004 | duplicate operation or fragment name | `Duplicate document name "Info": first declared at src/routes/Info.gql:1:1, redeclared at src/pages/Info2.gql:1:1.` |
| FLM1005 | a type **declares or is configured with** keys that the selection cannot provide | `Type "Species" declares key fields [id] but the selection for "species" provides none of them; select "id" or fix types: { Species: { keys: [...] } } in flamme.config.ts.` |
| FLM1006 | fragment spread cycle | `Fragment cycle detected: SpriteInfo → SpeciesPreview → SpriteInfo.` |
| FLM1007 | any `graphql.validate` failure (unknown field, unknown argument, unknown type, missing required argument, wrong argument type, undefined/unused variable, impossible fragment spread) | the `graphql` message, prefixed with the source position |
| FLM1008 | a directive that is not in the supported set (§7) | `Directive "@refetchable" is not supported by flamme 0.x; it is reserved (see spec/spec.md §7.11).` |
| FLM1009 | more than one `@paginate` field in one document | `Document "Info" paginates two fields ("moves", "pokemon"); only one paginated field per document is supported.` |
| FLM1010 | retired (previously banned duplicate `.gql` basenames; `ambient.d.ts` now disambiguates shared basenames by shortest unique trailing path suffix) | — |
| FLM1011 | GraphQL syntax parse error | `<path:line:col> cannot parse the document: <message>` |
| FLM1012 | `@list` name reused for a different element type | `List "FavoriteSpecies" is also declared on type "Move" at …` |
| FLM1013 | `@loading(count:)` on a non-list field | `@loading(count: 3) requires a list field; "name" is Species.name.` |
| FLM1014 | both `@mask_enable` and `@mask_disable` on one spread | `Conflicting mask directives on the spread of "SpriteInfo".` |
| FLM1015 | `@key` on a field that is not a selectable scalar, or on a non-composite field | `@key is only allowed on scalar fields of composite types; "moves" is a connection.` |
| FLM1016 | spread of an unknown list pseudo-fragment | `Unknown list fragment "Favorites_toggle"; no @list(name: "Favorites") exists.` |
| FLM1017 | a relative or absolute value import of a `.gql`/`.graphql` file that resolves outside `include`, or to a file with no document (type-only imports such as `import type` from `schemaPath` and non-relative path aliases are skipped) | `src/other/Query.gql is imported by src/routes/Info.ts but is not matched by include; add it to flamme.config.ts.` |
| FLM1027 | a **query** declared inline in a component (a removed surface, §4.3) | `src/components/Panel.vue:4:18 "src/components/Panel.vue" declares the query "Panel" (operation "Panel") in a component; move it to a colocated "+page.gql" document or a "+page.ts" Page export.` |
| FLM1028 | a `+page.ts`/`+layout.ts` with no `Page` export | `src/pages/+page.ts:1:1 "src/pages/+page.ts" has no "Page" export; export the page's query as \`export const Page = graphql\`…\`\`, import it from a shared module, or delete the file.` |
| FLM1029 | a `Page` export that does not resolve to a document | `src/pages/+page.ts:1:1 "src/pages/+page.ts" exports "Page" but it does not resolve to a document: "…" declares no document.` |
| FLM1030 | a directory declares both a colocated document and a page module (`+page.gql` and `+page.ts`, or `+layout.gql` and `+layout.ts`) | `src/pages/+page.ts:1:1 this directory declares both "+page.gql" and "+page.ts"; "+page.gql" is the page's loader. Delete one of them.` |
| FLM1051 | a fragment variable whose type is not an input type, or declared twice | `Variable "$locale" of fragment "Bad" has the type "Strin!", which is not an input type of the schema.` |
| FLM1052 | a fragment variable's default that does not fit its type | `The default of variable "$locale" of fragment "Bad" does not fit its type "String!": 3 is not a "String!".` |
| FLM1053 | a spread argument the fragment does not declare, or passed twice | `...LocalizedName(lang: …) passes an argument the fragment does not declare; it declares $locale.` |
| FLM1054 | an argument that does not fit its variable's type (or a list/object literal containing a variable) | `...LocalizedName(locale: …) does not fit the variable's type "String!": 3 is not a "String!".` |
| FLM1055 | a non-null fragment variable without a default not passed | `The spread of "Required" does not pass the required variable "$locale" ("String!", no default); write ...Required(locale: …).` |
| FLM1056 | two unaliased bindings of one fragment in one selection | `Fragment "LocalizedName" is spread twice on one record with different arguments, (locale: "ja") and (locale: "fr"), but a record has one " $fragments" slot per fragment.` |
| FLM1057 | `@as` without a name, unmasked, on an embedded parent or a list operation, or colliding with a field or another alias | `@as(name: "name") collides with the field "name" in the same selection.` |
| FLM1058 | a spread inside a fragment whose `@include`/`@skip` reads a variable the fragment does not declare (§7.6) | `@include(if: $show) on the spread of "LocalizedName" inside fragment "Cond" reads "$show", which "Cond" does not declare; a reference carries only its fragment's own arguments, so the condition could not be evaluated when "Cond" is read.` |
| FLM1059 | a paginated fragment's variable named like its companion's key or page variables | `Variable "$id" of fragment "Moves" is also a variable of its pagination companion "Moves_Pagination_Query" (the owner's key or a page argument), so a page request could not tell the two apart; rename it.` |
| FLM1060 | a fragment variable the fragment never uses | `Variable "$locale" is declared by fragment "Unused" but never used in it; a fragment variable is scoped to its fragment, so use it there or remove it.` |
| FLM1061 | `@arguments` or `@with` | `Directive "@with" was replaced by the fragment-arguments syntax; pass the arguments on the spread: ...Name(locale: "ja").` |
| FLM1050 | a `+page.*` file directly inside a parenthesised route-group directory, which declares a layout and no page | `src/pages/[id]/(types)/+page.gql is a page file directly inside the route group "src/pages/[id]/(types)"; a parenthesised directory shares a layout without adding a URL segment, and declares no page.` with the hint `move "…" out of "…": if the data belongs to a component, declare a fragment beside it and read it with \`useFragment\`; if the component owns the request, put the query in a standalone document and read it with \`useQuery(Document, variables)\`.` |

`FLM1050` is the next free code after `FLM1049`, and `FLM1051`–`FLM1061` follow it for fragment
arguments (§7.15); `FLM1048` stays retired with the TypeScript backend it belonged to. `FLM1005`…`FLM1049` are unchanged.

`FLM1018` (the `<gql>`-block typed-access warning) is **retired** with the block surface it belonged to;
the code is not reused, and no other diagnostic was renumbered.

Validation is total: after it, every reachable fragment has a definition, every selection that needs a key
field has one, every list name has one element type, and every document has exactly one paginated field at
most. Anything that would produce a runtime `undefined` is a build error (D7).

#### 4.5.1 Embedded types (Houdini's `isEmbedded()`)

`FLM1005` is *not* "every composite has a key field"; that reading rejects the PoC schema, whose
`SpeciesSprites`, `SpeciesMove`, `SpeciesMoveEdge`, `SpeciesMoveConnection`, `PageInfo`,
`SpeciesConnection`, `ToggleFavoriteOutput` and `SpeciesFavoriteToggledOutput` have no `id` at all. The
rule is Houdini's `isEmbedded()` (`houdini/src/runtime/cache/index.ts:1525-1530`, quoted in
`research/verification-findings.md` §2):

> A composite type is **embedded** when no key field is available for it. A key field is available when
> the type declares `@key`, **or** `config.types[T].keys` is set for it, **or** the configured
> `defaultKeys` (default `['id']`) name a field the type actually has.

An embedded type is stored **inline inside its parent record**, is never assigned a record key, and is
therefore **exempt from FLM1005**. FLM1005 fires only in the other direction: a type that *does* have keys
(`@key` or `config.types`, or a schema field matching `defaultKeys`) whose selection cannot provide
their values. So:

* `Species`, `Move` and every type with an `id` are records; a selection that omits the key gets the key
  field injected (§3.5).
* `SpeciesSprites`, `SpeciesMove`, `Move`, `PageInfo`, `SpeciesEdge`, `SpeciesMoveEdge`, both connection
  types and both mutation outputs (`ToggleFavoriteOutput`, `SpeciesFavoriteToggledOutput`) are embedded:
  no key is injected, and their payloads are inlined in their parent's field value rather than stored as
  links (§6.1, §6.4). The full list is the schema's key-less composites, and FLM1005 can never fire for any
  of them.
* The example's `types: { SpeciesMove: { keys: ['name'] } }` entry would make `SpeciesMove` a *configured*
  type, i.e. not embedded. It is retained for fidelity but is a verified no-op: `SpeciesMove` has no
  `name` field and no document selects one, so `keyFieldsForType` resolves to a field the payload never
  has, and Houdini's `isEmbedded()` treats the type identically either way
  (`research/verification-findings.md` §2, §6.3 below). Nothing in the design depends on it; the
  non-`id` and composite key *mechanism* is implemented and unit-tested independently.

**When an embedded object still needs list/pagination storage.** Inlining is per *field value*, not per
type. A field whose value is a list, or a connection under `@paginate`/`@list`, is **not** inlined even
when its element type is embedded: the connection object gets a synthetic record whose id is built from
its parent's id, the field's `keyRaw` and the pagination arguments (`<Type>:<parent-id>:<field-args>`,
§6.3), so that page appends, membership changes and invalidation can address it. Its `edges`, `pageInfo`
and each embedded element are then inlined inside that record. The rule is:

| Field value | Storage for an embedded element type |
|---|---|
| a single object (`sprites`, `pageInfo`, `node`, a mutation output) | inlined into the parent record's field |
| an array of objects (`edges`, `evolution_chain`) | inlined into the parent record's field as a JSON array |
| a connection under `@paginate`/`@list` | the connection itself is a record (§6.3); its `edges`/`pageInfo` are inlined in it |
| an explicit `@list(name:)` field | the list membership is a synthetic `List:<name>` record; the elements are records when keyed, inlined when embedded |

This is also why a fragment may target an embedded type: `fragment MoveDisplay on SpeciesMove` reads its
fields from the inlined object. A masked spread on a non-root **embedded type itself** has no record id
to name, so no ` $fragments` reference is generated for it (`FLM1023`, §9.2) and its fields stay
readable only through the unmasked read, which inlines them into the parent's selection. Root operation
types (`Query`, `Mutation`, `Subscription`, addressed at `_ROOT_`) and unmasked spreads (`@mask_disable`
or `defaultFragmentMasking: 'disable'`) do not emit `FLM1023`.

**Inlining stops at the field value.** A **keyed** composite reached *through* an embedded ancestor is
still a record: `node` on an embedded `SpeciesMoveEdge` is written like any other keyed composite, and
its id takes the place of the object inside the inlined value (`node: "Move:1"`), because the `links`
table has no slot for a field no record holds. A fragment spread at that position gets the usual
` $fragments` reference, with the node's own record id as `parent` (§6.4, §8.4), so the difference
between `moves { ...F }` and `moves { edges { node { ...F } } }` is the extra hop, never addressability.

### 4.6 Naming and hashing

| Thing | Rule |
|---|---|
| Document name | the operation name, or the fragment name. Exactly one definition per document, so this is unambiguous `[extraction-and-vite.md B.6]` |
| Artifact path | `<runtimeDir>/artifacts/<Name>.ts` |
| Fragment-argument clone | `<Name>_<hash>`: `Name_` + 6 base36 chars of FNV-1a-32 over the canonical JSON of the resolved arguments (an unbound one as `null`); an aliased spread's clone hashes the same object plus `"@as": true`, and its aliased fields take the same 6 chars as their suffix (§7.15). A clone exists only in `raw`: it gets **no artifact file**, because the reader reads through the fragment's own artifact with the reference's variables |
| `hash` | **`sha256` over the exact minified wire bytes printed by the compiler (no `trim()`, no normalization anywhere)** — matching `artifact.raw` on operations and the printed fragment wire SDL on fragments (which emit `raw: ""`). Lowercase hex, 64 chars. It is the document id for dedupe, for the persisted-query manifest (future) and for HMR. Precomputed at build time so the browser never prints or hashes a document `[houdini-architecture.md B.4; vue-graphql-prior-art.md D3, D4]` |
| Cache subscription key | `` `${recordId}::${artifact.hash}` `` where `recordId` is `Type:id` or `ROOT` (§6.5); a fragment reference with bound arguments appends `` `::${stableStringify(variables)}` `` (`fragmentSubscriptionKey`, §6.6) |
| Trailing marker | **Deliberately omitted.** Houdini appends a `"HoudiniHash=<hash>"` string statement; verification showed nothing in its pipeline reads it (it drove legacy build stats) `[research/verification-findings.md §1]`. Our artifact ends with the type exports, and the `hash` field plus `manifest.json` carry everything change detection and HMR need (§4.8) |

Determinism rules (a golden test compares two consecutive runs byte-for-byte): `selection.fields` keys are
sorted by response key (aliases included) after `__typename`; `selection.fragments` keys are sorted by
fragment name; `raw` preserves source order for fields and sorts definitions by name; `input.fields`,
`input.types` and `input.defaults` keys are sorted; array order in `updates`, `path` and `operations` is
semantic and never sorted.

### 4.7 The generated tree

```
.flamme/
├── ambient.d.ts          # module declarations for .gql/.graphql imports (by basename or shortest unique trailing path)
├── index.ts              # export * from './runtime/index'; artifact barrel; typed graphql()
├── runtime/
│   ├── index.ts          # re-export of @flamme-graphql/runtime + generated cacheKeys/defaultKeys/
│   │                     #   snapshotScope/runtimeCapabilities/capabilities constants and version stamps
│   └── selection.ts      # zero-dependency compact selection helpers (`_sel`, `_sf`) imported by artifacts
├── artifacts/
│   ├── Info.ts
│   ├── SpriteInfo.ts
│   ├── SpeciesPreview.ts
│   ├── MoveDisplay.ts
│   ├── FavoritePreview.ts
│   ├── Favorites.ts
│   └── ToggleFavorite.ts
├── graphql/
│   ├── enums.ts          # `Type$options` unions, one per enum used
│   └── inputs.ts         # input object types used by documents
├── schema.graphql        # the schema this artifact set was compiled against
├── manifest.json         # machine-readable index for the runtime, HMR and the CLI
└── tsconfig.json         # §2.4
```

`index.ts` is the only module users import:

```ts
export * from './runtime/index'   // also re-exports `cacheKeys`, `defaultKeys`, `COMPILER_VERSION`

export { default as Info } from './artifacts/Info'
export type { Info$result, Info$input, Info$unmasked, Info$artifact } from './artifacts/Info'
export { default as SpriteInfo } from './artifacts/SpriteInfo'
export type { SpriteInfo$data, SpriteInfo$key, SpriteInfo$artifact } from './artifacts/SpriteInfo'
// …one value line plus one type line per artifact…

/** Typed `graphql()`: a keyed lookup, not an overload table. */
export interface DocumentMap {
  "query Info($id: Int! = 1) @loading {\n\tspecies(id: $id) { … }\n}": typeof import('./artifacts/Info').default
  // …one key per document…
}
export function graphql<T extends keyof DocumentMap>(source: T): DocumentMap[T]
export function graphql(source: string): never
```

Documents are re-exported as **values**; the `$`-suffixed names are re-exported as **types**. A document's
handle type is reachable as `typeof Info` (or via `import type { Info } from '../artifacts/Info'` inside the
generated tree), which avoids a value/type name collision in the barrel.

The keyed lookup is chosen over graphql-code-generator's one-overload-per-document table because overload
tables must be enumerated by the checker and their own source comment warns about signature length
`[extraction-and-vite.md D.1, F risk 11]`. Keys are the *exact* source string (whitespace included, tabs as
written); the compiler emits them from the extracted `quasi.value.raw`. A string that is not in the map
resolves to the second signature and yields `never`, so passing it to a hook is a type error rather than an
`any`.

`ambient.d.ts` makes standalone `.gql`/`.graphql` operation and fragment imports typeable without a
wildcard-to-`any` shim, keyed by each file's actual basename (or shortest unique trailing path
suffix when multiple folders share a basename) with both named and default exports. Sibling relative
imports of files that share a basename across folders are typed by `@flamme-graphql/content-mapper`
or `flamme generate --declarations` sidecars. It also declares a global `interface FlammeFragmentRegistry`
mapping fragments authored in `.ts`/`.tsx`/`.js` modules to their generated `$data`, `$unmasked`, and
`$key` artifact types so `.gql` and `.vue` `<fragment>` spreads resolve them under `tsc`:

```ts
declare module '*/Info.gql' {
	const document: typeof import('./artifacts/Info')['default']
	export { document as Info }
	export default document
}
```

`manifest.json` (consumed by the dev server for ownership checks, by the CLI for `check`, and by the router
adapter for prefetch):

```json
{
  "version": 1,
  "compiler": "0.0.0",
  "runtime": "0.0.0",
  "schemaHash": "9c1f0f0c53d4a2f0c4d1e3a5b7c9d1e3f5a7b9c1d3e5f7a9b1c3d5e7f9a1b3c5",
  "documents": [
    { "name": "Info", "kind": "query", "hash": "f2e3a6dce54cc74c801622b8e1d2a4dd63a0928b6b41c380bb9b4cc69295bf76", "file": "artifacts/Info.ts", "sources": ["src/routes/[[id]]/+page.gql"] },
    { "name": "SpriteInfo", "kind": "fragment", "hash": "24dc349133e0fb906ce51acf439d49b0ef3eeb6b984df4a3422fd8b2fd810e2c", "file": "artifacts/SpriteInfo.ts", "sources": ["src/components/Sprite.vue"] }
  ],
  "lists": { "FavoriteSpecies": { "type": "Species", "connection": false } },
  "fragments": { "SpriteInfo": "Species", "SpeciesPreview": "Species", "MoveDisplay": "SpeciesMove", "FavoritePreview": "Species" },
  "paginated": { "Info": ["moves"] }
}
```

Writes are atomic (`.tmp` sibling then `rename`, or on Linux `O_TMPFILE` then `linkat` for brand-new
files with fallback to compare + `.tmp` + `rename` on updates, `EEXIST`, or unsupported filesystems)
because the Vite plugin and the CLI can target the same file, and Houdini's own schema writer does
the same `[extraction-and-vite.md B.1, fragments-first-class.md F risk 7]`.
After `beforeEmit` and the cancellation check, the driver creates the output directories and
passes the final bag to the native binding in sorted path order. Each entry holds either a reference
to the compiler's output or text supplied by a plugin. Plugins read strings, and `CodegenResult.files`
provides a snapshot that remains readable after later runs or changes on disk.

The writer skips files whose UTF-8 text matches, preserving their modification times. It reports
changed paths in sorted order. On Windows, on WASI and under Node's permission model the same batch
calls Node's synchronous filesystem functions, which blocks the event loop until it is written. If a directory creation or replacement fails, the driver removes
the files replaced by that batch and reports `FLM2003`. This rollback does not restore previous
contents. On success the driver removes plugin tombstones and stale artifacts, calls
`afterEmit(written)`, then commits the incremental state.

### 4.8 Incremental rebuild and HMR

The dev loop reuses steps 3–5 and re-runs generation only for affected documents:

1. `hotUpdate({ type, file, read, server })` — `hotUpdate`, not `handleHotUpdate`, because the legacy hook
   only fires for `update` and a brand-new `.gql` file (`type: 'create'`) would be ignored
   `[extraction-and-vite.md B.7]`. Vite 8 calls it once per environment (client and SSR), so "already
   handled" state is kept in a timestamp map rather than a consumed-once `Set`; a `Set` causes an infinite
   loop on the second call `[extraction-and-vite.md B.7, F risk 3]`.
2. Ownership: `.gql`/`.graphql` files inside `include` are ours; for other files, read the content and claim
   it when it contains `$flamme` **or** when the document store still has rows for that path (so a file
   that *lost* its last document still triggers cleanup) `[extraction-and-vite.md B.7]`. Files inside
   `runtimeDir` return `[]` to suppress Vite's default cascade; we drive invalidation ourselves after the
   pipeline finishes, which is what prevents `ssrLoadModule` from reading a half-written `manifest.json`
   `[extraction-and-vite.md B.7]`.
3. Debounce 50 ms, batch, and take a pipeline lock so two batches cannot interleave
   `[extraction-and-vite.md B.7]`.
4. On `delete`, remove that file's documents *before* re-extraction, then prune dangling state: spreads that
   referenced a deleted fragment are re-resolved (an unresolvable one becomes FLM1001), and artifacts whose
   documents no longer exist are deleted. A rename arrives as delete + create in one batch
   `[extraction-and-vite.md B.6]`.
5. Re-extract only the changed paths, then re-generate every document that transitively depends on them.
   This is a graph walk, not a per-file operation, because a fragment edit invalidates every parent that
   spreads it `[extraction-and-vite.md C.5 step 5]`.
6. Push updates: `server.moduleGraph.invalidateModule(mod)` for each changed artifact, then
   `server.ws.send({ type: 'update', updates: [{ type: 'js-update', path, acceptedPath, timestamp }] })`, and
   additionally a `custom` event `flamme:artifact-update` listing changed document hashes. The custom
   event is not optional: query artifacts are held in the router's and the client's caches keyed by document
   name, so no module swap can reach them and the client would keep rendering the old document
   `[extraction-and-vite.md C.5 step 7]`.
7. Guard against our own writes (timestamp map) so a codegen-then-write step does not retrigger the pipeline,
   and add `server.watch.ignored: ['**/.flamme/**']` `[extraction-and-vite.md F risk 9]`.
8. In-memory incremental state: the document store is a `Map<filePath, RawDocument[]>` plus a reverse index
   `fragmentName → filePath` and `filePath → documentNames`. Extraction is incremental in the compiler
   process, which is why a full SQLite IR is not needed: the IR is the parsed document set, and rebuilding
   the affected artifact set is O(dependents) `[houdini-architecture.md B.2]`.

Because the transform plugin rewrites source text during `transform`, Vite's normal module invalidation for
the `.vue` file re-runs our rewrite for free; the codegen plugin only has to guarantee that the artifact a
rewritten import points at exists before the reload happens. The pipeline lock plus pushing updates only
after generation is that guarantee `[extraction-and-vite.md C.5]`.

### 4.9 Error types

```ts
export type DiagnosticSeverity = 'error' | 'warning' | 'info'

export interface SourceLocation {
  readonly file: string
  readonly line: number      // 1-based
  readonly column: number    // 1-based
  readonly length: number
}

export interface Diagnostic {
  readonly code: `FLM${number}`
  readonly severity: DiagnosticSeverity
  readonly message: string
  readonly location: SourceLocation
  readonly related?: readonly { readonly message: string; readonly location: SourceLocation }[]
  readonly hint?: string
}

/** Thrown by compileProject/validateProject when at least one error diagnostic exists. */
export class CompileError extends Error {
  readonly diagnostics: readonly Diagnostic[]
  constructor(diagnostics: readonly Diagnostic[])
}

export class ConfigError extends Error { readonly code: 'FLM2001' | 'FLM2004' }
export class SchemaError extends Error { readonly code: 'FLM2002' }
export class EmitError extends Error { readonly code: 'FLM2003' }
```

All four are exported from `@flamme-graphql/core`. `CompileError.diagnostics` is stable-sorted by
`(file, line, column, code)` so CI output is diffable. Runtime errors are in §12.

### 4.10 Multiple clients: two schemas in one app

An app with two GraphQL services (a shop API and a CMS, a public API and an authenticated one) cannot
be expressed by one `schemaPath`, one `include` and one `url`. The constraint that shapes the feature
is that **a document belongs to exactly one schema at build time**: it is validated against it, typed
by it, and its cache keys come from it. So the client is a property of the document, and there are two
separate questions: what tells the compiler which schema a document belongs to (the build), and what
the app hands the runtime (the registry).

```ts
export interface ClientConfig {
  readonly schemaPath?: string | readonly string[]
  readonly schema?: string | Readonly<Record<string, unknown>>
  readonly url?: string
  readonly headers?: Readonly<Record<string, string>>
  /** Globs that decide which files this client owns. Required once there is more than one client. */
  readonly include?: readonly string[]
  readonly exclude?: readonly string[]
  readonly scalars?: Readonly<Record<string, ScalarConfig>>
  readonly types?: Readonly<Record<string, TypeConfig>>
}

export interface FlammeConfig {
  /** Name → one service's schema source and ownership globs. */
  readonly clients?: Readonly<Record<string, ClientConfig>>
}

export interface ResolvedClientConfig extends ClientConfig {
  readonly name: string
  readonly include: readonly string[]
  readonly exclude: readonly string[]
}

export interface ResolvedConfig {
  /** Present only when the project declares clients; declaration order is the runtime's order. */
  readonly clients?: Readonly<Record<string, ResolvedClientConfig>>
  /** Set on the per-client projection `clientConfig()` returns; absent on the project config. */
  readonly clientName?: string
}
```

`clients` and the top-level `schemaPath`/`schema`/`url`/`headers`/`include`/`exclude`/`scalars`/`types`
are mutually exclusive: with two schemas each of those decisions is per client, and a stray top-level
one would silently apply to neither. A client name must be a TypeScript identifier, because it is a
generated barrel name (`$flamme/shop`) and the key of the runtime's client record. Everything a client
cannot own stays at the top level: the project root, the generated directory, the plugin list, the
cache defaults and the routing convention (`routing.pagesDir`, `routing.compose`, …).

**Ownership is a build input that already exists: the file tree.** A document is owned by the client
whose `include` globs match its path and whose `exclude` globs do not. A file that matches two clients
is `FLM2007`, one that matches none is `FLM2006`; both are errors, because the alternative is a
document validated against a schema it may not belong to. The check runs on **document surfaces**, not
on every source file: a component outside every client's globs that carries no document is ordinary
code and is never reported. A document that must live outside its client's tree is claimed at finer
granularity by the same mechanism (`include: ['src/shop/**', 'src/pages/dashboard/shop.gql']`).

A fragment is a document like any other, so it inherits its client from its directory: a spread across
clients is an unknown fragment in the other client's pass, which is exactly the diagnostic a reader
needs. Two clients cannot expose standalone document files with the same **basename** when that file is
reached through a relative `.gql`/`.graphql` import: the ambient declaration matches the import
specifier (`*/Info.gql`), not the file it resolves to, so the collision is `FLM2008` and names both
clients. Nothing imports it ⇒ no reader whose meaning could change ⇒ the declaration is emitted for the
first client and no error is reported.

**The compiler runs one native pass per client.** One native call compiles one schema, so
`generate()` resolves each client's own config (`clientConfig(config, name)`: its schema, its globs,
its scalars and types, and `runtimeDir` nested one level under the project's generated directory),
compiles it, and merges the resulting trees:

```
.flamme/
  clients.ts        # export const clients = ['shop', 'cms'] as const; export type ClientName
  index.ts          # `export * from './clients'` — no document, so no artifact crosses a schema
  tsconfig.json     # the one program, including every client tree
  ambient.d.ts      # every client's `.gql` declarations, merged
  manifest.json     # the aggregate: every document with the client that compiled it
  routes.ts auto-routes.ts records.ts records/*   # the one app-level route table
  shop/  # a complete tree: artifacts, graphql/, runtime/, index.ts, bindings.ts, manifest, schema, persisted
  cms/   # …
```

`$flamme/<client>` therefore resolves through the alias that has always existed (`$flamme/*` →
`<runtimeDir>/*`), and each client tree is a single-schema tree: its barrel, its `graphql()`
`DocumentMap`, its key map, its manifest and its `persisted.json`. The **root** barrel deliberately
exports only the generated names: a root barrel over every client's documents would let a shop
document be read through the CMS client, which is the one mistake the binding exists to prevent. The
per-client barrel also re-exports `bindings.ts`, one `bindClient('<name>')` call, so the artifact and
the composable that reads it are imported together.

Every generated artifact carries `client: '<name>'`, and that single field is what the runtime resolves
the cache and the transport with (`Artifact.client`, §3.2). The compiler emits it only for a
multi-client project, so the single-schema tree is byte-identical to the tree it had before clients
existed.

**Composition stays per client.** The route table is planned once over the whole pages tree and the
union of documents, and each record's participants are then composed **per client**: a record whose
chain touches both schemas gets one composed document per client, named
`Route<Sanitized(record)>_<Sanitized(client)>_<base36(fnv1a32("<client>/<record>"), 6)>`. The generated
record's factory returns one composed loader per client, so a navigation across the two schemas costs
two requests, in parallel, and the runtime's longest-chain arbitration runs per client (the claim slot
is the client name) rather than across clients.

**Diagnostics report per client.** The generated client names are the same names `flamme check`,
`explain`, `refs` and `--persisted` speak: a multi-client run tags its diagnostics with the client they
came from, and each endpoint gets its own allowlist at `<runtimeDir>/<client>/persisted.json`, because a
persisted-query allowlist is a server-side artifact of one endpoint.

Rejected alternatives, for the record:

* **a per-document `@endpoint(name:)` directive** expresses the same thing in a second syntax, puts
  routing into the document text instead of the artifact's typed identity, and cannot work for a
  fragment (a fragment file has no operation to hang it on);
* **`+page.shop.gql` file naming** reintroduces an extra-document convention and only covers route
  documents;
* **stitching or a gateway**: when two endpoints are one logical graph, a BFF is the right answer, and
  this feature is for genuinely separate schemas.

---

## 5. Runtime

`@flamme-graphql/runtime` is plain TypeScript: no `vue` import, no `graphql` import, no DOM assumption. It is
the whole framework-agnostic half of the client, and it is where the artifact *types* live (§2.2).

### 5.1 `Client`

The optional `@flamme-graphql/runtime/core` entry exports `createClient(config)` for independent
one-shot operations and `createSSRClient(config, snapshotText?)` for the same operations with
`serialize()` and `serializeJSON()`. Both share the selection walkers, key rules, scalar codecs,
field subscriptions and masking of §6. They retain records for the client's lifetime. The SSR
factory validates compact or plain JSON before use and requires empty list and page tables.

The core client supports `CacheOrNetwork`, `CacheOnly` and `NetworkOnly` queries. Mutations
always send. Only an optimistic payload opens an overlay. The overlay is discarded on settlement
and confirmed data writes directly to the base, so independent mutations can settle in either
order. A read returns `data`, `partial`, `stale` and `errors`. Transport and GraphQL errors are
returned to the caller. `subscribeFragment` reports subsequent cache messages until unsubscribed.
Use the root entry for stores, request deduplication, plugins, GC, GraphQL subscriptions, named
lists, pagination, loading frames, generated optimistic keys and incremental delivery. The
`Client` interface below and the lifecycle in §§5.2–5.8 describe the root entry.

```ts
export interface TransportRequest {
  /** `artifact.raw` — the operation plus its transitive fragments, already printed. */
  readonly query: string
  readonly operationName: string
  /** `artifact.hash`; the document id used for dedupe and persisted queries. */
  readonly hash: string
  readonly variables: Readonly<Record<string, unknown>>
  readonly artifact: Artifact
  /** Per-operation metadata bag forwarded from `QueryOptions`/`MutationOptions`/`SendOptions`. */
  readonly context?: Readonly<Record<string, unknown>>
  /** Per-operation HTTP headers merged over transport-level headers by `createFetchTransport`. */
  readonly headers?: Readonly<Record<string, string>>
}

export interface TransportResponse {
  readonly data?: Readonly<Record<string, unknown>> | null
  readonly errors?: readonly GraphQLResponseError[] | null
  readonly extensions?: Readonly<Record<string, unknown>> | null
}

export interface GraphQLResponseError {
  readonly message: string
  readonly path?: readonly (string | number)[]
  readonly locations?: readonly { readonly line: number; readonly column: number }[]
  readonly extensions?: Readonly<Record<string, unknown>>
}

/** The transport seam. Always receives a signal; must reject with an AbortError when aborted. */
export type TransportFn = (request: TransportRequest, signal: AbortSignal) => Promise<TransportResponse>
export type SubscribeFn = (
  request: TransportRequest,
  handlers: {
    readonly next: (value: TransportResponse) => void
    readonly error: (error: unknown) => void
    readonly complete: () => void
  },
) => () => void

export interface SubscriptionRouterOptions {
  readonly routes: Readonly<Record<string, SubscribeFn | SubscriptionTransport>>
  readonly fallback?: SubscribeFn | SubscriptionTransport
}

/** Composes custom non-GraphQL SubscribeFn feeds and SubscriptionTransports by operationName. */
export function createSubscriptionRouter(options: SubscriptionRouterOptions): SubscriptionTransport

export interface ClientConfig {
  readonly fetch: TransportFn
  /** The generated client name of a multi-client app (§4.10). Absent for a single-schema project. */
  readonly name?: string
  readonly subscribe?: SubscribeFn
  readonly cache?: Cache
  readonly plugins?: readonly ClientPlugin[]
  readonly cachePolicy?: CachePolicy
  readonly partial?: boolean
  /** Cache-key configuration: type name → key fields. The compiler merges schema `@key` with `config.types`. */
  readonly keys?: Readonly<Record<string, readonly string[]>>
  readonly defaultKeys?: readonly string[]
  readonly scalars?: Readonly<Record<string, { readonly unmarshal?: (value: unknown) => unknown }>>
  /** `false` disables all fetching (tests, SSR of a fully hydrated page). */
  readonly enabled?: boolean
  /**
   * Replaces `createQueryLifecycle` (§5.8) for every store this client creates. Type-only hook for
   * a future `@flamme-graphql/xstate`; `DocumentStore` wraps the result (REQ-2.9, D5).
   */
  readonly lifecycle?: <TData>(options: QueryLifecycleOptions<TData>) => QueryLifecycle<TData>
}

export type FlammeClients<N extends string = string> = Readonly<Record<N, Client>>

/**
 * How a composable and a generated route loader resolve a client by name (§4.10). A name-less call
 * returns the default client, which is what a single-schema app has always had; a name the app does
 * not have throws, because falling back to the default would send the document to the wrong endpoint.
 */
export interface ClientResolver {
  (name?: string): Client
  readonly clients: FlammeClients
  readonly names: readonly string[]
  readonly default: Client | undefined
}

export function createClientResolver<N extends string>(
  clients: FlammeClients<N>,
  defaultName?: N,
  single?: Client,
): ClientResolver

export class Client {
  constructor(config: ClientConfig)

  readonly cache: Cache
  readonly config: ResolvedClientConfig
  /** Monotonic counter bumped whenever a notification flush completes. */
  readonly epoch: number

  /** Constructs a store without sending anything (Houdini's `observe`). */
  observe<TData>(options: ObserveOptions<TData>): DocumentStore<TData>

  /** One-shot: observe, send, dispose. */
  query<TData, TInput = unknown>(
    artifact: Artifact<'query', TData, TInput>,
    ...args: OptionalArtifactInput<TInput> extends true
      ? [options?: QueryOptions<ResolvedArtifactInput<TInput>>]
      : [options: TypedQueryOptions<TInput>]
  ): Promise<QueryResult<TData>>
  mutate<TData, TInput = unknown>(
    artifact: Artifact<'mutation', TData, TInput>,
    ...args: OptionalArtifactInput<TInput> extends true
      ? [
          options?: Omit<MutationOptions<ResolvedArtifactInput<TInput>>, 'variables'> & {
            readonly variables?: ResolvedArtifactInput<TInput>
          },
        ]
      : [options: MutationOptions<ResolvedArtifactInput<TInput>>]
  ): Promise<QueryResult<TData>>
  subscribe<TData, TInput = unknown>(
    artifact: Artifact<'subscription', TData, TInput>,
    options: TypedQueryOptions<TInput>,
    handlers: SubscriptionHandlers<TData>,
  ): () => void
  subscribe<TData, TInput = unknown>(
    artifact: Artifact<'subscription', TData, TInput>,
    ...args: OptionalArtifactInput<TInput> extends true
      ? [options?: QueryOptions<ResolvedArtifactInput<TInput>>]
      : [options: TypedQueryOptions<TInput>]
  ): () => void

  /** Masked read, write, and subscription at fragment granularity. */
  readFragment<TData, TKey>(
    artifact: Artifact<'fragment', TData, unknown, TKey>,
    reference: FragmentReference | TKey | null | undefined,
  ): QueryResult<TData>
  writeFragment<TData, TKey>(
    artifact: Artifact<'fragment', TData, unknown, TKey>,
    reference: FragmentReference | TKey | RecordId | null | undefined,
    data: Partial<TData> | Readonly<Record<string, unknown>>,
  ): void
  subscribeFragment<TData, TKey>(
    artifact: Artifact<'fragment', TData, unknown, TKey>,
    reference: FragmentReference | TKey | null | undefined,
    listener: (result: QueryResult<TData>) => void,
  ): () => void

  readQuery<TData>(artifact: Artifact<'query', TData>, variables: Variables): QueryResult<TData>
  readConnection<TData>(artifact: Artifact<'query', TData>, variables: Variables): ConnectionSnapshot

  fetchNextPage(artifact: Artifact, variables: Variables): Promise<void>
  fetchPreviousPage(artifact: Artifact, variables: Variables): Promise<void>

  serialize(): SerializedCache
  hydrate(snapshot: SerializedCache): void

  /** Deliver coalesced notifications now instead of on the next microtask. */
  flushNow(): void
  /** Register a disposable that outlives no component (detached composable use). */
  retain(disposable: { dispose(): void }): void

  dispose(): void
}

export interface ObserveOptions<TData> {
  readonly artifact: Artifact<ArtifactKind, TData>
  readonly variables?: Variables
  readonly initialValue?: TData | null
  readonly fetching?: boolean
  readonly policy?: CachePolicy
}

type ResolvedArtifactInput<TInput> = unknown extends TInput
  ? Variables
  : [TInput] extends [never]
    ? Variables
    : TInput

type OptionalArtifactInput<TInput> =
  Record<never, never> extends ResolvedArtifactInput<TInput> ? true : false

export interface QueryOptions<TInput = Variables> {
  readonly variables?: TInput
  readonly policy?: CachePolicy
  /** Skip the forward pass: install state and subscriptions without a request. */
  readonly setup?: boolean
  /** Bridged into the request's `AbortController` (used by the router adapter). */
  readonly signal?: AbortSignal
  readonly fetch?: TransportFn
  readonly context?: Readonly<Record<string, unknown>>
  readonly headers?: Readonly<Record<string, string>>
}

type TypedQueryOptions<TInput> =
  OptionalArtifactInput<TInput> extends true
    ? QueryOptions<ResolvedArtifactInput<TInput>>
    : Omit<QueryOptions<ResolvedArtifactInput<TInput>>, 'variables'> & {
        readonly variables: ResolvedArtifactInput<TInput>
      }

export interface MutationOptions<TInput = Variables> {
  readonly variables: TInput
  /** Applied as an optimistic layer before the request and rolled back on error. */
  readonly optimistic?: Readonly<Record<string, unknown>>
  /** Streamed into the layer when the response arrives with `hasNext`. */
  readonly stream?: boolean
  readonly context?: Readonly<Record<string, unknown>>
  readonly headers?: Readonly<Record<string, string>>
}
```

`Variables`, `RecordId` and `FragmentKey` are the §3.2 declarations, imported by this package; they are
not re-declared here.

`createClient(config)` is the constructor function equivalent and is what the Vue plugin calls. `Client`
never touches `window`, so it runs under Node unchanged (REQ-3.4, REQ-2.9).

Optional `Cache` and `Client` subsystems sit behind modular capability hooks (`CacheCapabilities` /
`RuntimeCapabilities`): SSR snapshot/streaming serialization (`snapshotCapability`,
`packages/runtime/src/cache/snapshot.ts`), `@loading` frame synthesis (`loadingCapability`), `@defer`/`@stream`
(`deferReadCapability`, `clientDeferCapability`), `@required` bubbling (`requiredReadCapability`), `@list`
(`listsCapability`), `@paginate` (`pagesCapability`, `clientPagesCapability`), `@optimisticKey`
(`optimisticCapability`), custom scalar codecs (`scalarsCapability`), embedded value-object merging
(`embeddedMergeCapability`), fragment refetch/missing-field recovery (`clientRefetchCapability`),
subscriptions (`clientSubscriptionsCapability`), and focus/reconnect refresh (`windowRefetchCapability`).
Direct `new Cache()`, `new Client()`, and `createClient()` default to every capability enabled for backward
compatibility, while `createModularCache()` and `createModularClient()` start with no optional capabilities
installed.

The Rust compiler analyzes every compiled document and `flamme.config.ts` to emit `runtimeCapabilities`
(a boolean manifest of detected GraphQL features) and `capabilities` (a pre-wired `RuntimeCapabilities`
object containing only the detected hooks) in `.flamme/runtime/index.ts` and `virtual:flamme/runtime`.
During browser production builds, `@flamme-graphql/vite` combines that manifest with a source scan for
runtime-only features (`snapshot`, `windowRefetch`, `apq`) and injects compile-time `FLAMME_CAP_*`
defines so Rollup and Rolldown statically drop unused `Client` and `Cache` subsystems without manual
configuration (configurable or opt-out via `flamme({ capabilities })`).

### 5.2 The plugin pipeline

```ts
export type PipelineStage = 'start' | 'beforeNetwork' | 'network' | 'afterNetwork' | 'end'

export interface RequestContext<TData = unknown> {
  readonly client: Client
  readonly cache: Cache
  readonly artifact: Artifact<ArtifactKind, TData>
  readonly variables: Variables
  readonly policy: CachePolicy
  readonly signal: AbortSignal
  /** Per-operation metadata bag forwarded from `QueryOptions`/`MutationOptions`/`SendOptions`. */
  readonly context?: Readonly<Record<string, unknown>>
  /** Per-operation HTTP headers forwarded from `QueryOptions`/`MutationOptions`/`SendOptions`. */
  readonly headers?: Readonly<Record<string, string>>
  /** Monotonic per store; a plugin that sees a different id has been superseded. */
  readonly requestId: number
  /** The request was created with `setup: true`. */
  readonly setup: boolean
  /** Suppress a write when the new data is identical to the previous data. */
  readonly silenceEcho: boolean
  /** The optimistic layer currently open for this request, if any. */
  readonly layer: CacheLayer | null
  readonly result: QueryResult<TData>
  /** Merge a partial result into the store and notify subscribers. */
  commit(patch: Partial<QueryResult<TData>>): void
  /** Perform the transport call (only meaningful inside `network`). */
  fetchNetwork(): Promise<TransportResponse>
}

export interface ClientPlugin {
  readonly name: string
  start?(ctx: RequestContext): void | Promise<void>
  beforeNetwork?(ctx: RequestContext): void | Promise<void>
  network?(ctx: RequestContext): void | Promise<void>
  afterNetwork?(ctx: RequestContext): void | Promise<void>
  end?(ctx: RequestContext): void | Promise<void>
  /** Called when the last subscriber leaves, or on `client.dispose()`. */
  cleanup?(ctx: RequestContext): void
}
```

Execution model, copied from the verified Houdini pipeline `[houdini-architecture.md E.1]`:

| Pass | Stages | Order |
|---|---|---|
| forward | `start`, `beforeNetwork`, `network` | plugin array order (index 0 first) |
| backward | `end`, `afterNetwork` | reverse array order (last plugin first) |

* `setup: true` skips the **forward pass entirely** and runs the backward pass with the caller's seeded
  state. This is how a fragment composable installs a cache subscription with no network request, and how an
  SSR-hydrated query primes a store from the serialized cache `[houdini-architecture.md E.1]`.
* `silenceEcho` is honoured at the tail of `send`: when the produced data is `Object.is`-equal to the store's
  current data, `set` is skipped. It exists so a pagination request that only touches an existing page does
  not re-notify the document `[houdini-architecture.md E.1]`.
* `commit` is the only way a plugin writes state, so every write goes through one freeze-and-notify path.
  Ordering invariant for the writer: **mutate the cache → rebuild snapshots → notify** (never notify then
  mutate), because a `computed` selector reads the cache when it re-evaluates
  `[vue-reactivity-ssr.md F risk 4]`.
* Default plugin order, all seven placed: `cachePlugin`, `fetchPlugin`, then the kind plugin
  (`queryPlugin` | `fragmentPlugin` | `mutationPlugin` | `subscriptionPlugin`), then user plugins, then
  `throwOnError` last (so it sees the final state). `fetchPlugin` sits immediately after `cachePlugin`
  because it supplies the default `network` stage that the kind plugin's `beforeNetwork` policy decision
  feeds; a kind plugin may still override `network` for itself (subscriptions do). `cleanup` is a plugin
  **hook**, never a stage: it runs when the last subscriber leaves or on `client.dispose()`, outside the
  forward/backward pass. The behaviour of every feature lives in these plugins, mirroring Houdini's
  `houdini-core/runtime/plugins/**` `[houdini-architecture.md H item 3]`.

Plugin responsibilities:

| Plugin | Stage work |
|---|---|
| `cachePlugin` | `beforeNetwork`: apply `@cache` policy/partial from the artifact into `ctx.result`; masked read of the selection rooted at the artifact's root record with the artifact's `policy`; sets `partial`/`stale`. `afterNetwork`: `cache.write(selection, data, {layer})` |
| `queryPlugin` | `network` when the policy requires it; `end`: `cache.subscribe(spec)` once, with `onMessage` resolving a cache update into the store. Handles `kind: 'refetch'` messages by re-sending with `NetworkOnly` `[houdini-architecture.md D]` |
| `fragmentPlugin` | no network path at all; registers one `SubscriptionSpec` keyed by `parentID` and resolves `update` messages straight into the store `[houdini-architecture.md C]` |
| `mutationPlugin` | when `optimistic` is provided, opens an optimistic layer (`storage.createLayer(true)`), writes `optimistic` into it, threads the layer through the context, and clears/resolves it after the response `[houdini-architecture.md D]`; non-optimistic mutations skip creating a layer and write directly to the base cache; applies list operations from `artifact.operations` |
| `subscriptionPlugin` | opens the `subscribe` transport, writes each payload into the cache and applies `@list` operations, restarts across `clearData()` with `dataEpoch` isolation, and closes on teardown or `client.dispose()` |
| `fetchPlugin` | the default `network` implementation: builds the `TransportRequest`, calls `config.fetch(request, signal)` |
| `throwOnError` | `end`: rejects the returned promise when `errors` is non-empty and `data` is null; otherwise resolves (Houdini ships the same plugin `[houdini-architecture.md H item 3]`) |

### 5.3 `DocumentStore`

```ts
export class DocumentStore<TData = unknown> {
  constructor(options: DocumentStoreOptions<TData>)

  /** Frozen snapshot. Replaced (never mutated) on every notification. */
  get state(): QueryResult<TData>

  /** Subscribe to result changes. The first subscriber starts the store; the last unsubscribe tears it down. */
  subscribe(run: (value: QueryResult<TData>) => void): () => void

  /** Run the pipeline. Resolves with the final result of this request (or the shared in-flight one). */
  send(options: SendOptions<TData>): Promise<QueryResult<TData>>

  /** Write a new result and notify. Frozen before delivery. */
  set(value: QueryResult<TData>): void

  /** Abort in-flight work, drop the cache subscription, dispose the request's layer. Idempotent. */
  cleanup(): void

  readonly subscriberCount: number
}

export interface DocumentStoreOptions<TData> {
  readonly client: Client
  readonly artifact: Artifact<ArtifactKind, TData>
  readonly variables?: Variables
  readonly initialValue?: TData | null
  readonly fetching?: boolean
  readonly enabled?: boolean
  readonly plugins: readonly ClientPlugin[]
  /** Resolved instance; defaults to `createQueryLifecycle(...)` (§5.8). */
  readonly lifecycle?: QueryLifecycle<TData>
}

export interface SendOptions<TData> {
  readonly variables?: Variables
  readonly policy?: CachePolicy
  readonly setup?: boolean
  readonly silenceEcho?: boolean
  readonly cacheParams?: {
    /** Do not register a cache subscription for this request (page requests). */
    readonly disableSubscriptions?: boolean
    /** Merge directions to apply when writing the payload. */
    readonly applyUpdates?: readonly ('append' | 'prepend')[]
  }
  readonly optimistic?: Readonly<Record<string, unknown>>
  readonly context?: Readonly<Record<string, unknown>>
  readonly headers?: Readonly<Record<string, string>>
}
```

Teardown contract, copied from Houdini's vendored `Writable` and its `DocumentStore`
`[houdini-architecture.md E.1]`:

* `fetching` defaults to `true` for queries only, and only before the first result
  (`fetching ??= artifact.kind === 'query'`).
* Subscribing runs `run(state)` immediately, so a Vue composable gets a synchronous first value during
  `setup()` (Vue pauses tracking around `setup`, so this read creates no dependency
  `[vue-reactivity-ssr.md A.6]`).
* When the subscriber set becomes empty, the store calls its own `cleanup()`: every plugin's `cleanup(ctx)`
  runs (the query/fragment plugin unsubscribes its cache spec), the request's optimistic layer is disposed,
  and in-flight requests are aborted. A store can be re-started by a later `subscribe`.

### 5.4 `QueryResult`: four independent flags

```ts
export interface QueryResult<TData = unknown> {
  readonly data: TData | null
  readonly errors: readonly GraphQLResponseError[] | null
  /** A request is in flight for these variables. */
  readonly fetching: boolean
  /** Some selected fields are absent from the cache. */
  readonly partial: boolean
  /** The data is present but known to be out of date (invalidated, or a layer was rolled back). */
  readonly stale: boolean
  readonly source: DataSource | null
  readonly variables: Variables | null
  readonly extensions: Readonly<Record<string, unknown>> | null
}
```

The flags are independent by design: `fetching` is not `!data`, `partial` is not an error, and `stale` is not
`fetching`. Houdini models exactly these dimensions and its own statechart-shaped attempt concluded they are
context flags rather than states `[xstate-effect.md D.1, E.4 item 2]`. A `computed` may combine them, but the
store never collapses them: `useQuery` exposes all of them (§8.3) and `isPending` is orthogonal to all of
them (it is about placeholder values, not network state).

### 5.5 Cache policies

`CachePolicy` is declared once, in §3.2, and imported here; it is not re-declared in this package.

| Policy | Read | Network | When it settles | `source` |
|---|---|---|---|---|
| `CacheOrNetwork` (default) | always | only when the read is missing fields (`partial`) or `stale` | after the network result, or immediately on a complete cache hit | `'cache'` or `'network'` |
| `NetworkOnly` | skipped for the result, used for the write | always | after the network result; a network failure surfaces as `errors` with `data: null` | `'network'` |
| `CacheAndNetwork` | always, delivered first | always | subscribed stores resolve after the **cache** value and update when the network lands; imperative `Client.query` awaits network settlement | `'cache'` then `'network'` |
| `CacheOnly` | always | never | immediately; a missing selection yields `partial: true` and `errors: [CacheMiss]` | `'cache'` |

**Policy precedence, stated once.** There is exactly one resolution order and both this section and §7.8
use it:

```
send({ policy })                                      wins over everything
  > artifact.policy      (the compiler-baked value: @cache(policy:) on the document,
                          else the compiler's defaultCachePolicy from flamme.config.ts)
  > config.cachePolicy   (the runtime ClientConfig field, which is only a fallback for artifacts
                          that carry no baked policy, e.g. a hand-written one)
```

Mutations always default to `NetworkOnly` regardless of `config.cachePolicy`, so configuring a client-wide query policy such as `CacheAndNetwork` never stops or aborts mutations (an explicit `send({ policy })` or `artifact.policy` still overrides). Other documents fall back to `config.cachePolicy` and then `CacheOrNetwork`. In-flight deduplication still applies (§5.6).

`@cache` and `defaultCachePolicy` deliberately occupy the *same* slot, because both are compiler inputs
baked into `artifact.policy`; a document that carries `@cache(policy: CacheOnly)` therefore keeps it
unless the caller overrides it explicitly with `send({ policy })`. There is no separate runtime
`cachePolicy` tier above `artifact.policy`. Pagination forces `NetworkOnly` for Infinite mode and uses
`artifact.policy` (that is, the per-cursor cache key) for SinglePage, which is what makes
back-navigation a cache hit `[houdini-architecture.md E.3]`.

A one-shot `Client.query` may settle a complete fresh `CacheOrNetwork` hit without creating a store or subscription. Custom plugins, a custom lifecycle, signals, setup, incremental or loading state, send options and in-flight requests retain the full lifecycle. Clearing data before settlement discards the hit.

A one-shot query with the default lifecycle and no user plugins does not subscribe to subsequent cache changes. A plain non-optimistic one-shot network-only mutation writes directly to the base layer and settles a complete response with one masked read. It registers the request before dispatch. If another store joins, the epoch changes, or the response is incremental or unsuccessful, the lifecycle resumes at `afterNetwork` with the original epoch. The transport is called once. Optimistic writes, custom plugins and lifecycles, persisted queries and signals use the full pipeline.

### 5.6 Dedupe, request ids, abort

```ts
interface InFlightRequest {
  readonly key: string
  readonly controller: AbortController
  readonly promise: Promise<QueryResult<unknown>>
  readonly requestId: number
  refs: number
}
```

* **Dedupe key**: `` `${artifact.hash}::${stableStringify(variables)}` `` (or `artifact.hash` when
  `@dedupe(match: all)` is set). When per-operation `headers` are supplied without `context`, a
  case-insensitive header suffix is appended so callers with identical headers share or cancel
  together while callers with distinct headers stay isolated. Requests carrying a per-operation
  `context` bag receive an isolated opaque key and neither share nor cancel other callers' in-flight
  requests. Houdini builds the equivalent key from the document and variables and aborts an in-flight
  request with the same `controllerKey` when `@dedupe(cancelFirst: true)` is set
  `[houdini-architecture.md C table]`. Our default is *share, not cancel*: two components asking for
  the same document and variables share one network request and both stores receive the result.
  `@dedupe(cancelFirst: true)` switches to cancel-and-replace for requests sharing a dedupe key.
* **Monotonic request ids**: every store increments `#requestId` before a request and drops any response
  whose id is no longer current (`if (requestId !== this.#requestId) return`). This is the concrete mechanism
  behind REQ-2.5's deduplication and the reason a superseded navigation cannot overwrite fresh data
  `[xstate-effect.md F.2 item 2, D.4]`.
* **Abort**: one `AbortController` per in-flight request, threaded into `fetch(request, signal)`. It is
  aborted by (a) teardown of the last subscriber, (b) a replacing request when `cancelFirst`, (c)
  `client.dispose()`. Aborting is not an error: the store keeps its last state and does not set `errors`
  `[xstate-effect.md F.2 item 1]`. The router's `context.signal` is bridged into the same controller (§11),
  so a cancelled navigation cancels the request.
* **Refcounting**: the in-flight entry is released when every store that joined it has settled or cleaned up;
  the entry's controller is aborted only when the refcount reaches zero *and* the request was superseded.

### 5.7 The disposal stack

```ts
export class DisposalStack {
  push(dispose: () => void): void
  dispose(): void          // LIFO, each entry at most once, errors aggregated
  readonly size: number
}
```

Three owners: the client (app/request scope), each `DocumentStore`, and the cache. Registration is LIFO so
dependents unwind before their dependencies (a store's cache subscription is removed before the cache clears
its listener registry). `dispose()` is idempotent and never throws: the first error is retained and rethrown
after every entry has run. This is the one idea from Effect's `Scope` that transfers for free
`[xstate-effect.md F.2 item 3]`.

### 5.8 `QueryLifecycle`: the seam for a future `@flamme-graphql/xstate`

The lifecycle is hand-rolled (D5): `xstate` and Effect are rejected because the only integration package is
unpublished and targets unreleased majors, and because the hard parts (dedupe, fragment granularity,
optimistic rollback, SSR serialization) are cache design, which neither library touches
`[xstate-effect.md F.1, E.4]`. The door stays open through an interface, not through a dependency:

```ts
export interface QueryLifecycle<TData = unknown> {
  /** Current result. Plain object; never a Vue ref (this package does not import vue). */
  readonly result: QueryResult<TData>
  /** Frozen snapshot identity that changes only when the result changes. */
  readonly snapshot: unknown
  subscribe(listener: (result: QueryResult<TData>) => void): () => void
  fetch(variables: Variables, options?: QueryOptions): Promise<QueryResult<TData>>
  /** Mark the data stale and re-read; does not necessarily hit the network. */
  invalidate(): void
  dispose(): void
}

/**
 * The factory the `Client` accepts. A replacement implementation (e.g. `@flamme-graphql/xstate`) is
 * installed with `ClientConfig.lifecycle`; nothing else changes.
 */
export interface QueryLifecycleOptions<TData> {
  readonly client: Client
  readonly artifact: Artifact<ArtifactKind, TData>
  readonly variables?: Variables
  readonly initialValue?: TData | null
  readonly fetching?: boolean
  readonly plugins: readonly ClientPlugin[]
}

export function createQueryLifecycle<TData>(
  options: QueryLifecycleOptions<TData>,
): QueryLifecycle<TData>

/** The lifecycle every store is built on in v1. */
export interface DefaultQueryLifecycle<TData> extends QueryLifecycle<TData> {}
```

`DocumentStore` **wraps** a lifecycle, it does not implement it: it is constructed with the
`createQueryLifecycle` result (or `config.lifecycle`) and forwards `result`, `snapshot`, `subscribe`,
`fetch`, `invalidate` and `dispose` to it, adding only the store-level surface (`send`, `set`,
`cleanup`, `subscriberCount`). The default factory returns the store's own hand-rolled implementation
(D5); swapping it is a `ClientConfig.lifecycle` entry:

`ClientConfig` gains exactly one field, declared here and in §5.1:

```ts
/** Replaces `createQueryLifecycle` for every store this client creates (REQ-2.9, D5). */
readonly lifecycle?: <TData>(options: QueryLifecycleOptions<TData>) => QueryLifecycle<TData>
```

`DocumentStoreOptions` (§5.3) gains the resolved instance and not the factory, so a store can be
constructed directly in tests:

```ts
/** Defaults to `client.config.lifecycle?.(…) ?? createQueryLifecycle(…)`. */
readonly lifecycle?: QueryLifecycle<TData>
```

The Vue layer wraps it rather than extending it, so a replacement implementation needs no Vue changes:

```ts
// @flamme-graphql/vue
export interface ReactiveQueryLifecycle<TData> extends QueryLifecycle<TData> {
  readonly ref: Readonly<ShallowRef<QueryResult<TData>>>
}
```

Two hedges are mandatory and cost nothing: `fetch` stays injectable as `(request, signal) => Promise<TransportResponse>`
at the transport seam, and the lifecycle is constructed by a factory (`createQueryLifecycle`) that the
`Client` accepts, so `@flamme-graphql/xstate` can be added later as a peer-`xstate@^5` package without touching
the cache (REQ-2.9). The flip condition that would reopen the decision is recorded in `decisions.md` D5 and
`[xstate-effect.md F.4]`.

---

## 6. Cache

A custom normalized cache (D4). `@rstore/vue` is rejected as the cache layer because it cannot express
fragments, masking or cursors and adopting it inverts inference to schema-first; three of its ideas are
adopted: cache layers for optimistic writes (§6.2), field-level read tracking (§6.6), and a transport
hook whose payload hands the plugin a result sink and an abort signal
`[router-loaders-and-rstore.md D]`. In rstore that hook is `{ getResult, setResult, abort }`; the
equivalent here is `RequestContext.commit(patch)` (the result sink) plus `RequestContext.signal` and
`RequestContext.fetchNetwork()` (§5.2), because our pipeline is a forward/backward plugin pass rather
than a per-collection fetch hook. `setResult`/`abort` are not exported names. The cache is plain TypeScript, never wrapped in `reactive`/`ref`, so raw
writes cannot bypass bookkeeping and reads cannot hit a proxy `[vue-reactivity-ssr.md D.4 pitfall 3]`.

### 6.1 Storage layout

```ts
// `RecordId`, `FragmentKey` and `Variables` are the §3.2 declarations, imported here.

export interface CacheLayer {
  readonly id: number
  readonly optimistic: boolean
  readonly fields: Map<string, Map<string, unknown>>          // recordId → field → value
  readonly links: Map<string, Map<string, string | string[] | null>>  // recordId → field → record id(s)
  readonly deleted: Set<RecordId>
  readonly operations: readonly ListOperation[]
}

export interface StorageSnapshot {
  readonly records: Readonly<Record<RecordId, Readonly<Record<string, unknown>>>>
  readonly links: Readonly<Record<RecordId, Readonly<Record<string, string | readonly string[] | null>>>>
}

export class InMemoryStorage {
  /** Layer 0 is the base; every optimistic layer sits above it. */
  readonly layers: readonly CacheLayer[]
  topLayer(): CacheLayer
  createLayer(optimistic: boolean): CacheLayer
  /** Merge an optimistic layer into the layer below it and splice it out. */
  resolveLayer(layer: CacheLayer): void
  get(recordId: RecordId, field: string): unknown
  getLink(recordId: RecordId, field: string): string | readonly string[] | null
  set(recordId: RecordId, field: string, value: unknown, layer: CacheLayer): void
  setLink(recordId: RecordId, field: string, target: string | readonly string[] | null, layer: CacheLayer): void
  deleteRecord(recordId: RecordId, layer: CacheLayer): void
  /** Flattened, layer-resolved view used by reads and serialization. */
  records(): ReadonlyMap<RecordId, Readonly<Record<string, unknown>>>
  serialize(): StorageSnapshot
  hydrate(snapshot: StorageSnapshot): void
  readonly typeIndex: ReadonlyMap<string, ReadonlySet<RecordId>>
  reset(): void
}
```

The `Cache` facade over that storage is the only object the rest of the runtime touches:

```ts
export class Cache {
  constructor(config: CacheConfig)

  readonly config: CacheConfig
  /** Monotonic; bumped once per notification flush. */
  readonly epoch: number

  read<TData>(options: ReadOptions): ReadResult<TData>
  write(options: WriteOptions): WriteResult
  subscribe(spec: SubscriptionSpec): () => void
  list(name: string): ListHandle
  /** Marks the records and every key that reads them dirty, bypassing the field test. Pass `{ refetch: true }` to emit `{ kind: 'refetch' }` to active query subscribers. */
  refresh(recordId: RecordId | readonly RecordId[], options?: InvalidateOptions): void
  markRecordStale(recordId: RecordId): void
  markTypeStale(type: string, options?: InvalidateOptions): void
  modify(
    recordId: RecordId,
    fields: Readonly<Record<string, CacheFieldModifier>>,
    options?: { readonly layer?: CacheLayer },
  ): void
  evictField(
    recordId: RecordId,
    fieldName: string,
    predicate?: (fieldKey: string) => boolean,
    options?: { readonly layer?: CacheLayer },
  ): boolean
  getFieldTime(recordId: RecordId, field: string): number | null
  delete(recordId: RecordId, options?: { layer?: CacheLayer }): void

  createLayer(optimistic: boolean): CacheLayer
  clearLayer(layer: CacheLayer, options?: { resolve?: boolean }): void

  serialize(): SerializedCache
  hydrate(snapshot: SerializedCache): void
  /** Deliver pending notifications now. */
  flush(): void
  reset(): void
  /** The account switch: forget every record, keep the listeners, advance `dataEpoch`. */
  clearData(): void
  /** How many times `clearData()` has run; a request captures it when it starts. */
  readonly dataEpoch: number
  /** Runs after every `clearData()`; the returned function unregisters the listener. */
  onDataCleared(listener: () => void): () => void
  dispose(): void
}
```

**The data epoch.** `clearData()` is how an account switch empties the cache (`@flamme-graphql/local`'s
`setUser()` calls it): every record, list, page and freshness mark goes, the listeners stay and are
told to re-read, and `dataEpoch` advances. Every request records `dataEpoch` when its context is
built (§5.2), and every write path compares it with the cache's before writing: the response write
and each `@defer`/`@stream` patch of the cache plugin, the mutation plugin's result (a stale mutation
is rolled back, as if aborted), and each payload of the subscription plugin and of `useSubscription`.
A payload of an earlier epoch is dropped and its request settles as `fetching: false` with no error,
because it belongs to the data that was cleared: the previous user's answer can never reach the next
user's cache. Pagination pages, refetches, route loaders and the Effect client all go through the
same pipeline and are covered by the same check. As a courtesy the client also aborts every request
in its in-flight table (§5.6) on `clearData()`, so the server stops working for the previous user, and
an open subscription **restarts**: its stream is closed and reopened, so the transport sends it again
with the credentials it carries now, and whatever the old stream still delivers is dropped. What is
on screen reloads: the client re-sends every query store that has a subscriber (a store whose first
load the abort cut short included), a route loader re-runs the read of the page it attached to, and
a `useSubscription` that had already ended forgets its last payload.

Data lives in `Record<recordId, Record<field, value>>` plus a link table for references: a field whose
value is a composite **with a key** is stored as a link to the target record id, and a field whose value is
an **embedded** composite (§4.5.1) is stored inline in the field table as a plain JSON object or array,
exactly as Houdini's `InMemoryStorage` does with `fields`/`links` per layer
`[houdini-architecture.md D]`. Embedded objects therefore have no record id, no entry in `typeIndex` and
no dangling-link failure mode; they are copied with their parent on write and frozen with it on read. Two indexes are
maintained: `typeIndex` (`type → set of recordIds`, updated on write and used by `markTypeStale` and GC) and
the reverse subscription index (§6.6). Root fields (`species(id: $id)`, `favorites`, `Query`-level mutation
results) live under the fixed record id `_ROOT_` `[houdini-architecture.md D]`.

Indexed writes keep the change cost proportional to the payload, not to the cache: writing a `Species`
payload touches only that record's field map, its link entries and the index entries for records that
appeared or disappeared.

### 6.2 Layers and optimistic writes

`Cache.createLayer(true)` pushes a layer. Every read resolves from the top layer down, so a layer is a set of
overrides, not a copy `[houdini-architecture.md D]`. The mutation plugin's sequence, copied from Houdini:

```
createLayer(optimistic)         → layer L
write(selection, optimistic, {layer: L})
  commit(result with source 'optimistic', layer L)   → subscribers see the optimistic values
await fetch
  success: clearLayer(L, {resolve: true})            → L merges down, subscribers see the real values
  failure: clearLayer(L, {resolve: false})           → L is dropped, subscribers see the previous values
```

Rollback is LIFO across concurrent mutations: each layer records the id of the layer it was created above, and
`clearLayer` refuses to resolve out of order (a resolving layer must be the topmost), so mutation B's
rollback cannot resurrect mutation A's optimistic values. A rolled-back layer marks its records stale so a
later `CacheOrNetwork` read refetches. Graphcache's warning that a surviving optimistic updater is not
recalculated after a rollback is the failure mode this ordering avoids `[vue-graphql-prior-art.md C7, D9]`.

Optimistic resolvers are synchronous by construction: `optimistic` is plain data written through the same
`write()` path, never a function, so an `async` value cannot reach the layer
`[vue-graphql-prior-art.md D9]`.

### 6.3 The key maker

```ts
export function computeKey(field: string, args?: Readonly<Record<string, GraphQLValue>>): string
export function evaluateKey(keyRaw: string, variables: Variables): string
export function computeID(config: CacheConfig, type: string, data: unknown): string
export function keyFieldsForType(config: CacheConfig, type: string): readonly string[]

export interface CacheConfig {
  /** Type name → key fields. Produced by the compiler (schema `@key` wins over `config.types`) and passed in. */
  readonly keys?: Readonly<Record<string, readonly string[]>>
  readonly defaultKeys?: readonly string[]
  readonly scalars?: Readonly<Record<string, { readonly unmarshal?: (value: unknown) => unknown }>>
  /** Milliseconds after which a read is stale. Default `'infinite'`: staleness is invalidation-driven. */
  readonly staleTime?: number | 'infinite'
  readonly gc?: { readonly maxRecords?: number }
}
```

* `computeKey` builds a field key from the field name and its arguments with **argument names sorted**, so
  `species(id: $id)` and a hand-written `species(id: 1)` collide correctly; values are stringified with the
  same rules graphql-js uses for literals `[houdini-architecture.md D]`.
* `keyRaw` in the artifact is `computeKey`'s output *before* variable interpolation;
  `evaluateKey(keyRaw, variables)` resolves `$var` occurrences while tracking string state so a `$` inside a
  quoted string is left alone `[houdini-architecture.md D]`.
* `computeID(config, type, data)` joins the key field values with `__` and strips the trailing separator.
  `keyFieldsForType` resolves `config.keys[type]` → `config.defaultKeys` → `['id']` **filtered to fields
  the type actually has** (plus `"__typename"` for singleton keying; unknown fields in `config.types[T].keys`
  emit `FLM1082` warning); the *merge* of schema `@key` and `config.types[T].keys` happens in the
  compiler, which emits only types whose resolved keys differ from `defaultKeys` (including explicit
  `keys: []` opt-outs, `@key` directives, or custom `config.types[T].keys`) as `runtime/index.ts#cacheKeys`
  (§4.7) so the runtime falls back to `defaultKeys` cleanly without false missing-key warnings `[houdini-architecture.md D]`.
  * When the filter leaves no key field at all, the type is **embedded** (§4.5.1): `computeID` is never
    called for it, its payload is inlined in the parent record, and no record is created. This is the
    normal path for `SpeciesSprites`, `SpeciesMove`, `PageInfo` and the edge/connection types of the PoC.
  * When the type **does** have keys but a payload has no value for them, the compiler has already failed
    the build with FLM1005 (the diagnostic fires on the *declared* key set, never on an embedded type);
    at runtime it raises `MissingRecordError` (FLM4001) in dev and falls back to
    `<type>:<__typename>-<hash of payload>` in production, so a bad payload degrades instead of crashing.
* `computeID` has a third form for a **list or connection field whose element type is embedded**: the
  record id is built from the parent's id, the field's `keyRaw` and the field's type
  (`<Type>:<parentId>:<keyRaw>`, e.g.
  `SpeciesMoveConnection:Species:1:moves(first: 1, after: null, last: null, before: null)`). This is the
  only case where an embedded *element* type produces a record, and only the connection itself gets one
  (§4.5.1, §6.8); the edges and pageInfo stay inline in it.
* `@key` is a **type-system** directive (`@key(fields: [String!]!)` on an object or interface), merged in by
  the schema index; it never appears in a document (§7.5).
* The PoC reproduces the example's `types: { SpeciesMove: { keys: ['name'] } }` entry for fidelity, but it
  is a **verified no-op** there (`SpeciesMove` has no `name` field and no document selects one), so nothing
  in the design may depend on it. The mechanism it exercises — a non-`id`, possibly composite key set — is
  still implemented and unit-tested, because the schema is the contract, not the example
  (`research/verification-findings.md` §2, D4).

### 6.4 `read`, `write`, `mask`

```ts
export interface ReadOptions {
  readonly selection: SubscriptionSelection
  readonly parent?: RecordId                 // default `_ROOT_`
  readonly variables?: Variables
  /** `true` (the default) returns only `visible` fields plus the ` $fragments` marker. */
  readonly mask?: boolean
  /** Produce a loading frame instead of stored values (D3). */
  readonly loading?: boolean
  /**
   * Previous snapshot for structural sharing (§6.5 rule 1). Supplied by the **subscription
   * registry**, which owns one last-snapshot slot per `FragmentKey`; a caller that reads without
   * going through a subscription passes nothing and gets a fresh object graph. §6.6 owns the slot
   * and evicts it when the key's refcount reaches zero.
   */
  readonly previous?: unknown
  readonly layer?: CacheLayer
}

export interface ReadResult<TData> {
  readonly data: TData | null
  readonly partial: boolean
  readonly stale: boolean
  readonly hasData: boolean
  /** Field keys actually resolved; the registry uses this for field-level granularity. */
  readonly readFields: readonly string[]
}

export interface WriteOptions {
  readonly selection: SubscriptionSelection
  readonly data: unknown
  readonly parent?: RecordId
  readonly variables?: Variables
  readonly layer?: CacheLayer
  readonly applyUpdates?: readonly ('append' | 'prepend')[]
}

export interface WriteResult {
  readonly records: readonly RecordId[]
  readonly fields: readonly string[]
  /** Fragment keys whose data changed because of this write (§6.12). */
  readonly dirty: readonly FragmentKey[]
}
```

`read` walks the selection against the storage:

* a field whose selection entry is missing from the record sets `partial = true` and is omitted (masked) or
  emitted as `null` (unmasked) `[houdini-architecture.md D]`;
* an embedded composite is read from the same field table entry it was written to (a plain object), and the
  read *descends into it* with the same selection and variable state, so masking applies to an embedded
  object's fields exactly as it does to a record's;
* a string under a composite selection **inside** an inlined object is the id of a keyed descendant, and
  the read resolves it to that record (§4.5.1). That is what puts a ` $fragments` reference at a position
  whose ancestor is embedded, and an inlined array of ids is read element by element the same way;
* `visible === false` fields are skipped when `mask` is true — this is the runtime half of D3 and REQ-2.3, and
  it is why a parent can never read a sibling fragment's field even though the field is on the same record
  `[houdini-architecture.md C, D]`;
* a selection with `fragments` gets ` $fragments` with one entry per fragment, each
  `{ parent: RecordId, variables }` evaluated from the artifact's `arguments` map
  `[houdini-architecture.md B.5]`, so `variables` is the spread's binding (§7.15); an entry whose
  `@include`/`@skip` excludes the spread under the read's variables is `undefined`, whatever the cache
  holds (§7.6); in a loading frame only fragments with `loading: true` appear, and the frame signals
  itself on the composite (`' $loadingFrame'`);
* a selection with `fragmentAliases` gets one property per alias: an object shaped like the fragment's
  `$key` whose marker holds the fragment's reference under the alias's binding plus the entries the
  fragment's own spreads contribute, reused by identity while its references are unchanged, and
  `undefined` when the spread's condition excludes it (or, on a loading frame, when the spread is not
  `@loading`);
* `@include`/`@skip` are evaluated against `variables` at read time and skip the field entirely;
* `getFieldTime(recordId, field)` feeds the staleness computation; a record older than `staleTime` sets
  `stale = true`.

`write` walks the payload and the selection together:

* computes each record's id from the key fields, creates the record if absent, and writes scalars directly
  and composites as links — **except** for an embedded composite (§4.5.1), which is written inline into the
  parent's field as a plain JSON value and never becomes a record. The walk continues inside that value, so
  a **keyed** composite below it is still written as a record and the inline value holds its id in place of
  the object. A list or connection field whose element type is embedded still gets its own record (§6.3
  third form) so that pages and `@list` membership are addressable, and its elements are then inlined
  inside it;
* stores connection fields as id arrays and merges them according to `applyUpdates` (`append`/`prepend`) and
  the `updates` metadata emitted by `@paginate` `[houdini-architecture.md B.5, E.3]`;
* applies `artifact.operations` (list inserts/removes/toggles) through the `ListManager` after the payload is
  written `[houdini-architecture.md D]`;
* returns the touched record/field sets and the dirty keys, so the caller can notify once.

### 6.5 Structural sharing

Five rules, all enforced by tests:

1. A read that returns objects builds them **copy-on-write** from the previous snapshot for the same
   `FragmentKey`: a nested object is reused by identity when every value it contains is `Object.is`-equal to
   the previous one; only the containing objects on the path from the root to a changed leaf are rebuilt.
   The previous snapshot is owned by the subscription registry (§6.6): one slot per `FragmentKey`, written
   after each successful rebuild, read back through `ReadOptions.previous`, and dropped when the key's
   refcount reaches zero (the same moment the key leaves `listeners` and `fieldSubs`). A read with no
   registered key has no previous snapshot and allocates.
2. An append/prepend produces a **new array identity** (`[...prev, ...added]`) while element identities are
   reused. This is load-bearing: if the cache mutated the array in place, `shallowRef.value` would never be
   written and a `v-for` list would freeze `[vue-reactivity-ssr.md E.3]`.
3. Every returned snapshot (and every nested object in it) is `Object.freeze`d. This is what makes the
   `readonly` in the public types honest and what turns an accidental in-place edit into a loud error instead
   of a silently missed re-render.
4. `readFragment(key) === readFragment(key)` after an unrelated write, by identity. This is the property that
   keeps `computed` selectors from re-rendering; without it the design degenerates to a whole-store
   `shallowRef` `[vue-reactivity-ssr.md B.4, F risk 1]`.
5. A `computed` selector's identity gate is the second line of defence: it re-evaluates whenever its source
   shallowRef changes but only propagates when its *output* fails `Object.is`
   `[vue-reactivity-ssr.md A.0, E.2]`.

### 6.6 Subscription registry, coalescing, refcounting

```ts
export interface SubscriptionSpec {
  readonly key: FragmentKey
  readonly rootType: string
  readonly selection: SubscriptionSelection
  readonly parentID: RecordId
  readonly variables: () => Variables
  readonly onMessage: (message: CacheMessage) => void
}

export type CacheMessage =
  | { readonly kind: 'update'; readonly data: unknown }
  | { readonly kind: 'refetch'; readonly session?: unknown }

export class CacheSubscriptions {
  subscribe(spec: SubscriptionSpec): () => void
  /** Called by the writer with the exact keys whose data changed. */
  markDirty(keys: Iterable<FragmentKey>): void
  /** Queues keys to emit `{ kind: 'refetch' }` on the next flush, superseding `'update'`. */
  markRefetch(keys: Iterable<FragmentKey>): void
  /** Deliver pending notifications now instead of on the next microtask. */
  flush(): void
  clear(): void
  readonly size: number
}
```

* **Key**: `` `${parentID}::${artifact.hash}` `` for a fragment or query selection rooted at a record,
  with `` `::${stableStringify(variables)}` `` appended when the query or fragment reference carries
  non-empty variables (`fragmentSubscriptionKey`, §7.15): two bindings of one query or fragment on one
  record are two keys, so each has its own field index and last snapshot, and an update or refetch under
  one binding never notifies or refetches the other;
  `List:<name>::<artifact.hash>` for a list selection. Normalizing the key is mandatory; two components
  reading the same fragment from the same record must produce the same key or listeners multiply
  `[vue-reactivity-ssr.md B.3 failure 3]`.
* **Field granularity**: `subscribe` walks the selection once and records `(recordId, field) → key` in
  `fieldSubs`, so a write computes the dirty set in O(changed fields), not O(all subscriptions). The naive
  "re-read every live key" implementation is O(N) per write and is the first performance cliff
  `[vue-reactivity-ssr.md F risk 2]`.
* **Refcounting**: the key's `Set<callback>` size is the refcount; when it reaches zero the entry is removed
  from both `listeners` and every `fieldSubs` bucket. The registry is never a GC barrier for records.
* **Last snapshot per key**: the registry stores the most recent snapshot it handed to a listener for each
  `FragmentKey` and passes it to the next `read` as `ReadOptions.previous` (§6.5 rule 1). That slot is
  **the** owner of the structural-sharing invariant; `CacheSubscriptions` evicts it in the same step as
  the refcount-zero cleanup, so it is not a second leak surface.
* **Coalescing**: `markDirty` and `markRefetch` add to the pending batch and schedule exactly one
  `queueMicrotask`, so N writes in one tick produce one notification per key. Within a batch, refetch
  intent escalates monotonically (`update` → `refetch`) and bypasses unchanged-snapshot suppression on
  flush; `flush()` binds each pending intent to the live entry reference captured at flush start and
  copies the listener set before iterating, because a listener may unsubscribe or replace a subscription
  during iteration (a `v-if` teardown) `[vue-reactivity-ssr.md E.1]`.
* **Ordering**: the writer mutates, rebuilds snapshots, then calls `markDirty`. A `computed` re-evaluating
  during a notification therefore sees the new values `[vue-reactivity-ssr.md F risk 4]`.
* **`flushNow()`** exists for the one case coalescing cannot serve: imperative code that writes and then
  immediately reads a `shallowRef` (not the cache) sees stale data otherwise
  `[vue-reactivity-ssr.md F risk 3]`. The mutation path calls it at the end of application.
* **SSR**: microtasks do not run during a synchronous server render, so the SSR path reads directly rather
  than relying on notifications `[vue-reactivity-ssr.md B.3 failure 4]`.

### 6.7 `ListManager`

```ts
export class ListManager {
  register(name: string, spec: ListSpec): void
  list(name: string): ListHandle
  snapshot(name: string, mask?: boolean): ListSnapshot | null
  /** Apply a mutation-payload operation recorded in `artifact.operations`. */
  apply(operation: ListOperation, target: RecordId, layer: CacheLayer): void
  remove(recordId: RecordId, layer: CacheLayer): void
  readonly names: readonly string[]
}

export interface ListHandle {
  readonly name: string
  readonly type: string
  readonly connection: boolean
  insert(recordId: RecordId, position: 'first' | 'last', options?: { layer?: CacheLayer }): void
  remove(recordId: RecordId, options?: { layer?: CacheLayer }): void
  toggle(recordId: RecordId, options?: { layer?: CacheLayer }): void
  upsert(recordId: RecordId, position: 'first' | 'last', options?: { layer?: CacheLayer }): void
  delete(recordId: RecordId, options?: { layer?: CacheLayer }): void
  /** In-place field edit on a list entry, applied as a layer write. */
  modify(recordId: RecordId, fields: Readonly<Record<string, unknown>>, options?: { layer?: CacheLayer }): void
  ids(): readonly RecordId[]
}

export interface ListSnapshot {
  readonly name: string
  readonly type: string
  readonly connection: boolean
  readonly ids: readonly RecordId[]
}
```

`@list(name: "FavoriteSpecies")` registers a named list whose membership is an ordered id array stored under
the synthetic record `List:FavoriteSpecies`. A list field is *not* a set of records: it is an ordered list of
ids plus a type, and the ids resolve through the normal records, so a list entry is a masked read like any
other `[houdini-architecture.md D]`. The compiler exposes three generated pseudo-fragments per list
(`X_insert`, `X_remove`, `X_toggle`) whose spreads in a mutation payload produce
`artifact.operations` entries (§4.4c). `toggle` adds when absent and removes when present, which is exactly
what the PoC's star button needs `[houdini-architecture.md D]`. All six operations are available imperatively
through `ListHandle` for REQ-2.6, and every one of them takes an optional layer so an optimistic list change
rolls back with the rest of the layer.

### 6.8 Pagination storage

```ts
export interface PageInfo {
  readonly startCursor: string | null
  readonly endCursor: string | null
  readonly hasNextPage: boolean
  readonly hasPreviousPage: boolean
}

export interface ConnectionSnapshot {
  readonly path: readonly string[]
  readonly ids: readonly RecordId[]
  readonly edges: readonly { readonly cursor: string | null; readonly id: RecordId }[]
  readonly pageInfo: PageInfo
  readonly complete: boolean
}

export function extractPageInfo(data: unknown, path: readonly string[]): PageInfo

/**
 * The imperative page helpers the Vue layer builds its handle on. Deliberately **not reactive**:
 * `runtime` has no Vue dependency (§2.2 rule 3), so anything that has to trigger a re-render lives
 * in `@flamme-graphql/vue` (§6.8.1).
 */
export function cursorHandlers(artifact: Artifact, client: Client): {
  /** Fetch one page and write it into the cache. Resolves when the cache write is done. */
  loadNextPage(variables: Variables): Promise<void>
  loadPreviousPage(variables: Variables): Promise<void>
  /** The cursor to send for the next/previous request, or `null` when there is none. */
  nextCursor(variables: Variables): string | null
  previousCursor(variables: Variables): string | null
}
```

Storage is by cache key, and the two modes differ only in how the key is built
`[houdini-architecture.md B.5, E.3]`:

| Mode | Cache key | Merge | Policy on a page request |
|---|---|---|---|
| `SinglePage` | `field(first: 1, after: null, last: null, before: null, <user args>)` — all four cursor args present, missing ones as `null`, in canonical order, so the first page written by the parent query and the first page written by a page request share one key | none; each page is its own record value | `artifact.policy` (a cached page is a hit) |
| `Infinite` | `field(<user args>)::paginated` — pagination args stripped | `updates: ['append'|'prepend']` on edges/pageInfo fields | `NetworkOnly` |

Consequences that the PoC depends on: back/forward navigation in SinglePage mode is a cache read with no
network request (`[pokedex-example-spec.md H.5]`, `[houdini-architecture.md E.3]`), and an Infinite list
appends without refetching because `pageInfo` fields carry direction-specific `updates` (`pageInfo.endCursor`
and `hasNextPage` only `append`; `startCursor` and `hasPreviousPage` only `prepend`)
`[houdini-architecture.md B.5]`.

#### 6.8.1 Who owns what

Pagination state has exactly one owner per concern; the split is stated here because the arrows'
disabled state and PoC behaviour 4 both depend on it:

| State | Owner | Not the owner |
|---|---|---|
| The connection's page keys and their merge direction | the cache (`@paginate`'s per-cursor keys / `updates`, §6.8 table) | the Vue layer |
| The navigation stacks (`previousCursors`/`nextCursors`) and the forward/backward **pending flags** | the **Vue layer's `QueryHandle`** (§8.3), in a local `shallowRef`, because a pending flag must trigger a re-render | the cache and `cursorHandlers` |
| `pageInfo` (`startCursor`/`endCursor`/`hasNextPage`/`hasPreviousPage`) | derived in the Vue layer as `computed(() => extractPageInfo(data, refetch.path))` from the store's `data` | `cursorHandlers`, which exposes only the imperative `nextCursor`/`previousCursor` |
| The page request itself | a second `DocumentStore` with `cacheParams: { disableSubscriptions: true, applyUpdates }`, so the page fetch does not flip the document's `fetching` | the main store |

`extractPageInfo(data, …)` is therefore the single source of truth for `pageInfo`: it reads the merged
connection the cache already holds, so an appended page is reflected without a second state slot
`[houdini-architecture.md E.3]`. A `cursorHandlers` snapshot is never consulted for rendering, which is
why it can stay non-reactive. This mirrors Houdini, where the core owns the page helpers and the
framework layer owns the reactive stacks and flags `[houdini-architecture.md E.2, E.3]`.

### 6.9 Stale manager

```ts
export class StaleManager {
  markRecordStale(recordId: RecordId): void
  markTypeStale(type: string): void
  getFieldTime(recordId: RecordId, field: string): number | null
  setFieldTime(recordId: RecordId, field: string, time: number): void
  /** Mark every record touched by these ids dirty and notify, bypassing the field test. */
  refresh(recordId: RecordId | readonly RecordId[]): void
  isStale(recordId: RecordId, field: string, staleTime: number | 'infinite'): boolean
}
```

* Staleness is invalidation-driven by default (`staleTime: 'infinite'`): a record becomes stale when a
  mutation writes to it, when its optimistic layer is rolled back, or when `refresh`/`markTypeStale` is
  called. This is what makes PoC behaviour 7 ("navigate away and back with no duplicate network requests")
  true without a time heuristic.
* `markTypeStale(T)` walks `typeIndex`.
* `refresh` notifies every spec touching the records **including masked parents**, which is the mechanism by
  which a mutation tells dependent documents to refetch; subscriptions are skipped because their data is
  pushed, not pulled `[houdini-architecture.md D]`.
* Hydration registers one timestamp for the whole snapshot (`fetchedAt`) and materializes per-field times
  lazily, so hydration is O(1) `[houdini-architecture.md D]`. A hydrated record is fresh until `staleTime`
  elapses, which is what prevents the first client tick from refetching and re-rendering the hydrated HTML
  `[vue-reactivity-ssr.md D.3 rule 5]`.

### 6.10 Serialize and hydrate

There is **one** snapshot format and it is the storage format: records plus links, exactly the shape
`InMemoryStorage.serialize()` produces. `Cache.serialize()` returns the same two tables plus the list,
page and timestamp metadata; it never interleaves links into the record table.

For SSR, `Cache.serializeJSON()` can transport the same base snapshot as a JSON tuple of field names,
rows beginning with a record ID, and snapshot metadata including links. It shares the header only
across uniform scalar records without overlapping link rows. Other snapshots use plain JSON.
`Cache.hydrateJSON(text)` accepts either encoding, validates the header, row widths and unique IDs
before restoring, and applies the same version and metadata checks as `hydrate`.

```ts
export interface SerializedCache {
  readonly v: 2
  readonly compiler: string
  /** Compatibility scope: hash of schemaHash, key config and format, or an app-supplied override. */
  readonly scope?: string
  /** `Record<RecordId, Record<field, value>>` — scalars and **inlined embedded objects** only. */
  readonly records: Readonly<Record<RecordId, Readonly<Record<string, unknown>>>>
  /** `Record<RecordId, Record<field, RecordId | RecordId[] | null>>` — one entry per composite link. */
  readonly links: Readonly<Record<RecordId, Readonly<Record<string, string | readonly string[] | null>>>>
  readonly lists: Readonly<
    Record<string, { readonly type: string; readonly connection: boolean; readonly ids: readonly RecordId[] }>
  >
  readonly pages: Readonly<Record<PageKey, SerializedPage>>
  readonly fetchedAt: number
}

export type HydrateMergeMode = 'preserve' | 'replace'

export interface SnapshotLimits {
  readonly maxBytes?: number
  readonly maxRecords?: number
  readonly maxFieldsPerRecord?: number
  readonly maxLists?: number
  readonly maxPages?: number
  readonly maxCollectionLength?: number
  readonly maxStringLength?: number
  readonly maxDepth?: number
}

export interface HydrateOptions {
  /** `'preserve'` (default) fills missing fields/links without overwriting existing base values; `'replace'` resets the base layer. Optimistic layers are never touched. */
  readonly merge?: HydrateMergeMode
  /** Size, payload-byte, and nesting bounds enforced atomically before writing. */
  readonly limits?: SnapshotLimits
}

/** `<document name>.<field path joined by '.'>|<root key raw>`. See the grammar below. */
export type PageKey = string

export interface SerializedPage {
  readonly path: readonly string[]
  readonly ids: readonly RecordId[]
  readonly edges: readonly { readonly cursor: string | null; readonly id: RecordId }[]
  readonly pageInfo: PageInfo
  readonly complete: boolean
  readonly mode: 'SinglePage' | 'Infinite'
}
```

**The page-key grammar.** A `PageKey` is built from three parts and nothing else:

```
<artifact name> '.' <pagination path joined by '.'> '|' <root key raw>
```

* `<artifact name>` is `artifact.name` (`Info`), which is what makes the key stable across a refetch.
* `<pagination path>` is `refetch.path` joined by `.` (`species.moves`), so a document with one paginated
  field has exactly one key per root.
* `<root key raw>` is `evaluateKey(artifact's root `keyRaw`, variables)` — for the PoC,
  `species(id: $id, delay: 500)` evaluated to `species(id: 1, delay: 500)`. It is what lets two variable
  sets of the same document hold separate pages.
* Consequence: `Info.species.moves|species(id: 1, delay: 500)` is one page set. A fragment-paginated
  document (reserved, §7.3) uses its own artifact name, so the namespaces cannot collide.

**Hydrate mapping.** `hydrate(snapshot)` restores in this order (§6.10 rule 4), and each step is
mechanical:

| Snapshot part | Restored as |
|---|---|
| `records` | written verbatim into the base layer's field table (`InMemoryStorage.hydrate`) |
| `links` | written verbatim into the base layer's link table, so `read` resolves a composite to a record |
| `lists` | `ListManager.register`-ed and seeded under the synthetic record `List:<name>` (§6.7) |
| `pages[pageKey]` | one `ConnectionSnapshot` per key: `path` and `edges` verbatim, `ids = edges.map(e => e.id)` when `ids` is absent, `pageInfo` verbatim, `complete` verbatim. The owning records are the `edges[].id` entries and the record the connection link points at, so nothing else has to be recorded |
| `fetchedAt` | the write time of every hydrated record (§6.10 rule 5) |

`ConnectionSnapshot` (§6.8) is therefore the in-memory form and `SerializedPage` the wire form; the
mapping is total in both directions, and `complete` is the flag that decides whether a hydrated page
counts as a cache hit for PoC behaviour 7.

Example payload for the PoC after rendering `/1` on the server. Every key-less type is **embedded**
(§4.5.1), so it appears as an inlined object inside its parent's field and never as a record: that is
why there is no `SpeciesSprites:*`, `SpeciesMoveEdge:*`, `SpeciesMove:*`, `PageInfo:*` or
`Move:*`-under-an-edge entry. The paginated connection *does* get a record, because page appends have to
address it (§4.5.1, §6.3):

```json
{
  "v": 2,
  "compiler": "0.0.0",
  "records": {
    "_ROOT_": {
      "species(id: 1, delay: 500)": "Species:1"
    },
    "Species:1": {
      "__typename": "Species",
      "id": 1,
      "pokedexNumber": 1,
      "name": "Bulbasaur",
      "flavor_text": "Dex 1. Leafy starter; authored flavour text lives in data/dataset.json.",
      "favorite": true
    },
    "SpeciesMoveConnection:Species:1:moves(first: 1, after: null, last: null, before: null)": {
      "__typename": "SpeciesMoveConnection",
      "edges": [
        {
          "__typename": "SpeciesMoveEdge",
          "cursor": "0",
          "node": {
            "__typename": "SpeciesMove",
            "learned_at": 1,
            "method": "level-up",
            "move": {
              "__typename": "Move",
              "name": "tackle",
              "power": 40,
              "accuracy": 100,
              "pp": 35,
              "type": "Normal"
            }
          }
        }
      ],
      "pageInfo": {
        "__typename": "PageInfo",
        "startCursor": "0",
        "endCursor": "0",
        "hasNextPage": true,
        "hasPreviousPage": false
      }
    }
  },
  "links": {
    "_ROOT_": {
      "species(id: 1, delay: 500)": "Species:1"
    },
    "Species:1": {
      "sprites": null,
      "evolution_chain": ["Species:1", "Species:2", "Species:3"],
      "moves(first: 1, after: null, last: null, before: null)": "SpeciesMoveConnection:Species:1:moves(first: 1, after: null, last: null, before: null)"
    }
  },
  "lists": {
    "FavoriteSpecies": { "type": "Species", "connection": false, "ids": ["Species:1", "Species:4"] }
  },
  "pages": {
    "Info.species.moves|species(id: 1, delay: 500)": {
      "path": ["species", "moves"],
      "ids": ["SpeciesMoveConnection:Species:1:moves(first: 1, after: null, last: null, before: null)"],
      "edges": [
        {
          "cursor": "0",
          "id": "SpeciesMoveConnection:Species:1:moves(first: 1, after: null, last: null, before: null)"
        }
      ],
      "pageInfo": { "startCursor": "0", "endCursor": "0", "hasNextPage": true, "hasPreviousPage": false },
      "complete": false,
      "mode": "SinglePage"
    }
  },
  "fetchedAt": 1757692800000
}
```

The same payload shows the three storage rules that follow from §4.5.1:

* a **keyed** type (`Species`, `Move`) is a record and appears in both tables: its scalars in `records`,
  its composite links in `links`. The PoC payload above has `Species` records only, and the inlined
  `Move` object shows why: `Move` is a record, so the *unmasked* payload the client writes for `Info`
  contains `Move:tackle` in `records` — it is omitted from this example only because the `Info`
  document reaches it through `MoveDisplay` on an embedded edge (a masked read stops at the spread, and
  the connection's own write is a link write);
* an **embedded** type (`SpeciesSprites`, `SpeciesMoveEdge`, `SpeciesMove`, `PageInfo`, `Move` when
  reached only through an embedded parent) exists **inline**: the edge's `node` and the connection's
  `pageInfo` are plain objects inside the connection record, so an embedded object never needs a key
  and can never dangle;
* a **paginated connection** is a record even though its element types are embedded, because
  `pages[pageKey]` and the `updates` merge have to address the edges list as a unit. Its id is
  `<Type>:<parent id>:<keyRaw>` (`SpeciesMoveConnection:Species:1:moves(…)`), built by §6.3's
  `computeID` fallback for a connection field.

Rules, each of which is a concrete failure mode when broken `[vue-reactivity-ssr.md D.3, D.4]`:

1. **Data only.** Abort controllers, in-flight promises, listeners, `Ref`s and functions are never
   serialized; `parse`+`print` and document text are not in the payload because they are not in the
   cache.
2. `toRaw()` runs over the snapshot before encoding (a guard: the cache is never Vue-reactive, but a caller
   could have wrapped it).
3. **Hydrate synchronously before `app.mount()`**, before any component that reads the cache is set up;
   `await`ing inside a component's setup would produce a hydration mismatch.
4. **Order matters**: records, then links, then lists, then pages, so a link never points at a record that
   is not there yet and a list read never sees a dangling id.
5. `fetchedAt` is preserved and treated as the write time of every hydrated record, so the first client tick
   does not refetch and re-render the server HTML.
6. Optimistic layers are dropped at serialize time (only the resolved base layer is written); an in-flight
   mutation is not part of the payload.
7. Validation runs atomically before anything is written to the cache: a version or compiler major
   mismatch (`snapshot.v !== 2`, or a `compiler` major change) throws `SnapshotVersionMismatchError`
   (`FLM4005`); an incompatible `scope` (derived from `schemaHash`, `keys`, `defaultKeys`, and format
   version, or an explicit `scope` override) throws `SnapshotScopeMismatchError` (`FLM4022`); and
   exceeding any configured `SnapshotLimits` bound (`maxBytes` — checked before `JSON.parse` on
   `hydrateJSON` and cumulatively across object hydration — `maxRecords`, `maxFieldsPerRecord`,
   `maxLists`, `maxPages`, `maxCollectionLength`, `maxStringLength`, `maxDepth`) throws
   `SnapshotLimitExceededError` (`FLM4023`). On any failure, the cache is left untouched.
   `hydrate(snapshot, options?)` defaults to `merge: 'preserve'` (field-level fill into the base
   layer without overwriting existing base values or touching optimistic layers); `merge: 'replace'`
   resets the base layer and obsolete base list registrations while still leaving live optimistic
   layers untouched. `hydrateMissing(snapshot, options?)` keeps the record-level fill contract for
   entity records while preserving existing `_ROOT_` fields/links and filling missing root entries so
   persisted pages stay reachable offline after SSR hydration.
8. **The payload is JSON with data-only values, and the transport is
   `<script type="application/json" id="__FLAMME__">` read with `JSON.parse`.** There is no `devalue`
   on either side: the encoder is `JSON.stringify(snapshot)` and the decoder is `JSON.parse`. The
   round-trip test therefore asserts the *actual* contract — `structuredClone(JSON.parse(JSON.stringify(x)))`
   deep-equals `x`, and the payload contains no `Map`, `Set`, `Date`, `undefined`, function or symbol —
   rather than claiming a fidelity the transport does not have. A `Map` in a field would be silently
   turned into `{}` by `JSON.parse`, so the test asserts the *encoded text* contains none of those
   values (a `Map` leak shows up as a missing field, and the assertion is that every value round-trips
   by `Object.is` on primitives and by deep equality on the rest). The cache is required to hold only
   JSON values by construction (§6.1): records are scalars, links, arrays of links and inlined embedded
   objects — including the id of a keyed composite nested inside one, which is a plain string in the
   inlined value (§4.5.1) — all of which `JSON.stringify` handles exactly.

### 6.11 Garbage collection

```ts
export class GarbageCollector {
  /** Called by the writer for every record it touches. */
  touch(recordId: RecordId): void
  /** Runs when the record count exceeds `maxRecords` (default 10 000) or on `client.dispose()`. */
  collect(): void
  pin(recordId: RecordId): void
  unpin(recordId: RecordId): void
  readonly recordCount: number
}
```

Eviction is least-recently-touched first, subject to three pins: a record with a live subscription is pinned
(its key is in the registry), a record referenced by a `List` snapshot is pinned, and a record referenced by a
page snapshot or by the `_ROOT_` selection of a mounted query is pinned. Touching a record updates its
lifetime counter; the counter is a plain integer, not a timestamp, so GC cannot be the source of a
non-deterministic test. The subscription registry is deliberately not itself a GC barrier (it holds keys, not
records), so a cache that leaks listeners would show up as unbounded growth, which is what the leak test in
§13 asserts against. Running GC marks the surviving dirty keys after eviction, so a component subscribed to an
evicted record re-reads and gets `partial: true` rather than a stale identity.

### 6.12 Exact invalidation rules

After `write()` returns `(records, fields, dirty)`:

| # | Rule | Consequence |
|---|---|---|
| 1 | The writer collects the set of `(recordId, writtenField)` pairs from the payload and the selection. | The unit of invalidation is a field, not a record, so writing `Species:1.favorite` cannot re-render a component that selects only `Species:1.name`. |
| 2 | A key becomes dirty iff one of its registered fields is in the written field set of a record it reads. | No over-invalidation: `[vue-reactivity-ssr.md E.3]`'s requirement that appending a page does not re-render row components holds because only the connection key's fields changed. |
| 3 | `delete`/`remove`/layer rollback/GC eviction mark **every** key touching the affected records dirty. | Field precision is impossible when fields disappear. |
| 4 | A write that only sets `__typename` dirties keys whose selection reads `__typename`. | Types participate in the same rules as any other field. |
| 5 | A `@list` write marks `List:<name>::<hash>` dirty and, transitively, any query key that reads the list field. | The favourites bar updates live after a toggle with no refetch (PoC behaviour 5). |
| 6 | Applying an optimistic layer marks the union of keys the layer's writes touch dirty; rolling it back marks the same union again. | Subscribers see optimistic values then real values with no special-casing `[houdini-architecture.md D]`. |
| 7 | `refresh(ids)` ignores the field test and dirties every key touching those records, including masked parents. | Used by `@refetch` and by mutations that need broad invalidation `[houdini-architecture.md D]`. |
| 8 | `markTypeStale(T)` marks every record of `T` stale and dirties the keys that read them. | A type-level invalidation is expressible without knowing record ids. |
| 9 | After rebuilding a key's snapshot, if the new snapshot is `Object.is`-equal to the previous one and its `stale` flag is unchanged, the listener is **not** called; the version counter still advances. | Over-triggering costs selector re-evaluation, not re-render `[vue-reactivity-ssr.md A.0]`, while `refresh`/`markTypeStale` still surface fresh→stale transitions. |
| 10 | Exactly one notification per key per microtask; `flushNow()` forces the pending set out early. | N writes in one tick produce one render `[vue-reactivity-ssr.md E.1]`. |

Fragment keys are therefore `dirty` exactly when a field they selected changed. As a worked case, after the
`ToggleFavorite` mutation writes `Species:1.favorite`, `Species:1.__typename`, and the
`FavoriteSpecies` list membership:

| Key | Dirty? | Why |
|---|---|---|
| `Species:1::<Info hash>` | yes | `Info` selects `favorite` |
| `Species:1::<SpriteInfo hash>` | no | `SpriteInfo` selects `name`, `sprites.front`, `id`, `__typename` |
| `Species:1::<SpeciesPreview hash>` | no | selects `name`, `id`, `pokedexNumber`, `__typename` |
| `List:FavoriteSpecies::<Favorites hash>` | yes | membership changed (rule 5) |
| `List:FavoriteSpecies::<FavoritePreview hash>` | yes | the entry's `favorite`/membership changed |
| `_ROOT_::<Favorites hash>` | yes | the `favorites` link field was rewritten |

---

## 7. Directives reference

Directives fall into three groups: **compiler directives** (`@loading`, `@paginate`, `@list`, `@key`,
`@mask_enable`, `@mask_disable`, `@cache`, `@dedupe`, `@prepend`, `@append`, `@as`), which are stripped from `raw`
and recorded in the artifact; **pass-through directives** (`@include`, `@skip`), which remain in `raw` and are
also recorded so the cache can evaluate them at read time; and **reserved** directives, which are parsed and
rejected with FLM1008 rather than silently ignored (§7.11).

The generated `.flamme/schema.graphql` is the user's schema plus these definitions, so an editor with
schema awareness completes them and a plain `graphql` validation pass accepts them:

```graphql
directive @loading(count: Int, cascade: Boolean) on QUERY | MUTATION | SUBSCRIPTION | FIELD | FRAGMENT_DEFINITION | FRAGMENT_SPREAD
directive @paginate(mode: PaginateMode = SinglePage) on FIELD
directive @list(name: String!, connection: Boolean) on FIELD
directive @key(fields: [String!]!) on OBJECT | INTERFACE
directive @mask_enable on FRAGMENT_SPREAD
directive @mask_disable on FRAGMENT_SPREAD
directive @cache(policy: CachePolicy) on QUERY | MUTATION | SUBSCRIPTION
directive @partial on QUERY | FRAGMENT_DEFINITION
directive @dedupe(cancelFirst: Boolean, match: DedupeMatchMode) on QUERY | MUTATION
directive @prepend on FRAGMENT_SPREAD
directive @append on FRAGMENT_SPREAD
directive @as(name: String!) on FRAGMENT_SPREAD
enum PaginateMode { SinglePage Infinite }
enum CachePolicy { CacheOrNetwork NetworkOnly CacheAndNetwork CacheOnly }
enum DedupeMatchMode { variables all }
```

### 7.1 `@loading`

| | |
|---|---|
| Syntax | `query Info($id: Int! = 1) @loading { … }`, `species @loading { … }`, `fragment SpriteInfo on Species @loading { … }`, `...SpriteInfo @loading` |
| Locations | `QUERY`, `MUTATION`, `SUBSCRIPTION`, `FIELD`, `FRAGMENT_DEFINITION`, `FRAGMENT_SPREAD` |
| Semantics | Marks a subtree as eligible for placeholder values. On a document it cascades to every field and spread in the document (we call this **global** loading); on a field/spread/definition it applies to that selection (**local** loading). |
| Artifact | `enableLoadingState: 'global'` for a document-level directive, `'local'` otherwise. Each affected visible field gets `loading: { kind }`: `kind: 'value'` for a leaf (the field's whole value becomes the `Pending` sentinel) and `kind: 'continue'` for a composite with a selection (descend and let the children supply placeholders). Each affected spread gets `loading: true`. |
| Runtime | `cache.read({ selection, loading: true })` returns a **loading frame**: fields with `kind: 'value'` are `PendingValue`; composites with `kind: 'continue'` are objects whose leaves are `PendingValue`; every fragment entry keeps its `FragmentRef` (only fragments with `loading: true` appear in ` $fragments`, and the marker object itself is `{ loading: true, values: {…} }`). A frame read has no payload to decide embeddedness from: a composite whose link is not written yet names the **containing** record as `parent`, and a target under an embedded ancestor is addressable only when the config declares the type's key fields (§6.3). The frame object carries the runtime's non-enumerable `LOADING_FRAME` symbol, and the *generated type* for it carries `' $loadingFrame': true`; `isPending(value)` detects a `Pending` at any depth of a frame, including inside arrays, and `isLoaded(value)` treats a frame as unloaded (§8.7). |
| Consequence of `continue` | A composite keeps its **shape** while loading, so "is this level loading?" is asked at the level being rendered: `isPending(species)` is true while `species` is a frame and **false once the composite resolves, even if a nested leaf is still pending**; the nested check is `isPending(species.moves)`. This is the deliberate difference from `kind: 'value'`, which would make the whole subtree unusable (§8.7 property 1, §14 row 17, pinned by a test in §13.1) |
| Generated types | `$result = <normal> | <loading variant>`; in the loading variant every `kind: 'value'` field is `LoadingType`, composites recurse, and `loading: true` spreads are `LoadingType`. Field nullability is not repeated in the loading variant. `LoadingType` is exported from `@flamme-graphql/runtime` and is imported by the artifact module. |
| Misuse | `@loading` on a spread whose fragment has no `@loading` is legal and produces `loading: true`; `@loading` on a selection that has neither children nor a spread (an empty selection set) is FLM1011. |

PoC usage: the page query is `@loading` at the document level (React final) or on selected fields (Svelte
final); both are supported and produce the same shimmer behaviour
`[pokedex-example-spec.md C.1, C.4]`.

### 7.2 `@loading(count:)`, `@loading(cascade:)`

| | |
|---|---|
| Syntax | `edges @loading(count: 3) { node { ...MoveDisplay } }`, `species @loading(cascade: true) { … }` |
| Locations | `FIELD` (and document level for `cascade`, where it is implied) |
| Semantics | `count: n` makes a **list** field produce `n` placeholder entries at that list depth instead of a single `Pending`; the loading frame is a list of `n` sentinels so a template renders `n` shimmers (`[pokedex-example-spec.md H.7]`, D3). `cascade: true` extends the global cascade into the field's subtree (this is how a field-level directive can still produce a fully cascaded loading frame). |
| Artifact | `loading: { kind: 'value'|'continue', list: { depth, count } }` on the field, `depth` = number of `]` in `FieldSpec.modifiers` (§3.2), `count` = the literal (default 3). `depth` is therefore a property of the *schema type*, not of the directive. |
| Runtime | The frame builds a `depth`-nested array of `count` `PendingValue`s at that field, so `isPending(edges)` is true for the placeholder list and false for a list that has resolved (§8.7 property 1). |
| Generated types | `LoadingType[]` at the same list depth. |
| Misuse | `count:` on a non-list field is FLM1013; a non-integer or non-literal argument is FLM1073. |

### 7.3 `@paginate`

| | |
|---|---|
| Syntax | `moves(first: 1) @paginate(mode: SinglePage) { edges { node { ...MoveDisplay } } pageInfo { … } }` |
| Locations | `FIELD` whose type is a connection (a type with `edges`/`pageInfo`, or a list when `method: 'offset'` is inferred from `limit`/`offset` arguments) |
| Semantics | Marks the field as pageable. Exactly **one** `@paginate` field per document (FLM1009) because the artifact's refetch projection is singular. Injects `pageInfo { startCursor endCursor hasNextPage hasPreviousPage }`, `cursor` on each edge, and `id`/`__typename` on the node, into `raw` and into the selection. |
| Artifact | `pagination: PaginationSpec` on the field and a derived artifact-level `refetch: RefetchSpec`; `directives: [{ name: 'paginate', arguments: { mode } }]`; `updates` on the connection's mergeable fields (Infinite only); `keyRaw` gets `::paginated` and drops pagination args (Infinite only) or gains all four cursor args in canonical order (SinglePage, §6.8). `mode` defaults to `defaultPaginateMode` (`SinglePage`). |
| Runtime | `cursorHandlers` (§6.8). SinglePage page requests use per-cursor cache keys with `artifact.policy`; Infinite requests are forced to `NetworkOnly` and merge via `updates` `[houdini-architecture.md E.3]`. |
| Generated types | The `$result`/`$data` type gains the injected `pageInfo`, even when the user did not select it (it is `visible: false` and therefore absent from `$result` unless the user wrote it; the *handle* always exposes `pageInfo`, §8.3). |
| `@paginate` on a non-connection is FLM1063 (with a hint listing the missing `pageInfo` field); two paginated fields is FLM1009. |
| Fragment pagination | `@paginate` inside a **fragment definition** is reserved in v1 (FLM1008) and names the companion document it would generate: `<FragmentName>_Pagination_Query` (Houdini's suffix, `[fragments-first-class.md D]`; the `$PaginationQuery` spelling in `houdini-architecture.md` is wrong, `research/verification-findings.md` §1, D2). Reserving it keeps the naming decision fixed so adding fragment pagination later does not change any generated path or type name. The PoC paginates inside the `Info` query, not inside a fragment |

### 7.4 `@list`

| | |
|---|---|
| Syntax | `favorites @list(name: "FavoriteSpecies") { id ...FavoritePreview }` |
| Locations | `FIELD` whose type is a list or connection |
| Semantics | Registers the field's value as a named, ordered list in the cache, so any mutation payload can insert into, remove from, or toggle membership of that list by spreading one of the generated pseudo-fragments `X_insert`, `X_remove`, `X_toggle`. `connection: true` marks the field as a connection whose entries are `edges[].node`. |
| Artifact | `list: { name, connection, type, includeListID? }` on the field; `filters` when the field has arguments; on a mutation, `operations: [{ action, list, position?, target? }]` on the payload field that carries the spread. |
| Runtime | `ListManager` (§6.7). Writing the list field seeds membership from the payload ids; a mutation's `operations` apply `insert`/`remove`/`toggle`/`upsert`/`delete`/`modify` to the named list inside the request's layer, so an optimistic toggle and its rollback are one layer operation. |
| Generated types | No new types. The list field's element type in `$result` is unchanged; the metadata is runtime-only. `X_toggle` is never a document and therefore never has a `$data` type. |
| Misuse | A spread of `X_*` with no matching list is FLM1016; two lists with one name on different element types is FLM1012; `@list` on a field whose type is neither a list nor a connection is FLM1062. |

PoC usage: `favorites @list(name: "FavoriteSpecies")` in the favourites query and
`...FavoriteSpecies_toggle` in the mutation payload; the cached list updates with no refetch
`[pokedex-example-spec.md C.2, C.3, C.7]`.

### 7.5 `@key`

| | |
|---|---|
| Syntax | `type SpeciesMove @key(fields: ["name"]) { … }` in the **schema**, not in a document (the SDL form of the list literal above; both spellings parse) |
| Locations | `OBJECT`, `INTERFACE` (schema only) |
| Semantics | Declares the fields that make up a record id for the type. Precedence: schema `@key` → `config.types[T].keys` → `config.defaultKeys` → `['id']`. Houdini has no `@key` directive (its keys are config-driven only) `[houdini-architecture.md D]`; we add one because a schema SDL is a better home for an identity decision than a compiler config, and because D4 names it. |
| Artifact | Nothing per document: the key fields determine which fields are injected into every composite selection and are recorded implicitly by their presence. |
| Runtime | `keyFieldsForType` reads the merged configuration; `computeID` joins the values `[houdini-architecture.md D]`. |
| Generated types | None. |
| Misuse | `@key` in a document is FLM1008; `@key` naming a field that is not a scalar or not on the type is FLM1015; two `@key` directives on one type is FLM1015. |
| Coexistence | The compiler injects the definition above into the generated `schema.graphql` only when the schema does not already define `@key`. A schema that already has one (Apollo Federation's `@key(fields: String!)`) is used as-is when its single string argument parses as a whitespace-separated field list; any other shape is FLM2002 with a hint to use `config.types[T].keys` instead |

### 7.6 `@include` / `@skip`

| | |
|---|---|
| Syntax | `sprite @include(if: $withSprite)`, `flavor_text @skip(if: $terse)` |
| Locations | `FIELD`, `FRAGMENT_SPREAD`, `INLINE_FRAGMENT` (standard GraphQL) |
| Semantics | Conditional selection. The directive stays in `raw` and is recorded in the artifact so the cache can evaluate it against runtime variables, which is what allows one artifact to serve several variable sets `[houdini-architecture.md D]`. On a **fragment spread** the server skips the fragment's fields, and the condition decides the spread's **reference**, after fate's `when(cond, alias(View))`: a false condition leaves the reference `undefined` even when the fragment's data is already cached, so the child reads nothing and subscribes to nothing. |
| Artifact | `directives: [{ name: 'include'|'skip', arguments: { if: <GraphQLValue> } }]` on the field, or on the spread's `fragments`/`fragmentAliases` entry and on the entries that spread contributes to its parent (a reference is there only when every condition on its path holds). The fields a masked spread contributes are not marked: they are the parent's hidden fields, which a masked read never returns, and a payload without them writes nothing. Two spreads of one fragment with different conditions leave the merged entry unconditional, because the directive list cannot express a disjunction. |
| Runtime | At read time, `include(if: false)` and `skip(if: true)` remove the field from the result entirely (not `null`), and the `readFields` set omits it, so a variable change re-registers the subscription. For a spread, the marker keeps its key with the value `undefined` (an alias property is `undefined`), which is how `useFragment` tells an excluded spread from a forgotten one (`FLM4002`): it reads nothing, subscribes to nothing and warns about nothing. The writer skips a registered fragment's selection for an excluded spread. Inside a fragment, a masked spread's condition, and the condition of an inline fragment around it, reads a literal or one of the fragment's own variables (`FLM1058`): a reference carries only those, so the fragment's own read evaluates the condition with the values the parent bound. This is stricter than the fragment-arguments RFC, which lets such a condition read an operation variable. An unmasked spread is exempt. An inline fragment's `@include`/`@skip` is recorded on the spreads inside it, so their references are `undefined` when it excludes them. |
| Generated types | The field is generated as optional (`?`) in `$result`/`$data` because it may be absent. A spread's ` $fragments` entry is `FragmentRef \| undefined` for a variable condition, `undefined` for a literal false and `FragmentRef` for a literal true (an alias likewise), and the `$key` entry of a fragment used under a condition anywhere in the project (per client) is `FragmentRef \| undefined`, so such a parent still hands its object to the child; every other `$key` entry stays `FragmentRef`. |
| Misuse | Standard graphql-js validation (unknown argument, wrong type, undefined variable) → FLM1007. |

### 7.7 `@mask_enable` / `@mask_disable`

| | |
|---|---|
| Syntax | `...SpriteInfo @mask_disable` |
| Locations | `FRAGMENT_SPREAD` |
| Semantics | Per-spread override of `defaultFragmentMasking`. `@mask_disable` inlines the fragment's fields into the parent's result (and into its type); `@mask_enable` forces masking on when the project default is off. Houdini has the same pair `[houdini-architecture.md C, directive table]`; the fragments research recommends opting out at the **spread** rather than the definition so a review sees every unmasked use site `[fragments-first-class.md E.4c]`. |
| Artifact | The spread contributes its fields to the parent's selection with `visible: true` and no ` $fragments` entry for that fragment (masking disabled means the fields are the parent's own). The directive itself is not emitted. |
| Runtime | Nothing at runtime: the fields are in the parent's selection, so a masked read returns them. |
| Generated types | With `@mask_disable` the fragment's fields appear in the parent's `$result`; the ` $fragments` marker for that fragment is absent from the type, so the child composable cannot be used with the parent's data (which is the point). |
| Misuse | Both directives on one spread is FLM1014. |

### 7.8 `@cache`

| | |
|---|---|
| Syntax | `query Info($id: Int! = 1) @cache(policy: CacheOnly) { … }` |
| Locations | `QUERY`, `MUTATION`, `SUBSCRIPTION` (policy only affects queries; on the others a `logLevel: 'warn'` diagnostic is emitted and the directive is recorded) |
| Semantics | Overrides the artifact's `policy` (§5.5). (`@cache(partial:)` was removed in favor of `@partial`, emitting `FLM1077`.) |
| Artifact | `policy: "<CachePolicy>"` (queries only). |
| Runtime | The cache plugin reads `artifact.policy` as the default for every send of that document; `send({ policy })` still wins. This is the same single precedence order as §5.5 (`send({policy})` > `artifact.policy` > `config.cachePolicy`); `@cache` and `defaultCachePolicy` occupy the same compiler-baked slot by design. |
| Generated types | None. |
| Misuse | An unknown policy value is FLM1007; `@cache` on a fragment is FLM1008. |

### 7.9 `@dedupe`

| | |
|---|---|
| Syntax | `mutation ToggleFavorite($id: Int!) @dedupe(cancelFirst: true) { … }` |
| Locations | `QUERY`, `MUTATION` |
| Semantics | Controls the in-flight dedupe behaviour of §5.6. Default (`cancelFirst: false`, `match: 'variables'`) shares one request between callers with the same dedupe key (`(hash, variables)`, plus lowercased `headers` when provided; requests carrying a per-operation `context` bag use an isolated opaque key and neither share nor cancel across callers). `cancelFirst: true` aborts an older in-flight request with the same dedupe key and lets the newest win. `match: 'all'` dedupes on the document alone, ignoring variables. Houdini's `@dedupe(cancelFirst:, match:)` is the same mechanism, keyed by a `controllerKey` `[houdini-architecture.md directive table]`. |
| Artifact | `pluginData.dedupe: { cancelFirst: boolean, match: 'variables'|'all' }` (reserved namespace; the runtime reads it from `pluginData` so the artifact's top-level shape stays closed). |
| Runtime | The corresponding behaviour in the dedupe table. |
| Generated types | None. |

### 7.10 `@prepend` / `@append`

| | |
|---|---|
| Syntax | `species { id ...FavoriteSpecies_insert @prepend }` |
| Locations | `FRAGMENT_SPREAD` inside a mutation payload |
| Semantics | Set the position of the generated `@list` insert operation. Default comes from `defaultListPosition` (`last`). Houdini's `@prepend`/`@append` do exactly this `[houdini-architecture.md directive table]`. |
| Artifact | `operations: [{ action, list, position: 'first'|'last' }]` on the payload field. |
| Runtime | `ListManager.insert(recordId, position, { layer })`. |
| Generated types | None. |
| Misuse | On a spread that is not a generated list pseudo-fragment, it is FLM1008. |

### 7.11 Reserved directives

These are recognized by the parser and **rejected with FLM1008** at compile time, each with the reason and the
tracking pointer. Rejecting loudly is deliberate: silently dropping a directive that changes data selection
would under-fetch, which is the failure mode this library exists to prevent (D8's "silent data loss is
unacceptable" argument, applied to the compiler).

| Directive | Why it is not in v1 |
|---|---|
| `@required` | Changes nullability and bubbles it up the selection; needs its own type-generation pass `[houdini-architecture.md directive table]` |
| `@plural` | A list-shaped fragment needs a per-array-slot subscription and a `readonly T[]` reference type `[houdini-architecture.md C]` |
| `@refetch` | Shorthand alias; use `@refetchable(queryName:)` on fragment definitions |
| `@optimisticKey`, `@listID`, `@parentID`, `@includeListID` | Optimistic id remapping and pinned list targets; the `keyMap` hook exists in the cache but is inert |
| `@when`, `@when_not`, `@allLists`, `@listTarget` | Conditional/targeted list operations |
| `@endpoint`, `@session`, `@componentField` | Progressive-enhancement forms, app session writes, component-valued fields |
| `@__runtimeScalar` | Runtime scalar variable mapping; `input.runtimeScalars` is emitted empty |

### 7.12 Summary

| Directive | Locations | Artifact field | Runtime effect | Types |
|---|---|---|---|---|
| `@loading` | doc, field, fragment def, spread | `enableLoadingState`, `FieldSpec.loading`, `FragmentSpec.loading` | loading frame (`PendingValue`, cascading, count) | `normal \| loading` union, `LoadingType` |
| `@loading(count:)` | field (list) | `loading.list = { depth, count }` | `count` placeholders per list level | `LoadingType[]` |
| `@loading(cascade:)` | field | `loading.kind = 'continue'` | descend instead of replacing | nested loading shape |
| `@paginate` | field | `pagination`, `refetch`, `updates`, `keyRaw` suffix | cursor handlers, page cache | injected `pageInfo` on the handle |
| `@list` | field | `list`, `filters`, `operations` | `ListManager` mutations | none |
| `@key` | schema object/interface | (injected key fields) | `computeID` | none |
| `@include` / `@skip` | field, spread, inline fragment | `directives` | read-time skip | field optional |
| `@mask_enable` / `@mask_disable` | spread | inlined selection or ` $fragments` entry | read-time field visibility | fragment fields in `$result` or not |
| `@cache` | operation | `policy` | policy selection | none |
| `@partial` | query, fragment definition | `partial` | renders incomplete cached snapshots instead of holding back `null` | `PartialResult<..., Name$complete>` narrowed by `isComplete(data)` |
| `@dedupe` | query, mutation | `pluginData.dedupe` | share or cancel in-flight | none |
| `@prepend` / `@append` | spread | `operations[].position` | list insert position | none |
| `@as` | spread | `fragmentAliases.<alias>`, aliased clone fields | a reference property per alias | `<alias>: <Name>$key`-shaped |
| `@refetchable` | fragment definition | `refetchArtifact`, `refetchTarget`, generated companion query | `useRefetchableFragment` reactive `refetch(variables)` | `<Fragment>$input` + typed companion query |

### 7.15 Fragment arguments, and `@as`

The syntax and the validation rules are the GraphQL fragment-arguments RFC's: graphql-spec PR #1224,
a draft at RFC stage 2 that continues #1081, which graphql-js 17 implements behind
`experimentalFragmentArguments`. The alias and conditional-reference semantics are fate's (issue
#15). Flamme is stricter than the RFC in the rows marked so below, and `@as` goes beyond it.

| | |
|---|---|
| Syntax | `fragment LocalizedName($locale: String! = "en") on Species { name(locale: $locale) }`; `...LocalizedName(locale: "ja")`; `...LocalizedName(locale: "ja") @as(name: "japanese")`. The Rust parser, the printer and graphql-js 17 (`experimentalFragmentArguments`, in `@flamme-graphql/core` and `@flamme-graphql/router`) all read it. `@arguments` and `@with`, an earlier design, are `FLM1061` |
| Locations | `@as`: `FRAGMENT_SPREAD` |
| Declaration | Variable definitions on the fragment, as on an operation: a name, an input type of the schema and an optional constant default. A fragment variable is scoped to the fragment that declares it, non-transitively, and shadows an operation variable of the same name; any other variable a fragment reads is its operation's. Names are unique (`FLM1051`), types are input types (`FLM1051`), defaults fit (`FLM1052`), and every variable is used in the fragment's own selection without following named spreads (`FLM1060`). |
| Binding | Each spread resolves every declared variable: its argument seen through the enclosing scope (a literal, an operation variable, or, inside another fragment, that fragment's own parameter, resolved by the outer spread in turn), else the default, else **unbound** (a nullable argument with no default: the argument is left out of the wire field, so the server applies its own default, and out of the spread's `arguments`, so the reference and every page request omit it too; the spread lists it in `unbound` instead, which keeps it distinct from an explicit `...F(name: null)`. Both sides key it as `null`: the parent's inlined field is written `name(locale: null)`, the fragment's read evaluates a missing variable as `null`, and the writer writes a registered fragment's selection with the spread's arguments over the parent's variables and its unbound names unset, so a parent variable that shares a name never leaks in). An argument that passes a variable which may be unset where it is read (a nullable operation variable without a default, or an unbound parameter of the enclosing fragment) gives way to the declared default when unset, the RFC's `CoerceArgumentValues`: an unbound enclosing parameter resolves to the default outright; an operation variable is replaced in the clone by a synthesized operation variable `<source>__or_<Fragment>_<parameter>` declared with the parameter's type and default, which `input.derived` maps to its source so `marshalInputs` copies the source in whenever the caller provides it (an explicit `null` included), and the source's own definition is dropped from the wire when nothing else reads it (the artifact lists it in `stripVariables`, so it is not sent either); the spread's `defaults` give the reference the same fallback. The fragment's default does not let a nullable variable into a non-null parameter (`FLM1054`), as in graphql-js 17. An unbound parameter inside an input-object literal leaves that object field out of the wire, so the input field's own default applies; inside a list it is `null`. |
| Wire | The fragment variables are compiled away, so any server works: every spread of a fragment that declares variables is printed as a clone `<Name>_<hash>` (§4.6): the fragment's selection with each parameter replaced by its bound value. Nested spreads resolve the same way, so a document's `raw` holds one clone per distinct binding. Validation (`graphql.validate` and the FLM1xxx walk) runs over this resolved document, so a binding that does not fit a field argument is reported where the fragment uses it (`FLM1007`) as well as at the spread (`FLM1054`), and a wire conflict between bindings is an ordinary overlap error. An operation variable used only inside fragments that shadow it is unused, as the RFC says. A conflict between a parent's field and a field of a spread with arguments gets a hint naming `@as(name: …)`: renaming is never implicit. A native mode that prints fragment variables as written for a server that supports the RFC is possible later and is not built. |
| Artifact | The spread's `fragments.<Name>.arguments` holds the resolved values in the document's own scope; the parent's inlined (hidden) fields carry the `keyRaw` the fragment's own read evaluates to under that binding, written the way the runtime key maker writes a variable's value (`name(locale: "ja")` from `name(locale: $locale)`, `name(format: "Slug")` for an enum). The fragment's own artifact keeps `name(locale: $locale)`. |
| Aliased spread | `@as(name: "x")` puts the spread in `fragmentAliases.x` instead of `fragments`, with its binding and the entries its own spreads contribute; the read gives the parent a property `x` shaped like the fragment's `$key`. Its clone hashes `"@as": true` with the arguments, and every field of the record whose own arguments read a parameter (whatever its value: its `keyRaw` differs per binding, an inline slot included), or a link whose subtree does, is aliased `<responseKey>_<hash>` on the wire, so two bindings never merge into one response field and each is written under its own `keyRaw`. An inline field whose own arguments do not depend keeps its response key, because two response keys would write one inline slot; two bindings that differ only inside such a value conflict on the wire (`FLM1007`). An unmasked spread of a fragment holding an alias hands the alias to the parent as its own property. An alias colliding with a field of the merged selection (unmasked spreads included) is `FLM1057`. Two **unaliased** bindings of one fragment in one selection (directly, or through other fragments' spreads at the same position) are `FLM1056`: a record has one ` $fragments` slot per fragment, and the RFC requires identical arguments there. `@as` is Flamme's own and goes beyond the RFC. |
| Runtime | The reference is `{ parent, variables }` with `variables` = the binding, so `useFragment(F, ref)` reads with it and never rebuilds it; the subscription key appends the binding (§6.6). The writer writes a registered fragment's own selection under the spread's binding. |
| Types | `$key` and `$data` are unchanged by a binding; a `$key` entry accepts `undefined` only for a fragment used under a condition somewhere in the project (§7.6, §9.2). An alias is `readonly x: { readonly " $fragments": { readonly F: FragmentRef; … } }`, assignable to `F$key`, with `\| undefined` under a variable condition (§7.6). |
| Pagination | A paginated fragment's companion declares the fragment's parameters as variables with their types and defaults, so a page request carries the reference's binding. A parameter named like the companion's own key or page variables is `FLM1059`, and a page size (`first`/`last`) that reads a parameter is `FLM1034`: a page size cannot be bound per spread. |
| Keys | An enum literal in a `keyRaw` is written as a JSON string (`name(format: "Slug")`), a `SinglePage` page key's other arguments included, which is what the runtime key maker writes for a variable or a binding holding the same value, so the three spellings address one cache field. The wire keeps the GraphQL spelling. Snapshots carry format `v: 2` since this spelling; a version-1 cache snapshot is refused (§6.10), and a version-1 `@flamme-graphql/local` envelope keeps its queue with each queued artifact's `keyRaw` re-spelled this way and discards its cache half. |
| Stricter than the RFC | A spread condition inside a fragment reads only the fragment's own variables (`FLM1058`, §7.6); a list or object argument holding a variable is `FLM1054`; a page size cannot read a fragment variable (`FLM1034`). |
| Misuse | `FLM1051` a variable that is not an input type or is declared twice, `FLM1052` default that does not fit, `FLM1053` undeclared or repeated argument, `FLM1054` argument that does not fit (or a list/object literal containing a variable, whose cache key the two sides would spell differently), `FLM1055` required variable not passed, `FLM1056` two bindings in one unaliased slot, `FLM1057` `@as` misuse, `FLM1058` a spread condition inside a fragment on a variable the fragment does not declare, `FLM1059` a paginated fragment's variable named like a companion variable, `FLM1060` an unused fragment variable, `FLM1061` `@arguments`/`@with`. |

---

## 8. Vue API

Import discipline for users, stated once because it is the most common source of confusion:

| What | From |
|---|---|
| Documents and `graphql()` | `$flamme` (generated) |
| Generated types (`Info$result`, `SpriteInfo$key`, …) | `$flamme` |
| Composables, `createFlamme`, `isPending` | `@flamme-graphql/vue` |
| Artifact/runtime types (`Artifact`, `QueryResult`, `CachePolicy`) | `@flamme-graphql/runtime` |
| Router adapter | `@flamme-graphql/router` |

### 8.1 The app plugin

```ts
import type { App, EffectScope, InjectionKey, ShallowRef } from 'vue'
import type { CachePolicy, Client, ClientPlugin, SerializedCache, SubscribeFn, TransportFn } from '@flamme-graphql/runtime'

/** Injection key for the per-app (per-request on the server) client. */
export const FLAMME_KEY: InjectionKey<Client> = Symbol.for('flamme') as InjectionKey<Client>

export interface FlammeOptions {
  readonly fetch: TransportFn
  readonly subscribe?: SubscribeFn
  readonly cache?: Cache
  readonly plugins?: readonly ClientPlugin[]
  readonly cachePolicy?: CachePolicy
  /** Type name → key fields; pass the generated `cacheKeys` (§4.7). */
  readonly keys?: Readonly<Record<string, readonly string[]>>
  readonly defaultKeys?: readonly string[]
  readonly scalars?: Readonly<Record<string, { readonly unmarshal?: (value: unknown) => unknown }>>
  /** Hydrated synchronously, before the app mounts. */
  readonly hydrate?: SerializedCache
}

export interface FlammeClientOptions {
  readonly client?: Client
  readonly fetch?: TransportFn
  readonly subscribe?: SubscribeFn
  readonly cache?: Cache
  readonly plugins?: readonly ClientPlugin[]
  readonly cachePolicy?: CachePolicy
  readonly keys?: Readonly<Record<string, readonly string[]>>
  readonly defaultKeys?: readonly string[]
  readonly scalars?: Readonly<Record<string, { readonly unmarshal?: (value: unknown) => unknown }>>
  readonly hydrate?: SerializedCache
  readonly local?: false | FlammeLocalInput
}

export interface FlammeOptions {
  /* … the single-client members above … */
  /**
   * The clients of a multi-client app (§4.10), keyed by the generated client names. Each owns one
   * cache, one durable snapshot, one offline queue, one subscription transport and one SSR payload
   * entry; `plugins` stays a shared default.
   */
  readonly clients?: Readonly<Record<string, FlammeClientOptions>>
  readonly defaultClient?: string
}

export interface FlammeApp {
  /** The default client: the one a name-less lookup returns. */
  readonly client: Client
  /** Every client, by name. Empty for a single-schema app. */
  readonly clients: FlammeClients
  readonly resolver: ClientResolver
  /** Every client's local-first store, by name. */
  readonly locals: Readonly<Record<string, LocalFirst>>
  /** Resolves when **every** client is usable, and every durable snapshot is restored. */
  readonly ready: Promise<void>
  /** `app.use(flamme.plugin)`. */
  readonly plugin: { install(app: App): void }
  /** The detached scope the client was created in. */
  readonly scope: EffectScope
  /** Aborts in-flight work, disposes the stack LIFO, stops the scope. Idempotent. */
  dispose(): void
}

/**
 * The client a document belongs to: `explicitClient` when passed directly (for calls outside
 * `setup()`, preserving D6 SSR isolation with no global mutable client), else the injected client
 * matching `Artifact.client` (or the app's default client).
 */
export function useClientFor(artifact?: { readonly client?: string }, explicitClient?: Client): Client

export function createFlamme(options: FlammeOptions): FlammeApp

export interface FlammePluginOptions {
  readonly client: Client
}
/** Installs an existing client: `app.use(FlammePlugin, { client })`. */
export const FlammePlugin: { install(app: App, options: FlammePluginOptions): void }

declare module 'vue' {
  interface ComponentCustomProperties {
    readonly $flamme: Client
  }
}
```

The PoC's client module is the whole transport + key configuration, and it takes the key map from the
generated tree so the compiler config is never duplicated at runtime:

```ts
// apps/pokedex/src/client.ts
import { createFlamme } from '@flamme-graphql/vue'
import {
  HttpError,
  type SerializedCache,
  type TransportRequest,
  type TransportResponse,
} from '@flamme-graphql/runtime'
import { cacheKeys, defaultKeys } from '$flamme'

const ENDPOINT = '/graphql'

async function transport({ query, variables, operationName }: TransportRequest, signal: AbortSignal) {
  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables, operationName }),
    signal,
  })
  if (!response.ok) throw new HttpError(response.status, await response.text())
  return (await response.json()) as TransportResponse
}

export function createAppClient(hydrate?: SerializedCache) {
  return createFlamme({
    fetch: transport,
    keys: cacheKeys,          // { SpeciesMove: ['name'], … } — generated from @key + config.types
    defaultKeys,
    hydrate,
  })
}
```

`createFlamme` is the canonical construction path and does four things, in order (D6,
`[vue-reactivity-ssr.md D.2]`):

```ts
export function createFlamme(options: FlammeOptions): FlammeApp {
  const scope = effectScope(true)                       // (1) detached, like createPinia()
  const client = scope.run(() => createClient(options))! // (2) cache + network live in the scope
  if (options.hydrate) client.hydrate(options.hydrate)  // (3) synchronous, before mount
  const raw = markRaw(client)                           // (4) Vue lives here, not in `runtime` (F11)
  const flamme: FlammeApp = {
    client: raw,
    scope,
    dispose: () => {
      raw.dispose()                                      // aborts requests, LIFO-disposes the stack
      scope.stop()                                       // stops every computed/watch the runtime made
    },
    plugin: {
      install(app: App) {
        app.provide(FLAMME_KEY, raw)
        app.config.globalProperties.$flamme = raw
        // (5) app-scoped teardown: dispose the *FlammeApp*, not Vue's `App` (which has no dispose()).
        app.onUnmount(() => flamme.dispose())
      },
    },
  }
  return flamme
}
```

Why each piece is not optional:

* **Detached `effectScope`.** A non-detached scope links itself into the active parent, so a per-request
  store created during SSR would append to a module-level scope and every request would retain the previous
  request's effects `[vue-reactivity-ssr.md D.1.5, D.4 pitfall 7]`.
* **`scope.run(() => createClient(...))`.** Any `computed`/`watch` the runtime creates is owned by the scope
  and dies with `dispose()`; Pinia uses the identical shape `[vue-reactivity-ssr.md D.2]`.
* **`app.provide` on a symbol.** The client is reachable only through injection, never through a module
  binding, so the SSR cross-request-pollution failure mode cannot occur
  `[vue-reactivity-ssr.md D.1.1, D.1.3]`.
* **`app.onUnmount(() => flamme.dispose())`.** Vue runs plugin cleanups on `app.unmount()`; this is the
  app-scoped analogue of Pinia's `disposePinia` `[vue-reactivity-ssr.md A.2]`. It must call the
  **`FlammeApp`'s** `dispose` (client disposal plus `scope.stop()`): Vue's `App` instance has no
  `dispose()`, so `app.onUnmount(() => app.dispose())` is a `TS2339` error and, worse, would leak the
  client, its cache subscription registry and its detached scope for the process lifetime. On the server
  that is exactly the cross-request retention REQ-3.4 forbids, which is why the SSR path (§8.11) calls
  `flamme.dispose()` explicitly after `renderToString` as well.
* **`markRaw`.** It is applied here, in `@flamme-graphql/vue`, never inside `createClient`: `runtime` has no Vue
  dependency at all (§2.2 rule 3, §5 intro), so the plugin installs `markRaw(client)` into the app and keeps
  the raw object in `FlammeApp.client` for non-reactive use. `reactive({ flamme })` is then a no-op instead
  of silently deep-proxying the cache `[vue-reactivity-ssr.md D.2]`.

**Per-request scope on the server.** `createFlamme()` is called once per request inside the app factory and
never at module scope. In a plain Vite SSR entry:

```ts
// server.ts
export async function render(url: string): Promise<{ html: string; payload: SerializedCache }> {
  const flamme = createFlamme({ fetch: transport, hydrate: undefined })
  const app = createSSRApp(App)
  app.use(flamme.plugin)
  const ctx: SSRContext = {}
  const html = await renderToString(app, ctx)
  const payload = toRaw(flamme.client).serialize()   // after render, before dispose
  flamme.dispose()
  return { html, payload }
}
```

```ts
// client.ts
const flammeData = JSON.parse(document.getElementById('__FLAMME__')!.textContent!)
const flamme = createFlamme({ fetch: transport, hydrate: flammeData })
createApp(App).use(flamme.plugin).mount('#app')
```

`toRaw` before serializing is a guard, not a fix-up: the cache is never reactive, so it is a no-op today and
a bug-catcher tomorrow `[vue-reactivity-ssr.md D.3 rule 2]`. `dispose()` is explicit because SSR never stops
component scopes, so `onScopeDispose` is not a teardown mechanism on the server
`[vue-reactivity-ssr.md A.2, D.4 pitfall 5]`.

### 8.2 The reactivity contract

| Event | Re-render? | Mechanism |
|---|---|---|
| A write changes a field the component's fragment/query selection reads | yes | cache key becomes dirty → snapshot rebuilt → new identity → `shallowRef.value` written → its dep triggers |
| A write changes a different record, or a field the selection does not read | no | dirty set is field-scoped (§6.12 rules 1–2); the key's listener is never called |
| A write produces a snapshot `Object.is`-equal to the previous one | no | registry skips the callback (rule 9); even if it fired, `computed`'s identity gate would block propagation `[vue-reactivity-ssr.md A.0]` |
| A sibling component's mutation appends a page to a list | only list consumers | new array identity for the connection, element identities reused `[vue-reactivity-ssr.md E.3]` |
| `fetching`/`errors`/`stale` change on a query | yes, that component only | the query store's `shallowRef` result is replaced |
| A component reads the raw cache object directly and mutates it | n/a | snapshots are frozen; the write throws in dev |
| A cache write followed by reading a `shallowRef` in the same tick | no (stale read) | notifications are coalesced into one microtask; call `client.flushNow()` first `[vue-reactivity-ssr.md F risk 3]` |
| A `watch` on a query `data` ref | fires when the whole result object is replaced | the ref is `shallowRef`, so `watch(data, cb)` fires on replacement, not on deep change |
| Any change to an unrelated fragment on the same record | no | fragment granularity: `SpriteInfo` and `SpeciesPreview` on `Species:1` are separate keys (§6.12 worked case) |

Granularity is therefore: **per fragment subscription**, with field-level precision available for free in
components that add `computed` selectors over a snapshot. There are no per-field `customRef`s, because
`customRef` cannot observe the loss of its last subscriber and every variant of it needs an external
refcount `[vue-reactivity-ssr.md A.4, F risk 9]`.

### 8.3 `useQuery`

```ts
export interface QueryHandle<TData> {
  readonly data: ShallowRef<TData | null>
  readonly errors: ShallowRef<readonly GraphQLResponseError[] | null>
  readonly fetching: ComputedRef<boolean>
  readonly partial: ComputedRef<boolean>
  readonly stale: ComputedRef<boolean>
  readonly source: ComputedRef<DataSource | null>
  readonly variables: ShallowRef<Variables | null>
  /** Pagination surface (present when the artifact has a `refetch` spec). */
  readonly pageInfo: ComputedRef<PageInfo | null>
  readonly hasNextPage: ComputedRef<boolean>
  readonly hasPreviousPage: ComputedRef<boolean>
  readonly loadingNextPage: ComputedRef<boolean>
  readonly loadingPreviousPage: ComputedRef<boolean>
  loadNextPage(): Promise<void>
  loadPreviousPage(): Promise<void>
  /** Re-send with `NetworkOnly` and replace the data. */
  refetch(): Promise<void>
  /** Imperative access to the underlying store (advanced). */
  readonly store: DocumentStore<TData>
}

export interface UseQueryOptions {
  /** Explicit client instance for calls outside a Vue `setup()` injection context (D6). */
  readonly client?: Client
  readonly policy?: CachePolicy
  /** `false` pauses the query without unsubscribing (the data stays). */
  readonly enabled?: MaybeRefOrGetter<boolean>
  /** Default `true`; `false` defers the first request to `refetch()`. */
  readonly fetchOnMount?: boolean
  /** Keep the previous data visible while a variable change is in flight. Default `true`. */
  readonly keepPreviousData?: boolean
}

export function useQuery<A extends Artifact<'query', unknown, unknown>>(
  artifact: A,
  variables?: MaybeRefOrGetter<ArtifactInput<A>>,
  options?: UseQueryOptions,
): QueryHandle<ArtifactData<A>>
```

* `variables` accepts a ref or getter; a change re-runs the request through a `watch` on the resolved value
  with `flush: 'pre'`. `keepPreviousData` is why the PoC shows shimmers over the old species rather than
  blanking the panel.
* The underlying store is shared per `(artifact.hash, variables)`: two components calling `useQuery(Info, () => ({ id: 1 }))`
  get one store, one cache subscription and one network request. This is the Vue equivalent of React's
  observer registry, which exists there for a different reason (mount/suspend/replay) but is needed here for
  dedupe and teardown `[houdini-architecture.md H item 2]`.
* Pagination is part of this handle and nothing else: `pageInfo`, `hasNextPage`, `hasPreviousPage`,
  `loadingNextPage`, `loadingPreviousPage`, `loadNextPage()` and `loadPreviousPage()` are the complete
  pagination surface. The page controls belong to the query that owns the connection; a second entry point
  would duplicate the store, the variable watching and the pending flags. `loadNextPage` runs a page request
  through a second store with `cacheParams: { disableSubscriptions: true, applyUpdates }` and local pending
  flags, so a page fetch does not flip `fetching`
  `[houdini-architecture.md E.2]`.
* `pageInfo` is `computed` over `extractPageInfo(data, refetch.path)` so it survives an appended page without
  a separate state slot `[houdini-architecture.md E.3]`.

PoC page usage. Note the two-step read in the `species` computed: `isLoaded` narrows the field union
(loaded object / loading frame / `null`) down to `LoadedSpecies | null`, which is the only form the child's
`$key` prop and the `pokedexNumber` read accept. No `as`, no `!` — `LoadedBranchOf` is what makes the
narrowing decidable (§8.7, §8.9).

```vue
<script setup lang="ts">
import { computed } from 'vue'
import { isLoaded, isPending, useQuery } from '@flamme-graphql/vue'
import { Info } from '$flamme'
import Sprite from '../components/Sprite.vue'

const props = defineProps<{ id: number }>()

const {
  data, fetching, pageInfo, hasPreviousPage, hasNextPage, loadingNextPage, loadingPreviousPage,
  loadNextPage, loadPreviousPage,
} = useQuery(Info, () => ({ id: props.id }))

/** Loaded, or `null` while the frame is in place: the child's prop type accepts nothing else. */
const species = computed(() => {
  const s = data.value?.species ?? null
  return s && isLoaded(s) ? s : null
})
/** Shimmer while the whole subtree is a loading frame, or while a leaf is a placeholder. */
const loading = computed(() => !species.value || isPending(species.value))
const pokedexNumber = computed(() => {
  const s = species.value
  return s ? String(s.pokedexNumber) : '-'
})
</script>

<template>
  <Panel side="left">
    <Shimmer v-if="loading" width="90%" height="90%" />
    <Sprite v-else :species="species" />
    <button id="favorite" :disabled="fetching">★</button>
  </Panel>
  <Panel side="right">
    <UpButton :disabled="!hasPreviousPage || loadingPreviousPage" @click="loadPreviousPage()" />
    <DownButton :disabled="!hasNextPage || loadingNextPage" @click="loadNextPage()" />
    <span>{{ pokedexNumber }}</span>
  </Panel>
</template>
```

`useQuery`'s `data` is the raw `$result` union including the loading branch, and `loading`/`species` are
ordinary `computed`s (not `isPending` calls inside the template), because a `v-if` in a template narrows
only what it directly tests. The `species` computed is where the narrowing happens, once, and every
consumer downstream (the child prop, the dex number, the favourite button) sees the loaded branch.

### 8.4 `useFragment` and `useFragments`

```ts
export interface FragmentHandle<TData> {
  readonly data: ComputedRef<TData | null>
  /** The parent's frame for this fragment is a placeholder, or recovery/refetch is running. */
  readonly pending: ComputedRef<boolean>
  readonly partial: ComputedRef<boolean>
  readonly errors: ComputedRef<readonly GraphQLResponseError[] | null>
  readonly deferred: ComputedRef<DeferredState>
  readonly hasNext: ComputedRef<boolean>
  /** Re-fetches the current fragment record via its refetch companion (`NetworkOnly`). */
  refetch(): Promise<void>
}

export function useFragment<A extends Artifact<'fragment', unknown, unknown, unknown>>(
  reference: MaybeRefOrGetter<ArtifactKey<A> | null | undefined>,
  artifact: A,
  options?: UseFragmentOptions,
): ThenableFragmentHandle<ArtifactData<A>>

export interface FragmentsHandle<TData> {
  readonly data: ComputedRef<readonly (TData | null)[]>
  readonly pending: ComputedRef<boolean>
  readonly partial: ComputedRef<boolean>
  readonly errors: ComputedRef<readonly GraphQLResponseError[] | null>
  /** Batches a `NetworkOnly` refetch of all deduplicated active `(parent, variables)` targets. */
  refetch(): Promise<void>
}

export function useFragments<A extends Artifact<'fragment', unknown, unknown, unknown>>(
  references: MaybeRefOrGetter<readonly (ArtifactKey<A> | null | undefined)[] | null | undefined>,
  artifact: A,
  options?: UseFragmentOptions,
): FragmentsHandle<ArtifactData<A>>
```

`useFragments` is the reactive list-of-references counterpart to `useFragment`: it preserves strict 1:1 positional alignment, returns a stable frozen `[]` for `null`/`undefined`/empty lists, maps `null`/`undefined`/`@include`-`@skip`-excluded/malformed entries to `null` (emitting `FLM4002` once per fragment name for malformed non-null objects and never on `@loading` frames), deduplicates subscriptions by `(parent, artifact.hash, stableVariables, deferredOccurrence, clientDefer)` while preserving original reference objects, reconciles add-before-remove for zero churn on reorder, reuses unchanged slot and outer-array identities across cache flushes, batches `fetchMissing` across partial targets in one tick, and batches `NetworkOnly` `refetch()` across deduplicated `(parent, variables)` targets with abort-on-supersede and dispose cancellation.

Semantics (D3, `[houdini-architecture.md C]`):

* `reference` is the parent's masked object (or a `null` when the parent's frame is absent). The composable
  reads `` reference[` $fragments`][<Name>] `` to get `{ parent, variables }`; if the entry is missing it
  returns `{ data: computed(() => null), pending: computed(() => false) }` and warns once in dev
  (`MissingFragmentSpreadError`, FLM4002). The warning exists because a parent that forgot the spread is a
  compile error in the types but not in JavaScript.
* The first value is a **synchronous** `cache.read({ selection, parent, variables, mask: true })` during
  setup, so SSR and hydration need no second pass `[vue-reactivity-ssr.md E.4]`.
* It then subscribes at fragment granularity by keying the cache subscription on the parent record and the
  *fragment's* hash, not the query's. This is the whole point: `Species:1::<SpriteInfo hash>` and
  `Species:1::<SpeciesPreview hash>` are independent. A reference with bound arguments (§7.15) keys on
  them too, so two bindings of one fragment on one record are independent the same way.
* A spread its `@include`/`@skip` excluded hands over an entry that is present and `undefined` (§7.6):
  `data` is `null`, nothing is read or subscribed, and no `FLM4002` warning is raised. An aliased
  spread's value (`data.japanese`) is a reference like the parent object itself and is passed the
  same way.
* `reference` is watched; when it changes (a different species, or the parent's variables changed) the store
  is re-read and the subscription is re-registered. This is strictly easier than React's rules-of-hooks
  workaround, and it is what the Svelte version needed `$derived` for
  `[houdini-architecture.md H item 3; pokedex-example-spec.md H.3]`.
* `pending` is `true` when the reference is a loading frame (the parent's frame is a placeholder, which
  includes an alias read on a frame) or when the read produces a `loading` frame. The type system already prevents passing a `LoadingType` marker as
  a `$key`; `pending` covers the frame case where the read has not happened yet.

```vue
<!-- src/components/Sprite.vue -->
<script setup lang="ts">
import { useFragment } from '@flamme-graphql/vue'
import { SpriteInfo } from '$flamme'
import type { SpriteInfo$key } from '$flamme'

// The prop is the generated concrete key alias: no conditional types in defineProps, or
// @vue/compiler-sfc fails with "Unresolvable type" (vue-graphql-prior-art.md D2).
const props = defineProps<{ species: SpriteInfo$key | null }>()

const { data, pending } = useFragment(() => props.species, SpriteInfo)
</script>

<template>
  <Shimmer v-if="!data || pending" width="90%" height="90%" />
  <img v-else class="h-full" :src="data.sprites.front" :alt="`${data.name} sprite`" />
</template>
```

**Why the handoff typechecks, and what makes it necessary.** A parent's `$result` is a union: the loaded
branch of a field and its loading frame. The child's prop is the fragment's `$key` alias, which is a plain
object shape carrying ` $fragments: { <Name>: FragmentRef }` (plus ` $loadingFrame?: undefined`). Both facts
are deliberate:

* the **loaded** branch satisfies `$key` because a masked read always emits the marker with one
  `FragmentReference` per spread (§6.4);
* the **loading frame** for that field satisfies `$key` too, because a frame carries the same
  ` $fragments` refs — the runtime already produces them (Houdini does the same), and the child needs the
  `parent` even while its parent is a frame so it can report `pending` instead of failing;
* a **raw unmasked object** does *not* satisfy `$key`: it has no ` $fragments` key at all. That is the
  guarantee D3/REQ-2.3 buys, and it is preserved.

Because both branches are assignable, `:species="data.species"` is **not** a type error even while the
field is a frame: the child renders its own shimmer from `pending`. The PoC narrows first anyway, because
the parent also has to read the field's own leaves (the dex number, the favourite button) and because a
`null` frame has no `parent` to subscribe to. That is the `species` computed in §8.3:

```vue
<script setup lang="ts">
const { data } = useQuery(Info, () => ({ id: props.id }))
// Loaded or `null`; the frame never reaches the child's prop.
const species = computed(() => {
  const s = data.value?.species ?? null
  return s && isLoaded(s) ? s : null
})
</script>

<template>
  <Sprite v-if="species" :species="species" />
  <Shimmer v-else width="90%" height="90%" />
</template>
```

The `isLoaded` call is what removes the frame from `species`' type; without it the template's `v-if` cannot
narrow (a `v-if` narrows only what it directly tests, and `loading` is a boolean `computed`). The pair
`isPending` (leaf) + `isLoaded` (branch) is the complete narrowing toolkit; `research/spec-revision-report.md`
records the `vue-tsc` run that proves this pair compiles where the pre-review snippet produced TS2322.

### 8.5 `useMutation`

```ts
export type DeepPartial<T> = T extends readonly (infer U)[]
  ? readonly DeepPartial<U>[]
  : T extends object
    ? { readonly [K in keyof T]?: DeepPartial<T[K]> }
    : T

export type MutateOptions<TData, TInput> = {
  /** Written as an optimistic layer before the request; rolled back on error. */
  readonly optimistic?: DeepPartial<TData>
  /** Reject instead of resolving with `null` data when the response carries errors. Default `true`. */
  readonly throwOnError?: boolean
} & (Record<string, never> extends TInput
  ? { readonly variables?: TInput }
  : { readonly variables: TInput })

export type MutateArgs<TData, TInput> = Record<string, never> extends TInput
  ? [options?: MutateOptions<TData, TInput>]
  : [options: MutateOptions<TData, TInput>]

export interface UseMutationOptions {
  /** Explicit client instance for calls outside `setup()` (D6). Bypasses any app-injected local-first queue, even when `local: true`. */
  readonly client?: Client
  /** Route through the installed local-first queue when available (default `true`). Set `false` to execute directly via `client.mutate`. */
  readonly local?: boolean
}

export type MutationOutcome<TData> =
  | { readonly status: 'confirmed'; readonly data: TData | null }
  | { readonly status: 'queued'; readonly id: string }
  | { readonly status: 'parked'; readonly id: string; readonly error: LocalError }
  | { readonly status: 'failed'; readonly errors: readonly GraphQLResponseError[] }

export interface MutationHandle<TData, TInput> {
  mutate(...args: MutateArgs<TData, TInput>): Promise<TData | null>
  mutateOutcome(...args: MutateArgs<TData, TInput>): Promise<MutationOutcome<TData>>
  discard(entryId: string): Promise<void>
  readonly pending: ComputedRef<boolean>
  readonly fetching: ComputedRef<boolean>
  readonly errors: ShallowRef<readonly GraphQLResponseError[] | null>
  readonly data: ShallowRef<TData | null>
  readonly outcome: ShallowRef<MutationOutcome<TData> | null>
}

export function useMutation<A extends Artifact<'mutation', unknown, unknown>>(
  artifact: A,
  options?: UseMutationOptions,
): MutationHandle<ArtifactData<A>, ArtifactInput<A>>
```

`mutate` clears any prior `errors` at call start, populates `errors` (and clears `data`) on both GraphQL and
network/HTTP rejections regardless of `throwOnError`, and omits `options` / `variables` when `TInput` has no
required keys. `mutate` is never awaited by the template; `pending` drives the disabled state. The object shape
(`{ mutate, pending, errors }`) is chosen over React's tuple because Vue has no destructuring-with-rename
idiom and because `errors` is needed alongside `pending` for the error view (§12). The list effect requires no
user code: `...FavoriteSpecies_toggle` in the payload produces `artifact.operations`, and the mutation plugin
applies the toggle to the `FavoriteSpecies` list inside the request's layer, so the favourites bar updates
live with no refetch and rolls back on error (REQ-2.6, PoC behaviour 5).

```vue
<script setup lang="ts">
import { useMutation } from '@flamme-graphql/vue'
import { ToggleFavorite } from '$flamme'

const { mutate, pending, errors } = useMutation(ToggleFavorite)

async function toggle(id: number) {
  await mutate({
    variables: { id },
    // The star flips before the network answers; a failure rolls the layer back.
    optimistic: { toggleFavorite: { species: { id, favorite: true } } },
  })
}
</script>

<template>
  <button id="favorite" :disabled="pending" @click="toggle(species.id)">★</button>
</template>
```

### 8.6 `useSubscription`

```ts
export interface UseSubscriptionOptions<TData = unknown> {
  /** Explicit client instance for calls outside a Vue `setup()` injection context (D6). */
  readonly client?: Client
  readonly enabled?: MaybeRefOrGetter<boolean>
  readonly onData?: (data: TData) => void
}

export interface SubscriptionHandle<TData> {
  readonly data: ShallowRef<TData | null>
  readonly errors: ShallowRef<readonly GraphQLResponseError[] | null>
  readonly connected: ShallowRef<boolean>
  start(): void
  restart(): void
  close(): void
}

export function useSubscription<A extends Artifact<'subscription', unknown, unknown>>(
  artifact: A,
  variables?: MaybeRefOrGetter<ArtifactInput<A>>,
  options?: UseSubscriptionOptions<ArtifactData<A>>,
): SubscriptionHandle<ArtifactData<A>>
```

During SSR (`typeof window === 'undefined'` or inside a Vue SSR context), `useSubscription` is a clean
no-op: it opens no transport, logs no `FLM3004` warning, commits no `SubscriptionTransportError`, and
returns a disconnected handle whose `start()`, `restart()`, and `close()` are no-ops. In the browser, it
requires `ClientConfig.subscribe`; without it, the handle is created with `connected: false` and a dev
warning (FLM3004). `useSubscription` routes through `Client.subscribe` (`subscriptionPlugin`) so
`@list` operations and `ClientPlugin` hooks fire on each subscription, and deduplicates concurrent callers
sharing `(client, artifact.hash, variables)` over one refcounted upstream stream. `enabled` toggles the
subscription reactively (variable changes while paused do not reopen it), `onData` fires on live incoming
payloads (not on cache seeds or `clearData()` resets), and `start()`/`restart()` provide imperative
lifecycle control alongside `close()`. Each payload is written into the cache through the subscription's
own selection, so any mounted fragment or query that reads the same records updates without the
subscription knowing about them `[houdini-architecture.md D]`. Scope disposal detaches the caller and
closes the upstream transport once the final listener detaches; account switches (`cache.clearData()`)
clear shared snapshots and attached handles immediately while restarting live streams. The PoC does not
use subscriptions (`Subscription.speciesFavoriteToggled` exists in the schema and is unused,
`[pokedex-example-spec.md B]`), so this is specified but exercised only by unit tests.

```ts
const { data, connected, start, restart, close } = useSubscription(
  SpeciesFavoriteToggled,
  () => ({ id: props.id }),
  { enabled: isLive, onData: (payload) => notify(payload) },
)
```

### 8.7 `isPending`, `isLoaded` and the frame marker

Two predicates, both exported from `@flamme-graphql/runtime` and re-exported by `@flamme-graphql/vue` for
template use. They answer two different questions and neither replaces the other.

```ts
/** True when the value is a `Pending` placeholder at any depth of a loading frame. */
export function isPending<T>(value: T): value is T & LoadingType

/** True when a result, or one of its fields, is on its loaded branch. */
export function isLoaded<T>(value: T): value is LoadedBranchOf<T>
```

`LoadedBranchOf` is the exported companion type:

```ts
/** The loaded branch of a result or of one of its fields: everything that is not a loading frame. */
export type LoadedBranchOf<T> = Exclude<T, { readonly ' $loadingFrame': true }>
```

Three properties, each tested:

1. **Frame-aware recursion.** `isPending` returns true when the value is a `Pending`, when it is an array
   containing a `Pending` at any depth, and when it is a loading-frame object that contains one. Frames are
   marked internally (a non-enumerable `LOADING_FRAME` symbol on the object a loading read returns for a
   composite with `loading.kind === 'continue'`), so the walk follows exactly the containers a frame
   produced. The observable consequence, stated explicitly because it is the point of `continue`:
   **`isPending(species)` is false once the composite resolves, even if a nested leaf is still pending, and
   `isPending(species.moves)` is the check for that nested field.** `@loading(count: n)` makes
   `isPending(edges)` true for a list of `n` placeholders (D3, `[pokedex-example-spec.md H.7]`; §7.1
   "Consequence of `continue`"). A frame also carries the `' $loadingFrame': true` key described below and
   the ` $fragments` references of the selection it frames, so a frame is both detectable
   (`isPending`) and assignable to a child's `$key` prop (§8.4).
2. **Narrowing.** `isPending` is a real predicate of the form `value is T & LoadingType`: on a field whose
   type is `number | LoadingType` the false branch is `number`, so an `else` branch is usable with no cast.
   It cannot narrow a *frame container* (the positive branch of an object union is the intersection, not
   the frame), because a frame's fields are placeholders rather than one placeholder; that is what
   `isLoaded` is for. `isLoaded` narrows a result or a field union to its loaded branch, so
   `if (species && isLoaded(species))` gives a `species` whose `pokedexNumber` is `number` — the flagship
   snippet of §8.3 typechecks under `vue-tsc` with no `as` and no non-null `!` (§8.3, §8.4, proof in
   `research/spec-revision-report.md`).
3. **Total.** Neither ever throws: `null`, `undefined`, a symbol, a function and a cyclic object are all
   handled (cycles are cut with a `WeakSet`). Houdini's version is total for the same reason
   `[houdini-architecture.md C]`.

**The frame discriminant.** `isLoaded` needs to tell a loaded object from a loading frame, and a frame's
leaves (`LoadingType`) are not enough on their own: every generated composite type therefore carries one
extra optional key, `' $loadingFrame'`:

| Where | Declaration |
|---|---|
| the loaded branch of a document object | `readonly " $loadingFrame"?: undefined` |
| a loading frame for that object | `readonly " $loadingFrame": true` |

The key is **type-level only**. The compiler emits it into `$result`/`$data` and nothing reads or writes it
at runtime: frames are detected by the runtime's own non-enumerable `LOADING_FRAME` symbol, and the key is
never present on a value the cache returns. It exists so that `Exclude<T, { ' $loadingFrame': true }>` is
decidable at the call site, which is what makes `isLoaded` a predicate rather than a cast. `@vue/compiler-sfc`
resolves `$key` and `$data` through a fixed node set (§8.9), and an optional literal key is part of a plain
object shape, so it survives `defineProps<...>()` unchanged.

`Pending` is a class with a private constructor, so the only value of type `LoadingType` in existence is the
exported `PendingValue` singleton:

```ts
declare const brand: unique symbol

export declare class Pending {
  private constructor()
  private readonly __brand: typeof brand
}
export declare const PendingValue: Pending
export type LoadingType = Pending
```

Two details the declaration has to get right, both verified with `tsc 5.9.3` (review F26):

* the private member's type is `typeof brand` for a separately declared `declare const brand: unique
  symbol`, **not** the literal `unique symbol`: a property whose type is written `unique symbol` must be
  both `static` and `readonly` (**TS1331**). Using `typeof brand` keeps the brand nominal while allowing a
  private instance member;
* the value is `export declare const PendingValue: Pending`. A `const` declaration must be initialized
  (**TS1155**), and the singleton is assigned at runtime by the module, not in the `.d.ts`.

Do **not** "fix" the brand by deleting the private member: that makes `LoadingType` structurally
satisfiable by any object and silently destroys the guarantee that only `PendingValue` can be a
placeholder (verified with `tsc`: `{}` becomes assignable to `LoadingType`).

Usage: the evolution chain of §3.3 is a list of `...SpeciesPreview` frames, so a component renders one
placeholder per form with `isPending`, and the loaded branch with `isLoaded`:

```vue
<script setup lang="ts">
import { isLoaded, isPending } from '@flamme-graphql/vue'
import type { Info$result, SpriteInfo$key } from '$flamme'

type Species = NonNullable<Info$result['species']>
type ChainForm = Species['evolution_chain'][number]
/** The loaded form of one chain entry: `$key` plus the fields `SpeciesPreview` reads. */
type LoadedForm = Extract<ChainForm, SpriteInfo$key>

const props = defineProps<{ chain: Species['evolution_chain'] }>()

/** `isLoaded` narrows away the frame, so the loaded branch is readable with no cast. */
const loadedId = (form: ChainForm): number | null => (isLoaded(form) ? form.id : null)
</script>

<template>
  <template v-for="(form, i) in props.chain" :key="i">
    <SpeciesPreviewPlaceholder v-if="isPending(form.id)" />
    <SpeciesPreview v-else :species="form" :number="i + 1" />
  </template>
</template>
```

`NonNullable<...>` is the one non-null assertion this section allows, and it is a *type* operation on the
document's own union rather than a runtime `!`: the element type of the chain is
`LoadedForm | LoadingFrameOf<LoadedForm>`, which is exactly what the `v-if`/`v-else` pair discriminates.
`LoadedForm` is exported so a component can name the loaded branch of a list element without restating the
selection.

A class instance (rather than a bare `Symbol`) is chosen deliberately: it makes `LoadingType` a *non-object*
type for brand purposes while remaining a real runtime value that can be stored in the cache, put inside
arrays, compared by identity and printed by Vue as an empty string rather than crashing
(D3, `[houdini-architecture.md OPEN QUESTIONS #5]`). `Object.freeze(PendingValue)` prevents accidental
mutation.

### 8.8 `useFlamme`

```ts
export function useFlamme(): Client
```

```ts
export function useFlamme(): Client {
  if (!hasInjectionContext()) throw new Error('useFlamme() must be called inside setup() or a plugin install')
  const client = inject(FLAMME_KEY)
  if (!client) throw new Error('no flamme client found; call app.use(createFlamme({ … }).plugin)')
  return client
}
```

Both failures are loud because both are silent misconfigurations otherwise: a composable called outside a
setup context has no component scope to dispose it, and a missing provider means every hook would create its
own client `[vue-reactivity-ssr.md D.2]`. `hasInjectionContext()` (not `getCurrentInstance()`) is the check,
because a plugin's `install` and a route loader also have a valid injection context.

Realistic use: an imperative cache edit from a component, with no query involved.

```vue
<script setup lang="ts">
import { useFlamme } from '@flamme-graphql/vue'

const client = useFlamme()

async function markAllRead(ids: number[]) {
  // Imperative cache mutation (REQ-2.6): layer-scoped, so an error rolls it back.
  const layer = client.cache.createLayer(true)
  try {
    for (const id of ids) client.cache.list('FavoriteSpecies').remove(`Species:${id}`, { layer })
    await client.flushNow()
  } catch (error) {
    client.cache.clearLayer(layer, { resolve: false })
    throw error
  }
  client.cache.clearLayer(layer, { resolve: true })
}
</script>
```

### 8.9 The masked types users see

```ts
// $flamme
export type Info$result = { … }            // masked: the parent's own fields + ` $fragments`
export type Info$unmasked = { … }          // same selection with masking off; for tests and devtools
export type SpriteInfo$key = { … }         // the required brand a parent must carry
export type SpriteInfo$data = { … }        // what the declaring component may read
export type SpriteInfo = Artifact<'fragment', SpriteInfo$data, never, SpriteInfo$key>
```

| User-visible type | Meaning | Where it is used |
|---|---|---|
| `Info$result` | what a query component may read: its own fields, plus a marker per spread | `useQuery` data, `data` in templates |
| `Info$unmasked` | the flat selection with fragment fields inlined | tests, devtools, cache assertions; never in component code |
| `SpriteInfo$key` | proof that a parent spread `SpriteInfo`: a plain object shape `{ ' $fragments': { SpriteInfo: FragmentRef } }`, or `FragmentRef \| undefined` when the project uses the fragment under a condition somewhere (§7.6, §9.2). Assignable from a parent's masked object **and** from that object's loading frame, and not assignable from a raw unmasked object or from a hand-written `{}` | the fragment component's `defineProps` |
| `SpriteInfo$data` | the fragment's own fields, with `LoadingType | T` per field, the injected key field included, plus the frame discriminant | inside the fragment component |
| `Info$result`'s loading branch | the loading frame of the same selection: `LoadingType` at every leaf, ` $fragments` refs carried, `' $loadingFrame': true` | the input of `isPending`/`isLoaded` |
| `SpriteInfo` | the artifact value (and its phantom carriers) | the second argument of `useFragment` |
| `LoadingType` | the placeholder type (`Pending`), produced only by the `PendingValue` singleton | `isPending`'s predicate and every generated loading branch |
| `LoadedBranchOf<T>` | the loaded branch of a result or field union (`Exclude<T, { ' $loadingFrame': true }>`) | `isLoaded`'s predicate; exported for annotations |

Two guarantees, both from the fragments research: the brand is **required** (gql.tada's design) rather than
codegen's all-optional `{ ' $fragmentRefs'?: … }`, which `{}` satisfies and which therefore lets a caller pass
raw query data and unmask it `[fragments-first-class.md E.2]`; and the key is a **concrete alias** per
fragment, because `@vue/compiler-sfc` resolves prop types through a fixed node set and rejects conditional
types in `defineProps` with `Unresolvable type` `[vue-graphql-prior-art.md D2]`.

Both are enforced by `vue-tsc` in the revision's proof: with these types the §8.3 parent and the §8.4 child
compile with no `as` and no `!`, while the pre-review `$key` (an optional `never` brand) and the pre-review
parent snippet fail on the same pair with **TS2322** at the `:species="species"` binding
(`research/spec-revision-report.md`). The loading frame's ` $fragments` entry is what makes the frame side
assignable; it is the reason a frame is typed `FragmentRef` rather than `LoadingType` there (§8.7,
`research/verification-findings.md` §1's `runtime/cache/index.ts:1199-1215`).

### 8.10 Teardown contract

| Situation | What happens |
|---|---|
| A composable is called inside `setup()` | `onScopeDispose(unsubscribe)`; the component instance's own detached scope is stopped on unmount, which runs the callback deterministically `[vue-reactivity-ssr.md A.2]` |
| A composable is called outside any scope (a plain function, a test, a route loader) | `getCurrentScope()` is `null`, so the subscription is registered with `client.retain(disposable)` and disposed with the client; a DEV warning names the call site |
| Multiple composables share one query store | The store's subscriber set is refcounted; the last unsubscribe runs `DocumentStore.cleanup()`, which aborts in-flight requests and removes the cache subscription `[houdini-architecture.md E.1]` |
| The app unmounts | `app.onUnmount(() => dispose())`: in-flight requests abort, stores clean up, the disposal stack runs LIFO, the detached scope stops `[vue-reactivity-ssr.md A.2]` |
| A page request is in flight when the component unmounts | The page store is owned by the query handle, so it is disposed with it; the in-flight page request aborts and its result is dropped |
| SSR | Nothing is torn down by Vue (no `scope.stop()` exists in the server renderer); the request's `dispose()` is explicit `[vue-reactivity-ssr.md A.2]` |
| A leak test mounts and unmounts N components | `cache.subscriptions.size` returns to its baseline; this is an asserted invariant, not a hope `[vue-reactivity-ssr.md F risk 9]` |

### 8.11 SSR contract

| Phase | Server | Client |
|---|---|---|
| Container | `createFlamme()` once per request, inside the app factory; never a module-level client (D6, `[vue-reactivity-ssr.md D.1.1]`) | `createFlamme()` once per page load |
| Data | Route loaders / `serverPrefetch` fill the cache through the same `Client` API | `client.hydrate(payloadFromHtml)` **synchronously before `app.mount()`** `[vue-reactivity-ssr.md D.3 rule 3]` |
| First render | Loader writes → `cache.read` in `setup` returns data; no `watch`, so SSR's "default-flush watches are no-ops" rule never applies `[vue-reactivity-ssr.md A.6, E.4]` | The same `setup` code path reads the hydrated cache, so the first client render produces the same values |
| Notifications | Microtasks do not run during a synchronous render; the SSR path reads directly `[vue-reactivity-ssr.md B.3 failure 4]` | Normal coalesced notifications resume after mount |
| Payload | After render: `toRaw(client).serialize()` into the SSR context, emitted as `<script type="application/json" id="__FLAMME__">` | Parsed before `createFlamme({ hydrate })` |
| Streaming `@defer` and `@stream` | `client.createSsrStream({ signal, onAbort })` + `@flamme-graphql/vue/ssr` (`streamDeferredHtml` / `streamDeferredChunks`) flushes the initial HTML shell (including `@stream` `initialCount` items) + `{ snapshot, pendingDeferred }` bootstrap script, then streams CSP-nonce-aware `<script>` chunks carrying normalized `SerializedStreamPatch` deltas (`records`/`links`/`streamItems`/`deferred`) | Pre-mount chunks buffer in `window.__FLAMME_STREAM__` without touching DOM/cache; `attachDeferredStream(client)` after `app.mount()` drains and applies deltas via `client.applyStreamPatch` (preserve-existing-field base merge + permanent browser-ownership handoff on committed list edits) with 0 Vapor warnings and 0 duplicate requests |
| Multi-client (§4.10) | One payload **per client**, keyed by the generated name; every client is built, awaited and rendered with | Each client hydrates its own slice; a payload never crosses a schema, because two schemas can share a type name |
| Freshness | `fetchedAt` is preserved so hydrated records are not immediately stale `[vue-reactivity-ssr.md D.3 rule 5]` | A hydrated read does not refetch on the first tick |
| Teardown | Explicit `client.dispose()` after `renderToString` | `app.onUnmount` |
| Forbidden | module-level `ref`/`reactive` holding cache records; a shared `App` across concurrent renders; a per-request store attached to a module-level scope `[vue-reactivity-ssr.md D.4 pitfalls 1–7]` | |

---

## 9. Type generation

Types are derived from two inputs: the schema (scalars, enums, inputs, possible types) and each document's
flattened selection. Both are written *into the artifact module itself* (D2), so a document has exactly one
file and the checker never has to correlate two generated outputs
`[houdini-architecture.md G; fragments-first-class.md E.6]`.

### 9.1 Schema-derived types

`SchemaIndex` is the compiler's read-only view of the schema; it is exported from `@flamme-graphql/core`
(§2.1) and is the argument of the `schema` plugin hook (§4.1.2):

```ts
export interface SchemaIndex {
  /** The executable schema, with the compiler's directive definitions merged in (§7). */
  readonly schema: import('graphql').GraphQLSchema
  /** `possibleTypes` per abstract type: `{ Species: ['Species'] }`. Used for abstract unions and `@list`. */
  readonly possibleTypes: Readonly<Record<string, readonly string[]>>
  /** Key fields per type, merged from schema `@key` and `config.types` (precedence: `@key` wins). */
  readonly keyFields: Readonly<Record<string, readonly string[]>>
  /** The key fields used for a type that has no entry: `defaultKeys`, filtered to fields the type has. */
  keyFieldsForType(type: string): readonly string[]
  /** `true` when the type has no available key field and is stored inline (§4.5.1). */
  isEmbedded(type: string): boolean
  /** Enum name → its values, for `graphql/enums.ts`. */
  readonly enums: Readonly<Record<string, readonly string[]>>
  /** Input object name → field name → type string, for `graphql/inputs.ts`. */
  readonly inputTypes: Readonly<Record<string, Readonly<Record<string, string>>>>
  /** `sha256` of the SDL the index was built from; the `schemaHash` in `manifest.json` (§4.7). */
  readonly hash: string
}
```

`.flamme/graphql/enums.ts` and `graphql/inputs.ts` are generated once per build, not per document:

```ts
// graphql/enums.ts
export type Type$options =
  | 'Grass' | 'Poison' | 'Fire' | 'Flying' | 'Water' | 'Bug' | 'Normal' | 'Electric'
  | 'Ground' | 'Fairy' | 'Fighting' | 'Psychic' | 'Rock' | 'Steel' | 'Ice' | 'Ghost' | 'Dragon'
  | 'Dark'

// graphql/inputs.ts
export interface SpeciesFilter {
  readonly name?: string | null
  readonly types?: readonly Type$options[] | null
}
```

| GraphQL | TypeScript | Note |
|---|---|---|
| `String` | `string` | |
| `ID` | `string` (output) / `string | number` (input) | Houdini's split `[houdini-architecture.md G]` |
| `Int`, `Float` | `number` | |
| `Boolean` | `boolean` | |
| custom scalar | `config.scalars[name].type`, else `unknown` | `module` emits an `import type`; `unmarshal` is runtime-only and never appears in a type |
| enum | `<Name>$options` union of literals | imported from `graphql/enums.ts` |
| input object | generated interface, `readonly` fields, `?` for nullable | imported from `graphql/inputs.ts` |
| object / interface / union | a selection-derived object type (§9.2) | |
| `possibleTypes` | a generated `Record<string, readonly string[]>` in the manifest and in `SchemaIndex` | needed for abstract unions and for `@list` element typing `[vue-graphql-prior-art.md D8]` |

Nullability and arrays come from a compact type-modifier string in which `!` means non-null and `]` closes a
list, the same encoding Houdini uses `[houdini-architecture.md G]`: `Int!` → `number`; `[Species!]!` →
`readonly Species[]`; `[Species!]` → `readonly (Species)[] | null`. Lists are `readonly` arrays because
snapshots are frozen.

No `any` is ever emitted: an unknown scalar is `unknown`, and an unresolvable type is a build error
(FLM1007) rather than a fallback.

### 9.2 Document-derived types

For a document, the compiler flattens its selection twice, exactly as Houdini does
`[houdini-architecture.md B.2]`: once with the project's masking setting for `$result`/`$data`, once with
masking disabled for `$unmasked`.

| Emitted type | Source selection | Contents |
|---|---|---|
| `<Name>$result` | masked flatten | the document's own visible fields; each spread becomes ` $fragments: { <Frag>: FragmentRef }` and contributes no fields; the emitted type is the union `normal | loading`, where the loading branch is the frame shape of the normal one (`LoadingType` at every leaf, ` $fragments` refs preserved, `' $loadingFrame': true`) |
| `<Name>$unmasked` | unmasked flatten | the same selection with every spread inlined and `__typename` present with a literal type |
| `<Name>$data` | masked flatten (fragments) | the fragment's own fields, the injected key field included when the type has one, each leaf as `LoadingType \| T`; used as the fragment's reader view. Carries `' $loadingFrame'?: undefined` like `$result` |
| `<Name>$input` | the document's variable definitions | `never` for a fragment with no variables; `Record<string, never>` for an operation with no variables (an empty variables object, not a value type) |
| `<Name>$optimistic` | masked flatten, all leaves optional, recursive | mutations only |
| `<Name>$key` | the fragment's name plus its transitive spreads | a plain object shape: `{ readonly ' $fragments': { readonly <Name>: FragmentRef; …one entry per transitive spread… } }`; an entry is `FragmentRef \| undefined` only for a fragment the project (one client's documents) uses under a condition somewhere, a spread's or an aliased spread's `@include`/`@skip` or a conditional inline fragment around it, because that spread's entry is `undefined` when excluded (§7.6). The key itself is always required. An incremental run re-emits every fragment artifact when that set changes. No conditional or mapped type, because `defineProps<...>()` resolves prop types through a fixed node set (§8.9, D3) |
| `<Name>$artifact` | `typeof artifact` | literal `name`/`hash` for runtime matching |
| `<Name>` | the handle | `Artifact<K, <Name>$data, <Name>$input, <Name>$key>` |

Rules:

* `__typename` is emitted with a **literal** type when the concrete type is known (`"Species"`) and
  `string` for an abstract selection.
* Inline fragments on an abstract type produce a **total** discriminated union with `__typename` as the
  discriminant and an explicit `"%other"` fallback branch, so an exhaustive `switch` is possible without a
  default and a new schema type cannot silently break a component. Every mainstream Vue client gets this
  wrong or requires a hand-maintained `possibleTypes` map `[vue-graphql-prior-art.md C5, D8]`.
* A spread's ` $fragments` entry is `FragmentRef` without a condition or under a literal true,
  `FragmentRef | undefined` under a variable condition and `undefined` under a literal false (§7.6).
* An aliased spread (§7.15) is a property `readonly <alias>: { readonly ' $fragments': { … } }` beside
  the marker, shaped like the fragment's `$key`, with the same `| undefined` rule; on the loading branch
  it is `undefined` unless the spread is `@loading`.
* A field carrying `@include`/`@skip` is optional (`?`); a field whose schema type is nullable is `| null`;
  a field under `@loading` is `LoadingType` in the loading variant (§7.1).
* Variables with a default are **optional** in `$input` (the artifact carries the default and `marshalInputs`
  applies it), which is a deliberate departure from Houdini's "required unless nullable" rule — see §14.
  `marshalInputs` also fills the synthesized variables of fragment defaults (`input.derived`, §7.15) and
  keeps only the variables the printed operation declares (`input.fields`, `input.defaults` and
  `input.derived`, minus `stripVariables`), so a strict server never sees an undeclared variable; the
  persisted-query mode and `@flamme-graphql/local`'s queue send the same marshalled variables.
* Mutations additionally get `$optimistic` (recursively optional) used by `MutateOptions.optimistic`.

### 9.3 How `graphql()` and `.gql` imports are typed

| Surface | Runtime resolution | Type resolution |
|---|---|---|
| `graphql(\`query Info…\`)` inline | the transform replaces the tag with the artifact import | the generated `DocumentMap` keyed lookup in `$flamme` (§4.7); the key is the exact source string, so the lookup is O(1) for the checker instead of an overload table `[extraction-and-vite.md F risk 11]` |
| `import Info from './Info.gql'` | the transform rewrites the specifier to `$flamme/artifacts/Info` | `declare module '*/Info.gql'` (or shortest unique trailing path suffix when multiple folders share a basename) in `.flamme/ambient.d.ts`, with `@flamme-graphql/content-mapper` or `flamme generate --declarations` sidecars typing sibling relative imports of shared basenames; no wildcard-to-`any` shim `[extraction-and-vite.md E.2]` |
| `import { Info } from '$flamme'` | the artifact barrel | `Info` is re-exported as a **value**, which is what `useQuery(Info, …)` needs; the `$`-suffixed names (`Info$result`, `SpriteInfo$key`, …) are re-exported as types, which is what `defineProps<{ species: SpriteInfo$key }>()` needs |
| `+page.ts` `export const Page = graphql(\`query Info…\`)` | the artefact is a normal module document; the route generator resolves `Page` to it and the route loads it (§4.3) | the same `DocumentMap` keyed lookup as an inline tag; the tag's source string is the key |

A `graphql()` string that is not in `DocumentMap` resolves to the `never` overload, so passing it to a hook
is a compile error; there is no `any` escape.

### 9.4 Generated `tsconfig.json` and how the checkers see it

The generated `.flamme/tsconfig.json` is specified verbatim in §2.4. Its job is to make
`vue-tsc --noEmit` and `vize check` see the generated tree without any user configuration:

* `paths` provides `$flamme` for both the barrel and the artifact subpaths. `rootDirs` is reserved for a
  future `$types` mechanism and is inert today.
* `include` lists `ambient.d.ts`, `index.ts`, `runtime/index.ts`, `artifacts/**/*.ts`, `graphql/**/*.ts` and
  the app's sources, because generated declarations are only visible to `tsc` when reachable from `include`
  or imported `[extraction-and-vite.md D.2]`.
* `skipLibCheck: true` keeps the check proportional to app code, not to 159 generated documents.
* `vue-tsc` resolves `.vue` imports itself, so no `declare module '*.vue'` shim is emitted; a wildcard shim
  would make `.vue` imports `any` under plain `tsc` and mask real errors `[extraction-and-vite.md E.2]`.
* `vize check` follows the same `paths`/`baseUrl` resolution: Canon's import rewriter deliberately keeps
  generated GraphQL modules on their real path instead of mirroring them into a virtual namespace, and there
  is a dedicated regression test for a `.vue` file importing generated GraphQL schema types through a `~`
  alias `[vize.md F.3]`. Our generated types therefore survive `vize check` with no special configuration.
* A single-document-per-artifact layout (rather than codegen's one big `graphql.ts`) keeps HMR scoped to the
  changed document and lets a bundler drop documents a route never imports
  `[fragments-first-class.md E.6]`.

---

## 10. Vite plugin, CLI and Vize

### 10.1 One factory, two plugins

```ts
export interface FlammePluginOptions {
  /** Overrides for the config file (mainly for tests and for the second PoC config). */
  readonly config?: FlammeConfig
  /** Path to the config file. Default `<root>/flamme.config.ts`. */
  readonly configFile?: string
  /** Force the SFC analyzer. Default: Vize when installed and `vize()` is in the plugin list, else @vue/compiler-sfc. */
  readonly sfc?: 'auto' | 'vize' | 'vue-compiler'
  /** Skip codegen entirely (CI already ran the CLI). */
  readonly skipCodegen?: boolean
}

export function flamme(options?: FlammePluginOptions): Plugin[]
```

`flamme()` returns exactly two plugins, following Houdini's split between a `pre` tag rewriter and a
codegen/HMR plugin `[extraction-and-vite.md B.0, C.1]`:

| # | Name | Order | Responsibility |
|---|---|---|---|
| 1 | `vite:flamme:transform` | `enforce: 'pre'` | resolve `$flamme/*` (including remapping stale `config`-hook alias targets when `config.root` or `projectDir` changes before `configResolved`), `virtual:flamme/*`, and in-memory modules; rewrite `graphql()` tags and `.gql` imports in `.vue`/`.ts`/`.tsx`; splice the rewritten script back into the SFC with a corrected sourcemap; rewrite Vize's compiled module when it owns the SFC id; `this.addWatchFile` each artifact |
| 2 | `vite:flamme` | normal | `config` (aliases + generated tsconfig), `buildStart` (codegen in build), `configureServer` (codegen in dev), `hotUpdate` (incremental rebuild + invalidation + `ws` push), `resolveId` (fragment ownership checks), `load` (virtual modules and `.gql` re-exports) |

`enforce: 'pre'` beats `@vitejs/plugin-vue` only because plugin-vue sets no `enforce` at all; within the
`pre` group, array order decides, so the documented usage is `plugins: [flamme(), vize()]` or
`plugins: [flamme(), vue()]` `[extraction-and-vite.md A.5]`. `configResolved` detects the reverse order
(our plugin after the Vue compiler) and warns; a user who hits it can also call `flamme()` first and
ignore the rest of their plugin array order.

### 10.2 Hook-by-hook behaviour

| Hook | Behaviour |
|---|---|
| `config(userConfig)` | inject `resolve.alias` for `$flamme` and `$flamme/*`, merging with both the object and the array form of `userConfig.resolve.alias` `[extraction-and-vite.md E.1]`; record the injected `runtimeDir`; add `server.watch.ignored: ['**/.flamme/**', '**/*.flamme_tmp']`; write `.flamme/tsconfig.json` if absent or stale |
| `configResolved(config)` | resolve the project root, reload `flamme.config.ts` (invalidating prior preparation state), write `.flamme/tsconfig.json` in disk mode, pick the SFC analyzer, warn on plugin-order mistakes, record `isProduction` |
| `configureServer(server)` | run the full pipeline once (dev), then wire our own watcher listeners and the 50 ms debounce `[extraction-and-vite.md C.1]` |
| `buildStart()` | run the full pipeline when not serving; `skipCodegen` and a `FLAMME_SKIP_GENERATE` env escape hatch short-circuit it `[extraction-and-vite.md B.7]` |
| `transform(code, id)` | lazily run initial preparation once in serve hosts without `configureServer` (such as Vitest) for authored/document modules; run the six-step algorithm's step 5 and return `{ code, map }` or `null` when the file has no document |
| `resolveId(id)` | lazily run initial preparation once for Flamme/document specifiers in serve hosts without `configureServer`; resolve `virtual:flamme/{runtime,routes,manifest}`, `$flamme/auto-routes`, in-memory generated modules, and stale `config`-hook alias targets when `runtimeDir` moved in `configResolved`; other ids → `null` |
| `load(id)` | lazily run initial preparation once for Flamme/document ids in serve hosts without `configureServer`; serve `virtual:flamme/{runtime,routes,manifest}`, `$flamme/auto-routes`, in-memory generated modules, and `.gql` artifact re-exports |
| `hotUpdate(options)` | §4.8, in full: ownership test, `[]` for generated paths, debounce + lock, delete handling, transitive regeneration, module invalidation, `ws` update plus the `flamme:artifact-update` custom event, own-write guard |
| `handleHotUpdate` | not implemented; `hotUpdate` supersedes it and is the only hook that sees `create`/`delete` `[extraction-and-vite.md B.7]` |
| `buildEnd` | not implemented; artifacts are already on disk before the bundle is written, which is why `buildStart` (not `buildEnd`) runs codegen |

`this.emitFile` is never used for artifacts: it is a warned no-op in the dev server, and `tsc` cannot see
virtual modules, so artifacts must be real files on disk `[extraction-and-vite.md C.3, F risk 8]`.

### 10.3 The Vize composition protocol

Verified in the Vize research with a working probe, in dev and in build `[vize.md E.2b, F.1]`. Vize offers
**no compiler seam**: it parses custom blocks and discards them, so `@flamme-graphql/vite` strips `<fragment>` blocks and injects artifact bindings in `enforce: 'pre'` before the SFC compiler runs, while Vize projects using only `.gql` files work without custom blocks. The integration is one-directional: **we consume Vize, Vize consumes nothing from us** `[vize.md F.4]`.

There is one strategy, and it involves no Vize internals.

**We consume Vize, and Vize consumes nothing from us.** A `.vue` file's documents are its `<fragment>` blocks (stripped in `enforce: 'pre'` on the primary SFC path) or colocated `.gql` imports; nothing depends on Vize's custom-block parsing, its `?vue&type=…` sub-requests, or its version.

Protocol, step by step:

1. **Analysis.** Both backends produce the file's script blocks with `innerLoc`-style offsets
   (§4.3 analyzer contract). `createVizeAnalyzer()` recovers the offsets from the source text, because
   Vize's `parseSfc` does not carry them; `createVueAnalyzer()` reads `descriptor.scriptSetup.loc`.
2. **Primary: the SFC rewrite.** `transform` runs `enforce: 'pre'`, before `@vitejs/plugin-vue` sees the
   `.vue`, and rewrites every document surface of every script block in one MagicString pass (§4.3 step 5).
   A `graphql()` tag bound to no compiled artifact is reported by the seam guard below.
3. **Secondary: the `.vue.ts?vue&vize` rewrite.** When `vize()` is listed first and resolves every `.vue`
   request to its own compiled module, `transform` recognises that id shape by suffix (never by version),
   rewrites the surviving `graphql()` tags and `.gql` specifiers, and returns `null` when nothing changed
   `[vize.md D, E.2b]`.
4. **Fail loudly.** If a rewritten module still carries a `graphql()` document with no compiled artifact,
   `VizeSeamError` (FLM2012) names the file and the document at build time instead of shipping the tag
   source, whose runtime throws `graphql() must be compiled away` into an empty `#app` (D8, §10.4).
5. **Watch path.** Our watcher registers every file we extracted from and re-runs codegen on any change, so
   a document edit invalidates the modules that read it regardless of the bundler's own heuristics.

`@vizejs/composable` is **not** adopted: it is untiered and undocumented, and Vize's roadmap claims the
async-data lane this library occupies `[vize.md F.2, G.12]`.

### 10.4 Fallback: `@vue/compiler-sfc`

The fallback is not a degraded mode; it is the other half of the bundler-neutrality proof (D8). When Vize is
absent, `createVueAnalyzer()` uses `parse()` from `@vue/compiler-sfc` and the same
`SfcAnalyzer` interface, with these differences:

| Concern | Vize | `@vue/compiler-sfc` |
|---|---|---|
| Script offsets | recovered from the source text (Vize's `parseSfc` carries none) | `descriptor.scriptSetup.loc.start.offset` (inner loc, absolute) `[extraction-and-vite.md A.1]` |
| Custom blocks | `<fragment>` blocks stripped in `enforce: 'pre'` before SFC compile | `<fragment>` blocks extracted with `loc.start.offset` and stripped in `enforce: 'pre'` |
| Module ids | the `.vue.ts?vue&vize` compiled-module shape is feature-detected by suffix (§10.3 step 3) | never seen; the SFC itself is rewritten |
| `pad` | n/a | never pass `pad`; it prepends padding without adjusting `loc` `[extraction-and-vite.md A.2]` |
| `genDefaultAs` | n/a | not reachable through plugin-vue options, which is why we rewrite source text before plugin-vue runs `[extraction-and-vite.md A.3]` |

The PoC ships two Vite configs (`vite.config.ts` with `vize()`, `vite.plain.config.ts` with
`@vitejs/plugin-vue`) and CI builds both (D8, REQ-5.5).

### 10.5 CLI
An explicit `--config` accepts JSON as well as a module. The default config search is unchanged.

```
flamme generate [--config <path>] [--client <name>] [--force] [--persisted] [--declarations] [--human]
flamme check    [--config <path>] [--client <name>] [--persisted] [--human]  # validate + report, writes nothing
flamme typecheck [-p <tsconfig>] [--no-unread-fields] [--unread-fields-only] [--include-keys] [--fail-on <level>] [--config <path>] [--client <name>] [--human]
flamme fix      [--config <path>] [--client <name>] [--dry-run] [--human]    # apply proven-safe AST-span diagnostic fixes atomically
flamme explain  <name> [--fragment] [--config <path>] [--client <name>] [--human]
flamme fixture  <name> [--fragment] [--type <Name>] [--seed <n>] [--config <path>] [--client <name>] [--human]
flamme refs     <fragment> [--config <path>] [--client <name>] [--human]
flamme usage    [Type] [--unused] [--overlaps] [--config <path>] [--client <name>] [--human]
flamme impact   <next-schema> [--manifest <path>] [--fail-on <level>] [--config <path>] [--client <name>] [--human]
flamme diff     [--base <ref>] [--markdown] [--fail-on <level>] [--config <path>] [--client <name>] [--human]
flamme init     [--dry-run] [--human]                                        # create config, tsconfig extends, .gitignore entry
flamme lsp      [--config <path>] [--client <name>] [--stdio]                # GraphQL Language Server over stdio
flamme mcp                                                                   # MCP stdio server over the same AcidCat catalog
flamme listCatalog                                                           # list capabilities and their command usage
flamme callCapability <id> [input]                                           # call a capability by ID with optional JSON input
```

`@flamme-graphql/cli` is built on AcidCat (`@acid-cat/core-ts`) with JSON-first output by default (`--human` opts into line-oriented terminal formatting; `--json` remains accepted explicitly) and AcidCat exit codes: `0` success, `1` declared failure (`ConfigError`, `SchemaError`, `ManifestError`, `GitError`, `FixConflictError`, `TypeScriptUnavailable`, `CompileFailed`, `NotFound`, `NativeUnavailable`) or negative check/typecheck/impact/diff verdict, `2` unknown command, `3` invalid CLI flags/input, `5` internal error, `130` cancellation before dispatch, interrupted one-shot command or forced server exit. On `SIGINT`, `flamme mcp` and `flamme lsp` exit with `0` and leave stderr empty if they stop cleanly within the grace period. If `RunOptions.signal` is already aborted, `run` returns `130` without starting the server or taking ownership of stdin. A clean stop while serving returns `0` with empty stderr.

| Command | Behaviour |
|---|---|
| `generate` | load config → load schema → `compileProject` → emit the whole tree (or `*.d.gql.ts` sidecars with `--declarations`); `--force` clears `.flamme/` and rewrites every file. Cancelling the call before it starts to write or delete exits `130` (`1` when the compile already failed) and leaves the project unchanged; after that the command finishes writing and reports its real outcome, unless a second `SIGINT` or the end of the interrupt grace period stops the process |
| `check` | the same pipeline without writing (`readOnly: true`); emits structured JSON diagnostics (negative verdict → exit `1` on errors, `0` on clean/warnings) |
| `typecheck` | loads optional-peer TypeScript 7.1+ (`typescript/async`) lazily and runs `--noEmit` diagnostics across configured/referenced tsconfigs alongside default-on `FLM1079` unread-fragment-field warnings (optional `--include-keys` `FLM1080`, `# flamme-ignore-next-line` + `FLM1081`, `--fail-on warning`, `--no-unread-fields`, `--unread-fields-only`) |
| `fix` | applies proven-safe, AST-span-backed diagnostic fixes atomically (`project.fix`, `destructive: true`, `idempotent: true`) with `--dry-run`, overlap/stale rejection (`FixConflictError`), and rollback |
| `explain` | inspect one compiled operation or fragment (`--fragment`) with hash, variables, keys, static list cardinality, types, and printed wire GraphQL |
| `fixture` | generate a deterministic JSON test fixture (`document.fixture`, `readOnly: true`) from the compiled IR of an operation or fragment (`--fragment`, `--type <Name>`, `--seed <n>`) ready for `@flamme-graphql/runtime/testing` |
| `refs` | find the definition and every spread site of a fragment |
| `usage` | build a read-only per-client usage index over authored schema coordinates (objects, interfaces, unions, enums, inputs); `--unused` lists coordinates unselected by analyzed documents (not a global safe-to-delete proof); `--overlaps` lists non-failing same-client Query root-field overlaps |
| `impact` | compare the current workspace schema against a proposed next schema (SDL, introspection JSON, or URL) across source documents and repeatable `--manifest` `persisted.json` files (using plain GraphQL validation, marking manifest-only operations as `deployedOnly: true`); classifies `breaking`, `risk`, `deprecated`, and `safe`, returning a negative verdict on `--fail-on` (default `breaking`) |
| `diff` | compare current compiled operations against a git merge-base (via in-memory compile or base `persisted.json` without checking out or executing historical config) and detect static list-cardinality regressions (`literal`, overridable `default`, `variable`, `unbounded`); excludes whitespace-only edits and pure route renames; supports `--markdown` and `--fail-on` |
| `init` | writes `flamme.config.ts`, adds the `extends` line to the app tsconfig, adds `.flamme/` to `.gitignore`; idempotent; `--dry-run` returns the diff |
| `lsp` | resolves project config and schema (or discovers a root schema when no config file exists) and runs `flamme-lsp` over stdio for schema/directive completion, hover, go-to-definition, find references (`textDocument/references`), quick-fix code actions (`textDocument/codeAction`), and live `FLM` diagnostics |
| `mcp` | serves `project_check`, `project_typecheck`, `project_fix`, `project_generate`, `document_explain`, `document_fixture`, `fragment_refs`, `schema_usage`, `schema_impact`, `operations_diff`, and `project_init` to coding agents over MCP stdio |

`generate` in CI is the same code path as the plugin's `buildStart`, which is the property that makes
"artifacts identical between dev and CI" testable (REQ-6.3): a golden test compares the tree produced by both
drivers byte-for-byte.

`explain`, `refs` and `check` gain one flag for a multi-client project (§4.10): `--client <name>` narrows
the run to one client's documents, a diagnostic carries the client it came from, and `--persisted`
reports and enforces one allowlist per endpoint (`<runtimeDir>/<client>/persisted.json`). A
single-schema project's output is unchanged, so `--client` on one is a usage error rather than a
silently ignored flag.

### 10.6 moon wiring

Moon **auto-wires a dependency's outputs into a dependent's inputs**: `inject_deps_outputs`
(`moon/crates/task-expander/src/task_expander.rs:63-68`) runs for every task with `deps`, and `:76-110`
copies each dependency's `output_files`/`output_globs` into the dependent's input list whenever that
dependency declares `cacheStrategy: outputs`
(`research/verification-findings.md`'s second pass, which corrects `extraction-and-vite.md` E.4 on this
point). The generated tree therefore does **not** have to be repeated in `typecheck.inputs` or
`build.inputs`: declaring `outputs` on `codegen` is what puts `.flamme/**` into every dependent's
hash input.

`.moon/workspace.yml` keeps `hasher.walkStrategy: 'glob'`, for an independent reason: with the default
`vcs` hasher moon enumerates files via `git ls-files`, so a gitignored generated directory is invisible to
glob inputs. Any `**` input value is a glob, not a literal path
(`Input::create_uri`, `crates/config/src/shapes/input.rs:311-317`), which is exactly why the walk strategy
matters.

```yaml
# apps/pokedex/moon.yml — ADD the codegen task; the existing test / typecheck /
# typecheck-server / lint tasks and the server+data fileGroups stay as they are.
tasks:
  codegen:
    command: 'flamme'
    args: ['generate']
    inputs:
      - '@group(sources)'
      - 'flamme.config.ts'
      - 'server/schema.graphql'
    outputs:
      - '.flamme/**'       # MUST cover the WHOLE tree; `outputs` hydration deletes
                                # non-matching files, and moon injects this glob into the
                                # inputs of every task that depends on `~:codegen`.
  typecheck:
    # merges with the existing `deps: ['typecheck-server']`
    deps: ['typecheck-server', '~:codegen']
```

```yaml
# .moon/tasks/application.yml (inherited by layer: application)
tasks:
  typecheck:
    command: 'vue-tsc'
    deps: ['~:codegen']
    inputs:
      - '@group(sources)'
      - '@group(configs)'
      - '/tsconfig.base.json'
      # no `.flamme/**` entry: moon injects `codegen`'s outputs here (see above)
  build:
    command: 'vite'
    args: ['build']
    # `~:typecheck` is required: the scaffold's build is not type-gated, and a real
    # type error was observed being bundled successfully (scaffold-verification.md MAJOR 4).
    deps: ['^:build', '~:codegen', '~:typecheck']
    inputs: ['index.html', 'vite.config.ts']
    outputs: ['dist']
    options:
      mergeArgs: 'replace'
```

Two details that are easy to get wrong and are therefore binding
`[extraction-and-vite.md E.4, E.5]`: `outputs` must be the whole generated tree (a narrower glob deletes
`.flamme/tsconfig.json` on a cache hit, and the injected input is only as wide as the declared
output), and `deps: ['~:codegen']` is the same-project form, with no `optional: true`, because every
application must have a `codegen` task and a missing one should fail loudly. `moon run` fails fast by
default, so a broken document stops before `vue-tsc` runs.

The generated-tree dependency is only load-bearing for `@flamme-graphql/vite` (and through it
`apps/pokedex`): the CLI and the Vite plugin both write the same tree, so a project that generates in CI
and only typechecks there has no ambiguity about which task owns it.

**The lint gate (REQ-1.4).** The root workspace defines one `lint` task that every project inherits, so
`moon run :lint` really does cover the six packages and the app rather than only the projects that happen
to declare it:

```yaml
# .moon/tasks/all.yml — inherited by every project
tasks:
  lint:
    command: 'oxlint'
    args: ['--type-aware', '.', '--deny-warnings']
    inputs: ['@group(sources)', '@group(configs)', '/.oxlintrc.json']
    options:
      runInCI: 'always'
```

`.oxlintrc.json` carries the two rules REQ-1.5 is enforced by (`typescript/no-explicit-any` and
`typescript/ban-ts-comment` set to `error`, §2.3) plus the `.flamme/**` ignore, so a generated file
can never fail the gate and a hand-written `any` always does. `moon run :lint`, `moon run :typecheck`,
`moon run :test` and `moon run :build` are the four gates of REQ-1.4 and all four are wired by this
section plus §13.7.

### 10.7 The exact dev, build and HMR sequences

**Dev start.** `vite` → `config()` (aliases, tsconfig) → `configResolved()` (config load, analyzer choice) →
`configureServer()` → full pipeline (walk, extract, validate, emit; two concurrent worker-free passes for
documents and runtime files, mirroring Houdini's parallel `GenerateDocuments`/`GenerateRuntime`
`[houdini-architecture.md B.1]`) → watcher wired → browser request for `/src/main.ts` → module graph loads
`$flamme` → artifact modules resolve from disk.

**Editing a document in a `.vue` file.** Save → our `pre` transform re-runs on the module → tag rewritten →
artifact import present → Vite's module invalidation for that `.vue` re-executes the component module (HMR
accepts it because plugin-vue's descriptor comparison is computed on the **raw** source, so our rewrite is
invisible to it and a document-only edit looks like a script change on both sides
`[extraction-and-vite.md A.6]`). `hotUpdate` also fires: the file is ours (it contains `$flamme`),
the changed path is re-extracted, the fragment graph walk finds dependents, artifacts are rewritten, changed
artifact modules are invalidated, and the `flamme:artifact-update` custom event tells the client to drop
cached documents. Ordering is guaranteed by the pipeline lock: no client update is pushed before generation
completes `[extraction-and-vite.md C.5]`.

**Adding a new `.gql` file.** `hotUpdate` with `type: 'create'` (the reason `hotUpdate` is used at all) →
debounced → extracted → validated → artifact emitted → `typecheck` and `build` inputs change → module graph
updated. Deleting it removes the document rows first, then prunes spreads that referenced it (FLM1001 if a
parent still spreads it) and deletes the orphaned artifact `[extraction-and-vite.md B.6]`.

**Build.** `vite build` → `config()` → `buildStart()` → full pipeline (no watcher) → transform plugin runs per
module → Rollup bundles real files → `dist`. CI ordering is `moon run pokedex:codegen pokedex:typecheck
pokedex:build` or just `moon run pokedex:build` with the `deps` wiring above; `moon run pokedex:typecheck`
alone still generates first because of `deps: ['~:codegen']`.

---

## 11. Router integration

One thin adapter package, `@flamme-graphql/router`, pinning `vue-router >= 5.0.0` and importing
`vue-router/experimental` in exactly one file (D9, `[router-loaders-and-rstore.md A.1, A.9]`). The adapter
uses **level 1 integration**: it wraps `defineBasicLoader`, whose only contract is "return the data". Level 2
(reimplementing the Pinia-Colada loader) would depend on `LOADER_ENTRIES_KEY`, `STAGED_NO_VALUE`,
`entry.commit` and `IS_USE_DATA_LOADER_KEY`, none of which are public API and all of which can change
without a major `[router-loaders-and-rstore.md A.9]`.

### 11.1 API

```ts
// packages/router/src/loader.ts — the ONLY file that imports `vue-router/experimental` (D9, §2.2 rule 5).
import { defineBasicLoader, reroute } from 'vue-router/experimental'
import type { RouteLocationNormalizedLoaded } from 'vue-router'

export interface QueryLoaderOptions<A extends Artifact<'query', unknown, unknown>> {
  readonly client: Client
  readonly artifact: A
  /** Static variables, or a function of the resolved route. */
  readonly variables?: ArtifactInput<A> | ((route: RouteLocationNormalizedLoaded) => ArtifactInput<A>)
  readonly policy?: CachePolicy
  /** Skip the request for routes that cannot satisfy a precondition. */
  readonly enabled?: (route: RouteLocationNormalizedLoaded) => boolean
}

export class QueryLoaderError extends Error {
  readonly errors: readonly GraphQLResponseError[]
}

/**
 * `queryLoader` takes an options object rather than D9's sketched `queryLoader(artifact, vars)`:
 * a loader runs during navigation, outside any component, so it has no injection context and the
 * client must be passed explicitly. **This is a deviation from a binding decision and needs the
 * D9 amendment listed in `research/spec-revision-report.md` before the slice lands** (§14.2 row 32).
 */

export { reroute }

/** A basic loader: `.data`, `.isLoading`, `.error`, `.reload()`. */
export function queryLoader<A extends Artifact<'query', unknown, unknown>>(
  options: QueryLoaderOptions<A>,
): ReturnType<typeof defineBasicLoader<ArtifactData<A>>>

/** Imperative prefetch with no loader involved (hover, idle, a guard). */
export function prefetch<A extends Artifact<'query', unknown, unknown>>(
  client: Client,
  artifact: A,
  variables: ArtifactInput<A>,
  options?: { readonly policy?: CachePolicy; readonly signal?: AbortSignal },
): Promise<QueryResult<ArtifactData<A>>>
```

```ts
// packages/router/src/index.ts — the package's public surface. It re-exports the binding from
// `loader.ts` and never imports `vue-router/experimental` itself, which is what keeps
// §2.2 rule 5 ("imported in exactly one file") true.
export { queryLoader, prefetch, QueryLoaderError, reroute } from './loader'
export type { QueryLoaderOptions } from './loader'
```

Usage in a route component:

```ts
// src/routes/[[id]]/+page.ts
import { queryLoader } from '@flamme-graphql/router'
import { Info } from '$flamme'
import { client } from '../client'

export const useInfo = queryLoader({
  client,
  artifact: Info,
  variables: (route) => ({ id: Number(route.params.id ?? 1) }),
})
```

```vue
<script setup lang="ts">
import { useQuery } from '@flamme-graphql/vue'
import { Info } from '$flamme'
import { useInfo } from './+page'

const props = defineProps<{ id: number }>()
// The loader already seeded the cache during navigation; this is a cache hit, not a request.
const { data } = useQuery(Info, () => ({ id: props.id }))
</script>
```

`createFlammeRouter` takes either `{ client }` (one schema, the table binds every loader to it) or
`{ clients, defaultClient }` for a multi-client project (§4.10): every generated loader is a factory
over the app's **client resolver**, so a loader resolves the client its own document was compiled for,
and a record whose chain spans two clients carries one composed loader per client — a navigation costs
one request per client it touches, in parallel. `usePageQuery()` and the shape of the generated
per-record modules are unchanged: they read the record's own document, whose artifact names its client
(the one thing that moves is the import path those modules use, `../<client>/artifacts/<Name>`).

### 11.2 Semantics

| Concern | Behaviour | Evidence |
|---|---|---|
| Install order | `app.use(DataLoaderPlugin, { router })` **before** the router is installed; the plugin registers navigation guards | `[router-loaders-and-rstore.md A.2]` |
| Loader context | only `{ signal }`; there is no `from`, no `onCollected`, no deferred keys | `[router-loaders-and-rstore.md A.3]` |
| Variables | resolved from the resolved route, so `[[id]]` defaults are the loader's job (`Number(route.params.id ?? 1)`) | `[pokedex-example-spec.md H.1]` |
| Request | `client.query(artifact, { variables, policy, signal })`; `context.signal` is bridged into the request's `AbortController`, so a cancelled navigation aborts the fetch | §5.6, `[router-loaders-and-rstore.md A.7]` |
| Data returned | the **cache read result** (`result.data`), which the client just wrote; the loader's `data` ref is a seed | D9 |
| Commit mode | the loader default, `after-load`; we do not reach into `entry.commit` | `[router-loaders-and-rstore.md A.7, A.9]` |
| Live updates | the component's `useQuery` subscribes to the cache; a later mutation updates the component even though the loader's ref is frozen at navigation time. The loader's ref is never the source of truth | D9 |
| Dedupe | a component `useQuery` for the same `(hash, variables)` as the loader either joins the in-flight request or hits the complete, non-stale cache entry; the loader does not need to know | §5.6 |
| Errors | a loader resolves when its own participant data is usable under its type (complete for an ordinary document, or non-null for `@partial`) and hands off nonfatal `errors` to `useRouteQuery()` / `usePageQuery()` without setting `loaderError`. When a participant's own data is unusable (except `CacheOnly` misses), the loader rejects with `QueryLoaderError`; expected errors configured on `DataLoaderPlugin` (`errors: [QueryLoaderError]` by default in Flamme) are captured on `loader().error` without cancelling navigation or necessarily hitting `router.onError` | `[router-loaders-and-rstore.md A.2, A.7; FLM-130]` |
| Redirects | throw `reroute({ name, params })`: it cancels the navigation and redirects (`NavigationResult`); the adapter re-exports `loader.ts`'s binding from the package index, so §2.2 rule 5's single-import file is preserved | `[router-loaders-and-rstore.md A.2, A.7]` |
| Abort | an aborted navigation's rejection is rethrown unchanged so the loader machinery swallows it; it must not be wrapped in `QueryLoaderError` | `[router-loaders-and-rstore.md A.7]` |
| Caching | the router's loader cache is irrelevant to us: the basic loader has no cache of its own and its `key` is only an SSR hydration slot | `[router-loaders-and-rstore.md A.5, A.8]` |
| SSR | loaders run during the server navigation; `SERVER_INITIAL_DATA_KEY` is never assigned by the experimental package (there is a skipped test for it), so payload serialization is ours: `client.serialize()` after render (§8.1) | `[router-loaders-and-rstore.md A.8]` |
| Versioning | `vue-router` is pinned exactly (`5.3.1` at the time of writing; the minimum that has the loaders is `5.0.0`, D9); the experimental subpath carries no semver promise | `[router-loaders-and-rstore.md A.1, E; verification-findings.md §4]` |

### 11.3 Filesystem routing, route groups and the three document levels

`src/pages` (`routing.pagesDir`) is the route table. `planRoutes` (`packages/router/src/routes-plan.ts`)
turns the file tree, the extracted documents and the compiled artifact names into a flat plan of records
with a `parent` name; `defineFlammeRoutes` nests them at runtime and `createFlammeRouter` installs them.
A record's documents become its `meta.loaders`, and each loader resolves the record's params into the
document's variables by name, coerced by the variable types (§11.2). `usePageQuery()` takes no argument:
it reads the loader of the record that renders the calling component, so each page record reads its own
document and no call site names one.

The API has exactly three levels, and they do not overlap:

| Level | Spelling | Read with |
|---|---|---|
| the route's document | `+page.gql` in the page's directory, or a `+page.ts` exporting `Page`; `+layout.gql`/`+layout.ts` for a layout record | `usePageQuery()` (a page record), `useQuery(Document)` (a record whose document its own component reads) |
| a component's data | a fragment declared beside the component | `useFragment` (masked, composed into the record's request) |
| a component's own query | a standalone `.gql`/`.graphql` document in the route directory (no `+page` prefix) | `useQuery(Document, variables)` |

A standalone document is an ordinary artifact: it is compiled, exported from the `$flamme` barrel with
its generated `$result`/`$input`/`$unmasked`/`$artifact` types, and read by the component that owns it.
It is a loader of **no** record, so it never joins the route's request or its composition; its own
request, loading state and cache read belong to `useQuery`.

| Surface | Role |
|---|---|
| `index.vue`, `[id].vue`, `[[id]].vue`, `404.vue`, `[...rest].vue` | pages; a param becomes a variable of the same name, the container form included (`[id]/[id].vue`) |
| `+page.vue` | the record's component, colocated with its `+page.gql`; the preferred spelling for a directory's record |
| `+layout.vue` | wraps the pages below its directory; `+layout.gql` (or `+layout.ts` exporting `Page`) is its own document and loader |
| `+page.gql` in the record's directory, or `+page.ts` exporting `Page` | the record's **primary** query; both spellings in one directory is FLM1030 and the document file wins |
| `(name)/+layout.vue` with `(name)/+layout.gql` | a **route group**: its layout wraps every route below `(name)`, at any depth |
| any other `.gql`/`.graphql` in the tree | a standalone document: a component-owned query read with `useQuery(Document, variables)` |

**One record per directory, three component spellings.** A directory's record has a component from
`+page.vue`, else `index.vue`, else `<directory>.vue` beside it (`[id].vue` for `[id]/`); all three
plan the same name and URL, and a directory that declares two of them is `FLM3020`, which names the
loser and the winner (`+page.vue` wins, then `index.vue`, then the sibling). A record may declare a
component and no document, or a document and no `+page.vue`: neither requires the other. Inside a
parenthesised directory `+page.vue` is `FLM1050`, exactly like `+page.gql`: that is the pathless page
record this API does not have.

**`index` is a URL segment.** A directory named `index` is an ordinary segment, so
`pages/index/+page.vue` and `pages/index/+page.gql` are the record for `/index`, not for `/`. The `/`
mapping is the *file-name* rule: `index.vue` and `+page.vue` **are** the record of their own
directory, so the landing page is `pages/+page.vue` (with `pages/+page.gql`), planned as the record
named `index` at `/`. A root page declared by a directory's own record file is a root page for the
root layout's `/` redirect too: `[[id]]/+page.vue` anchors the layout at its variable's default
exactly as `[[id]].vue` does.

**Route groups** share a layout without adding a URL segment. A group contributes no segment to the URLs
of the routes below it (`(marketing)/about.vue` is `/about`, planned as an ordinary record whose layout
chain includes the group's), and its layout is planned as a **pathless layout record** (`segment: ''`)
under the nearest ancestor layout record, with the routes inside the group as its children. Sibling
order is what makes that work at runtime: a page that owns a URL sorts before the pathless layout that
renders at the same URL, so vue-router matches the page at `/` and reaches the layout at the URLs only
it covers. A group whose layout has no ancestor record to nest under becomes a root record at its elided
URL and obeys the root-layout rules: it is the record for `/` when it owns a page there (`index.vue` or
`+page.vue` in its own directory), it otherwise redirects `/` to the page in its subtree that can **serve**
`/` at that page's default-filled URL (`[[id]].vue` with `$id: Int! = 1` is `/1`; a static sibling such as
`/dex` is a URL of its own and is never the target), and with neither it has no record at all and the
records inside it render it themselves through `meta.layout`.

**A group declares no page.** A `+page.*` file directly inside a parenthesised directory (the page
document, the page module, the page component, or the retired `+page.<handle>.<ext>` spelling) is
**FLM1050**, a compile error that names the file and the group: a `+page.*` there is a pathless page
record where the API has a fragment (`useFragment`) or a component-owned query
(`useQuery(Document, variables)`). Every loader of the matched records is issued in the same navigation
(`Promise.all` over the union of `meta.loaders`), so a page and the layout of the group it sits in are
one round trip, not a waterfall. Nothing is pruned: a declared document is always loaded, even when no
component reads it.

**The retired spelling.** The named-document handle API is gone: `+page.<handle>.gql` and
`+layout.<handle>.gql` never become loaders, and the planner reports them as FLM3007 naming the fragment
or the standalone document that replaces them. `usePageQuery({ document })` throws FLM4015 with the same
two replacements. Two query documents among one record's loader candidates is FLM3023, and the first
candidate wins. The retirement of the named-document handle API is recorded in `decisions.md` D9.

**Nuxt convention (`routing.convention: 'nuxt'`).** Under `@flamme-graphql/nuxt`, Nuxt owns `app/pages/`
and `app/layouts/`. Route loaders use `<stem>.page.{gql,graphql,ts}` beside `<stem>.vue` or script pages
(`.ts`, `.tsx`, `.js`, `.jsx`, `.mts`, `.mjs`), leaving plain `*.gql` files in `app/pages/` as standalone
queries or fragments, with `ambient.d.ts` excluding `*.page.<ext>` and `*.layout.<ext>`). Static Nuxt
layouts (`app/layouts/<name>.layout.{gql,graphql,ts}`, defaulting to `default` and honoring static string
literals in `definePageMeta({ layout })` across both `.vue` SFCs and script pages) compose with matched
page loaders into one request; runtime-dynamic layouts (`setPageLayout()` or non-literal expressions) are
not statically composed and use `await useAwaitedQuery()`. `@flamme-graphql/nuxt` adds `*.page.ts` and
`*.layout.ts` to `nuxt.options.ignore` so Nuxt's scanners ignore them. Setting `flamme.local` in
`nuxt.config.ts` forwards opt-in `@flamme-graphql/local` persistence to `createFlamme({ local })` only in
browser runtime while keeping SSR clients strictly request-scoped and auto-importing `useSyncStatus`.

---

## 12. Error handling

### 12.1 Taxonomy

| Class | Codes | Where it surfaces | What the user sees |
|---|---|---|---|
| **Compile-time** | FLM1001–FLM1074 | `CompileError.diagnostics`, the Vite overlay, `moon run :codegen` stderr | `file:line:col  FLM1005  Type "Species" declares key fields [id] but the selection for "species" provides none of them; …` with a hint. The build fails; nothing is emitted for the failing document |
| **Config / IO** | FLM2001 invalid option, FLM2002 schema load, FLM2003 artifact write, FLM2004 config module load, FLM2005 plugin hook, FLM2006–FLM2008 multi-client, FLM2009 graphql<17, FLM2010 native addon load, FLM2011 invalid native request, FLM2012 SFC analyzer or Vize seam, FLM2013 persisted manifest load or parse, FLM2014 git base resolution | thrown `ConfigError` / `SchemaError` / `EmitError` / `ManifestError` / `GitError` / `VizeSeamError` from the CLI or the plugin | a single-line error with the config key and the expected shape; `vite` fails the build rather than serving a half-generated tree |
| **Transport** | FLM3001 `NetworkError` (fetch rejected), FLM3002 `HttpError` (non-2xx, carries `status` and `body`), FLM3003 `GraphQLHttpError` (2xx with a non-JSON body or a `errors`-only body), FLM3004 `SubscriptionTransportError` | `QueryResult.errors`, and a rejected promise when `throwOnError` is enabled | the error view (§12.3); the store keeps its previous data and sets `fetching: false` |
| **GraphQL execution** | no code of ours; the server's `errors[]` | `QueryResult.errors` with `data` present or `null` | `errors.length > 0 && data !== null` → render the data and an inline warning row; `data === null` → the error view |
| **Cache / runtime misuse** | FLM4001 `MissingRecordError` (warn), FLM4002 `MissingFragmentSpreadError` (warn once per key), FLM4003 `UnknownListError` (warn), FLM4004 `UnknownPaginationError` (warn), FLM4005 `SnapshotVersionMismatchError` (throw), FLM4006 `ClientDisposedError` (**throw in every build**), FLM4007 failed mutation rollback (warn), FLM4008 shared SSR client (warn), FLM4022 `SnapshotScopeMismatchError` (throw), FLM4023 `SnapshotLimitExceededError` (throw), FLM4024 unresolved `@optimisticKey` (warn) | per code, as listed | a developer-facing message, never a user-facing one |

The runtime error classes are declared and exported from `@flamme-graphql/runtime` (§2.1). Every one
extends `FlammeRuntimeError` so a caller can catch the family, and every one carries its `FLMxxxx` code
as a literal field so tests assert the taxonomy rather than the message text:

```ts
export abstract class FlammeRuntimeError extends Error {
  readonly code: `FLM${number}`
  /** One line naming the concrete fix; `message` is the same text for logs. */
  readonly hint?: string
}

/** FLM3001: the transport rejected before a response existed. */
export class NetworkError extends FlammeRuntimeError { readonly code: 'FLM3001'; readonly cause?: unknown }
/** FLM3002: a non-2xx response. `status` is the HTTP status, `body` the raw text (truncated to 2 KiB). */
export class HttpError extends FlammeRuntimeError { readonly code: 'FLM3002'; readonly status: number; readonly body: string }
/** FLM3003: 2xx with a body that is not JSON, or an `errors`-only body with no `data` key. */
export class GraphQLHttpError extends FlammeRuntimeError { readonly code: 'FLM3003'; readonly status: number; readonly body: string }
/** FLM3004: the subscription transport errored or closed before `complete`. */
export class SubscriptionTransportError extends FlammeRuntimeError { readonly code: 'FLM3004' }

/** FLM4001: a payload had no value for any configured key field (dev only; see §6.3 for the fallback). */
export class MissingRecordError extends FlammeRuntimeError { readonly code: 'FLM4001'; readonly type: string }
/** FLM4002: `useFragment` or `useFragments` was handed a reference whose ` $fragments` lacks the fragment. */
export class MissingFragmentSpreadError extends FlammeRuntimeError { readonly code: 'FLM4002'; readonly fragment: string; readonly parent: RecordId }
/** FLM4003: a `@list` operation named a list that was never registered. */
export class UnknownListError extends FlammeRuntimeError { readonly code: 'FLM4003'; readonly list: string }
/** FLM4004: a page request on an artifact with no `refetch` spec. */
export class UnknownPaginationError extends FlammeRuntimeError { readonly code: 'FLM4004'; readonly artifact: string }
/** FLM4005: `hydrate` saw an unknown snapshot version or a different compiler major. */
export class SnapshotVersionMismatchError extends FlammeRuntimeError { readonly code: 'FLM4005'; readonly found: number; readonly expected: 1 }
/** FLM4006: any store call after `client.dispose()`. Throws in every build. */
export class ClientDisposedError extends FlammeRuntimeError { readonly code: 'FLM4006' }
/** FLM4022: `hydrate` saw a snapshot whose scope differs from the cache's scope. */
export class SnapshotScopeMismatchError extends FlammeRuntimeError { readonly code: 'FLM4022'; readonly found: string | null; readonly expected: string }
/** FLM4023: `hydrate` rejected a snapshot exceeding size or depth limits. */
export class SnapshotLimitExceededError extends FlammeRuntimeError { readonly code: 'FLM4023'; readonly limit: SnapshotLimitKey; readonly actual: number; readonly max: number }
```

The compile-time errors (`CompileError`, `ConfigError`, `SchemaError`, `EmitError`, §4.9) are exported from
`@flamme-graphql/core`; `VizeSeamError` (§10.3) carries FLM2012 and is exported from `@flamme-graphql/vite`. No
runtime error class is thrown for a GraphQL `errors[]` payload: that is data, and it travels in
`QueryResult.errors` (§5.4). §5.5's `errors: [CacheMiss]` is the one exception and is a plain marker object,
not a class, because a `CacheOnly` miss is an expected state rather than a failure.

Three rules make the taxonomy usable:

1. **Never swallow**: a transport error is always in `errors`; the `throwOnError` plugin only decides whether
   the *promise* rejects, and it rejects only when `data` is null. A component can therefore always render
   something.
2. **Never guess**: FLM4002 (a parent did not spread the fragment) warns once per fragment key, not once per
   render, and names the fragment and the parent record id.
3. **Never leak internals to users**: the PoC's error view shows `errors[].message` verbatim. GraphQL
   messages from the fixture API are already user-facing (`No Pokémon found with id 152`), and a transport
   error is rendered as a generic "Could not load data" with the technical detail behind a disclosure.

### 12.2 Cache and masking misuse in detail

| Code | Trigger | Consequence if ignored | Detection |
|---|---|---|---|
| FLM4001 | a payload has no value for any configured key field | the record is unkeyed, so a later read misses it | dev warning; in production a `<type>:<typename>-<hash>` fallback id is used |
| FLM4002 | `useFragment` or `useFragments` is given a reference whose ` $fragments` lacks the fragment | the component (or matching list slot) receives `null` data | dev warning naming the fragment and the parent id; returns `null` (or a `null` slot) |
| FLM4003 | `@list` name with no registration (e.g. a hand-written artifact) | list operations are dropped | dev warning; the mutation still writes its payload |
| FLM4004 | `fetchNextPage` on an artifact with no `refetch` spec | no-op | dev warning; the returned promise resolves |
| FLM4005 | `hydrate` with an unknown snapshot version or a different compiler major | wrong data shapes | warning, the snapshot is ignored, the cache starts empty |
| FLM4006 | any store call after `client.dispose()` | a request that can never be delivered | throws in every build (`ClientDisposedError`) |
| FLM4007 | failed mutation rollback threw while clearing its optimistic layer | inconsistent optimistic state | dev warning; the layer is dropped directly |
| FLM4008 | same Flamme client installed into a second app on the server | cross-request SSR data leak | dev warning once per client |
| FLM4022 | `hydrate` snapshot scope differs from the cache's compatibility scope | stale or mismatched cache records | throws `SnapshotScopeMismatchError`, leaves cache untouched |
| FLM4023 | `hydrate` snapshot exceeds `DEFAULT_SNAPSHOT_LIMITS` or custom bounds | unbounded memory/CPU usage | throws `SnapshotLimitExceededError`, leaves cache untouched |
| FLM4024 | `@optimisticKey` confirmation left the key field unresolved or missing its temporary record | orphaned temporary id in cache | dev warning |

### 12.3 The PoC error view contract

`apps/pokedex/src/components/ErrorPanel.vue` is the single error surface:

```vue
<script setup lang="ts">
import type { GraphQLResponseError } from '@flamme-graphql/runtime'
const props = defineProps<{
  readonly errors: readonly GraphQLResponseError[] | null
  readonly retry?: () => void
}>()
</script>

<template>
  <Panel side="left" id="error">
    <Display message="Something went wrong." />
    <ul>
      <li v-for="(error, i) in props.errors ?? []" :key="i">{{ error.message }}</li>
    </ul>
    <button v-if="props.retry" @click="props.retry()">Retry</button>
  </Panel>
</template>
```

The route component decides which of the three states it is in:

| State | Condition | Rendered |
|---|---|---|
| Data | `data.species !== null` and `errors === null` | the species panel |
| Partial | `data.species !== null` and `errors !== null` | the species panel plus an inline warning row |
| Error | `data.species === null` and `errors !== null` | `ErrorPanel` with `errors[].message` and a retry that calls `refetch()` |

There is no separate "not found" row: the fixture answers `/152` with `{ "data": null, "errors": [{
"message": "No Pokémon found with id 152" }] }`, including for a nullable `species` field, because the
resolver throws a `GraphQLError` (`[pokedex-example-spec.md B feature 12, H.9]`). That lands on the
**Error** row, whose `ErrorPanel` renders `errors[].message` verbatim — the message already says
`No Pokémon found with id 152` and carries a GraphQL `path`, so a client-side special case would be dead
code and the `data: null, errors: null` combination is unreachable by construction (a GraphQL response
must carry one or the other). The integration test asserts the rendered text, not the branch
(§13.3, §13.4 step 6).

---

## 13. Testing strategy

Four layers, all in the scaffold's vitest projects (`core`, `runtime`, `vue`, `vite`, `router`, `cli`,
`pokedex`), with `moon run :test` as the gate (D10, REQ-1.3).

### 13.1 Unit (per package)

| Package | Covered |
|---|---|
| `core` | schema indexing (`possibleTypes`, key fields, `@key` merge), each of the six extraction steps, offset arithmetic for `<script setup>` after template content, the `pad` trap guard, `raw` printing and definition ordering, hashing (fixed vectors), fragment reachability, list pseudo-fragment generation, every FLM1xxx diagnostic, config defaults and precedence, deterministic re-emission |
| `runtime` | storage read/write, layer resolve and LIFO rollback, `computeKey`/`evaluateKey`/`computeID` precedence, masked reads, `@include`/`@skip` evaluation, structural sharing (`readFragment(key) === readFragment(key)`), registry refcounts and coalescing, `ListManager` (all six operations, layer-scoped), cursor handlers in both modes, `extractPageInfo`, stale manager, serialize/hydrate round-trip, GC pins, dedupe and request-id supersession, disposal stack ordering |
| `vue` (jsdom) | composable setup/teardown, reactivity granularity (one field write re-renders one component), fragment pending frames, pagination pending flags (and the absence of any other pagination entry point), `isPending` totality and frame recursion, SSR `renderToString` + hydrate, the leak test (mount/unmount N components, `cache.subscriptions.size` back to baseline). One test pins the `continue` consequence of §7.1/§8.7: with a document-level `@loading`, `isPending(species)` is `true` while `species` is a frame; after the species data resolves while `species.moves` is still a `@loading(count: 1)` frame, `isPending(species)` is `false` and `isPending(species.moves)` is `true` |
| `vite` | transform output for each surface, sourcemap position mapping, alias injection for both `resolve.alias` shapes, the two-plugin ordering, `hotUpdate` ownership/debounce/delete behaviour against a fake plugin context |
| `router` | adapter variables resolution, abort bridging, `QueryLoaderError`, prefetch dedupe |
| `cli` | exit codes, `check` writes nothing, `generate` byte-identical to the plugin driver |

Multi-client behaviour (§4.10) is covered at every layer: `@flamme-graphql/core` (the `clients` config, the
ownership diagnostics `FLM2006`/`FLM2007`, one generated tree per client, per-client persisted
manifests, IR tagged with its client), `@flamme-graphql/vue` (two clients in one container, per-client
hydration and durable snapshots, `bindClient`), `@flamme-graphql/router` (one composed document per client,
distinct names and hashes), `@flamme-graphql/vite` (one codegen pass over two schemas writing one route table)
and `@flamme-graphql/cli` (per-client reporting and allowlists). The worked example is
`apps/storefront`: two endpoints, one screen whose route chain spans both, and a test asserting one
navigation costs exactly two parallel requests.

### 13.2 Golden tests

Fixtures under `packages/core/test/golden/` hold byte-exact expected output for a small corpus (the PoC
documents plus synthetic cases for directives, abstract types, pagination and lists). The corpus is chosen so
that every semantic we copied from Houdini can be diffed against Houdini's own golden tests
(`selection_*.go`, `masking_test.go`) `[houdini-architecture.md B.4, OPEN QUESTIONS #2]`. Goldens cover: the
artifact `.ts` file byte-for-byte, the `raw` text, the `selection` tree, the emitted types, the generated
`tsconfig.json`, `manifest.json`, and a determinism check that compiling twice produces identical bytes.
Golden files are updated only by an explicit `--update` run, never silently.

### 13.3 Integration

* **Fixture API.** The PoC ships an **independently authored** fixture under `apps/pokedex/{server,data}`.
  The dataset is not vendored: `data/generate.ts` is a deterministic generator that produces the committed
  `data/dataset.json` from our own inputs (real species names and dex numbers, authored flavour text,
  synthesized types/stats/moves/evolution, sprite URLs only), so no all-rights-reserved dataset is copied
  into the repository. The SDL and resolvers in `server/` are an independent reimplementation of the same
  *shape* (the React branch's documents must validate against it), and relay-style cursor pagination
  (`server/connections.ts`) is our own implementation, not a copy of graphql-relay-js. What is preserved
  verbatim because the PoC spec depends on it: the schema and field names (§7.3/§14.1 and
  `research/pokedex-example-spec.md` D), the `species(id: Int!, delay: Int)` signature, the
  `No Pokémon found with id 152` error message, in-memory favourites, the GET + POST `{ data }` / `{ errors }`
  handler (`server/handler.ts`, `createGraphqlHandler()`), and a strict per-server `tsconfig.json` plus its
  own vitest project. In dev the app's `vite.config.ts` mounts `graphqlHandler` as connect middleware at
  `/graphql`; integration tests call `createGraphqlHandler()` directly through `fetch`-shaped requests, so
  the transport is exercised without a socket. `apps/pokedex/moon.yml` keeps a `typecheck-server` task
  alongside `codegen`.
* **Behaviour matrix.** Every PoC acceptance behaviour (1–7) has an integration test that asserts both the
  rendered output and the request count, using the mock transport for counting.
* **SSR.** A test renders the app with `renderToString`, serializes, hydrates into a fresh client, renders
  again, and asserts the two HTML strings are identical and that no request was issued on the client.
* **Cross-package.** The CLI and the Vite plugin generate the same tree for the same input (byte compare).

### 13.4 End-to-end

One browser smoke test (Playwright, via `playwright-cli`) against the built app with a request counter:

1. load `/` → the species named at dex 1 with its sprite, no error panel (real species names and dex
   numbers come from our generator, §13.3);
2. press next → dex 2 (Ivysaur), prev enabled; navigate back to dex 1 and press prev again → the control is
   disabled at dex 1;
3. move the pagination arrows up and down → each unique cursor requests at most once;
4. toggle the star → the star flips before the response resolves and the favourites bar gains the species
   with no additional request;
5. navigate to id 2 and back to id 1 → zero new requests for `Info`;
6. visit `/152` → the error panel shows `No Pokémon found with id 152`;
7. shimmers are present while `fetching`.

The same suite runs against a production build (`vite build` + `vite preview`), and the SPA build is built
twice, once under `vize()` and once under `@vitejs/plugin-vue` (D8, REQ-5.5). The preview server mounts the
same fixture through `configurePreviewServer`, so the smoke test is genuinely end to end (real HTTP, real
bundle) without depending on an external service.

### 13.5 Mock transport and public testing harness

Public server-free testing utilities ship as zero-production-byte subpath exports (`sideEffects: false`):

- `@flamme-graphql/runtime/testing`: `createMockClient` (a real `Client` wired to a deterministic mock transport supporting FIFO queues, dynamic handlers, fail-fast unmatched requests or explicit parking, `AbortSignal` propagation, `@defer` incremental parts, async-generator subscriptions, and full `reset()`), `mockFragment` (strict selection validation reusing pre-merge omission detection, cache normalization, and branded `$key` creation via `createFragmentRef`), and `requestLog` (DEV/test causal request trace logger capturing per-client correlation IDs, trigger causes, merged causes on deduped/batched requests, parent `after` links, and outcomes).
- `@flamme-graphql/vue/testing`: `mountWithFlamme` and `createFlammeTestingPlugin` (zero extra test dependencies; preserves caller-owned clients across `unmount()` unless `disposeClient: true`), plus re-exports of `createMockClient`, `mockFragment`, and `requestLog`.

Internal runtime tests also retain `packages/runtime/test/helpers/mockTransport.ts` for low-level transport tests:

```ts
// packages/runtime/test/helpers/mockTransport.ts
export interface MockResponse {
  readonly data?: Readonly<Record<string, unknown>> | null
  readonly errors?: readonly GraphQLResponseError[] | null
  readonly delayMs?: number
  readonly fail?: 'network' | { readonly status: number }
}
export interface MockTransport {
  readonly fetch: TransportFn
  readonly requests: readonly TransportRequest[]
  readonly inFlight: number
  respond(operationName: string, response: MockResponse | ((request: TransportRequest) => MockResponse)): void
  reset(): void
}
export function createMockTransport(): MockTransport
```

Runtime tests never touch the network (D10). The mock records every request, supports per-operation queued
responses, delays (for abort and supersession tests), failures (for the error taxonomy) and a signal-aware
rejection so abort tests assert an `AbortError` and that no state was written.

### 13.6 Mutation-testing spot checks

Mutation testing is a **spot check on the two riskiest modules**, not a gate (a full run costs more than the
suite it validates): `packages/runtime/src/cache/**` and `packages/core/src/compile/**`, run by
`pnpm mutation:spot` (Stryker) with these mutants required to be killed:

| Mutant | Killed by |
|---|---|
| Remove the `visible` check in a masked read | the masking test that reads a sibling fragment's field |
| Replace the `Object.is` identity gate with "always notify" | the granularity test (one field write re-renders one component) |
| Remove the refcount decrement on unsubscribe | the leak test |
| Swap `append` for `prepend` on an Infinite page | the pagination integration test |
| Off-by-one in `@loading(count:)` placeholder count | the shimmer test asserting exactly `n` placeholders |
| Skip the key-field injection | the FLM1005 diagnostic test and the `$result` golden |

A 60 % mutation score floor applies to those two directories when the check is run; a regression below it is
a release blocker.

### 13.7 Coverage policy

The `moon` `test` tasks that enable coverage report it per project, excluding generated code (`.flamme/**` is not in
`coverage.include`). The report has no minimum: a percentage counts the code that ran, not the results that
a test checked. The policies are:

* every FLM1xxx diagnostic has a test that asserts the code **and** the message prefix;
* every public export has at least one test that calls it (exported-but-untested is a review finding);
* no `istanbul ignore` / `v8 ignore` comments in `packages/*/src` without a linked justification in the PR;
* the PoC app is covered by its own project and its `main.ts` is the only excluded file.

Three scaffold gaps are fixed as part of this spec rather than worked around
(`research/scaffold-verification.md`):

| Gap | Fix (required for this strategy) |
|---|---|
| `vitest.config.ts` enables `typecheck` for `core` without `typecheck.tsconfig`, so vitest runs `tsc` against the empty root `tsconfig.json` and type tests silently pass (BLOCKER 1) | add `tsconfig: \`${dir}/tsconfig.json\`` to the `project()` typecheck block; assert the fix with one deliberately wrong `expectTypeOf` in CI |
| no Vue plugin in the vitest config and no `@vue/test-utils`, so no SFC can be imported in a test (MAJOR 5) | `plugins: [vue()]` on the root `defineConfig` (project entries use `extends: true`) and `@vue/test-utils` in root devDependencies |
| `.vue` files are invisible to the app's coverage report (BLOCKER 2) | extend the app's coverage include to `src/**/*.vue` |

Type-level assertions do not rely on vitest alone: `moon run :typecheck` (`vue-tsc` for the app, `tsc` for
packages) is the authority, and a `test/types/` fixture per package is compiled by it, so a broken
`ArtifactData`/`ArtifactInput`/`ArtifactKey` inference fails the gate even if the vitest typecheck path
regresses again.

### 13.8 Documentation deliverables (REQ-5.3)

The documentation is the Flamme app in `apps/docs`, not a VitePress site. Its pages are the markdown
under `apps/docs/content/` (`getting-started.md`, `fragments.md`, `cache.md`, `ssr.md`,
`api-reference.md` and `limitations.md`), read through the app's own compiler, routes and cache.
`limitations.md` states the v1 limitations of §14.3 verbatim (fragment-level pagination rejected with
FLM1008, the reserved directive list, no `@defer`/`@stream`, no persisted-query manifest, no editor
language-service plugin) so a reader never has to infer them from an error message. The app builds and
checks itself through its own moon tasks (`docs-app:content`, `docs-app:typecheck`, `docs-app:test`,
`docs-app:build`), and `moon run docs-app:serve` serves the built site. Every code block that is claimed to run is extracted from a file under
`apps/pokedex/src` or `apps/pokedex/test` and is compiled by `moon run pokedex:typecheck` and exercised by the
tests in §13.3; a code block that cannot be traced to a test file is not allowed in the documentation. This is the
mechanical half of REQ-5.3 ("runnable examples that are executed by tests").

---

## 14. Deviations from the Houdini example

Two kinds of deviation are listed together because a reviewer needs one place to check them: deviations from
the `HoudiniGraphql/intro` example (allowed only where the example depends on SvelteKit or React specifics,
per D11) and deliberate departures from Houdini's own implementation where `decisions.md` chose differently or
where Houdini's runtime and type generator disagree.

### 14.1 Framework-specific replacements (allowed by D11)

| # | Example (React/Svelte) | PoC (Vue) | Justification |
|---|---|---|---|
| 1 | SvelteKit `+page.js` load / React adapter route props | `@flamme-graphql/router` `queryLoader` + `useQuery` in the component | D9: vue-router data loaders are the supported seam; the loader seeds the cache and the component reads it |
| 2 | React `<Link to params disabled>` | `RouterLink` plus a 20-line `NavLink.vue` that suppresses navigation when `disabled` | No Vue equivalent ships the `disabled`-that-still-renders behaviour; the semantics (PoC behaviour 2) are preserved |
| 3 | `const [toggleFavorite, pending] = useMutation(doc)` (React tuple), `new ToggleFavoriteStore()` (Svelte) | `const { mutate, pending, errors } = useMutation(doc)` | Vue has no tuple-destructuring idiom; `errors` is needed by the error view and a tuple would have to grow a third slot |
| 4 | `useFragment(value, doc)` returns a value; Svelte wraps in `$derived` | `useFragment(() => props.species, doc)` returns `{ data, pending }` and watches the reference | Prop identity changes are a `watch`, which is strictly simpler than React's rules-of-hooks workaround `[houdini-architecture.md H item 3]`; `pending` is needed because a required brand forbids passing a loading frame |
| 5 | Route query props (`PageProps`) in React, store class + `load_Info` in Svelte | `useQuery` with a reactive variables getter | The only Vue-idiomatic option; `keepPreviousData` reproduces the React behaviour the shimmers depend on |
| 6 | `Info$handle.loadNext()` (React) / `Info.loadNextPage()` (Svelte) | `loadNextPage()` on the `useQuery` handle | One spelling; pagination belongs to the query that owns the connection (§8.3) |
| 7 | SvelteKit `throw error(400, …)` / React `+error.tsx` | `ErrorPanel.vue` + the three-state contract of §12.3, plus `router.onError` | SvelteKit's error boundary does not exist in a Vite SPA |
| 8 | Layout query (`+layout.gql` in React) vs everything in `Info` (Svelte) | React's split: `Info`, `Favorites` (layout), `ToggleFavorite` | D11 names the same three operations; the split is what makes the favourites bar outlive navigation, which PoC behaviours 5 and 7 depend on |
| 9 | Svelte schema has no `delay`; React's does | `delay: 500` kept in the fixture SDL and used by `Info` | PoC behaviour 6 requires *visible* shimmers; without a delay the local API answers inside one frame |
| 10 | SvelteKit SSR of `Info` | SPA PoC plus a Vite SSR entry and an SSR smoke test | A full SSR dev server is out of scope for the PoC; REQ-3.4 is still verified end to end (§13.3) |

### 14.2 Deliberate departures from Houdini's implementation

| # | Houdini | This spec | Justification |
|---|---|---|---|
| 11 | `.houdini/` + `$houdini` | `.flamme/` + `$flamme` | `$graphql` collides with the ubiquitous local `graphql` binding and `.graphql/` with the document extension `[extraction-and-vite.md §Naming convention]` |
| 12 | `kind: 'HoudiniQuery' \| …` | `kind: 'query' \| 'fragment' \| 'mutation' \| 'subscription'` | D2 specifies the lowercase union |
| 13 | Artifacts are `.js` + `.d.ts` on the JS path (`.ts` on the Go path) | one `.ts` per artifact, no `.d.ts` | D2, REQ-1.2; one file keeps the generated tsconfig wiring simple |
| 14 | `pluginData: Record<string, any>` | `Readonly<Record<string, unknown>>` | REQ-1.5 forbids `any` in a public type |
| 15 | Fragment argument values serialize to nested GraphQL AST nodes (`{"kind":"Variable","name":{"kind":"Name","value":"x"}}`) | `GraphQLValue` with `name` as a string | No consumer of the artifact needs the nested `Name` node; the flat form is smaller and directly usable |
| 16 | `input.defaults` holds stringified value nodes | plain JSON | The runtime applies defaults directly; a value node would have to be decoded first |
| 17 | A document-level `@loading` marks every field `kind: 'value'` | composites with a selection get `kind: 'continue'`, leaves get `'value'` | Houdini's runtime then replaces a composite with a `Pending` symbol while its own loading *type* generator emits a nested object shape for the same document; the two disagree. We resolve in favour of the type shape, which is what the example components are written against (they check `isPending(species)` and then read `species.pokedexNumber`) |
| 18 | `$input` marks a variable optional only when its type is nullable | a variable **with a default** is optional | The artifact carries the default and `marshalInputs` applies it, so requiring it at the call site is wrong; `$id: Int! = 1` becomes `readonly id?: number` |
| 19 | a trailing `"HoudiniHash=<hash>"` string statement | **no trailer at all**; the artifact ends with the type exports | Verification showed Houdini's trailer has no reader in its current pipeline (legacy build stats only) `[verification-findings.md §1]`. Keeping a look-alike would be cargo cult; `hash` + `manifest.json` carry the same information and HMR uses module invalidation plus the custom artifact event (§4.8, §10.7) |
| 20 | Extraction matches the identifier text `graphql` (and deliberately matches inside string literals) | the tag is ours only when `graphql` resolves to an import from `$flamme` | Houdini needs a golden parity test between two extractors precisely because text matching drifts `[extraction-and-vite.md F risks 1, 14]` |
| 21 | Cache keys are config-only | `@key` schema directive, config, then `defaultKeys` | D4 names a `@key` directive; a schema is a better home for identity than a compiler config |
| 22 | Multiple `@paginate` fields are implicitly limited by the singular `refetch` block | more than one is FLM1009 (error) | An implicit limitation surfaces as a silently wrong refetch path; we make it explicit |
| 23 | `@plural`, `@refetchable`, `@session`, `@endpoint`, … are implemented | reserved and rejected with FLM1008 | An unimplemented directive that changes selection must not be dropped; failing loudly is the whole point of a compiler (D8's argument, applied to documents) |
| 24 | Load-time hashing plus a persisted-query manifest | artifact `hash` is emitted but no manifest in v1 | The hash is the enabler; a persisted-query manifest needs a server contract the PoC does not have |
| 25 | Fragment handle type is `{ input?/result }` / `{ shape?, " $fragments" }` with an *optional* `never` brand | `Artifact<K, $data, $input, $key>` with a **required** brand and a concrete `<Name>$key` alias whose type is a plain object shape | Measured on `@vue/compiler-sfc`: `defineProps<{ species: FragmentType<X> }>()` is silently degraded to `{ type: null }`, and a top-level conditional type in `defineProps<…>()` hard-fails, while the `$key` alias compiles to `{ type: Object }`. gql.tada's required brand is also the only one that `{}` cannot satisfy `[fragments-first-class.md E.2; vue-graphql-prior-art.md C, D2; decisions.md D3]` |
| 26 | `$unmasked` exists for operations; fragments read `$data` | same, plus `$data` carries `LoadingType | T` per field | A fragment read can mix a loaded field with a pending one (SSR hydration plus a later page append), which a single `normal \| loading` union cannot express |
| 27 | Dedupe cancels only under `@dedupe(cancelFirst: true)`; sharing is implicit | sharing is the default and is specified; cancel requires `@dedupe(cancelFirst: true)` | Sharing is what REQ-2.5 asks for ("request deduplication"); cancelling is the exception |
| 28 | React-shaped SSR streaming hydration | `createFlamme` per request + `serialize()`/`hydrate()` + a synchronous hydrate before mount | Houdini prescribes no SSR contract for a non-React host `[houdini-architecture.md OPEN QUESTIONS #7]`; D6 fixes ours |
| 29 | `graphql()` typed by one injected overload per document | a keyed `DocumentMap` lookup | Overload tables do not scale and their own generator warns about signature length `[extraction-and-vite.md F risk 11]` |
| 30 | A list fragment's entry type is inferred from the list field | same, and `X_toggle`/`X_insert`/`X_remove` are validated against registered lists (FLM1016) | Silent no-op list mutations are the failure mode the PoC's behaviour 5 would mask |
| 31 | `<gql>`-block operations were removed in favor of `+page.gql` for route queries; component fragments are supported in both colocated `.gql` files and `<fragment lang="graphql">` / `<fragment lang="gql">` SFC blocks (operations inside `<fragment>` are FLM1027) | `@vue/content-mapper` supports pure `VueCodegenPlugin` extensions (`@flamme-graphql/content-mapper/vue-plugin`) that type `<fragment>` blocks directly in TypeScript 7.1 against `schema.graphql`, while route queries stay in `+page.gql` (§4.2, §9.3) |
| 32 | D9 sketches `queryLoader(artifact, vars)` | `queryLoader({ client, artifact, variables, policy })` | A loader runs during navigation, outside any component, so it has no injection context; the client must be passed explicitly, and an options object keeps room for `enabled`/`policy` without a fourth positional argument. **Needs a `decisions.md` D9 amendment** (the required wording is in `research/spec-revision-report.md`); D9 is binding and this row is not an amendment by itself |
| 33 | `houdini-architecture.md` states the paginated-fragment refetch path keys on a `*$PaginationQuery` fragment name | the suffix is `_Pagination_Query` (`FragmentPaginationQueryName = name + suffix`) | The two research reports contradict each other; the verification pass resolved it in favour of `fragments-first-class.md` and made it binding in D2. Reserving the name now (FLM1008) means enabling fragment pagination later changes no generated path |
| 34 | The example sets `types: { SpeciesMove: { keys: ['name'] } }` and the pokedex report calls it required for correct move paging | reproduced verbatim in `flamme.config.ts`, documented as a **verified no-op**, and load-bearing nowhere | `SpeciesMove` has no `name` field and no document selects one (`verification-findings.md` §2). Keeping the entry preserves example fidelity; the non-`id`/composite key mechanism it exercises is implemented and unit-tested independently, and pagination correctness rests on the cache-key and page-cache design of §6.8, not on this entry |
| 35 | `isEmbedded()` is a runtime check on a payload with no lookup keys | the same rule is **static and compile-time** (§4.5.1): a type is embedded when no key field is *available* for it from `@key` / `config.types` / `defaultKeys`, and the compiler then injects no key field and the runtime writes it inline | Houdini decides inline-vs-record while walking a payload (`cache/index.ts:1525-1530`); we decide it once per schema type so the invariant is visible in the artifact and in `manifest.json`, and so an embedded type can never be *accidentally* given a record id. The observable behaviour (no record, no FLM1005, inline storage) is the same |
| 36 | The selection's field type carries no modifiers; Houdini reads the schema node where it needs list-ness | `FieldSpec.modifiers` stores the full type string (`[Species!]!`) alongside the stripped `type` | Three consumers need list-ness and depth without a schema: `@loading(count:)`'s `depth` (§7.2), the generated array types (§9.2) and the connection storage rule (§6.4). Re-deriving it would mean shipping a schema to the browser or re-parsing `raw` |
| 37 | Houdini emits a loading *type* variant per field and marks frames at runtime only | every generated composite carries the type-level `' $loadingFrame'` discriminant (`undefined` loaded, `true` on a frame), and `isLoaded` narrows on it | The pre-review shape made the parent→child handoff a vue-tsc error (TS2322, review F4) because a union of a loaded object and a frame has no discriminant. The key is type-only: the runtime keeps its non-enumerable symbol and never reads the key (§8.7) |
| 38 | `@arguments`/`@with` (Houdini's directives, replaced here by the fragment-arguments RFC syntax) clone the fragment per argument set, `<Name>_<murmur base62>`, and each clone is a document with its own artifact `[houdini-architecture.md C]` | the clone, `<Name>_<FNV-1a base36>` (§4.6), exists only in the printed `raw`; the artifact keeps the fragment's name, records the binding on the spread, and the reference carries it | The reader reads through the fragment's own artifact with the reference's variables, so a per-binding artifact would be a second copy of the same selection. Keying the cache subscription by the binding (§6.6) is what keeps two bindings independent |
| 39 | no aliased spread: one record carries one binding of a fragment | `@as(name:)` makes a second binding its own reference, and the aliased clone aliases its binding-specific fields on the wire (§7.15) | fate's `alias(View)` and Relay's `@alias`; without it a component cannot show one field under two argument sets from one parent |
| 40 | `@include`/`@skip` on a spread only gate the server's fields; the reference is still written | the reference is `undefined` when the condition excludes the spread, even with the data cached (§7.6) | fate's `when(cond, alias(View))`: an excluded branch reads and subscribes to nothing, and the type says it may be absent |

### 14.3 v1 limitations (declared, user-visible)

These are accepted gaps, not oversights. Each one is either a compile error with its own code or a warning,
and each is restated in `apps/docs/content/limitations.md` (§13.8) so users meet them in prose before they meet them in an
error message.

| Limitation | Behaviour in v1 | Why, and what it would take |
|---|---|---|
| **Fragment-level pagination** | `@paginate` inside a `fragment` definition is rejected at compile time with **FLM1008** and the message names the companion document it would generate (`<FragmentName>_Pagination_Query`, §7.3). Query-level pagination is fully supported, which is what the PoC uses | A paginated fragment needs a generated companion query artifact, a per-array-slot subscription, and a page store composable. The naming decision is fixed now so enabling it later changes no generated path or type name |
| Editor language-service plugin | not shipped; `vue-tsc` and `vize check` are the type authorities | `vue-tsc` ignores `compilerOptions.plugins`, so an editor-only mechanism is invisible to CI (D7, `[extraction-and-vite.md D.2]`) |
| `@defer` / `@stream` | `@defer` (server multipart, client-mode companion, targeted per-occurrence retry, and streaming SSR via `@flamme-graphql/vue/ssr` and `@flamme-graphql/nuxt`) and `@stream` (client delivery and incremental `initialCount` + `streamItems` SSR streaming via `SerializedStreamPatch`) are supported | Complete across client, Vue SSR, and Nuxt 5 streaming SSR |
| Persisted-query manifest | not emitted; `hash` is on every artifact and in `manifest.json` | Needs a server-side contract the PoC does not have; the enabling identifier is already in place (§4.6) |
| Reserved directives | the set in §7.11 is rejected with **FLM1008** | Each one changes what data is fetched or written; silently ignoring it would under-fetch |
| Second cache backend | none; `InMemoryStorage` only | The storage interface is internal so a backend can be added without touching the cache facade (§6.1) |
| Devtools | shipped in `@flamme-graphql/vue` (`setupFlammeDevtools`, enabled automatically in dev via `createFlamme` and `@flamme-graphql/nuxt`) | Inspects normalized cache records, `Base`/`Optimistic`/`Local` layers, active queries/fragments/subscriptions, recent operations, and `@flamme-graphql/local` outbox state; tree-shaken to 0 bytes in production builds |

---

## 15. Traceability matrix

Every REQ id, the section that satisfies it, and the package that implements it. "PoC-n" refers to the
numbered behaviours in `requirements.md`'s acceptance test.

### 15.1 Requirements

| REQ | Satisfied by | Package(s) |
|---|---|---|
| REQ-1.1 proto/moon/pnpm monorepo | §2.3, §10.6 | all (scaffold) |
| REQ-1.2 TypeScript only | §3.1 (artifacts are `.ts`), §2.3 | core, vite, cli |
| REQ-1.3 TDD red-green | D10 and REQ-1.3 itself (a `test:` commit preceding the `feat:` commit in the slice branch history); §13 defines what each slice's tests cover | all |
| REQ-1.4 lint/typecheck/test/build gates | §10.6 (the `lint` task, `deps: ['~:codegen']` and the `build` deps chain), §13.7 (coverage) | all |
| REQ-1.5 strict TS, no `any` in public types | §2.3 (the scaffold's `tsconfig.base.json` plus the `.oxlintrc.json` rules), §2.4 (the **generated** tsconfig), §3.2, §9.1 | core, runtime, vue, vite, router, cli |
| REQ-2.1 compiler-first extraction | §1.2, §4.2–§4.3, §10.1–§10.2 | core, vite, cli |
| REQ-2.2 fragments first-class and colocated | §4.4, §3.4, §8.4; fragment-level **pagination** is a declared v1 limitation (§14.3, FLM1008) pending the REQ-2.2 amendment | core, runtime, vue |
| REQ-2.3 runtime-enforced masking | §6.4 (`mask`/`visible`), §8.9 | runtime, vue, core |
| REQ-2.4 normalized cache, `@key`, fragment-granular subscriptions, no over-invalidation | §6.1, §6.3, §6.6, §6.12 | runtime |
| REQ-2.5 lifecycle flags, dedupe, abort, refetch on invalidation | §5.4, §5.6, §6.9, §6.12 | runtime |
| REQ-2.6 optimistic mutations and cache mutations with rollback | §6.2, §6.7, §8.5 | runtime, vue |
| REQ-2.7 cursor pagination without refetching loaded pages | §6.8, §7.3, §8.3 | runtime, vue, core |
| REQ-2.8 end-to-end type safety incl. abstract narrowing | §9.1, §9.2, §3.3 | core, runtime |
| REQ-2.9 plugin/extension seams without forking | §4.1.2 (compiler hooks), §5.2 (`ClientPlugin`), §5.8 (`createQueryLifecycle` + `ClientConfig.lifecycle`), §7.11 (reserved set), §2.2 (dependency rules) | core, runtime |
| REQ-3.1 idiomatic composables in `<script setup>` and plain setup | §8.3–§8.8 | vue |
| REQ-3.2 granular reactivity | §6.5, §8.2 | runtime, vue |
| REQ-3.3 correct teardown, scope-aware, no listener leaks | §8.10, §5.3, §5.7 | vue, runtime |
| REQ-3.4 SSR-safe, serializable, no cross-request leakage | §8.1, §8.11, §6.10 | vue, runtime |
| REQ-3.5 Vize integration with an explicit seam or fallback | §10.3, §10.4 | vite |
| REQ-4.1 vue-router loader integration | §11 | router |
| REQ-4.2 xstate/Effect verdict recorded with evidence | D5 in `decisions.md`; the seam is §5.8's `QueryLifecycle` + `createQueryLifecycle` + `ClientConfig.lifecycle` (a real injection point, not only an interface) | runtime (no new dependency) |
| REQ-4.3 rstore verdict recorded | D4 in `decisions.md`; adopted ideas in §6 intro and §5.2/§6.2/§6.6 (layers, field-level tracking, the `commit`/`signal` transport hook, layer-scoped mutations) | runtime |
| REQ-4.4 gql.tada / codegen fragment ideas evaluated | §8.9 (required brand, concrete key), §14 rows 25–26 | vue, core |
| REQ-5.1 `spec/spec.md` | this document | n/a |
| REQ-5.2 `spec/decisions.md` | `decisions.md` (D1–D11) | n/a |
| REQ-5.3 documentation with runnable examples | §13.8 | apps/docs + pokedex |
| REQ-5.4 working PoC at `apps/pokedex` | §11.1, §14.1, §13.3 | pokedex |
| REQ-5.5 PoC verified end to end (dev, build, browser) | §13.4 | pokedex, vite |
| REQ-6.1–REQ-6.3 process | not a design concern; gates in §10.6 and §13 | n/a |

### 15.2 PoC acceptance behaviours

| # | Behaviour | Section | Automated by |
|---|---|---|---|
| 1 | `/` shows name, dex number, flavour text, front sprite; ids outside 1..151 show `No Pokémon found with id 152` | §3.3 (`Info` selects all four fields plus `...SpriteInfo`), §8.3, §12.3 | §13.3 fixture API; §13.4 steps 1 and 6 |
| 2 | prev/next navigation, prev disabled at id 1 | §8.3, §14.1 row 2 | §13.4 step 2 |
| 3 | evolution chain up to 3 forms with placeholders | §3.3 (`evolution_chain { id ...SpeciesPreview }`), §4.4 (nested fragments), §8.4 | §13.3 (fixture data); §13.4 step 7 |
| 4 | moves one per page with working arrows; fetched pages not refetched | §3.3 (`moves(first: 1) @paginate(mode: SinglePage)`), §7.3, §6.8, §6.8.1, §8.3 | §13.4 step 3 (request count per cursor) |
| 5 | optimistic favourite toggle; favourites bar updates live with no refetch | §8.5, §6.7, §6.2, §6.12 rule 5 | §13.4 step 4 |
| 6 | shimmers instead of layout jumps while pending | §7.1, §7.2, §3.3 (`moves` `edges @loading(count: 1)`), §8.7 | §13.4 step 7 |
| 7 | navigate away and back with no duplicate network requests | §5.6, §6.9 | §13.4 step 5 |
| — | fragment structure `Info → SpriteInfo`, `Info → evolution_chain → SpeciesPreview → SpriteInfo`, `Info → moves.edges.node → MoveDisplay`, `ToggleFavorite → FavoriteSpecies_toggle` | §3.3 (the document and its four artifacts), §4.4, §7.4 | §13.2 golden corpus |
| — | directives `@loading`, `@loading(count:)`, `@paginate(mode: SinglePage)`, `@list(name:)` | §7.1–§7.4 | §13.2, §13.6 |
| — | cache key override `SpeciesMove: { keys: ["name"] }` | §6.3, §4.1 | §13.1 (core + runtime; the override is reproduced for fidelity and is a **verified no-op** in the example, `verification-findings.md` §2, so no PoC behaviour depends on it) |
| — | fragment pagination naming fixed as `<FragmentName>_Pagination_Query` | §7.3 | reserved (FLM1008) |

---

## 16. Multiple clients: acceptance

| # | Behaviour | Where it is verified |
|---|---|---|
| MC1 | `clients` resolves one schema source, one set of ownership globs, one scalar/type map and one generated tree per client, and rejects a top-level schema/glob beside it | `packages/core/test/multi-client.test.ts` |
| MC2 | A document is validated against its own schema only; a field that exists in the other schema fails the build | `packages/core/test/multi-client.test.ts`, `packages/vite/test/multi-client.test.ts` |
| MC3 | A document no client claims is `FLM2006`; one two clients claim is `FLM2007` | `packages/core/test/multi-client.test.ts` |
| MC4 | The generated tree has per-client barrels, `clients.ts` (`ClientName`), one root tsconfig, merged ambient declarations and an aggregate manifest; every artifact carries `client` | `packages/core/test/multi-client.test.ts` |
| MC5 | Each client owns one cache, one durable snapshot (key namespaced by client), one offline queue and one subscription transport; a snapshot never crosses a schema | `packages/vue/test/multi-client.test.ts` |
| MC6 | `useQuery(Artifact)` resolves the client from the artifact; the per-client barrel binds the composables and refuses a foreign artifact | `packages/vue/test/multi-client.test.ts` |
| MC7 | SSR serializes and hydrates one payload per client, and `ready` waits for all of them | `packages/vue/test/multi-client.test.ts` |
| MC8 | Composition is per client: one composed document per (record, client), with the client in the name and hash | `packages/router/test/compose-documents.test.ts` |
| MC9 | A navigation whose chain touches both clients costs two parallel requests, and the route table binds each loader to its document's client | `packages/vite/test/multi-client.test.ts`, `apps/storefront/test` |
| MC10 | `--persisted` writes one allowlist per endpoint, and the per-client tree keeps its own manifest | `packages/core/test/multi-client.test.ts`, `packages/cli` |
| MC11 | The worked example: two endpoints, one screen composing both, verified end to end | `apps/storefront` |
| MC12 | A single-schema project's tree, output and API are byte-for-byte unchanged | the whole existing suite, plus `packages/core/test/golden` |
