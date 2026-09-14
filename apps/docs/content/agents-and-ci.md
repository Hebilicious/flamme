---
title: "For agents and CI"
group: "Operating"
order: 2
slug: "agents-and-ci"
---

# For agents and CI

The compiler is designed to be driven by programs: every check the Vite plugin runs in development
has a non-interactive equivalent that exits with a code and prints something a program can parse.

## Exit codes

| Code | Meaning | What to do |
| --- | --- | --- |
| `0` | Everything compiled. Warnings are allowed. | Continue. |
| `1` | At least one `FLM1xxx` error diagnostic. | Read the diagnostics. `generate` wrote nothing, unless the failure came from `afterEmit`, which reports after the tree is on disk. |
| `2` | A missing or invalid config file, or an unusable command line. | Fix the invocation or the config. |
| `3` | The GraphQL schema could not be loaded (`FLM2002`). | Check `schemaPath`, `schema` or `url`. |
| `4` | A bug in the CLI. The only code that prints a stack trace. | Report it with the stack. |

The three reporting commands agree on the code: `check`, `explain` and `refs` all return `3` for
`FLM2002`, in both the human and the `--json` output. Only exit code `4` prints a stack. Every other
failure is one line on stderr, plus the usage block when the command line itself is wrong, and the
executable adds one `flamme: <meaning>` line to stderr whenever it exits non-zero (`flamme: compile
error`, `flamme: config or usage error`, and so on).

## The commands

| Command | What it prints | State |
| --- | --- | --- |
| `flamme check [--json] [--persisted]` | The whole generate pipeline in check mode, writing nothing. `--json` prints the diagnostics as records. | Shipped. |
| `flamme explain <Document> [--json]` | One document's compiled knowledge: root type, variables, the selection tree with its masking marks, the diagnostics, and the `$result`/`$input` type names. `--fragment <Name>` does the same for a fragment. | Shipped. |
| `flamme refs <Fragment> [--json]` | Every document that spreads the fragment, from the `fragments` map the compiler already writes. | Shipped. |
| `flamme generate [--persisted]` | Writes the generated tree; `--persisted` adds `.flamme/persisted.json`. | Shipped. |

## `flamme check`

The command to use in CI: the whole generate pipeline in check mode, with **no writes**. It exits
`1` if any diagnostic has severity `error`, and warnings do not fail the run.

```bash
flamme check
```

Real output from the Pokedex example (two warnings, so the exit code is `0`):

```text
src/pages/+layout.vue:1:1  FLM3001  "src/pages/+layout.vue" has no index page, so it is not a route record of its own; every root-level page renders it through `meta.layout`. Add an `index.vue` to make it the record for `/`, or move the layout to the directory it wraps.
src/pages/[[id]]/+page.gql:27:7  FLM1023  Fragment "MoveDisplay" is spread on "SpeciesMove", which has no key fields; fragment data on an embedded type is not addressable, so its fields are inlined into the parent's read instead and no " $fragments" reference is generated for it.
```

Each line is a complete review: the file, the position, the code, and the consequence in the
message. Diagnostics go to stdout in `check` mode and to stderr in `generate` mode.

```text
<file>:<line>:<column>  FLMxxxx  <message>
```

Two spaces separate the fields, which makes `awk` and a regex both work. The codes are listed in
[Errors](/errors): `FLM1xxx` is compile time, `FLM2xxx` configuration and schema, `FLM4xxx`
runtime.

```proof
id: flamme-check-json-diagnostic
claim: `flamme check --json` prints machine-readable diagnostics with a code, a severity and a position.
check: flamme-check-json-diagnostic
expected: The JSON array holds one record per diagnostic, each with `code`, `severity`, `file`, `line` and `column`.
```

### `check --json`

```bash
flamme check --json
```

The diagnostics of the whole project as one array. One record, verbatim:

```json
[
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
load the config prints the error object below instead of an array.

### `check --persisted`

```bash
flamme generate --persisted     # writes .flamme/persisted.json
flamme check --persisted        # fails when it is missing or does not match the documents
```

`flamme check --persisted` compares by operation id rather than by bytes, so a hand-reformatted but
equivalent manifest passes, and reports `FLM1025` (error, exit `1`) when the file is missing or
stale. Without the flag, `flamme check` is unchanged. The diagnostic points at the manifest path,
which is the file the check is asking for.

## `flamme explain <Document>`

The whole compiled shape of one document, which is the answer to "what did the compiler do with this
query":

```bash
flamme explain Info
```

The command prints one line naming the document and its kind, then the facts:

```text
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
            species.moves  SpeciesMoveConnection  (none)
raw:
  query Info($id: Int! = 1, $first: Int = 1, $after: String, $last: Int, $before: String) {
```

The diagnostics it found are printed first, and the capture is trimmed: the `keys` list is shortened,
and the block after `raw` is the printed document, then a `selection:` list with one line per
selected row. `keys` lists every record the cache will create and the fields it keys it on, and `raw`
is the exact document the transport sends, with the fragment spreads already printed in.

### `flamme explain --fragment <Name>`

```bash
flamme explain --fragment SpriteInfo
```

```text
rootType    Species
hash        24dc349133e0fb906ce51acf439d49b0ef3eeb6b984df4a3422fd8b2fd810e2c
source      src/components/Sprite.vue
types       SpriteInfo$data, SpriteInfo$key, SpriteInfo$artifact
variables   (none)
keys        (root)  Species  id [injected]
            sprites  SpeciesSprites  (none)
```

The same report for a fragment, trimmed to its head: its type, the key fields the cache addresses it
by (`[injected]` marks a field the compiler added), and the `$data`/`$key` pair a component's prop is
typed with.

## `flamme refs <Fragment>`

The reverse index: who spreads this fragment. Useful before renaming or deleting one.

```bash
flamme refs SpriteInfo
```

```text
definition  src/components/Sprite.vue:25:2
spreads     2
  SpeciesPreview            src/components/SpeciesPreview.vue:30:3  fragment
  Info                      src/pages/[[id]]/+page.gql:8:4  query
```

The line above the block names the fragment and the type it is on, and the `kind` column tells an
agent whether a spreader is another fragment or a document that will be fetched. The exit codes
match `explain`: `0` for a reported fragment, `1` for an error diagnostic, `2` for a name the
project does not have, `3` for a schema failure.

## `flamme generate --persisted`

```bash
flamme generate --persisted
```

`--persisted` writes `.flamme/persisted.json`, a flat map from operation name to the sha256 id a
server registers the operation under, plus the exact body that id was taken over. The manifest of
the Pokedex documents, trimmed:

```json
{
  "format": "flamme-persisted-query-manifest",
  "version": 1,
  "idRule": "sha256(raw)",
  "compiler": "0.0.0",
  "operations": [
    {
      "id": "97a269a62aa1c2118c59ed0009e56e1dcd686a89efe354e93194349d09842de2",
      "name": "Info",
      "type": "query",
      "body": "query Info($id: Int! = 1, $first: Int = 1, $after: String, $last: Int, $before: String) { ... }\n"
    }
  ]
}
```

A fragment is never an operation, so fragments have no entry. The id rule is `sha256(raw)`: `raw` is
printed from the AST, so whitespace, comments and formatting never reach it, a semantic edit changes
it, and the printed document is the body a client sends on a retry, so a server that hashes the
bytes it received computes the advertised id. `generate --persisted` also adds a `persisted` member
to `.flamme/manifest.json` (`{ "file": "persisted.json", "idRule": "sha256(raw)", "operations": {
"<Name>": "<id>" } }`), the same ids as each document's `hash`.
[Persisted queries](/persisted-queries) covers the runtime side.

## The JSON an agent parses

`--json` is the machine-readable form of `check`, `explain` and `refs`. One invocation prints
exactly one JSON value on stdout and nothing else, whichever way the run ends, so stdout stays
parseable even when the command exits non-zero: the exit code is the gate and the JSON is the triage.

`jsonDiagnostics(diagnostics)` maps a diagnostic list to the record array every report carries, and
`jsonFailure(code, message)` builds the one object a run prints when it stops before it can report:

```json
{ "error": { "code": "FLM2001", "message": "config file not found: ./nope.ts" } }
```

That covers a config-load failure, including a `--config` path that does not exist, and a command
line the parser rejects. A schema that cannot be loaded is not this object: the run still reaches the
report, so `FLM2002` arrives as a record with exit code `3`. The three shapes are: an array for
`check --json`, one report object for `explain --json` and `refs --json` (each carrying its
diagnostics in a `diagnostics` member), and the error object alone when nothing could be reported.

### The diagnostic record

Every diagnostic in every `--json` report is the same seven-key record.

| Key | Type | Meaning |
| --- | --- | --- |
| `code` | string | The stable code: `FLM` and four digits. [Errors](/errors) is the table. |
| `severity` | string | `error`, `warning` or `info`. |
| `message` | string | The full user-facing message. |
| `file` | string | Posix path relative to the project root. |
| `line` | number | 1-based line. |
| `column` | number | 1-based column. |
| `hint` | string or null | The key is always present. `null` means the compiler has no actionable suggestion. |

What a caller can conclude:

- `severity: "error"` fails the run, and `code` is stable, so `jq '.[] | select(.code == "FLM1031")'`
  is a safe filter.
- `file`, `line` and `column` locate a position in the file the diagnostic is about, not always a
  file that exists yet: `FLM1025` points at the persisted-query manifest path.
- Exit `3` is the schema failure (`FLM2002`), whose record points at `flamme.config.ts`.

What it cannot conclude: exit `0` does not mean "no diagnostics", because a deprecation is reported
as a warning while the exit code stays `0`; and a record is not the compiler's full internal object,
so `message` is prose, which is why a script keys on `code`.

Two cases print no JSON, both deliberately: a command line malformed before `--json` is reached
(`flamme check --bogus --json` stops at `--bogus`, leaves stdout empty and prints the usage text on
stderr), and `--help` or `--version`, which are answered before the command runs.

## The type loop, with no editor

Two commands, in this order, are the whole type story for an agent:

```bash
flamme check --json
vue-tsc --noEmit --pretty false
```

`flamme check --json` answers "are the documents valid against the schema, and what did the compiler
build". `vue-tsc --noEmit --pretty false` answers "does the application use the generated types
correctly". Neither substitutes for the other: the generated types are ordinary TypeScript modules,
so `vue-tsc` is the type authority for every read site.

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
error, and the compiler has no opinion about it. The tree carries the two warnings printed above and
no error record, so the exit code is `0`:

```console
$ flamme check --json   # the warning records shown above; no record has severity "error"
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
from the page's own `Info$result`, turns the second command silent; the first command's records only
change when the edit also changed a document.

`--pretty false` prints one line per error, in the same shape `tsc` uses:

```text
<file>(<line>,<column>): error TS<code>: <message>
```

That is a fixed grammar, so a regex is enough and no JSON form is needed. With `--pretty` on (the
default outside CI), an error spans several lines and carries colour, which is why the loop passes
`--pretty false`. The exit code is `0` when there is no error and non-zero when there is, so
`vue-tsc` gates the same way `flamme check` does.

Order matters in one direction only: run `flamme check --json` first, because a document error means
the generated tree was not rewritten and `vue-tsc` would then report on stale types.
