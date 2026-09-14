---
title: "For agents and CI"
---

# For agents and CI

The compiler is designed to be driven by programs: every check the Vite plugin runs in development
has a non-interactive equivalent that exits with a code and prints something a program can parse.
This page is the contract for those surfaces.

## Why a compiler-first client is scriptable

The compiler already knows everything a program can ask about a document: its selection, its
variables, the fragments it spreads, the fragments that spread it, the lists it touches and the
diagnostics it produced. Most GraphQL clients only expose that knowledge through an editor or a
build log. Here it is a file tree and an exit code, which is what a CI job or an agent can use.

::: diagram Where the scriptable surfaces come from
scriptable-surfaces
:::

## Exit codes

The exit codes are the primary contract and are stable.

| Code | Meaning | What to do |
| --- | --- | --- |
| `0` | Everything compiled. Warnings are allowed. | Continue. |
| `1` | At least one `FLM1xxx` error diagnostic. | Read the diagnostics. `generate` wrote nothing, unless the failure came from `afterEmit`, which reports after the tree is on disk. |
| `2` | A missing or invalid config file, or an unusable command line. | Fix the invocation or the config. |
| `3` | The GraphQL schema could not be loaded (`FLM2002`). | Check `schemaPath`, `schema` or `url`. |
| `4` | A bug in the CLI. The only code that prints a stack trace. | Report it with the stack. |

The three reporting commands agree on the code: `check`, `explain` and `refs` all return `3` for
`FLM2002`, in both the human and the `--json` output.

Only exit code `4` prints a stack. Every other failure is one line on stderr, plus the usage block
when the command line itself is wrong, which is what makes the output safe to paste into a log or a
review comment.

## `flamme check`

The command to use in CI. It runs the whole generate pipeline in check mode: schema load, discovery,
extraction, validation and emit, with **no writes**. It exits `1` if any diagnostic has severity
`error`; warnings do not fail the run.

```bash
flamme check
```

Real output from `apps/pokedex` on this branch (two warnings, so the exit code is `0`):

```text
src/pages/+layout.vue:1:1  FLM3001  "src/pages/+layout.vue" has no index page, so it is not a route record of its own; every root-level page renders it through `meta.layout`. Add an `index.vue` to make it the record for `/`, or move the layout to the directory it wraps.
src/pages/[[id]]/+page.gql:27:7  FLM1023  Fragment "MoveDisplay" is spread on "SpeciesMove", which has no key fields; fragment data on an embedded type is not addressable, so its fields are inlined into the parent's read instead and no " $fragments" reference is generated for it.
```

Each line is a complete review: the file, the position, the code, and the consequence in the message.
Diagnostics go to stdout in `check` mode and to stderr in `generate` mode.

### The diagnostic format

```text
<file>:<line>:<column>  FLMxxxx  <message>
```

Two spaces separate the fields, which makes `awk` and a regex both work. The codes are listed in
[errors.md](/errors); the `FLM1xxx` range is compile time, `FLM2xxx` is configuration and schema,
`FLM4xxx` is runtime.

## The non-interactive surface

Every check the Vite plugin runs in development has a command here, and each one exits with a code
and prints something a program can parse.

| Surface | Shape | State |
| --- | --- | --- |
| `flamme check [--json] [--persisted]` | The whole generate pipeline in check mode, writing nothing. `--json` prints the diagnostics as records. | Shipped. |
| `flamme explain <Document> [--json]` | One document's compiled knowledge: root type, variables, the selection tree with its masking marks, the diagnostics, and the `$result`/`$input` type names. `--fragment <Name>` does the same for a fragment. | Shipped. |
| `flamme refs <Fragment> [--json]` | Every document that spreads the fragment, from the `fragments` map the compiler already writes. | Shipped. |
| `flamme generate [--persisted]` | Writes the generated tree; `--persisted` adds `.flamme/persisted.json`. | Shipped. |
| `flamme check --persisted` | Fails when the committed manifest is missing or stale. | Shipped; the runtime's APQ mode is `persistedQueries` on the client. |

## The JSON contract

`--json` is the machine-readable form of `check`, `explain` and `refs`. One invocation prints exactly
one JSON value on stdout and nothing else, whichever way the run ends: stdout is parseable even when
the command exits non-zero. The exit code is the gate; the JSON is the triage. The cases that print
no JSON are named below.

The value is one of three shapes:

- `check --json` prints one array of diagnostic records.
- `explain --json` and `refs --json` print one report object; each carries its diagnostics in a
  `diagnostics` member, so the record shape is the same everywhere.
- A run that stops before it can report the project prints one error object instead:

  ```json
  { "error": { "code": "FLM2001", "message": "config file not found: ./nope.ts" } }
  ```

  That covers a config-load failure (also when `--config` names a missing file) and a command line
  the parser rejects, for example an extra positional. `code` is the `FLMxxxx` code the same failure
  carries in the human line, and `message` is that line's text. A schema that cannot be loaded is
  not this object: the run still reaches the report, so `FLM2002` arrives as a diagnostic record and
  the exit code is `3`.

A usage error or a config-load failure also writes its human message to stderr. The executable adds
one `flamme: <meaning>` line to stderr whenever it exits non-zero (`flamme: compile error`,
`flamme: config or usage error`, and so on), and a usage error adds the usage block. None of that
text goes to stdout, so the JSON value is never interleaved. Two cases do not produce JSON, and both
are deliberate:

- A command line that is malformed before `--json` is reached. The parser stops at the first bad
  token, so `flamme check --bogus --json` leaves stdout empty and prints the usage text on stderr;
  the flag has to come before the mistake to be recognised. An unknown command does the same.
- `--help` and `--version` are answered before the command runs, so they print their own text even
  when `--json` is also on the line.

Exit code `4` is a bug in the CLI and prints its stack; the JSON promise covers the outcomes the CLI
is expected to produce, not that one.

### The diagnostic record

Every diagnostic in every `--json` report is the same seven-key record.

| Key | Type | Meaning |
| --- | --- | --- |
| `code` | string | The stable code: `FLM` and four digits. [errors.md](/errors) is the table. |
| `severity` | string | `error`, `warning` or `info`. |
| `message` | string | The full user-facing message. |
| `file` | string | Posix path relative to the project root. |
| `line` | number | 1-based line. |
| `column` | number | 1-based column. |
| `hint` | string or null | The key is always present. `null` means the compiler has no actionable suggestion. |

What a caller can conclude:

- `severity: "error"` is the only thing that fails the run. `check` exits `1` when at least one
  record is an error, and `0` when the records are warnings or the array is empty.
- `code` is stable across releases, so a filter is safe: `jq '.[] | select(.code == "FLM1031")'`.
- `file`, `line` and `column` locate a position in the file the diagnostic is about, not always a
  file that exists yet: `FLM1025` points at the persisted-query manifest path, which the check is
  asking for.
- Exit `3` is the schema failure (`FLM2002`), its record points at `flamme.config.ts`, and all three
  commands return it.

What it cannot conclude:

- Exit `0` does not mean "no diagnostics". A deprecation is a warning: it is reported and the exit
  code stays `0`.
- A record is not the compiler's full internal object: `related` locations and the source `length`
  are not in it. `message` is prose and is not an identifier, so a script keys on `code`.
- A clean `check` says nothing about how the application uses the generated types. That is the type
  loop below.

### `check --json`

The diagnostics of the whole project as one array:

```bash
flamme check --json
```

```json
[
  {
    "code": "FLM3001",
    "severity": "warning",
    "message": "\"src/pages/+layout.vue\" has no index page, so it is not a route record of its own; every root-level page renders it through `meta.layout`. Add an `index.vue` to make it the record for `/`, or move the layout to the directory it wraps.",
    "file": "src/pages/+layout.vue",
    "line": 1,
    "column": 1,
    "hint": null
  },
  {
    "code": "FLM1023",
    "severity": "warning",
    "message": "Fragment \"MoveDisplay\" is spread on \"SpeciesMove\", which has no key fields; fragment data on an embedded type is not addressable, so its fields are inlined into the parent's read instead and no \" $fragments\" reference is generated for it.",
    "file": "src/pages/[[id]]/+page.gql",
    "line": 27,
    "column": 7,
    "hint": "give \"SpeciesMove\" a key field (schema @key or types: { SpeciesMove: { keys: [\"id\"] } }) to make the fragment addressable, or keep selecting its fields in the parent"
  }
]
```

A clean project prints `[]` and exits `0`. Exit code `1` means at least one record has
`severity: "error"`, so a script gates on the exit code and triages with the JSON. A run that cannot
load the config prints the error object above instead of an array; a schema that cannot be loaded is
still an `FLM2002` record in the array.

### `explain --json`

One object, with the document or `null`, the candidate names, and the diagnostics:

```bash
flamme explain Info --json
flamme explain --fragment SpriteInfo --json
```

```json
{
  "document": {
    "name": "Info",
    "kind": "query",
    "rootType": "Query",
    "hash": "97a269a62aa1c2118c59ed0009e56e1dcd686a89efe354e93194349d09842de2",
    "source": "src/pages/[[id]]/+page.gql",
    "raw": "query Info($id: Int! = 1, $first: Int = 1, $after: String, $last: Int, $before: String) { … }",
    "selection": [
      {
        "key": "species",
        "kind": "field",
        "type": "Species",
        "modifiers": "Species",
        "visible": true,
        "nullable": true,
        "loading": { "kind": "continue" },
        "fields": [
          { "key": "__typename", "kind": "field", "type": "String", "modifiers": "String!", "visible": true, "nullable": false },
          { "key": "id", "kind": "field", "type": "Int", "modifiers": "Int!", "visible": true, "nullable": false, "isKey": true, "loading": { "kind": "value" } }
        ]
      }
    ],
    "keys": [
      { "path": ["species"], "type": "Species", "fields": ["id"], "injected": false },
      { "path": ["species", "evolution_chain[]"], "type": "Species", "fields": ["id"], "injected": false }
    ],
    "loading": "global",
    "policy": "CacheOrNetwork",
    "partial": false,
    "lists": [],
    "paginated": [["species", "moves"]],
    "refetch": {
      "path": ["species", "moves"],
      "method": "cursor",
      "mode": "SinglePage",
      "pageSize": 1,
      "embedded": false,
      "targetType": "Species",
      "paginated": true,
      "direction": "both"
    },
    "variables": [
      { "name": "after", "type": "String", "hasDefault": false },
      { "name": "before", "type": "String", "hasDefault": false },
      { "name": "first", "type": "Int", "hasDefault": true },
      { "name": "id", "type": "Int!", "hasDefault": true },
      { "name": "last", "type": "Int", "hasDefault": false }
    ],
    "types": ["Info$result", "Info$input", "Info$unmasked", "Info$artifact"]
  },
  "names": ["FavoritePreview", "Favorites", "Info", "MoveDisplay", "SpeciesPreview", "SpeciesTypes", "SpriteInfo", "ToggleFavorite"],
  "diagnostics": [
    {
      "code": "FLM1023",
      "severity": "warning",
      "message": "Fragment \"MoveDisplay\" is spread on \"SpeciesMove\", which has no key fields; fragment data on an embedded type is not addressable, so its fields are inlined into the parent's read instead and no \" $fragments\" reference is generated for it.",
      "file": "src/pages/[[id]]/+page.gql",
      "line": 27,
      "column": 7,
      "hint": "give \"SpeciesMove\" a key field (schema @key or types: { SpeciesMove: { keys: [\"id\"] } }) to make the fragment addressable, or keep selecting its fields in the parent"
    }
  ]
}
```

The capture is trimmed for length: `raw` is one line with the rest of the printed document elided,
`selection` one entry per selected row (each with its own `fields`, and the real `species` entry
carries ten), and `keys` one entry per record the cache will create (the real report carries nine).
Everything shown is verbatim. The diagnostic record is the same seven-key shape `check --json`
prints, and every `--json` report of a run carries the same diagnostics, so an agent reads them once
and not per command.

`document` is `null` when the project has no such document, or when it does not compile; the
`names` array is the same "did you mean" list the human output prints. Every key is present in every
outcome. The exit code is `0` for a reported document, `1` for an error diagnostic, `2` for a name
the project does not have, and `3` when the schema could not be loaded.

### `refs --json`

One object, with the definition site or `null`, every spread site, and the diagnostics:

```bash
flamme refs SpriteInfo --json
```

```json
{
  "fragment": "SpriteInfo",
  "definition": {
    "file": "src/components/Sprite.vue",
    "line": 25,
    "column": 2,
    "onType": "Species"
  },
  "references": [
    {
      "document": "SpeciesPreview",
      "kind": "fragment",
      "file": "src/components/SpeciesPreview.vue",
      "line": 30,
      "column": 3
    },
    {
      "document": "Info",
      "kind": "query",
      "file": "src/pages/[[id]]/+page.gql",
      "line": 8,
      "column": 4
    }
  ],
  "diagnostics": [
    {
      "code": "FLM1023",
      "severity": "warning",
      "message": "Fragment \"MoveDisplay\" is spread on \"SpeciesMove\", which has no key fields; fragment data on an embedded type is not addressable, so its fields are inlined into the parent's read instead and no \" $fragments\" reference is generated for it.",
      "file": "src/pages/[[id]]/+page.gql",
      "line": 27,
      "column": 7,
      "hint": "give \"SpeciesMove\" a key field (schema @key or types: { SpeciesMove: { keys: [\"id\"] } }) to make the fragment addressable, or keep selecting its fields in the parent"
    }
  ]
}
```

`kind` is `query`, `mutation`, `subscription` or `fragment`, which is what tells an agent whether a
spreader is another fragment or a document that will be fetched. The exit codes match `explain`:
`0`, `1`, `2` for a name the project does not have, and `3` for a schema failure.

## `flamme explain`

The whole compiled shape of one document, which is the answer to "what did the compiler do with
this query":

```bash
flamme explain Info
flamme explain --fragment SpriteInfo
```

```text
src/pages/[[id]]/+page.gql:27:7  FLM1023  Fragment "MoveDisplay" is spread on "SpeciesMove", which has no key fields; fragment data on an embedded type is not addressable, so its fields are inlined into the parent's read instead and no " $fragments" reference is generated for it.
Info — query
rootType    Query
hash        97a269a62aa1c2118c59ed0009e56e1dcd686a89efe354e93194349d09842de2
source      src/pages/[[id]]/+page.gql
types       Info$result, Info$input, Info$unmasked, Info$artifact
variables   after: String, before: String, first: Int = <default>, id: Int! = <default>, last: Int
loading     global
policy      CacheOrNetwork
partial     false
lists       (none)
pagination  species.moves (cursor, SinglePage, pageSize 1)
keys        species  Species  id
            species.evolution_chain[]  Species  id
            species.evolution_chain[].sprites  SpeciesSprites  (none)
            species.moves  SpeciesMoveConnection  (none)
            species.moves.edges[]  SpeciesMoveEdge  (none)
            species.moves.edges[].node  SpeciesMove  (none)
            species.moves.edges[].node.move  Move  (none)
            species.moves.pageInfo  PageInfo  (none)
            species.sprites  SpeciesSprites  (none)
raw:
  query Info($id: Int! = 1, $first: Int = 1, $after: String, $last: Int, $before: String) {
  …one species block, with the four fragments printed in…
```

The command prints the diagnostics it found first, then the explanation. The capture is trimmed at
the `raw` line: the block that follows is around forty lines of the printed document, and then a
`selection:` list with one line per selected row. The two parts that answer the questions a reader
actually has are `keys`, which shows every record the cache will create and the fields it will key it
on, and `raw`, which is the exact document the transport sends with the fragment spreads already
printed in.

## `flamme refs`

The reverse index: who spreads this fragment. Useful before renaming or deleting one.

```bash
flamme refs SpriteInfo
```

```text
src/pages/[[id]]/+page.gql:27:7  FLM1023  Fragment "MoveDisplay" is spread on "SpeciesMove", which has no key fields; fragment data on an embedded type is not addressable, so its fields are inlined into the parent's read instead and no " $fragments" reference is generated for it.
SpriteInfo — fragment on Species
definition  src/components/Sprite.vue:25:2
spreads     2
  SpeciesPreview            src/components/SpeciesPreview.vue:30:3  fragment
  Info                      src/pages/[[id]]/+page.gql:8:4  query
```

The `kind` column is what tells an agent whether a spreader is another fragment or a document that
will be fetched.

## The type loop, with no editor

Two commands, in this order, are the whole type story for an agent:

```bash
flamme check --json
vue-tsc --noEmit --pretty false
```

`flamme check --json` answers "are the documents valid against the schema, and what did the compiler
build". `vue-tsc --noEmit --pretty false` answers "does the application use the generated types
correctly". Neither substitutes for the other, and the second one carries the weight a checker
carries in any TypeScript project: Flamme's generated types are ordinary TypeScript modules, so
`vue-tsc` is the type authority for every read site.

The reference tooling cannot make that claim. `gql.tada`'s numbered diagnostics run inside its
language-service plugin, and the CLI reference states that `tsc` and other compiler processes do not
run them. Measured on an installed `gql.tada@1.11.3` project, `tsc --noEmit` exited `0` for an
unknown field, a missing required argument and a wrong argument type, because the invalid document
degrades to a widened type instead of failing. Only `gql-tada check` reports those. In a Flamme
project the compiler produces the document error before any checker runs, and the checker then has
real types to check at the use site.

### A worked round

The component reads a field its fragment does not select:

```vue:src/components/Sprite.vue
<script setup lang="ts">
import type { SpriteInfo$key } from '$flamme';

const props = defineProps<{ readonly species: SpriteInfo$key }>();
// The fragment selects `name` and `sprites.front`; `pokedexNumber` is the page's field.
export const label = props.species.pokedexNumber;
</script>
```

**1. The document check passes.** Nothing is wrong with the document itself; the read is a usage
error, and the compiler has no opinion about it. The Pokedex tree carries the two warnings printed
above and no error record, so the exit code is `0`:

```console
$ flamme check --json
# the two warning records shown under "check --json"; no record has severity "error"
$ echo $?
0
```

**2. The type check is not.**

```console
$ vue-tsc --noEmit --pretty false
src/components/Sprite.vue(6,36): error TS2339: Property 'pokedexNumber' does not exist on type 'SpriteInfo$key'.
$ echo $?
2
```

**3. Fix the read, then run both again.** Selecting `pokedexNumber` in `SpriteInfo`, or reading it
from the page's own `Info$result`, turns the second command silent. The first command's records only
change when the edit also changed a document.

### Parsing `vue-tsc` output

`--pretty false` prints one line per error, in the same shape `tsc` uses:

```text
<file>(<line>,<column>): error TS<code>: <message>
```

That is a fixed grammar, so a regex is enough and no JSON form is needed:
`^(?<file>[^(]+)\((?<line>\d+),(?<column>\d+)\): error TS(?<code>\d+): (?<message>.*)$`. With
`--pretty` on (the default outside CI), an error spans several lines and carries colour, which is
why the loop passes `--pretty false`. The exit code is `0` when there is no error and non-zero when
there is, so `vue-tsc` gates the same way `flamme check` does.

Order matters in one direction only: run `flamme check --json` first. A document error means the
generated tree was not rewritten, so `vue-tsc` would report on stale types.

## Persisted queries from CI

```bash
flamme generate --persisted     # writes .flamme/persisted.json
flamme check --persisted        # fails when it is missing or does not match the documents
```

`flamme check --persisted` compares by operation id rather than by bytes, so a hand-reformatted but
equivalent manifest passes, and reports `FLM1025` (error, exit 1) when the file is missing or stale.
`flamme check` without the flag is unchanged.

Real output for the Pokedex documents (four operations over eight compiled documents; a fragment is
never an operation, so fragments have no entry). The `body` values are trimmed here; the file
carries the printed document):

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
    {
      "id": "97a269a62aa1c2118c59ed0009e56e1dcd686a89efe354e93194349d09842de2",
      "name": "Info",
      "type": "query",
      "body": "query Info($id: Int! = 1, $first: Int = 1, $after: String, $last: Int, $before: String) { … }\n"
    },
    {
      "id": "459136188a16390cc3cf6417526e761220b39bdb4bc57c6de8c71bcef0ade9f6",
      "name": "SpeciesTypes",
      "type": "query",
      "body": "query SpeciesTypes($id: Int! = 1) { … }\n"
    },
    {
      "id": "d11777e5f740f2c1a4566ca389b544b86d22d32e3be5d332d5cd30662bbf1272",
      "name": "ToggleFavorite",
      "type": "mutation",
      "body": "mutation ToggleFavorite($id: Int!) { … }\n"
    }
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
`{ id, variables }` body leaves unspecified. See [cache.md](/cache) for where the client option
goes and [limitations.md](/limitations) for what a server still has to provide.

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

### This repository's own workflow

The commands on this page are the library's, and they work in any project. Building *this*
repository is a separate matter: its tasks are run by moon (`.moon/`, `moon.yml`), this
repository's internal task runner. Task names like `moon run pokedex:build` are how this repo
builds its own example app; a Flamme user never needs them, and nothing in a user project depends
on moon.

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

- [errors.md](/errors) for the `FLMxxxx` table and the runtime error classes.
- [types.md](/types) for the type surface `vue-tsc` checks and the diagnostics table.
- [limitations.md](/limitations) for what is declared but not wired, including the LSP decision.
- [getting-started.md](/getting-started) for the generated tree a script would read.
