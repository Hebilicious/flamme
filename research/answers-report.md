# Answers: editor tooling for agents, ideas to adopt, Go/Rust, `@defer` and persisted queries

Research for the Flamme owner. Written 2026-09-12, after the v1 code freeze, against the working tree
at `HEAD` plus the in-flight changes two implementation agents had staged. All measurements were taken
while `packages/core` still imported `@babel/parser`; partway through, the `@babel/parser` → `oxc-parser`
swap landed in `packages/core/package.json` (`oxc-parser: 0.149.0`) and `packages/core/src/extract.ts`
without a `pnpm install`, so `flamme generate`/`flamme check` in the workspace currently fail with
`ERR_MODULE_NOT_FOUND: @babel/parser`. Every number below is timestamped by that fact; none of the
conclusions depend on which parser is installed.

Evidence markers: **[M]** measured with a command whose output is quoted, **[R]** read from repository
source or docs with a path, **[X]** external source with a URL, **[U]** unverified.

---

## Q1 — How useful is an LSP for LLM/agents, and what should Flamme ship?

### 1.1 What an LSP buys a human, mapped onto this repo

A fragment-first client makes five editor features load-bearing. Columns 3 and 4 are the question.

| Editor feature | What it needs | Covered by generated `.d.ts` + `vue-tsc`? | Covered for agents by any current surface? |
| --- | --- | --- | --- |
| Field/argument autocomplete inside a document | Schema + document parser, per-keystroke | No. `.gql` files are unresolved text to `tsc` | No, and agents do not use autocomplete; they write the field and get a diagnostic |
| Go-to-definition on a **fragment name in a spread** | An index from fragment name → defining file | No. A spread is bare text: Flamme resolves spreads project-wide by name (`packages/core/src/validate.ts:308`, `:772`), so there is no TS symbol to jump to | `rg '\.\.\.Name'` plus `.flamme/manifest.json` (`sources[]`) answers the same question |
| Go-to-definition on an **imported `.gql` document** | Ambient module → artifact type | Yes, but it lands in `.flamme/artifacts/<Name>.ts`, not in the `.gql` text (`apps/pokedex/.flamme/ambient.d.ts`) | Yes, same indirection |
| Inline result type for a document ("what does this query return?") | Type of the document literal | Partly: `Favorites$result` is in the artifact and exported from `$flamme`; there is no way to ask "show me the result of *this* file" | Needs `flamme explain` (does not exist) or reading `.flamme/artifacts/<Name>.ts` |
| Diagnostics inside a `graphql()` template or `<gql>` block | Document parse + schema validation at the document's source position | **No.** See §1.2: `vue-tsc` reported **0 errors** for a document with an invalid field | Only `flamme check` / `flamme generate`, which do report `file:line:col` |
| Rename across colocated fragments | References + rename across documents | No; spread names are not TS symbols | `rg`, plus a missing reverse index. `flamme refs` would make it one command |

Two facts bound the human value further:

* The **generic GraphQL editor extension already covers schema autocomplete and validation** in `.gql`
  files and in `gql`/`graphql` tagged templates for `ts/tsx/js/jsx`
  ([marketplace](https://marketplace.visualstudio.com/items?itemName=graphql.vscode-graphql),
  [graphiql#2391 "feat: provide intellisense for Vue SFC files"](https://github.com/graphql/graphiql/pull/2391),
  [graphiql#2827 "Vue sfc intellisense"](https://github.com/graphql/graphiql/pull/2827)). A Flamme plugin's
  marginal human value is therefore Flamme semantics only: `@loading` frames, `@list`/`@paginate`
  correctness, mask boundaries, and the project-wide spread index.
* **Flamme's masking cannot be checked by a generic GraphQL extension at all**, and it is checked by the
  compiler's types today: a parent that spreads `...FavoritePreview` cannot read the fragment's fields,
  and the child cannot accept a parent's raw data because the ` $fragments` key is *required*
  (`apps/pokedex/.flamme/artifacts/FavoritePreview.ts:107-113`; spec §4938 row 25). That is the feature a
  plugin would advertise, and it is already enforced without one.

### 1.2 Measured cost of the no-plugin world

| Measurement | Command | Result |
| --- | --- | --- |
| Full cold loop, real repo | `env MOON_CACHE=off moon run pokedex:codegen` | `pokedex:codegen (847ms)`, wall **2.148s** (moon's `pnpm install`+`dedupe` prelude is most of it) |
| Type authority, real repo | `npx vue-tsc -p tsconfig.json` in `apps/pokedex` | wall **10.2s**, exit 0 |
| Type authority, /tmp copy | same | wall **8.3s** |
| Warmed full task | `moon run pokedex:typecheck` | wall **13.661s**; moon `Time: 11s 53ms`; tasks: codegen cached 4ms + `typecheck-server` 3.340s + typecheck cached 1ms. The 10s is moon's `pnpm install`/`pnpm dedupe` prelude, not work |
| Document diagnostics (agent loop) | `flamme check` | wall **0.63s**, `src/documents/Favorites.gql:4:3  FLM1007  ... Cannot query field "notAField" on type "Species".`, exit 1 |
| Generated tree | `apps/pokedex/.flamme` | **116K allocated / 68,493 bytes of content, 15 files**; `artifacts/` 72K over 7 documents; largest `artifacts/Info.ts` 31,955 B; barrel `index.ts` 3,530 B; `manifest.json` 2,312 B |

**Does an agent editing a `.gql` document get an error at typecheck time, or only at codegen time?**
Only at codegen time. In a copy of `apps/pokedex`:

1. Add `notAField` to `species` in `src/documents/Favorites.gql` → `npx vue-tsc -p tsconfig.json` exits
   **0** with no diagnostic **[M]**. The `.gql` text is not a TS input; `.flamme/artifacts/Favorites.ts`
   still holds the last good type.
2. `flamme generate` → exit 1, `flamme: 1 error diagnostic(s); nothing was written.` Failed runs are
   atomic, so the stale artifact stays and (1) keeps passing.
3. `flamme check` → the `FLM1007` line above, in `file:line:col` form, in 0.63s **[M]**. This is the only
   machine-actionable document diagnostic that exists today.

One caveat about the second authority named in `docs/getting-started.md:243-245`: **`vize check` is not
runnable in this workspace.** `apps/pokedex` depends on `@vizejs/native` and `@vizejs/vite-plugin` only;
`node_modules/.bin` contains no `vize` **[M]** (`npx vize check` → `sh: 1: vize: not found`). So `vue-tsc`
is the sole type authority actually installed, and a vize-native path would also need Vize's own Canon
checker to see the generated artifacts (Vize's LSP deliberately skips non-`art` custom blocks, which rules
out `<gql>` blocks: `research/vize.md:286`).

Worse, when a `graphql()` template text changes without regeneration the generated lookup misses and the
document becomes `never`, which produces *misleading* errors at the read sites **[M]**, from a probe that
changed only the whitespace of a fragment name:

```
src/components/FavoritePreview.vue(28,39): error TS2345: Argument of type '() => FavoritePreview$key'
  is not assignable to parameter of type 'MaybeRefOrGetter<null | undefined>'.
src/components/FavoritePreview.vue(36,22): error TS2339: Property 'name' does not exist on type 'never'.
```

`graphql()` is a keyed lookup (`apps/pokedex/.flamme/index.ts`, `DocumentMap`) and the fallback overload is
`function graphql(source: string): never`. Replacing that fallback with a named interface in the same probe
changed the first error to name the actual problem **[M]**:

```
error TS2345: Argument of type 'FLM_DocumentNotInGeneratedMap' is not assignable to parameter of type
  'Artifact<"fragment", unknown, unknown, unknown>'.
  Type 'FLM_DocumentNotInGeneratedMap' is missing the following properties ...: name, kind, hash, raw, and 4 more.
```

That is a one-line emitter change with the largest agent-facing payoff of anything in this report.

**The CI-invisibility claim, verified.** `compilerOptions.plugins` is never read by `tsc`/`vue-tsc`. A
scratch project with `"plugins": [{ "name": "@flamme/definitely-not-installed" }]` type-checks with exit 0
**[M]** (`tsc -p tsconfig.json` on `/tmp/tsprobe`), and `vue-tsc` only ever reads
`vueCompilerOptions.plugins` (it calls `core.createVueLanguagePlugin` with options parsed from the
tsconfig, `language-tools/packages/tsc/index.ts:12-33`; the `plugins` key is resolved there by
`require.resolve(name, { paths: [rootDir] })`, `language-tools/packages/language-core/lib/compilerOptions.ts:154-175`)
**[R]**. So the repo's statement in `docs/limitations.md` is right about
**tsserver** plugins and does not apply to **Volar** plugins, which are CI-visible. That distinction
matters for option (b) below.

### 1.3 What gql.tada's plugin and `@gql.tada/vue-support` actually provide

Registration is tsconfig-only (`compilerOptions.plugins`); `gql.tada/ts-plugin` re-exports
`@0no-co/graphqlsp` **[R]** (`research/fragments-first-class.md` §A.1, §B.3; I re-read the proxy setup at
`graphqlsp/packages/graphqlsp/src/index.ts:33-60`, including the `Object.create(null)` delegation and the
`Symbol.for('@0no-co/graphqlsp')` instance marker). The overridden `LanguageService` methods are
`getSemanticDiagnostics`, `getCodeFixesAtPosition`, `getCompletionsAtPosition`, `getEditsForRefactor`,
`getApplicableRefactors`, `getDefinitionAtPosition`, `getDefinitionAndBoundSpan`, `findReferences`,
`getReferencesAtPosition`, `getRenameInfo`, `findRenameLocations`, `getQuickInfoAtPosition`
(`research/fragments-first-class.md` §B.2, `graphqlsp/.../src/index.ts:93-394`) **[R]**. Diagnostics:
`52001` semantic, `52003` missing colocated fragment, `52004` deprecated field, `52006` misconfiguration,
`52007` mode mismatch; plus unused-field tracking and an extract-fragment refactor; fragment rename and
find-references are real implementations, not stubs (§B.2) **[R]**.

For Vue, the same research records the decisive limitation: the plugin does not run in `.vue` files in the
editor, only under the CLI via `@gql.tada/vue-support`, which materialises the **first `script_*` block**
as a virtual `.vue.ts` file with `@volar/source-map` mappings, carries three-way compatibility shims for
renamed `@vue/language-core` exports, and is labelled experimental (`research/fragments-first-class.md`
§B.4) **[R]**. Vue Language Tools v3 also changed the transport: the LSP client must forward
`tsserver/request` to a TS server, and only `vtsls` (and `ts_ls` ≥4.4.0) can serve it
([vuejs/language-tools#5456](https://github.com/vuejs/language-tools/discussions/5456)) **[X]**.

**graphql-codegen's `client` preset provides no editor features at all.** It generates
`graphql.ts` (types + document constants), `gql.ts` (a string-keyed overload map — structurally the same
trick Flamme uses), `fragment-masking.ts`, and an optional `persisted-documents.json`
(`research/fragments-first-class.md` §C.1) **[R]**. Its editor story *is* the generated types. That is the
honest baseline for "what do you get without a plugin": exactly what Flamme already ships.

### 1.4 What an agent can and cannot use

An agent cannot use hover, autocomplete, or inlay hints. It can use: a `file:line:col` diagnostic, a
generated type it can read, a reverse index it can query, and an exit code. No mainstream agent harness
calls `tsserver`; the repo's own loop is `flamme check` and `vue-tsc`. So the LSP's value to an agent is
zero unless it is re-exposed as a CLI or an MCP tool, and if it is re-exposed, the CLI is the smaller
surface. For "MCP vs CLI" framing, the useful summary is that CLIs fit the inner loop and MCP servers fit
shared/external systems ([circleci.com/blog/mcp-vs-cli](https://circleci.com/blog/mcp-vs-cli/)) **[X]**.

Prior art for an MCP server exists but is execution-oriented, not introspection-oriented: Apollo MCP
Server exposes GraphQL **operations** to agents
([apollographql/apollo-mcp-server](https://github.com/apollographql/apollo-mcp-server),
[docs](https://www.apollographql.com/docs/apollo-mcp-server)) **[X]**. Nothing in the ecosystem exposes a
compiler's artifact/selection surface over MCP.

### 1.5 Options, costed

| Option | What it delivers | Cost (days, this codebase) | Risk |
| --- | --- | --- | --- |
| (a) Nothing | `vue-tsc` + `flamme check` stay authoritative. Agents keep the 0.63s diagnostic loop; humans keep the generic GraphQL extension | 0 | The `never` fallback keeps producing misleading errors; spread rename stays a `rg` job |
| (b) tsserver/Volar plugin | Human-only features from §1.1, in `.ts` first and `.vue` only through Volar | 5-10 for a `.ts`-only plugin cribbing `graphqlsp` + `graphql-language-service`; +5-10 for `.vue`, +2-3 for `@vue/language-core` v2/v3 shims and the `tsserver/request` bridge; 2-4/yr maintenance | CI-invisible as a tsserver plugin; Volar API churn is documented (gql.tada's shims); two mechanisms needed if CI must check the same thing |
| (c) MCP server | Tools over schema, artifacts, document index, `check` output | 3-5 for 6 tools + docs + tests | Duplicates the CLI; a second versioned contract; agents in a shell gain nothing |
| (d) Better artifacts + `flamme explain <document>` + `flamme check --json` + named fallback type | A queryable document/selection surface and non-misleading diagnostics, for agents and CI alike | 1.5-3 (explain 1-1.5, `--json` 0.5, fallback type ~1h, `flamme refs` 0.5) | None material; all data already exists in `.flamme` |

Option (d) has one property the others lack: it makes the compiler's *own* knowledge (name, kind, hash,
rootType, source files, `raw`, variables, selection with `visible`/masking, the `$result`/`$input` type
names, and the diagnostics) readable in one shot instead of forcing an agent to reconstruct it from a
32KB artifact. `manifest.json` already carries `documents[].sources[]`, and every artifact already carries
its `fragments` map, so the fragment → documents reverse index is a fold over files Flamme writes, not new
semantics.

### Recommendation (Q1)

Ship **(d)**, not (b) or (c): an LSP is editor sugar an agent cannot consume, and a tsserver plugin is
invisible to `vue-tsc` (verified). Do the three cheap parts first: a named `DocumentMap` fallback instead
of `never` (measured to kill misleading errors), `flamme check --json`, `flamme explain
<Document|--fragment Name>`, and `flamme refs <Fragment>`. Revisit the Volar plugin only on funded human-DX
demand; skip MCP until agents run without a shell.
---

## Q2 — Ranked adoption list from gql.tada and graphql-codegen

Verdicts: **ADOPT** (do it), **LATER** (do it as part of a named feature), **HAVE** (already covered, do
not touch), **SKIP** (deliberately inverted; adopting would undo a differentiator).

| # | Idea | Verdict | What it changes | Cost | Current coverage |
| --- | --- | --- | --- | --- | --- |
| 1 | Testing/fixture ergonomics: `makeFragmentData` / `FragmentType` (codegen: `packages/presets/client/src/fragment-masking-plugin.ts:544-549`; gql.tada `maskFragments` is `return data`, `research/fragments-first-class.md` §B.1) | **ADOPT** | A `@flamme/testing` entry that writes fixture data into a real cache and returns the fragment ref, plus a `createTestCache()`. Gives unit tests and Storybook-style fixtures a supported way to hand a component a `$key` | 1-2 | **Nothing.** No `makeFragmentData`/`maskFragments`/fixture helper exists (`rg` over `packages/*/src` finds none). Because Flamme's masking is runtime-real, an identity helper would be a lie: the fixture must land in the cache, which is exactly what the helper should encapsulate |
| 2 | Persisted queries: gql.tada `generate-persisted` command (`cli-utils/src/commands/generate-persisted/`), codegen `persisted-documents.json` (`research/fragments-first-class.md` §C.1), Apollo's manifest tooling | **ADOPT** | A manifest file plus a transport mode. Detailed in Q4 | 2-4 | `hash` on every artifact and in `manifest.json`, but no body export, no manifest format, no transport mode |
| 3 | Agent/CI diagnostics surface: `flamme check --json`, `flamme explain`, `flamme refs`, named fallback type | **ADOPT** | Readable compiler knowledge and non-misleading type errors | 1.5-3 | `check` prints text only; `graphql()` falls back to `never` |
| 4 | Deferred-fragment typing machinery: codegen's `Incremental<T>` (`typescript-operations/src/visitor.ts:754`), `__meta__.deferredFields`, `isFragmentReady` (`fragment-masking-plugin.ts:551-566`) | **LATER** | The transferable design for `@defer`: optional-keyed partial type plus a runtime `field in data` readiness check | in Q4 | `@defer`/`@stream` are `FLM1007` |
| 5 | `@include`/`@skip` optionality, `@required` type-level non-null (gql.tada `getTypeDirective`/`isOptional`, `research/fragments-first-class.md` §A.4) | **HAVE** (include/skip) / **LATER** (`@required`) | Fields under `@include`/`@skip` are `?` in generated types | 0 | `packages/core/src/emit.ts:945-950`, spec §7.6; `@required` is reserved `FLM1008` (`docs/limitations.md`) |
| 6 | `documentMode` (`documentNode`, `documentNodeImportFragments`, `string`, `external`; `research/fragments-first-class.md` §C.4) | **HAVE**, one optional add | Flamme emits `raw` (the `string` mode, fragments printed in) plus a selection tree; nothing consumes a `DocumentNode` | 0.5-1 if adopted | No `DocumentNode` export anywhere in `packages/runtime/src`. Add a lazy memoized `parse(raw)` export only when an interop consumer (Apollo/urql link, `graphql-js` `print`) appears; `raw` is what persisted queries need |
| 7 | `near-operation-file` preset idea (per-document output next to the source) | **HAVE** | Already per-document artifacts plus `declare module '*/<Name>.gql'` ambience and `manifest.json` source mapping | 0.5 for the gap | Two gaps: `.graphql` has no ambient declaration (`docs/limitations.md`, "Behavioral gaps"), and the artifact namespace is flat, so document names must be globally unique — which the compiler already enforces with both locations in the message (`packages/core/src/validate.ts:242`, `:289`) |
| 8 | gql.tada "turbo" type cache (`cli-utils/src/commands/turbo/`) | **HAVE** by construction | Types are precomputed at build, so no document is parsed in the checker; unchanged artifacts are not rewritten (a regenerate of one document printed only `Favorites.ts`, `index.ts`, `manifest.json` **[M]**) | 0 | Nothing to do. The only stealable detail is per-entry invalidation hashing, which `manifest.json` hashes plus file mtimes already give |
| 9 | Type-level document parsing (`parseDocument`), `readFragment` as identity, `@_unmask` on the definition, optional-key (`{ ' $fragmentRefs'?: ... }`) brand | **SKIP** | Taking any of these would remove runtime masking, add checker work per document, or let `{}` satisfy a fragment prop | 0 | Deliberately inverted. Flamme has a required ` $fragments` key plus a concrete `<Name>$key` alias **because** `defineProps<FragmentType<X>>()` degrades to `{ type: null }` under `@vue/compiler-sfc` (spec §4938 row 25) **[R]**; per-spread `@mask_disable`/`@mask_enable` replace `@_unmask` (`docs/directives.md:45-46`, spec §7.7) |
| 10 | gql.tada `52003` "unused co-located fragment definition(s)" diagnostic | **ADOPT as a variant** | Flamme spreads fragments by project-wide name with no import, so the failure mode is different: an unused or orphaned fragment is invisible, and a renamed definition breaks spreaders at codegen only. `flamme refs <Fragment>` plus a "fragment defined but never spread" line in `check` covers it | 0.5-1 | No equivalent; `validate.ts:772` catches only unknown spreads |

Notes that decided the ranking:

* Items 1 and 2 are the only places where Flamme is *behind* the alternatives in capability rather than in
  philosophy. Everything else is a deliberate inversion that is already implemented or an idea whose
  benefit Flamme already collects by other means (item 8).
* The weak-brand critique does not apply to Flamme as stated in `research/fragments-first-class.md` §C.3:
  the marker key is **required** (`apps/pokedex/.flamme/artifacts/FavoritePreview.ts:107-113`), so `{}` is
  not assignable. It remains *structural*, so a hand-written `{ ' $fragments': { X: { parent, variables } } }`
  can forge it. Making it nominal needs a `unique symbol`, which is exactly what breaks `defineProps`
  typing; the tradeoff is documented and correct for Vue **[R]**.

### Recommendation (Q2)

Adopt, in order: (1) a `@flamme/testing` fixture helper that writes through a test cache and returns the
`$key`, the one real parity gap with codegen/gql.tada; (2) the persisted-query manifest plus transport mode
(Q4); (3) the agent-facing diagnostics surface (Q1). Skip type-level parsing, identity `readFragment` and
definition-level `@_unmask` permanently. Copy codegen's `Incremental<T>` + `isFragmentReady` +
`deferredFields` triple when `@defer` lands, and add `.graphql` ambience as a two-line emitter fix.

---

## Q3 — Why Houdini uses Go, and whether Flamme should

Everything in this section about Houdini is source-verified in the clone at `/tmp/hv-research/houdini`
(`00402734`, houdini 2.0.10 / houdini-core 2.0.8) unless marked otherwise.

### 3.1 What Go bought Houdini

| Claim | Evidence |
| --- | --- |
| Speed of the codegen hot path | Stated, never measured: "parsing and validating thousands of GraphQL documents in a hot-reload loop is the kind of work that really wants a compiled language" (`docs/shared/01-core/07-architecture.mdx:56`), "the heavy pipeline work runs in compiled code, not in Node's event loop" (`:89`), "The payoff is a much faster compiler" (`docs/shared/03-meta/02-migration.mdx:8`). No benchmark, no timing in docs, CI or release notes **[R]** |
| One engine shared by every framework binding | Real: framework layers are Go plugins (`packages/houdini-react/plugin/plugin.go:28-34`, `packages/houdini-svelte/plugin/**`), and the plugin SDK is a set of optional Go interfaces with reflection-based hook registration (`plugins/plugin.go:10-190`) |
| A plugin SDK that does not force Go on users | Real: Node-script plugins get the same 12 hooks (`docs/shared/02-extending-houdini/04-codegen-plugins-node.mdx:61-76`; `is_node_script` at `packages/houdini/src/lib/plugins.ts:98`) |

### 3.2 What Go cost

| Cost | Evidence |
| --- | --- |
| 6 native targets plus a manual WASM fallback | `packages/_scripts/buildGo.js:22-29` (darwin-x64/arm64, linux-x64/arm64, win32-x64/arm64), `:60-64` a `wasip1/wasm` build published as `<pkg>-wasm` (`:106-120`); all 7 in `optionalDependencies` (`:171-177`) *and* a `postinstall` downloader with a nested `npm install` path (`templates/postInstall.js:143-190`) that hardlinks the binary over a JS shim on unix (`:184-190`) |
| No coverage for musl/ia32/armv7, no automatic fallback | Repo-wide grep for `musl\|alpine\|ia32\|armv7` returns nothing; `templates/shim.cjs:75-80,169-180` prints "Could not locate the houdini-core binary" and exits 1. WASM is opt-in only: `HOUDINI_PLATFORM=wasm` or `pluginTransport: 'stdio'` sets `preferWasm` (`packages/houdini/src/lib/plugins.ts:11,78-86`); `HOUDINI_USE_WASM` does not exist |
| A native toolchain in the critical path and in CI | `go.mod:3 go 1.25.0` vs CI pinning `go-version: '1.23.2'` (`.github/workflows/tests.yml:99,131,154`); SQLite via `zombiezen.com/go/sqlite` (CGo-based) with only GOOS/GOARCH set (`buildGo.js:47-53`) |
| Contributor pool | 152 Go files / **73,092 LOC** vs 491 TS files / **68,675 LOC**; 51% of the Go is tests (35,866 vs 37,226). 335 of the Go commits are one author |
| Runtime/dev-loop machinery | A temp WASI runner with an Atomics/`fd_read` override (`packages/houdini/src/lib/codegen.ts:8-57`), a worker-thread stdin shim, path-rewriting comments for WASI in HMR (`vite/hmr.ts:289-306`), the SQLite DB deleted on every non-preserving setup (`lib/codegen.ts:145-158`), one spawned process per plugin per setup (`:500-556`) |
| LSP coupling | `houdini-lsp` is TypeScript but is "a thin LSP shell over the compiler pipeline" and reads the Go pipeline's SQLite DB (`packages/houdini-lsp/src/index.ts:2-4`, `src/db_query.ts:1`) — so the editor path inherits the Go toolchain |

No codegen timing number exists anywhere in the Houdini repo **[R]**; the speed claim is unquantified, and
the cost list is fully itemized. That asymmetry is the finding.

### 3.3 Flamme's actual numbers

| Quantity | Value |
| --- | --- |
| `packages/core/src` | 16 files, **7,452 LOC**; largest `ir.ts` 1,403, `emit.ts` 1,369, `validate.ts` 1,234, `extract.ts` 1,142 |
| Parser | `@babel/parser@7.29.8` at `packages/core/src/extract.ts:15,309` at measurement time; the in-flight swap makes it `oxc-parser@0.149.0` (`import { parseSync } from 'oxc-parser'`, `extract.ts:21` now) |
| GraphQL documents | Still parsed by `graphql`'s `parse` (`extract.ts:19`, calls at `:557`, `:1123`) — Oxc does not replace this |
| Whole-project codegen (7 documents) | **847 ms** task, 2.1s wall including moon's pnpm prelude |
| Type authority | `vue-tsc` **8.3-10.2s**, i.e. 10-30x the compiler |
| Node engines | `>=22.12.0 <23` (root `package.json`) |

The compiler is not the bottleneck. The compiler is 8% of the observable loop; the checker is the rest, and
a native compiler cannot touch it.

### 3.4 Moving the hot path to Rust, or to Oxc

* **Rust rewrite of the compiler: no.** It would buy time in the 847 ms slice at the cost of a per-platform
  binary matrix, a native toolchain for contributors, and a second implementation of 7.5k LOC of
  artifact-format-critical logic whose golden tests are not byte-exact everywhere. Houdini's own experience
  shows the shape of that bill (§3.2), and it did it with 73k Go LOC and a funded maintainer.
* **Oxc for parsing (in flight): keep it.** It removes a heavyweight Babel dependency from the extraction
  path, and the change is contained to JS/TS parsing; the GraphQL parse stays `graphql`'s. It is a
  maintenance and dependency win first, a speed win second. I could not benchmark it: `node_modules/oxc-parser`
  is not installed (`ls` → not found **[M]**), so **[U]** the magnitude of the parse-speed win in this repo.
* **The SQLite/multi-process/WebSocket architecture: no.** It exists in Houdini so independent Go plugins
  can share state. Flamme has one in-process compiler and an in-memory IR; the observed cost (shims, spawn,
  a DB deleted per setup, a persistence file to keep consistent) has no matching benefit.
* **If compile time ever does dominate, the order is:** (1) wire the documented incremental-extraction gap
  (`GenerateOptions.files` currently has no effect through the public drivers, `docs/limitations.md`,
  "Behavioral gaps"), (2) per-document memoization keyed on the artifact hash (Houdini's
  "skip the write when bytes are unchanged" is already visible in Flamme's regenerate output **[M]**),
  (3) a napi-rs addon for parse/emit only, with prebuilt binaries for the 4-6 platforms Flamme actually
  supports and a pure-JS fallback — a far cheaper distribution story than Go+WASI+SQLite, and it does not
  put a toolchain in contributors' critical path, (4) Rust last, only if a profile shows the compiler
  exceeding the checker.

### Recommendation (Q3)

Do not move the compiler to Go or Rust at this stage: the compiler is 847 ms against a 8-10s `vue-tsc`, so a
native rewrite buys under 10% of the loop and costs a 6-platform binary matrix, a toolchain for
contributors, and the WASM/shim surface Houdini documents. Keep the Oxc parser swap because it is small and
removes a dependency, not because it is faster.

---

## Q4 — `@defer`, `@stream` and persisted queries

### 4.1 What each one requires, concretely

| Layer | Persisted queries | `@defer` | `@stream` |
| --- | --- | --- | --- |
| Compiler | Nothing new semantically: the artifact already has `raw` (printed, fragments inlined) and `hash = sha256(raw)` (spec §4.6, `spec/spec.md:1816`). Needs a manifest emitter and a decision on the id: `hash` is fragments-first over the unsorted raw text, while Apollo's manifest id is sha256 over the printed document with top-level definitions sorted (operations before fragments, then by name) | Recognize `@defer(if:, label:)` on spreads/inline fragments, mark the selection, keep the deferred selection **in** the artifact, and emit a partial result type for the deferred subtree plus readiness metadata | Recognize `@stream(initialCount:, label:)` on list fields, mark the list node, emit a list type whose later items may be absent, and record whether initial items are already delivered |
| Runtime / transport | A transport mode: APQ (`extensions.persistedQuery.sha256Hash`, `query` omitted from the body, retry with the full body on `PersistedQueryNotFound`, disable on `PersistedQueryNotSupported`) or a registered-id mode. Hash at build time; only hash at runtime if the build-time id is not sent | Multipart/mixed or an incremental JSON stream; the fetch plugin must accept `hasNext` patches and write each patch into the cache as a partial result. `QueryResult` already has `partial` (`packages/runtime/src/artifact.ts`, `QueryResult`), which is the natural carrier | Same transport; each patch carries `items` that must be inserted at a position into an existing list |
| Cache | None | Writes must be **partial-safe**: an absent field must not be deleted, and the masked parent must keep the ` $fragments` entry while the child's fields are still absent. The `@loading` machinery (`Pending`/`LoadingType`, `loading: { kind: 'value' | 'continue' }` in the artifact) is the closest existing analogue | The list operations (`@list`, `updates: ['append'|'prepend']`) already exist for pagination; streaming mid-list insertion is new |
| SSR payload | None if the server resolves by id before responding | A contract choice: **wait** for all patches (simple, no benefit) or **stream** the payload. Waiting is not a compromise for correctness, only for performance | Same choice; streaming into HTML is the harder case |
| Generated types | None | The hard part. A fragment's masked ref must be allowed to exist while its fields are absent: the type needs an `Incremental<T>`-style optional-keyed form plus a runtime `field in data` readiness check, otherwise every consumer needs a cast | An array whose element type is correct but whose length is not yet final; the type is easy, the cache merge is not |

### 4.2 What the ecosystems actually do

Clone heads: apollo-client `d4f8770` (4.3.0), urql `1eb11fc`, houdini `00402734`, relay `685744a`
(relay-runtime 21.0.1).

| Client | `@defer`/`@stream` | Deferred data in SSR HTML? | Persisted queries |
| --- | --- | --- | --- |
| Apollo Client 4.3 | **Off by default and throws**: `NotImplementedHandler` is the default handler and raises "`@defer` and `@stream` are not supported without specifying an incremental handler" (`src/core/ApolloClient.ts:1123`, `src/incremental/handlers/notImplemented.ts:24-27`). Handlers for the 20220824 spec and GraphQL 17 alpha exist (`src/incremental/handlers/*`) and negotiate via the accept header `multipart/mixed;deferSpec=20220824` (`defer20220824.ts:201-212`). HTTP multipart only: no `hasNext`/`incremental` in `src/link/ws` or `src/link/subscriptions` | **No, and the official guidance is to remove `@defer` for SSR**: `RemoveMultipartDirectivesLink({ stripDefer: true })` is the default strategy, with `AccumulateMultipartResponsesLink` as an opt-in (apollo-client-integrations docs, `docs/source/integrations/nextjs.mdx:245-297`). Zero `defer`/`hasNext` matches under `src/react/ssr/`. The Next.js integration README claims `<PreloadQuery>` streams deferred chunks; mechanism **[U]** | APQ link: `version: 1`, default `generateHash = sha256(print(query))` (unsorted), first request sends `includeQuery:false` plus `extensions.persistedQuery = { version, sha256Hash }`, retry on `PersistedQueryNotFound` (`src/link/persisted-queries/index.ts:31,316-321,380-400,467-501`). The separate manifest tool emits `{format:"apollo-persisted-query-manifest", version:1, operations:[{id,name,type,body}]}` with `id = sha256(print(sortTopLevelDefinitions(query)))` (`@apollo/generate-persisted-query-manifest@1.4.0`, `package/src/index.ts:132-138,220-223,592-607`); at runtime it is still sent as `extensions.persistedQuery.sha256Hash`, never `documentId`, and the manifest helper looks the id up **by operation name**, ignoring `body` (`@apollo/persisted-query-lists@1.1.0`) |
| urql + Graphcache | Real: `mergeResultPatch` handles spec `incremental[]` and legacy top-level `path` (`packages/core/src/utils/result.ts:96-180`), multipart parsing forces a trailing `hasNext:false` (`packages/core/src/internal/fetchSource.ts:122-153,190-213`), and graphcache reserves a layer while `result.hasNext` (`exchanges/graphcache/src/cacheExchange.ts:262`). An incremental-only first payload with no `data` throws `No Content` (`result.ts:36-41`) | **No.** The SSR exchange serializes only the final `data`+`hasNext` and forces a client refetch when the cached record still has `hasNext` (`packages/core/src/exchanges/ssr.ts:112,167,222-228`), so intermediate patches are dropped | `persistedExchange`: `{version:1, sha256Hash}` from `stringifyDocument(operation.query)`, body omits `query` unless `persistedQuery.miss`, retries on `PersistedQueryNotFound`, disables on `PersistedQueryNotSupported`; options `preferGetForPersistedQueries` (default `'within-url-limit'`) and `enforcePersistedQueries` (`exchanges/persisted/src/persistedExchange.ts:49,61,78,135,140-174,218-257`) |
| Houdini 2.0.10 | **No support at any layer.** The directive whitelist ends at `session` (`packages/houdini-core/plugin/graphql/conventions.go:7-61`), anything else is `Unknown directive` (`plugin/lists/validate.go:1142`), and the runtime reads exactly one JSON body behind a content-type gate (`packages/houdini-core/runtime/plugins/fetch.ts:143-165`); `hasNext` hits are pagination only | n/a | The compiler writes a flat `map[string]string` of sha256 → printed operation text plus resolved fragments to `persistedQueriesPath` (`<runtimeDir>/queries.json`, `plugin/documents/persistentQueries.go:22-33,44,118-155`), but **nothing at runtime reads it**: the default request body is `{operationName, query, variables}` and `documentId` has zero hits repo-wide (`houdini-core/runtime/plugins/fetch.ts:116`). The hash is passed into user `fetchParams`, so only a hand-written fetch plugin can send it (`fetchParams.ts:23,29-36`) |
| Relay 21 | Placeholder-based: the normalizer enqueues `DeferPlaceholder`/`StreamPlaceholder` (`packages/relay-runtime/store/RelayResponseNormalizer.js:452-479,489-513`) and `OperationExecutor._processPayloadFollowups` merges them (`:996-1060`). `isFragmentReady` does **not** exist in v21; `useFragment` suspends while deferred data is absent (`packages/react-relay/relay-hooks/useFragmentInternal_CURRENT.js:535,589`). The Rust compiler auto-labels and still targets the old spec (`compiler/crates/relay-transforms/src/defer_stream.rs:108,120-127`) | **No.** `serverPreloadQuery` rejects it outright ("@defer is not yet supported in serverPreloadQuery", `packages/react-relay/relay-hooks/rsc/serverPreloadQuery.js:52`) and there is no `renderToPipeableStream` usage in the repo | Build-time: md5 of the operation text is the default id (`compiler/crates/relay-compiler/src/build_project/build_ir.rs:124-127`), a local persister writes a map (`operation_persister/local_persister.rs:58-77`), and the generated `ConcreteRequest` carries `id` with `text: null`. No APQ handshake |
| Villus, graphql-request, rstore, Mearie | None (`research/vue-graphql-prior-art.md:480-481`, `:928`) | No | None |
| Vue as a renderer | Not used by any GraphQL client | Vue's own `renderToStream` exists (`vue-core/packages/server-renderer/src/renderToStream.ts:97-182`), but no Vue GraphQL client feeds it incremental patches; Vue Apollo's docs say the server "waits for the whole response before rendering", which "negates the latency benefit of `@defer`" (`packages/docs/advanced/streaming.md:240-247`) | n/a |

**Nobody, in any framework, ships verified SSR streaming of deferred data.** Apollo strips `@defer` on the
server by default, urql's SSR exchange discards patches, Relay rejects it in `serverPreloadQuery`, Houdini
has no patch representation at all, and no Vue client tries. The only claim of streaming is an Apollo
Next.js integration README, unverified. The recurring hard part is the same everywhere: a single-shot
`renderToString` has already flushed HTML when a patch arrives, so streaming needs a server-side store and
renderer protocol that does not exist yet in any of these codebases.

Persisted queries: the hash is trivial, but **which bytes are hashed is not standardized** (Apollo sorts
top-level definitions, graphql-codegen does not and prefixes `sha256:`, urql uses its own stringifier,
Relay hashes per operation at build time and drops the text). graphql-codegen's `persisted-documents`
output is a flat map `{"sha256:...": "query A { a }"}` (`packages/presets/client/src/persisted-documents.ts`;
example at `tests/client-preset.spec.ts:1177-1181`) with modes `embedHashInDocument` (default) and
`replaceDocumentWithHash`, and it also intends APQ at runtime. The operational hard part in every design is
registration: the server must already hold the mapping, and the only recovery when it does not is the APQ
round trip. Houdini emits the map but never sends it; Flamme wiring the transport would be ahead of Houdini.

### 4.3 What it would take, in days, and in what order

| Order | Feature slice | Contents | Days |
| --- | --- | --- | --- |
| 1 | Persisted queries, smallest useful slice | (a) emit `persisted-query-manifest.json` in Apollo's format (`{format, version:1, operations:[{id,name,type,body}]}`) with `id = sha256(printed document, top-level definitions sorted operations-before-fragments then by name)` so the CLI and a browser runtime agree on the bytes, keeping `artifact.hash` as the internal HMR/dedupe id (a second id, documented); (b) `persistedQuery: { mode: 'apq' \| 'manifest' }` config; (c) send `extensions.persistedQuery = {version: 1, sha256Hash}` with `query` omitted, retry with the full body on `PersistedQueryNotFound`, disable on `PersistedQueryNotSupported`; (d) `flamme check --persisted` to fail CI when a document has no manifest entry. A name→id map is enough for the runtime lookup because Apollo's manifest helpers resolve by operation name | **2-4** |
| 2 | `@defer`, client-only slice | (a) compile the directive instead of `FLM1007`, (b) mark the deferred selection and keep it out of the eager read, (c) generate an `Incremental<T>`-style partial type plus a readiness helper (copy codegen's `isFragmentReady` + `deferredFields` model), (d) accept incremental patches in the fetch plugin and write them into the cache with partial-safe semantics, (e) render a deferred boundary that shows a pending state. **No SSR streaming** | **6-12** |
| 3 | `@stream` | Same transport as (2); add mid-list insertion on top of the existing list/`updates` machinery, plus initial-count typing | **3-5** on top of (2) |
| 4 | SSR streaming of deferred/streamed data | Either wait-for-all (small, no benefit) or stream patches into the HTML response with a hydration contract for the layer | **5-10** (wait) · **15+** (stream). No prior art to copy: Apollo strips `@defer` on the server, urql's SSR exchange drops patches, Relay's `serverPreloadQuery` rejects `@defer`, Houdini has no patch representation. Vue can already stream (`vue-core/packages/server-renderer/src/renderToStream.ts:97-182`); nothing uses it for GraphQL |

Ordering rationale: persisted queries are the cheapest slice, need no cache or type changes, and pay off
immediately (smaller requests, a CI-visible contract). `@defer` before `@stream` because the transport work
is shared and the *type* problem is the interesting risk; `@stream` then reuses all of it. SSR streaming
last, because it multiplies the cost of everything before it and nobody in the ecosystem has solved it for
Vue. For `@defer`, the smallest slice that is still honest is "compile + partial type + boundary, client
only"; for persisted queries it is "manifest + APQ transport mode". One design decision must be made in the
first slice: Flamme's existing `hash` is `sha256(raw)` where `raw` prints the operation plus every
transitively referenced fragment, fragments-first (`spec/spec.md:1816`; `apps/pokedex/.flamme/artifacts/Favorites.ts`).
That is not Apollo's manifest id, which sorts top-level definitions before hashing
(`sortTopLevelDefinitions`, operations before fragments then by name). APQ also hashes the unsorted
`print(query)`. Either emit Apollo's id for the manifest and keep `hash` internal, or publish only the
Flamme id and document that Apollo's manifest tooling cannot verify it. The first is two ids and
interoperability; the second is one id and a closed loop.

### Recommendation (Q4)

Do persisted queries first (2-4 days: an Apollo-format manifest over sorted definitions, an APQ transport
mode with the not-found retry, a `--persisted` CI check), choosing between Apollo's id and the existing
`hash`. Then `@defer` client-only (6-12 days: compile the directive, an optional-keyed partial result type
plus a readiness helper modelled on codegen's `isFragmentReady`/`deferredFields`, patch merge, a boundary),
reusing that transport for `@stream` (3-5 more). SSR streaming stays later: no framework ships it.

---

## Appendix — commands behind the measurements

```bash
# timings (repo, 2026-09-12)
env MOON_CACHE=off moon run pokedex:codegen          # 847ms task / 2.148s wall
cd apps/pokedex && npx vue-tsc -p tsconfig.json      # 10.2s wall, exit 0
moon run pokedex:typecheck                           # 13.661s wall, moon time 11s 53ms
du -sh apps/pokedex/.flamme                          # 116K allocated; 68,493 bytes of content
find apps/pokedex/.flamme -type f -printf '%6s %p\n' | sort -rn

# error-visibility probe (copy of apps/pokedex at /tmp/hv-q1/apps/pokedex, node_modules symlinked)
# 1. invalid field in a .gql document
npx vue-tsc -p tsconfig.json                         # exit 0, no diagnostics
node packages/cli/dist/bin.js check                  # src/documents/Favorites.gql:4:3 FLM1007 ..., exit 1
# 2. whitespace-only change inside a graphql() template, no regeneration
npx vue-tsc -p tsconfig.json                         # 4 errors, incl. "does not exist on type 'never'"
# 3. same, with a named fallback type in .flamme/index.ts
npx vue-tsc -p tsconfig.json                         # first error names FLM_DocumentNotInGeneratedMap
# 4. compilerOptions.plugins is ignored by tsc/vue-tsc
cd /tmp/tsprobe && tsc -p tsconfig.json              # exit 0 with {"plugins":[{"name":"...not-installed"}]}
```

Not verified: the parse-speed delta of `oxc-parser` in this repo (`node_modules/oxc-parser` is not installed,
so the swap could not be executed); whether the VS Code GraphQL extension's Vue SFC intellisense covers
`<script setup>` `graphql()` tags as opposed to `.gql` files (the GraphiQL PRs and the marketplace
description are the only evidence found); whether Apollo's Next.js integration actually streams deferred
chunks into SSR HTML (README claim only, the `apollo-client-integrations` package was not cloned).

Verified negative results that correct earlier assumptions in this repo's research: Relay does **not**
document or implement SSR streaming for `@defer` (`serverPreloadQuery` rejects it), `isFragmentReady` does
not exist in `relay-runtime` 21 (it is a **graphql-codegen** helper), Apollo Client 4 refuses `@defer`
without an explicitly installed incremental handler, and Houdini's persisted-query map is written by the
compiler but read by nothing at runtime.
