# Tooling slice: persisted queries + the agent-facing CLI surfaces

Implementation report for `research/answers-report.md` Q1 option (d) and Q4 slice 1, written 2026-09-12 on
branch `slice/contracts`. Scope: `packages/core/**`, `packages/cli/**`, `packages/runtime/**`,
`packages/vite/**` (vite needed no change: `runCodegen` calls `generate(config, {files})`, and the new
behaviour is opt-in, so the plugin's output is byte-identical).

Evidence markers: **[M]** measured with a command and quoted output, **[R]** read from repository
source with a path.

No new dependency was added and `pnpm install` was not needed; the only manifest change is none
(`package.json` files under my scope are untouched).

---

## 0. What changed

| File | Change |
| --- | --- |
| `packages/core/src/persisted.ts` | **new**: manifest builder, id rule, drift check, `FLM1025` |
| `packages/core/src/inspect.ts` | **new**: `explainDocument`, `explainDocumentOf`, `findFragmentReferences`, `findReferences` |
| `packages/core/src/emit.ts` | `emitIndex` fallback type; `emitTree(..., {persisted})` writes `persisted.json`; `emitManifest(..., persisted)` registers it |
| `packages/core/src/generate.ts` | `GenerateOptions.persisted`, `compileDocuments()`, the `FLM1025` check |
| `packages/core/src/index.ts` | re-exports of both new modules |
| `packages/runtime/src/client.ts` | `TransportRequest.persistedQuery`, `PersistedQuerySpec`, `persistedQueries` config |
| `packages/runtime/src/network/transport.ts` | APQ body, `isPersistedQueryMiss`, one-shot not-found retry |
| `packages/runtime/src/plugins/fetch.ts` | sets the marker; retries a miss a custom transport hands back |
| `packages/cli/src/args.ts`, `main.ts`, `index.ts` | `explain`, `refs`, `--persisted`, `--json` |
| `packages/cli/src/commands/{explain,refs,check,generate,report}.ts` | the three commands and the JSON report |
| `packages/cli/src/inspect-output.ts` | **new**: the text renderer for `explain` and `refs` |
| tests | `core/test/{persisted,persisted-e2e,inspect,fallback-type}.test.ts`, `runtime/test/network/persisted.test.ts`, `runtime/test/client/persisted-queries.test.ts`, `cli/test/{inspect-cli,inspect-output}.test.ts`, updates to `core/test/golden/tree/index.ts.golden`, `cli/test/args.test.ts`, `cli/test/types.test-d.ts` |

`apps/**` was not modified by this work. `apps/pokedex/.flamme/persisted.json` already existed before I
ran anything there (another agent generated it at 23:01); every pokedex command below is read-only.

Behaviour change to existing commands: none, except the one B4 asks for. `emitIndex` is the only emitter
whose bytes moved (the `never` fallback becomes the named type), and
`packages/core/test/golden/tree/index.ts.golden` is the only golden that changed, verified with
`git diff --stat` after regenerating the golden tree. Without `--persisted`, the generated file list,
`manifest.json` and every artifact are byte-identical; the pre-existing CLI tests (human `check` output,
`generate` output, exit codes) pass untouched.

---

## 1. The persisted-query manifest

### 1.1 Format

`flamme generate --persisted` writes `<generatedDir>/persisted.json` and registers it in
`manifest.json`:

```json
"persisted": {
  "file": "persisted.json",
  "idRule": "sha256(raw)",
  "operations": { "Favorites": "f82cf68488ff…", "Info": "012e16f53c7e…", "ToggleFavorite": "d11777e5f740…" }
}
```

The file itself keeps Apollo's member layout (`format`, `version`, `operations[].{id,name,type,body}`) so
an Apollo-shaped manifest loader can read it, plus `idRule` stating which bytes were hashed. Real output
for the Pokédex documents, generated in a `/tmp` copy of `apps/pokedex/src` (ids verified equal to
`apps/pokedex/.flamme/manifest.json` document hashes **[M]**):

```json
{
  "format": "flamme-persisted-query-manifest",
  "version": 1,
  "idRule": "sha256(raw)",
  "compiler": "0.0.0",
  "operations": [
    {
      "id": "f82cf68488ff4d1e838081cd6418923f32df976b896e755b59c35321c6c14fef",
      "name": "Favorites",
      "type": "query",
      "body": "query Favorites {\n    favorites {\n        __typename\n        id\n        ...FavoritePreview\n    }\n}\n\nfragment FavoritePreview on Species {\n    __typename\n    id\n    name\n    pokedexNumber\n    sprites {\n        __typename\n        front\n    }\n}\n"
    },
    { "id": "012e16f53c7ee16f4037e9d673aebb8cf5df3f0d8b7c1c1a65a4f9eeb4527205", "name": "Info", "type": "query", "body": "…1535 bytes…" },
    { "id": "d11777e5f740f2c1a4566ca389b544b86d22d32e3be5d332d5cd30662bbf1272", "name": "ToggleFavorite", "type": "mutation", "body": "…181 bytes…" }
  ]
}
```

Fragments are never operations, so they are excluded: three entries for seven compiled documents.

### 1.2 The id rule, and why

**Chosen: Flamme's existing `hash = sha256(raw)`**, not Apollo's
`sha256(print(sortTopLevelDefinitions(document)))`.

1. **One id, not two.** `artifact.hash` is already the dedupe key, the HMR key and the `TransportRequest.hash`.
   Making the manifest id a second value would put two ids on the same document, and the one the runtime
   sends (`extensions.persistedQuery.sha256Hash`) would not be the one a server computes from the retry body.
2. **The retry stays coherent.** `raw` *is* the retry body, so a server that registers an operation by
   hashing the bytes it received (Apollo Server's APQ does exactly this) computes the manifest id. With
   Apollo's rule the retry body hashes to Flamme's `sha256(raw)` while the manifest advertises the sorted
   id, and a standard APQ server answers "provided sha does not match query". The e2e test pins this
   (`packages/core/test/persisted-e2e.test.ts`: `registered.get(favorites.hash) === favorites.raw`).
3. **Formatting-neutral, semantics-sensitive.** `raw` is printed from the AST (`packages/core/src/ir.ts:1138`
   `printRaw`), so whitespace, indentation, line breaks and comments never reach it, and the fragment
   definitions it carries are in name order (`transitiveSpreads`, `ir.ts:281`). A semantic edit (field,
   argument, directive, variable) changes the printed text and the id. Both properties are tested:
   `packages/core/test/persisted.test.ts` "is stable across formatting-only edits and unstable across
   semantic ones". Reordering selections *does* change the id, exactly as Apollo's rule does (only
   top-level definitions are order-insensitive).
4. For the single-operation documents Flamme emits, `raw`'s order (the operation, then fragments sorted by
   name) is already Apollo's manifest ordering, so only the injected `__typename`/cursor arguments make the
   bytes differ from a `graphql-js` print. Keeping Apollo's member names preserves loader-level interop while
   the id stays self-consistent.

### 1.3 CI enforcement

`flamme check --persisted` compares the committed file with what a generate would write and reports
`FLM1025` (error, exit 1) when it is missing or stale. Comparison is by operation id, not by bytes, so a
hand-reformatted but equivalent manifest passes. `flamme check` without the flag is unchanged.

---

## 2. The persisted-query transport

### 2.1 Shape: APQ, not `{ id, variables }`

The client sends Apollo's APQ shape: `extensions.persistedQuery = { version: 1, sha256Hash }` with `query`
omitted. Reasons: it is what servers already implement (Apollo Server, urql, Apollo's own link), it needs no
new artifact field because `TransportRequest.hash` already carries the id, and it defines the recovery
handshake (`PersistedQueryNotFound` / `PersistedQueryNotSupported`) that a bare `{ id, variables }` body
leaves unspecified. The id is `sha256(raw)`, i.e. §1.2.

### 2.2 Request and response, real bytes

From `packages/runtime/dist` against a fake APQ endpoint that does not know the id yet **[M]**
(`node /tmp/transport-example.mjs`):

```json
{ "attempt1": { "variables": {}, "operationName": "Favorites",
    "extensions": { "persistedQuery": { "version": 1, "sha256Hash": "f82cf68488ff4d1e838081cd6418923f32df976b896e755b59c35321c6c14fef" } } },
  "response1": { "errors": [{ "message": "PersistedQueryNotFound" }] },
  "attempt2": { "query": "query Favorites {\n    favorites {\n        __typename\n        id\n        ...FavoritePreview\n    }\n}\n\nfragment FavoritePreview on Species { … }\n",
    "variables": {}, "operationName": "Favorites",
    "extensions": { "persistedQuery": { "version": 1, "sha256Hash": "f82cf68488ff4d1e838081cd6418923f32df976b896e755b59c35321c6c14fef" } } },
  "response2": { "data": { "favorites": [] } } }
```

### 2.3 Configuration and the retry invariant

```ts
createClient({ fetch, persistedQueries: true })                      // retry on, the default
createClient({ fetch, persistedQueries: { retryOnNotFound: false } }) // id only, miss surfaces
// absent / false: byte-identical to the pre-persisted body
```

A retry is attempted only while `sendDocument === false && retryOnNotFound`; the retry sets
`sendDocument: true`, so a retry can never stack. The default HTTP transport retries internally because an
APQ miss is a 2xx `errors`-only body it would otherwise classify as `GraphQLHttpError` (FLM3003) before any
plugin could see it; `fetchPlugin` applies the same rule when a custom transport hands the miss back as a
response. Both layers are guarded by the same invariant, so the wire sees exactly two requests.

Composition is unchanged: the dedupe key is still `artifact.hash::variables` (two identical reads collapse
to one request, §"Tests"), the same `AbortSignal` goes to both attempts, and the error taxonomy is
untouched (a 500 is still `HttpError` FLM3002, a GraphQL error payload still rejects with the error list).

---

## 3. The agent-facing commands

`flamme explain <Document|--fragment Name>` — kind, root type, hash, generated type names, variables,
loading/policy/partial, `@list` and `@paginate` metadata, the key fields used (with `[injected]`), the
printed `raw`, and the selection tree with `visible` flags, `key` markers, fragment refs and an `inlined`
marker for an unmasked spread (`§7.12`; the source AST supplies rows the IR drops).

Real output on the Pokédex project (`cd apps/pokedex && node ../../packages/cli/dist/bin.js explain Favorites`),
exit 0. The `FLM1023` line is the project's own pre-existing warning, printed by design:

```
src/pages/SpeciesPage.vue:26:7  FLM1023  Fragment "MoveDisplay" is spread on "SpeciesMove", which has no key fields; fragment data on an embedded type is not addressable, so its fields are inlined into the parent's read instead and no " $fragments" reference is generated for it.
Favorites — query
rootType    Query
hash        f82cf68488ff4d1e838081cd6418923f32df976b896e755b59c35321c6c14fef
source      src/documents/Favorites.gql
types       Favorites$result, Favorites$input, Favorites$unmasked, Favorites$artifact
variables   (none)
loading     global
policy      CacheOrNetwork
partial     false
lists       FavoriteSpecies (Species)
pagination  (none)
keys        favorites[]  Species  id
            favorites[].sprites  SpeciesSprites  (none)
raw:
  query Favorites {
      favorites {
          __typename
          id
          ...FavoritePreview
      }
  }

  fragment FavoritePreview on Species {
      __typename
      id
      name
      pokedexNumber
      sprites {
          __typename
          front
      }
  }
selection:
favorites                 [Species!]!  @loading(value) @list(FavoriteSpecies)
  __typename                String!
  id                        Int!  key @loading(value)
  pokedexNumber             Int!  visible=false @loading(value)
  name                      String!  visible=false @loading(value)
  sprites                   SpeciesSprites!  visible=false @loading(continue)
    __typename                String!  visible=false
    front                     String!  visible=false @loading(value)
  ...FavoritePreview        on Species  visible=false @loading(value)
```

`flamme refs <Fragment>` — the reverse spread index with real file positions, exit 0:

```
$ node ../../packages/cli/dist/bin.js refs FavoritePreview
…FLM1023 warning line…
FavoritePreview — fragment on Species
definition  src/components/FavoritePreview.vue:18:2
spreads     1
  Favorites                 src/documents/Favorites.gql:4:3  query

$ node ../../packages/cli/dist/bin.js refs SpriteInfo
…FLM1023 warning line…
SpriteInfo — fragment on Species
definition  src/components/Sprite.vue:25:2
spreads     2
  SpeciesPreview            src/components/SpeciesPreview.vue:29:3  fragment
  Info                      src/pages/SpeciesPage.vue:9:4  query
```

`flamme check --json` — one JSON array on stdout, no human lines, exit codes unchanged
(`0` clean, `1` errors, `3` schema). Real output on Pokédex:

```
$ node ../../packages/cli/dist/bin.js check --json
[
  {
    "code": "FLM1023",
    "severity": "warning",
    "message": "Fragment \"MoveDisplay\" is spread on \"SpeciesMove\", which has no key fields; fragment data on an embedded type is not addressable, so its fields are inlined into the parent's read instead and no \" $fragments\" reference is generated for it.",
    "file": "src/pages/SpeciesPage.vue",
    "line": 26,
    "column": 7,
    "hint": "give \"SpeciesMove\" a key field (schema @key or types: { SpeciesMove: { keys: [\"id\"] } }) to make the fragment addressable, or keep selecting its fields in the parent"
  }
]
```

`hint` is always present (`null` when absent), and the human format is byte-identical without `--json`
(pinned by `cli/test/inspect-cli.test.ts` and the pre-existing `cli.test.ts`).

Unknown names exit 2 and name what exists:

```
$ node ../../packages/cli/dist/bin.js explain Nope
…FLM1023 warning line…
flamme: no document named "Nope".
flamme: documents: FavoritePreview, Favorites, Info, MoveDisplay, SpeciesPreview, SpriteInfo, ToggleFavorite
$ echo $?
2
```

Persisted CI gate on a `/tmp` copy of the Pokédex project (so `apps/**` stays untouched):

```
$ node $CLI check --persisted                     # committed manifest is current
exit=0

$ rm .flamme/persisted.json && node $CLI check --persisted
.flamme/persisted.json:1:1  FLM1025  The persisted-query manifest ".flamme/persisted.json" is missing.
…FLM1023 warning line…
flamme: 1 error diagnostic(s).
exit=1

$ node $CLI check --persisted                     # after corrupting one id
.flamme/persisted.json:1:1  FLM1025  The persisted-query manifest ".flamme/persisted.json" is stale: operation(s) "Favorites" changed id.
…FLM1023 warning line…
flamme: 1 error diagnostic(s).
exit=1

$ node $CLI generate --persisted                  # repair
.flamme/persisted.json
exit=0
```

## 4. The `graphql()` fallback type

Before (measured by the new test's RED run, and reproduced on a `/tmp` copy of the real Pokédex
`.flamme` tree with the old overload restored):

```
.flamme/probe.ts(6,163): error TS2339: Property 'name' does not exist on type 'never'.
exit=2
```

One misleading error, and the stale assignment itself (`const staleHandle: Artifact = graphql(<stale text>)`)
type-checked silently because `never` is assignable to everything.

After (`packages/core/src/emit.ts` `emitIndex`; the generated `index.ts` now exports a named interface):

```
.flamme/probe.ts(5,14): error TS2740: Type 'FLM_DocumentNotInGeneratedMap' is missing the following properties from type 'Artifact<ArtifactKind, unknown, unknown, unknown>': name, kind, hash, raw, and 4 more.
.flamme/probe.ts(6,163): error TS2339: Property 'name' does not exist on type 'FLM_DocumentNotInGeneratedMap'.
exit=2
```

The first error is now the stale call itself and names the cause; the interface is:

```ts
export interface FLM_DocumentNotInGeneratedMap {
  readonly ' $documentNotInGeneratedMap': 'run `flamme generate`: this document text is not in DocumentMap'
}
export function graphql<T extends keyof DocumentMap>(source: T): DocumentMap[T]
export function graphql(source: string): FLM_DocumentNotInGeneratedMap
```

The implementation signature still returns `never` (overload-compatible), so runtime behaviour is
unchanged. `core/test/fallback-type.test.ts` runs `tsc` on a generated tree plus this probe and asserts
every probe error names the type and that `type 'never'` never appears.

---

## 5. RED → GREEN evidence

Every behaviour was written as a failing test first; the exact first failures:

| Slice | RED | GREEN |
| --- | --- | --- |
| Manifest | `Error: Cannot find module '../src/persisted.js' imported from packages/core/test/persisted.test.ts` — `Test Files 1 failed (1)`, `Tests no tests` | `core/test/persisted.test.ts (9 tests)` pass |
| Fallback type | `expected [ Array(1) ] to deeply equal []` with `probe.ts(7,163): error TS2339: Property 'name' does not exist on type 'never'` | `fallback-type.test.ts (1 test)` pass |
| Transport | `Test Files 1 failed \| 1 passed (2)`, `Tests 5 failed \| 5 passed (10)`, e.g. `expected [ { body: { …(3) }, …(1) } ] to have a length of 2 but got 1` | `network/persisted.test.ts (10 tests)`, `client/persisted-queries.test.ts (11 tests)` pass |
| explain/refs (core) | `Cannot find module '../src/inspect.js' imported from packages/core/test/inspect.test.ts` | `inspect.test.ts (10 tests)` pass |
| CLI commands | `Test Files 1 failed \| 14 passed (16)`, `Tests 4 failed \| 108 passed (112)` (args/type tests) and `inspect-cli.test.ts` `7 failed \| 12 passed (19)` | `cli` project `17 files / 119 tests` pass |

Transport tests that pin the required behaviours:

* *no document text when enabled* — `network/persisted.test.ts`: `expect('query' in body).toBe(false)` and
  `expect(JSON.stringify(body)).not.toContain(artifact.raw.slice(0, 40))`.
* *the retry fires exactly once* — `client/persisted-queries.test.ts`: two requests, the second with
  `sendDocument: true`, and after the response `requestsFor(mock, 'Info')).toHaveLength(2)`; the
  both-attempts-miss case also stops at 2.
* *a server error still surfaces as today* — the taxonomy test compares the error message of a 500, a
  non-JSON 2xx body, a JSON array body and an `errors`-only body with the mode off and on, and asserts
  they are equal; a GraphQL error payload still rejects with the error list.
* *dedupe still collapses two identical reads* — two stores, one transport request, both resolve.
* *abort* — an aborted one-shot rejects with `AbortError`, one request, no retry.
* *end to end* — `packages/core/test/persisted-e2e.test.ts` compiles the Pokédex-shaped fixture, writes
  `persisted.json`, registers it in a fake APQ server, and proves a persisted `client.query` resolves: the
  endpoint knows the id (one request, no document) and, with the registry cleared, the miss → retry path
  resolves and the server hashes the received document to exactly the manifest id. No `apps/**` file is
  touched: the fixture reads `apps/pokedex/server/schema.graphql` read-only.

---

## 6. Gates

```
$ moon run core:lint core:typecheck core:test core:build cli:lint cli:typecheck cli:test cli:build \
      runtime:lint runtime:typecheck runtime:test runtime:build \
      vite:lint vite:typecheck vite:test vite:build --force
Tasks: 16 completed
 Time: 44s 660ms
exit=0
```

(An earlier invocation at the default parallelism had the `oxlint`/`tsgolint` native helper die with
`SIGPIPE` mid-run while several lint tasks ran at once; that is a host flake, not a lint result, and each
lint task passes alone. `--concurrency 2` was used for the intermediate runs.)

Coverage (thresholds 90 lines / 90 functions / 85 branches / 90 statements, no exclusions):

| Project | Statements | Branches | Functions | Lines |
| --- | --- | --- | --- | --- |
| core | 94.14 | 86.11 | 95.38 | 94.17 |
| cli | 98.75 | 93.06 | 99.04 | 98.68 |
| runtime | 94.32 | 86.43 | 96.56 | 94.25 |
| vite | 95.98 | 88.22 | 95.93 | 96.18 |

New files' own coverage: `core/src/inspect.ts` 98.97 stmts / 87.25 branches, `core/src/persisted.ts`
98.18 / 96.66, `cli/src/inspect-output.ts` 100 / 94.2, `cli/src/commands/refs.ts` 100 / 100.

Repo-wide `moon run :lint :typecheck :test :build --concurrency 2` — **exit 0, `Tasks: 30 completed
(24 cached)`, `Time: 33s 235ms`**, including `pokedex:codegen`, `pokedex:typecheck`, `pokedex:test`,
`pokedex:build`, `router`, `vue` and the docs build. Nothing in another agent's package is red.

---

## 7. Deferred, and known limits

* **The Vite plugin has no `persisted` option.** `runCodegen` does not pass `GenerateOptions.persisted`, so a
  Vite dev/build generates the tree without the manifest; a project that wants one runs the CLI (or a plugin
  option can be added in one line). Not done because `packages/vite` was not in the deliverable and the
  default must stay byte-identical.
* **`flamme check --persisted` only compares operation ids**, not the manifest's non-operation members
  (`compiler`, `format`). A compiler bump therefore does not fail CI; that is deliberate (the ids are the
  contract) and documented in the diagnostic.
* **Apollo's `generate-persisted-query-manifest` cannot verify Flamme ids**, because the bytes hashed differ
  by the compiler's injected `__typename`/cursor arguments and the definition order. The file keeps Apollo's
  member layout, so Apollo-shaped loaders read it, and the id rule is stated in the file.
* **No `@defer`/`@stream`** and no SSR streaming: `research/answers-report.md` Q4 orders those after this
  slice, and nothing here anticipates their patch shape beyond `QueryResult.partial`.
* **No MCP server and no LSP/Volar plugin**: Q1 option (d) was chosen precisely to avoid them.
* The CLI cannot explain a document by *file path*, only by name (`flamme explain src/documents/Favorites.gql`
  is not accepted); `manifest.json` sources are the mapping an agent would use.
* `flamme refs` needs the project to compile: an unspread fragment is `FLM1002` (error), so the
  "definition exists, zero spreads" rendering is unreachable from a real project and is covered by a
  formatter unit test instead.

---

## 8. User-facing commands (copy-pasteable)

```bash
# Persisted queries
flamme generate --persisted          # write .flamme/persisted.json and register it in manifest.json
flamme check --persisted             # exit 1 (FLM1025) when the committed manifest is missing or stale
# runtime: createClient({ fetch, persistedQueries: true })
#          createClient({ fetch, persistedQueries: { retryOnNotFound: false } })

# Compiler knowledge, as text
flamme explain Favorites             # one document: identity, raw, selection tree, keys, metadata
flamme explain --fragment SpriteInfo # the same for a fragment
flamme refs SpriteInfo               # every document and position that spreads the fragment

# Machine-readable diagnostics
flamme check --json                  # [{ code, severity, message, file, line, column, hint }, …]
flamme check --json --persisted      # the CI form: diagnostics array plus the FLM1025 gate

# Unchanged
flamme generate [--watch] [--force] [--silent] [--config <path>]
flamme check [--config <path>]
flamme init [--dry-run]
```
