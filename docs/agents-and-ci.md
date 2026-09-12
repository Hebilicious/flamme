# For agents and CI

Flamme is developed by agents, and its compiler is designed to be driven by them: every check the
Vite plugin runs in development has a non-interactive equivalent that exits with a code and prints
something a program can parse. This page is the contract for those surfaces.

## Why a compiler-first client is scriptable

The compiler already knows everything a reviewer would ask about a document: its selection, its
variables, the fragments it spreads, the fragments that spread it, the lists it touches and the
diagnostics it produced. Most GraphQL clients only expose that knowledge through an editor or a
build log. Here it is a file tree and an exit code, which is what a CI job or an agent can use.

::: diagram Where the scriptable surfaces come from
  flamme.config.ts + src/**
          |
          v
   generate(config, { check })        <-- one entry point, writes nothing in check mode
          |
          +--> diagnostics[]  ---->  file:line:col  FLMxxxx  message       (text)
          |                          { file, line, column, code, ... }    (--json, planned)
          |
          +--> .flamme/manifest.json  -> the document index an agent can read
          +--> .flamme/artifacts/*.ts -> the selection each document compiled to
          |
          v
   exit code: 0 ok · 1 compile error · 2 config/usage · 3 schema load · 4 internal
:::

## Exit codes

The exit codes are the primary contract and are stable.

| Code | Meaning | What to do |
| --- | --- | --- |
| `0` | Everything compiled. Warnings are allowed. | Continue. |
| `1` | At least one `FLM1xxx` error diagnostic. | Read the diagnostics; nothing was written. |
| `2` | A missing or invalid config file, or an unusable command line. | Fix the invocation or the config. |
| `3` | The GraphQL schema could not be loaded (`FLM2002`). | Check `schemaPath`, `schema` or `url`. |
| `4` | A bug in the CLI. The only code that prints a stack trace. | Report it with the stack. |

Only exit code `4` prints a stack. Everything else is one line on stderr, which is what makes the
output safe to paste into a log or a review comment.

## `flamme check`

The command to use in CI. It runs the whole generate pipeline in check mode: schema load, discovery,
extraction, validation and emit, with **no writes**. It exits `1` if any diagnostic has severity
`error`; warnings do not fail the run.

```bash
flamme check
```

Real output from `apps/pokedex` on this branch:

```text
src/pages/SpeciesPage.vue:26:7  FLM1023  Fragment "MoveDisplay" is spread on "SpeciesMove", which has no key fields; fragment data on an embedded type is not addressable, so its fields are inlined into the parent's read instead and no " $fragments" reference is generated for it.
```

That single line is a complete review: the file, the position, the code, and the consequence in the
message. Diagnostics go to stdout in `check` mode and to stderr in `generate` mode.

### The diagnostic format

```text
<file>:<line>:<column>  FLMxxxx  <message>
```

Two spaces separate the fields, which makes `awk` and a regex both work. The codes are listed in
[errors.md](errors.md); the `FLM1xxx` range is compile time, `FLM2xxx` is configuration and schema,
`FLM4xxx` is runtime.

## What is planned on this surface

Everything else the non-interactive story needs is now wired: `flamme check --json`,
`flamme explain` and `flamme refs` all run, and the persisted-query manifest is behind
`--persisted`. The remaining gaps are recorded in [limitations.md](limitations.md).

| Surface | Shape | State |
| --- | --- | --- |
| `flamme check --json` | Machine-readable diagnostics instead of the human lines. | Shipped. See below. |
| `flamme explain <Document>` | One document's compiled knowledge: root type, variables, the selection tree with its masking marks, the diagnostics, and the `$result`/`$input` type names. `--fragment <Name>` does the same for a fragment. | Shipped. |
| `flamme refs <Fragment>` | Every document that spreads the fragment, from the `fragments` map the compiler already writes. | Shipped. |
| `flamme generate --persisted` | Writes `.flamme/persisted.json`; `flamme check --persisted` fails when the committed manifest is missing or stale. | Shipped compiler and CLI side; the runtime's APQ mode is `persistedQueries` on the client. |

## `flamme check --json`

The same diagnostics as records, for a script:

```bash
flamme check --json
```

```json
[
  {
    "code": "FLM1023",
    "severity": "warning",
    "message": "Fragment \"MoveDisplay\" is spread on \"SpeciesMove\", which has no key fields; ...",
    "file": "src/pages/SpeciesPage.vue",
    "line": 26,
    "column": 7,
    "hint": "give \"SpeciesMove\" a key field (schema @key or types: { SpeciesMove: { keys: [\"id\"] } }) ..."
  }
]
```

`severity` is `error` or `warning`; `hint` is present only when the compiler has an actionable
suggestion. Exit code `1` means at least one record has `severity: "error"`, so a script can use the
exit code for gating and the JSON for triage.

## `flamme explain`

The whole compiled shape of one document, which is the answer to "what did the compiler do with
this query":

```bash
flamme explain Info
flamme explain --fragment SpriteInfo
```

```text
Info — query
rootType    Query
hash        012e16f53c7ee16f4037e9d673aebb8cf5df3f0d8b7c1c1a65a4f9eeb4527205
source      src/pages/SpeciesPage.vue
types       Info$result, Info$input, Info$unmasked, Info$artifact
variables   after: String, before: String, first: Int = <default>, id: Int! = <default>, last: Int
loading     global
policy      CacheOrNetwork
partial     false
lists       (none)
pagination  species.moves (cursor, SinglePage, pageSize 1)
keys        species  Species  id
            species.evolution_chain[]  Species  id
            species.moves.edges[].node  SpeciesMove  (none)
raw:
  query Info($id: Int! = 1, ...) { ... }
```

The two lines that answer the questions a reviewer actually has: `keys` shows which records the
cache will create and from which fields, and `raw` is the exact document the transport will send,
with the fragment spreads already printed in.

## `flamme refs`

The reverse index: who spreads this fragment. Useful before renaming or deleting one.

```bash
flamme refs SpriteInfo
```

```text
SpriteInfo — fragment on Species
definition  src/components/Sprite.vue:25:2
spreads     2
  SpeciesPreview            src/components/SpeciesPreview.vue:29:3  fragment
  Info                      src/pages/SpeciesPage.vue:9:4  query
```

The `kind` column is what tells an agent whether a spreader is another fragment or a document that
will be fetched.

## Persisted queries from CI

```bash
flamme generate --persisted     # writes .flamme/persisted.json
flamme check --persisted        # fails when it is missing or does not match the documents
```

`flamme check --persisted` compares by operation id rather than by bytes, so a hand-reformatted but
equivalent manifest passes, and reports `FLM1025` (error, exit 1) when the file is missing or stale.
`flamme check` without the flag is unchanged.

Real output for the Pokedex documents (three operations for seven compiled documents; a fragment is
never an operation, so fragments have no entry):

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
      "body": "query Favorites {\n    favorites {\n        __typename\n        id\n        ...FavoritePreview\n    }\n}\n\nfragment FavoritePreview on Species { … }\n"
    },
    { "id": "012e16f53c7e…", "name": "Info", "type": "query", "body": "…" },
    { "id": "d11777e5f740…", "name": "ToggleFavorite", "type": "mutation", "body": "…" }
  ]
}
```

`generate --persisted` also adds a `persisted` member to `.flamme/manifest.json`:
`{ "file": "persisted.json", "idRule": "sha256(raw)", "operations": { "<Name>": "<id>" } }`, so a
script can map a document name to its id without reading the second file. Those ids are the same
values as each document's `hash` in the same manifest.

### The id rule, and why it is not Apollo's

**The id is `sha256(raw)`**, where `raw` is the printed document the artifact already carries and
sends. Apollo's `generate-persisted-query-manifest` instead hashes
`print(sortTopLevelDefinitions(document))`. Flamme keeps its own rule for three reasons.

- **One id, not two.** `artifact.hash` is already the dedupe key, the HMR key and the
  `TransportRequest.hash`. A second id for the same document would mean the value the runtime sends
  as `sha256Hash` is not the value a server computes from the retry body.
- **The retry stays coherent.** `raw` *is* the retry body, so a server that registers an operation
  by hashing the bytes it received (what Apollo Server's APQ does) computes the manifest id. Under
  Apollo's rule the retry body would hash to Flamme's id while the manifest advertised the sorted
  one, and a standard APQ server would answer "provided sha does not match query".
- **Formatting-neutral, semantics-sensitive.** `raw` is printed from the AST, so whitespace,
  indentation, line breaks and comments never reach it, and the fragment definitions it carries are
  in name order. A semantic edit (a field, an argument, a directive, a variable) changes the printed
  text and therefore the id. Reordering *selections* does change the id, exactly as Apollo's rule
  does; only top-level definitions are order-insensitive.

The file keeps Apollo's member layout (`format`, `version`, `operations[].{id, name, type, body}`)
so an Apollo-shaped manifest loader can read it, and it states the rule in `idRule` because the ids
themselves are not Apollo's: for these single-operation documents the order already matches Apollo's,
and it is the compiler-injected `__typename` and cursor arguments plus the print format that make the
bytes differ. The practical consequence is that Apollo's tooling cannot verify Flamme ids; use
`flamme check --persisted`.

At runtime, `createClient({ persistedQueries: true })` (or `{ retryOnNotFound }`) sends Apollo's APQ
shape, `extensions.persistedQuery = { version: 1, sha256Hash }` with `query` omitted, and retries
once with the full document when the server answers `PersistedQueryNotFound`. That shape was chosen
because servers already implement it and it defines the recovery handshake that a bare
`{ id, variables }` body leaves unspecified. See [cache.md](cache.md) for where the client option
goes and [limitations.md](limitations.md) for what a server still has to provide.

## Recipes

**Fail the build on a compile error, without writing generated files:**

```bash
flamme check || exit 1
```

**Skip codegen in the Vite build because CI already verified it:**

```bash
FLAMME_SKIP_GENERATE=1 vite build
```

The plugin then loads the artifact index from `.flamme/manifest.json` instead of compiling. Only the
exact strings `1` and `true` count.

**Generate, then type check the artifacts:**

```bash
flamme generate --force
vue-tsc -p tsconfig.json
```

`--force` rewrites every file including unchanged ones, which is what a clean CI checkout wants.
Without it, unchanged files are skipped, which is what a local watch loop wants.

**Watch locally, check in CI:**

```bash
flamme generate --watch     # dev loop, 50 ms debounce
flamme check                # CI, writes nothing
```

## Programmatic use

`@flamme/cli` exports `main` (and its alias `run`) for an embedder that wants the CLI's behaviour
without a process:

```ts
import { main } from '@flamme/cli';

const code = await main(['check', '--config', 'flamme.config.ts'], {
  cwd: process.cwd(),
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
});
```

`EXIT_CODES` is the same table as above, exported as a constant, and `exitMessage(code)` returns the
one-line message the executable prints. `parseArgs(argv)` is exported too, so a tool can inspect what
an invocation means without running it; it never throws and returns a `usage-error` result instead.

`@flamme/vite` exports the same pipeline the plugin uses (`runCodegen`, `formatCompileError`,
`formatDiagnosticList`), which is the seam a custom build integration should call rather than
shelling out.

## Related pages

- [errors.md](errors.md) for the `FLMxxxx` table and the runtime error classes.
- [limitations.md](limitations.md) for what is declared but not wired, including the LSP decision.
- [getting-started.md](getting-started.md) for the generated tree a script would read.
