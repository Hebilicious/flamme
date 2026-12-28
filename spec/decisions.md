# Design decisions (orchestrator-owned, binding)

Each decision names the evidence in `research/`. Slice authors must follow these; deviations need a
reviewed amendment here.

## D1. Scope and naming

- Package scope `@flamme/*`. Packages: `core` (compiler + IR + artifact emitter), `runtime`
  (client, cache, stores, plugins), `vue` (composables + app plugin), `vite` (plugin/codegen),
  `cli` (`generate`), `router` (vue-router data-loader adapter). App: `apps/pokedex`.
- Generated tree lives in `.flamme/` at the app root; the public document alias is
  `$flamme`, wired by a `paths` entry in the generated `.flamme/tsconfig.json` (which the
  app's tsconfig extends) plus a Vite resolve alias. `$graphql`/`.graphql/` are rejected: they
  collide with the ubiquitous local `graphql` import and the `.graphql` document extension.
- Dependency direction: `runtime` owns the artifact/runtime **types**; `core` imports them
  **type-only**; `vue`/`router` depend on `runtime`; `vite`/`cli` depend on `core`. `runtime` never
  imports `core`, and `vue` never imports `core`.
- The library is a **from-scratch TypeScript implementation** of the Houdini model. Houdini's own
  compiler is ~57k LOC of Go with a SQLite DB and a child process (`research/houdini-architecture.md`,
  OPEN QUESTIONS #1); porting it is out of scope, and depending on it contradicts REQ-1.2 and REQ-2.9.
  We copy the **model** (artifact format, pipeline, cache semantics, masking) and the ideas, not code.

## D2. Artifact format

Adopt Houdini's artifact shape, including the `" $fragments"` marker key with its leading space and
the `{ parent, variables }` reference payload (`research/houdini-architecture.md` B.4/B.5,
OPEN QUESTIONS #4). Rationale: the whole fragment-masking mechanism is built on this one channel;
keeping it identical means Houdini's documented semantics transfer directly and reviewers can diff
our artifacts against Houdini's golden files.

- `kind: 'query' | 'fragment' | 'mutation' | 'subscription'`, `raw` (operation + all transitively
  referenced fragments, printed, sorted by name), `hash` (**sha256 of `raw` exactly as stored,
trailing newline included; no `trim()`**, so emitter, CLI, plugin and tests hash identical bytes),
`selection`,
  `rootType`, `stripVariables`, `pluginData`.
- Selection tree carries `fields`, `fragments`, `keyRaw`, `type`, `directives`, `visible`,
  plus our `pagination`, `list`, and `loading` metadata.
- Artifacts are emitted as **`.ts`** (not `.js` + `.d.ts`): the repo is TypeScript-only (REQ-1.2) and
  a single file per artifact keeps the generated tsconfig wiring simple.
- Every composite selection gets `__typename` and the key field injected, exactly as Houdini does.
- Paginated-fragment clones use Houdini's `_Pagination_Query` suffix
  (`research/verification-findings.md` corrects the `$PaginationQuery` form).

## D3. Fragment masking

- Runtime masking, enforced by construction: `cache.read({ mask: true })` returns **only** the
  parent's own selected fields plus the ` $fragments` marker. Fragment fields are absent from the
  returned object, so a parent cannot read them even if the payload has them (REQ-2.3).
- A fragment composable reads the fragment's own masked selection from the cache at
  `ref.parent`, subscribing at fragment granularity, and returns `null` when the parent did not
  spread the fragment.
- Loading state rides on a `Pending` sentinel class so `isPending(value)` can detect it
  recursively at any depth, including inside arrays (`@loading(count: n)` produces `n` sentinels).
  The type-level brand from Houdini (`{ readonly "expected a X fragment spread"?: never }`) is
  reproduced in the generated types.
- **Vue-specific type requirement** (measured, `research/vue-graphql-prior-art.md` C): every fragment
  artifact additionally emits a `$key` alias whose type is a plain object shape, not a
  conditional/mapped type. `@vue/compiler-sfc` silently degrades
  `defineProps<{ species: FragmentType<X> }>()` to `{ type: null }`, and a top-level conditional type
  in `defineProps<...>()` hard-fails; a `$key` alias compiles to `{ type: Object }`. Components
  declare `defineProps<{ species: SpriteInfo$key }>()`.
- **Loading frames carry the brand** (added after the spec review's F4): a `@loading` frame for a
  spread field also carries that field's ` $fragments` refs, so both branches of a loading union are
  assignable to the child's `$key` prop while a raw unmasked object (which has no ` $fragments`) is
  still rejected. `isPending<T>(value: T): value is T & LoadingType` is a real predicate for leaf
  fields; `isLoaded<T>(value: T): value is LoadedBranchOf<T>` narrows a result or field union to its
  loaded branch. Both are total. Every generated composite also carries the type-level
  `' $loadingFrame'` discriminant (`undefined` when loaded, `true` on a frame), which is what makes
  `isLoaded` decidable. The PoC snippet typechecks under `vue-tsc` with no cast. This is a *type-level*
  exception only; the runtime masking rule above is unchanged.
## D4. Cache

- Custom normalized cache. **rstore is rejected** as the cache layer
  (`research/router-loaders-and-rstore.md` D): it cannot express fragments, masking, or cursors, and
  adopting it inverts inference to schema-first. Three rstore ideas are adopted: cache layers for
  optimistic writes, field-level read tracking, and transport hooks with `setResult`/`abort`.
- Structure: `InMemoryStorage` of `Record<key, Record<field, value>>` + type/id indexes; layers as
  a stack for optimistic writes with LIFO rollback; `ListManager` for `@list(name:)`;
  `StaleManager` for `@cache`/invalidation; subscription registry keyed by canonical fragment key
  with refcounting and microtask-coalesced notification; copy-on-write structural sharing so
  unchanged subtrees keep identity (`research/vue-reactivity-ssr.md` B.4, E.1).
- Keys: `Type:id` by default, `id` on the type, overridable per type via config or the `@key`
  directive. The compiler must support non-`id` key fields and composite keys. Note the verified
  correction (`research/verification-findings.md`): the example's
  `types: { SpeciesMove: { keys: ['name'] } }` config is a **no-op** there, because `SpeciesMove` has
  no `name` field and no document selects one. We reproduce the config in the PoC for fidelity but
  must not claim it changes behaviour, and must not build the pagination story on it.

- **Embedded types** (added after the spec review's F1): a composite type with no key field available
  (no `id`, no config `types[...]` entry, no `@key`) is **embedded**. It is stored inline in its
  parent record, is never given a record key, and is exempt from the "no key field" diagnostic;
  that diagnostic fires only when a type declares or is configured with keys the selection cannot
  provide. This is Houdini's `isEmbedded()` rule and it is what makes the PoC schema (which has
  `SpeciesSprites`, `SpeciesMove`, `PageInfo`, the connection and edge types, and the mutation
  outputs without ids) representable at all. A connection under `@paginate`/`@list` whose element type is embedded still
gets its own record (`<Type>:<parentId>:<keyRaw>`) so pages and list membership stay addressable.

## D5. Query lifecycle

- **Hand-rolled reactive store. xstate and Effect are rejected** as runtime dependencies
  (`research/xstate-effect.md` F). The PR that motivated the suggestion is open, unmerged,
  unpublished (`@xstate/effect` is not on npm), targets `xstate@6.0.0-alpha` + `effect@4.0.0-rc`,
  and its snapshot restore (SSR) is explicitly unbuilt. Houdini itself depends on neither.
- Adopted _ideas_: `AbortSignal` threaded from teardown into `fetch`; monotonic request ids so a
  superseded response is dropped; a LIFO disposal stack; result **flags** (`fetching`, `partial`,
  `stale`, `errors`, `data`) rather than a state enum; path-based test helpers for the pagination
  and optimistic-mutation state space.
- The lifecycle sits behind an interface (`QueryLifecycle`) so an `@flamme/xstate` package can
  be added later without touching the cache (REQ-2.9). `fetch` stays injectable as
  `(vars, signal) => Promise<TData>`.
- Pipeline: `start | beforeNetwork | network | afterNetwork | end` in a forward/backward pass over
  plugins, with `setup: true` skipping straight to the backward pass (Houdini's model,
  `research/houdini-architecture.md` E.1). `silenceEcho` suppresses re-notification when a
  pagination request only touches an existing page.

## D6. Vue reactivity bridge

Adopt the hybrid (design c) from `research/vue-reactivity-ssr.md` E:

- The cache is plain TypeScript, never `reactive`/`ref`-wrapped, created per app/request inside a
  detached `effectScope`, reached from components via `inject` on a symbol.
- Cache owns the subscription registry; composables hold one `shallowRef` snapshot written from the
  cache callback, seeded synchronously at setup (Vue pauses tracking around `setup()`, and a
  `shallowRef` source sets `forceTrigger`, both verified in source).
- Granularity comes from `computed` selectors gated on identity, plus structural sharing.
- Teardown via `onScopeDispose`; detached use registers with `client.retain` and is disposed with
  the client.
- SSR: `createFlamme()` per request → detached scope → `app.provide` + `app.onUnmount(dispose)` →
  `client.serialize()` into the payload after render → client hydrates synchronously before
  `app.mount()`. `toRaw` before serializing; never a module-level cache (pitfall 1).

## D7. Compiler and build integration

- Zero-config TypeScript: **on-disk artifacts + generated `tsconfig.json` that the app `extends`**
  (`research/extraction-and-vite.md` D.4). No tsserver language-service plugin in v1: `vue-tsc`
  ignores `compilerOptions.plugins`, so any editor-only mechanism is invisible to
  `moon run :typecheck` (D.2).
- The Vite plugin writes the generated tree in `configureServer` and `buildStart`; the CLI does the
  same for CI. moon wires `typecheck: deps: ['~:codegen']` and lists the generated dir as a literal
  input, because moon's default `vcs` hasher cannot see a gitignored directory, and `outputs`
  hydration deletes non-matching files so the output glob must cover the whole generated tree
  (`research/extraction-and-vite.md` E.4).
- Extraction follows the verified six-step algorithm (appendix of the same report): walk → extract
  offsets → Babel scan for `graphql` tagged templates → parse/validate/name → emit artifact → rewrite
  the tag to an artifact import → HMR via `hotUpdate`.
- The pipeline is a **plugin host**, not a fixed pipeline with one extension point: `definePlugin`,
  `createCompilerHost`, `defaultPlugins({ persisted })` and its six built-in factories, with
  `enforce: 'pre' | 'post'`, `config`/`configResolved`, `beforeExtract`, `transformDocument`,
  `validate` and `beforeEmit`/`afterEmit`. A hook that throws fails the run with one `FLM2005`
  diagnostic naming the plugin and the hook, and the previous generated tree stays intact. The
  alternative, letting a plugin write into the tree itself, would give up that guarantee; the staged
  host is what makes "nothing is written on a failure" true for every hook (spec §4.1.2).
- Supported document surfaces: `.graphql`/`.gql` files, `graphql()` tagged templates in `.ts` and in
  `<script setup>`, and `<gql>` SFC custom blocks (the Vize-native form).

## D8. Vize integration

One-directional, per `research/vize.md` F:

- Consume `@vizejs/native`'s `extractSfcCustomBlocks`/`parseSfc` as the SFC analysis layer when Vize
  is installed (optional peer), falling back to `@vue/compiler-sfc`.
- **Primary block→module strategy: the Musea pattern.** Our plugin parses the SFC itself, owns its
  `<gql>` blocks end to end, and serves its own virtual modules from its own
  `resolveId`/`load`/`transform`, depending on **zero Vize internals**. This follows Vize's own
  first-party precedent (`@vizejs/vite-plugin-musea` does exactly this for `<art>` blocks) and is
  therefore the variant least likely to break.
- **Secondary** strategy, kept because it preserves `@vitejs/plugin-vue` `<gql>` ergonomics: append
  artifact imports onto Vize's compiled module `<abs>.vue.ts?vue&vize` and serve those requests
  ourselves (Vize's resolver returns `null` for non-style `?vue&` queries). Verified working in build
  and dev, but it rests on an undocumented id convention.
- **Fail loudly** in both strategies when a file contains a `<gql>` block but our transform never ran
  on it. Vize drops custom blocks silently; silent data loss is unacceptable. The `includeCustomBlocks`
  NAPI flag is documented as default-off but returns blocks regardless in 0.419.0, so do not depend
  on it.
- Rust-level embedding is _possible_ (`vize_atelier_sfc` is published on crates.io, alpha tier) but
  rejected: 415 published versions is a churn signal and it would put a Rust build in the critical
  path of a TypeScript-only repo (REQ-1.2). The `NodeTransform`/`DirectiveTransform` aliases are dead
  code, not an extension point.
- Ship `linter.rules: { 'vue/warn-custom-block': 'off' }` guidance for users on Vize's opinionated
  preset.
- `@vizejs/composable` is **not** adopted: untiered, undocumented, and Vize's roadmap claims the
  async-data-lane we occupy. The PoC app runs under `vize()` to prove the integration, with a second
  config using `@vitejs/plugin-vue` to prove bundler-neutrality.

## D9. Router integration

- Use vue-router's experimental data loaders **through one thin adapter package** (`@flamme/router`),
  pinning `vue-router >= 5.0.0` and keeping every `vue-router/experimental` import in a single file
  (`research/router-loaders-and-rstore.md` A.9). Loader context is only `{ signal }`; there is no
  `onDataLoaderError`/`useDataLoader`/`createDataLoader` in the published API.
- Do not reach into loader internals (`IS_USE_DATA_LOADER_KEY`, `entry.commit`). Use
  `defineBasicLoader` and return a stable reactive object backed by our cache; commit mode stays the
  loader default (`after-load`), so the cache is the single source of truth and the loader's
  snapshot is a seed, not a copy.
- Provide `queryLoader({ client, artifact, variables?, policy?, enabled? })` plus an imperative
  `prefetch` for the PoC. A loader runs during navigation, outside any component, so it has no
  injection context: the client must be passed explicitly and an options object leaves room for
  `policy`/`enabled` without a fourth positional argument (spec §11.1, §14.2 row 32).
- A record's files are colocated under its directory: `+page.vue` is the component, `+page.gql` is the
  record's document, and `+page.ts` exporting `Page` is the same document declared programmatically. The
  flat spellings (`index.vue` in the directory, `<directory>.vue` beside it) still plan the same record,
  and `+page.vue` is the preferred one, which is what both apps use. The compiler turns the document
  into the record's loader, and `usePageQuery()` takes no argument: a component reads the record that
  renders it.
- A **fragment** is component data, not a second record: a component declares the fields it renders next
  to itself, the record's document spreads the fragment, and the component reads its own fields with
  `useFragment`. A **component-owned query** is a plain standalone document the component reads with
  `useQuery(Document, variables)`, for a region whose request is genuinely its own. Neither is a
  record.
- A parenthesised directory, `(name)`, is a **route group**: it contributes no URL segment, so the
  routes declared inside it keep their URLs and the group's `+layout.vue` (with its optional
  `+layout.gql`) wraps every one of them. A group declares **no page**: a `+page.*` directly inside one
  is `FLM1050`, because a pathless second record on the same URL is a fake child record, and a section
  that needs data of its own is a fragment or a component-owned query.
- The alternative, keeping the named-document handle API (`+page.<handle>.gql` read with
  `usePageQuery({ document })`), was rejected: the handle was a second source of truth for which
  document a component reads, it survived neither a rename nor a type-level lookup, and it let one
  component read a document it does not own. The retired spelling is FLM3007 and the retired option
  throws FLM4015 (spec §11.3).

## D10. Testing and quality

- Vitest per package, TDD red→green per slice, `moon run :test`.
- Runtime tests run against a mock transport hook, never the network; the compiler is tested against
  golden artifact fixtures captured from real Houdini behavior where the semantics are copied.
- The PoC has an integration test against the vendored fixture API and one browser smoke test.

## D11. PoC fidelity

The PoC reproduces `HoudiniGraphql/intro` `react-final`/`svelte-final`
(`research/pokedex-example-spec.md`): the same schema (bundled `/graphql` endpoint, 151-species
dataset, `connectionFromArray`), the same single route `/[[id]]`, the same operations
(`Info`, `Favorites`, `ToggleFavorite`), the same fragment graph
(`SpriteInfo`, `SpeciesPreview` → `SpriteInfo`, `MoveDisplay`, `FavoritePreview`,
`FavoriteSpecies_toggle`), the same directives (`@loading`, `@loading(count:)`,
`@paginate(mode: SinglePage)`, `@list(name: "FavoriteSpecies")`), and the cache-key override
`SpeciesMove: { keys: ['name'] }`. Deviations are allowed only where the example depends on
SvelteKit/React specifics; each must be listed in `spec/spec.md` under "Deviations".

## D12. Web-platform types in the runtime surface (added during integration)

`@flamme/runtime` types its transport against web-platform names (`fetch`, `RequestInit`,
`Response`, `RequestCredentials`, `AbortSignal`) because that is the only portable request abstraction
across Node 22 and the browser. Workspace typechecking resolves `@flamme/runtime` to its **source**
through the `tsconfig.base.json` paths map (fast iteration, cross-package edits caught immediately), so
the runtime's source is part of every dependent package's program and its web-platform types must be
satisfied there too.

Decision: the Node-side build packages (`core`, `cli`, `vite`) include `"DOM"` in `lib` as well.
Consequence and rule for reviewers: DOM globals are therefore visible inside those packages, so a
reviewer must reject any use of `document`, `window`, `localStorage`, `navigator` or similar in
`core`/`cli`/`vite` source. The alternative (resolving the runtime through its built `dist/*.d.ts`
and relying on `skipLibCheck`) was rejected for now because it would hide cross-package type breaks
until a rebuild and would oblige every typecheck to depend on a build.

Recorded because it is a deliberate, reviewable trade-off, not an accident.

## D13. The library is called Flamme (rename)

The library is named **Flamme**, after the Frieren character. It was previously called `houdini-vue`,
which read as a Houdini product rather than as an independent implementation of the model. The rename
is mechanical and behaviour-free: the mapping below was applied to every one of our own identifiers,
and nothing else changed.

| From | To |
| --- | --- |
| npm scope `@houdini-vue/{core,runtime,vue,vite,cli,router}` | `@flamme/{core,runtime,vue,vite,cli,router}` |
| root package `houdini-vue` | `flamme` |
| generated directory `.houdini-vue/` | `.flamme/` |
| import alias `$houdini-vue` | `$flamme` |
| CLI bin `houdini-vue` | `flamme` |
| config file `houdini-vue.config.ts` | `flamme.config.ts` (`graphql.config.ts` stays an accepted alias) |
| Vite factory `houdiniVue()` | `flamme()` |
| plugin names `vite:houdini-vue[:transform]` | `vite:flamme[:transform]` |
| `createHoudini`, `HoudiniVue`, `useHoudini`, `HOUDINI_KEY`, `HoudiniRuntimeError`, `HoudiniVuePluginOptions`, `HOUDINI_VUE_ALIAS`, `__HOUDINI_VUE_CONFIG__`, `houdini-vue:artifact-update` | `createFlamme`, `FlammePlugin`, `useFlamme`, `FLAMME_KEY`, `FlammeRuntimeError`, `FlammePluginOptions`, `FLAMME_ALIAS`, `__FLAMME_CONFIG__`, `flamme:artifact-update` |
| error codes `HV1001`…`HV4009` and the `` `HV${number}` `` code type | the same numbers with `FLM`, and `` `FLM${number}` `` |
| `HOUDINI_VUE_SKIP_GENERATE` and every other `HOUDINI_*` | the `FLAMME_*` equivalent |

Two boundaries are deliberate and must not be "fixed" by a later cleanup:

- **`research/**` keeps the old name and every reference to the real Houdini project.** Those files are
  historical evidence about `HoudiniGraphql/houdini` and `HoudiniGraphql/intro`: their filenames
  (`houdini-architecture.md`), their citations (`[houdini-architecture.md B.4]`) and their contents are
  the record of what was studied, so rewriting them would destroy the provenance the spec relies on.
  Prose elsewhere that points at Houdini ("modeled on Houdini", "the Houdini example",
  `.houdini/` + `$houdini` in the §14 deviations table, `HoudiniHash`, `isEmbedded()`, real Houdini
  source paths and the `**/*.houdini_tmp` watcher glob copied from its Vite plugin) is a pointer to a
  real design decision and survives for the same reason.
- **The local checkout directory may still be named `houdini-vue`.** The directory name is historical;
  moving it would invalidate existing checkouts, references in the research reports and local tooling state,
  and buys nothing that the package names do not already say.

Recorded because a future reader will find the old name in `research/`, in citations and in this
repository's path, and needs to know that the mixture is intentional rather than an incomplete rename.

## D14. Unread fragment field detection lives in `flamme typecheck`

Detecting fields selected in a component-owned fragment (`FLM1075`/`FLM1076`) that the owning Vue
component never reads requires Vue template lowering and structural TypeScript type information
(`@vue/content-mapper` + TypeScript 7.1's `typescript/async` API).

Decision: keep `flamme check` pure Rust (~20–50ms, zero `typescript` dependency, zero
`runExternalCode` execution) and ship `flamme typecheck` (`project.typecheck`) running TypeScript
7.1 `--noEmit` diagnostics alongside default-on `FLM1079` unread-fragment-field warnings in one
shared `typescript/async` session. Native `tsc --runExternalCode` stays first-class for `--watch`,
emit, and composite `tsc -b` builds (whose `BuildOrchestrator` is not publicly constructible in
TS 7.1).

Alternatives rejected:

- **Hosting inside `tsc` alone:** TypeScript 7.1 removed `compilerOptions.plugins`, and
  `@flamme-graphql/content-mapper` maps individual files without a `Checker` or reference graph, so
  plain `tsc` cannot emit `FLM1079`.
- **Adding TS 7.1 to `flamme check` (default-on or behind `--unread-fields`):** either slows `flamme
  check` by ~100× and implicitly runs external content-mapper code, or forces CI to start TS 7.1
  twice (once for `tsc` and once for `flamme check --unread-fields`) while turning unread-field
  checks into rarely-enabled shelfware.
- **A separate `flamme audit` command next to `tsc`:** adds a third CI command and pays TS 7.1 +
  `@vue/content-mapper` startup twice (~1–3s wasted per app).

Recorded because future maintainers might be tempted either to fold TS 7.1 into `flamme check` or
to expand `flamme typecheck` into a full `tsc` CLI clone; both boundaries are intentional.
