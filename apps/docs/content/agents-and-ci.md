---
title: "For agents and CI"
group: "Operating"
order: 2
slug: "agents-and-ci"
---

# For agents and CI

Every validation pass the Vite plugin runs during development has a non-interactive CLI equivalent. Each command returns a predictable exit code and supports `--json` output so CI jobs and coding agents can gate builds and inspect compiled documents without scraping formatted terminal logs.

::: diagram Checking and generating in CI
scriptable-surfaces
:::

## Exit codes

| Code | Meaning                                                                                      | Action                                                                                                                |
| ---- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `0`  | Compilation succeeded. Warnings may still be present.                                        | Continue the pipeline.                                                                                                |
| `1`  | One or more `FLM1xxx` error diagnostics occurred.                                            | Read the diagnostics and fix the documents. `generate` writes nothing unless the error came from an `afterEmit` hook. |
| `2`  | Invalid CLI arguments, missing config file, or an unknown document name in `explain`/`refs`. | Fix the command invocation or `flamme.config.ts`.                                                                     |
| `3`  | The GraphQL schema could not be loaded (`FLM2002`).                                          | Check `schemaPath`, `schema`, or `url` in `flamme.config.ts`.                                                         |
| `4`  | Internal CLI crash. The only exit code that prints a stack trace.                            | Report the bug with the full stack trace.                                                                             |

`check`, `explain`, and `refs` all return `3` on `FLM2002` in both human and `--json` modes. Whenever the CLI exits non-zero, it appends a short `flamme: <reason>` line to stderr (for example `flamme: compile error` or `flamme: config or usage error`).

## Command overview

| Command                                          | Purpose                                                                                                                                                                                            |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flamme check [--json] [--persisted]`            | Runs the full compiler pipeline in read-only mode without writing files.                                                                                                                           |
| `flamme explain <Document> [--json]`             | Prints compiled metadata for a query, mutation, or subscription: root type, hash, variables, cache keys, selection tree, and generated type names. Pass `--fragment <Name>` to inspect a fragment. |
| `flamme refs <Fragment> [--json]`                | Lists every operation and fragment that spreads the named fragment.                                                                                                                                |
| `flamme generate [--declarations] [--persisted]` | Compiles documents and writes `.flamme/` (or `*.d.gql.ts` sidecars with `--declarations`, `.flamme/persisted.json` with `--persisted`).                                                            |
| `flamme lsp [--stdio]`                           | Runs the Rust-backed GraphQL Language Server (`flamme-lsp`) over stdio for editor completion, hover, definition, and live `FLM` diagnostics ([Editor setup and LSP](/editor-setup)).               |
| `tsc --runExternalCode --noEmit`                 | Type-checks `.vue`, `.gql`, and `.ts` files natively in TypeScript 7.1 via `@vue/content-mapper` and `@flamme-graphql/content-mapper`.                                                             |

## Validating in CI with `flamme check`

Run `flamme check` in CI to validate all GraphQL documents without modifying disk state. It exits `1` when any diagnostic has severity `error`. Warnings are printed but exit `0`.

```bash
flamme check
```

Example output with a warning (exit code `0`):

```text
src/pages/[[id]]/+page.gql:58:7  FLM1023  Fragment "MoveDisplay" is spread on "SpeciesMove", which has no key fields; fragment data on an embedded type is not addressable, so its fields are inlined into the parent's read instead and no " $fragments" reference is generated for it.
```

Diagnostics are written to stdout in `check` mode and to stderr in `generate` mode, using two spaces between fields:

```text
<file>:<line>:<column>  FLMxxxx  <message>
```

See [Errors](/errors) for the complete code reference: `FLM1xxx` for compile diagnostics, `FLM2xxx` for config and schema errors, `FLM3xxx` for route and transport errors, and `FLM4xxx` for runtime errors.

```proof
id: flamme-check-json-diagnostic
claim: `flamme check --json` outputs machine-readable diagnostics with code, severity, file, line, and column.
check: flamme-check-json-diagnostic
expected: The JSON output is an array containing an `FLM1xxx` error record with exact file, line, and column coordinates.
```

### Checking persisted queries

If your server uses a persisted-query allowlist, generate and commit the manifest locally (`flamme generate --persisted`), then run `flamme check --persisted` alone in CI so drift fails the build instead of being silently overwritten:

```bash
# Local: regenerate and commit .flamme/persisted.json
flamme generate --persisted

# CI: verify the committed manifest matches the current documents
flamme check --persisted
```

`flamme check --persisted` compares operations by their SHA-256 id rather than raw file bytes, so formatting differences in `.flamme/persisted.json` do not cause false failures. If the manifest is missing or any operation id has drifted, it reports error `FLM1025` against the manifest path and exits `1`.

## Inspecting documents with `flamme explain`

Use `flamme explain` to see exactly what the compiler inferred for an operation: its variables, cache policy, normalized cache keys, pagination settings, generated TypeScript symbols, and the printed wire document with fragment spreads included.

```bash
flamme explain Info
```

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

Pass `--fragment` to inspect a fragment instead:

```bash
flamme explain --fragment SpriteInfo
```

```text
rootType    Species
hash        24dc349133e0fb906ce51acf439d49b0ef3eeb6b984df4a3422fd8b2fd810e2c
source      src/components/Sprite/SpriteInfo.gql
types       SpriteInfo$data, SpriteInfo$key, SpriteInfo$artifact
variables   (none)
keys        (root)  Species  id [injected]
            sprites  SpeciesSprites  (none)
```

`[injected]` indicates a key field the compiler added automatically so the cache can address the record.

## Finding fragment callers with `flamme refs`

Before renaming, editing, or deleting a fragment, run `flamme refs <Fragment>` to see every fragment and operation that spreads it.

```bash
flamme refs SpriteInfo
```

```text
definition  src/components/Sprite/SpriteInfo.gql:1:1
spreads     2
  SpeciesPreview            src/components/SpeciesPreview/SpeciesPreview.gql:4:3  fragment
  Info                      src/pages/[[id]]/+page.gql:8:4  query
```

The trailing kind column (`fragment`, `query`, `mutation`, or `subscription`) tells you whether a caller is another fragment or an executable operation. Exit codes match `explain`: `0` on success, `1` on compile errors, `2` if the fragment does not exist, and `3` on a schema error.

## Generating a persisted-query manifest

```bash
flamme generate --persisted
```

This writes `.flamme/persisted.json` with one entry per operation (fragments are inlined into their parent operations and never appear as standalone entries; `compiler` is shown with an illustrative version string):

```json
{
  "format": "flamme-persisted-query-manifest",
  "version": 1,
  "idRule": "sha256(raw)",
  "compiler": "0.1.0",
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

Each `id` is `sha256(raw)`, computed over the AST-printed document body. Formatting or comment edits do not change the hash, while any semantic change updates it. `flamme generate --persisted` also adds a `persisted` summary block (`{ "file": "persisted.json", "idRule": "sha256(raw)", "operations": { "<Name>": "<id>" } }`) to `.flamme/manifest.json`. See [Persisted queries](/persisted-queries) for client configuration and server setup.

## Structured `--json` output

Pass `--json` to `check`, `explain`, or `refs` to guarantee a single valid JSON value on stdout regardless of exit code. Scripts should gate on the exit code and parse stdout for details.

- `flamme check --json` prints a JSON array of diagnostic records (`[]` on a clean project).
- `flamme explain --json` and `flamme refs --json` print a single report object with a `diagnostics` array.
- If the command stops before compiling (such as a missing config file or bad CLI option), stdout contains a single error envelope built by `jsonFailure(code, message)`:

```json
{ "error": { "code": "FLM2001", "message": "config file not found: ./nope.ts" } }
```

Schema load errors (`FLM2002`) still reach the report phase, so they arrive as a normal diagnostic record pointing at `flamme.config.ts` with exit code `3`. Two cases intentionally print no JSON: `--help`/`--version`, and an invalid flag appearing before `--json` (which prints usage text to stderr).

### Diagnostic record schema

Every diagnostic emitted via `jsonDiagnostics(diagnostics)` has the same seven keys:

| Key        | Type             | Description                                             |
| ---------- | ---------------- | ------------------------------------------------------- |
| `code`     | `string`         | Stable diagnostic code (`FLM` plus four digits).        |
| `severity` | `string`         | `"error"`, `"warning"`, or `"info"`.                    |
| `message`  | `string`         | Human-readable explanation.                             |
| `file`     | `string`         | POSIX path relative to the project root.                |
| `line`     | `number`         | 1-based line number.                                    |
| `column`   | `number`         | 1-based column number.                                  |
| `hint`     | `string \| null` | Actionable fix suggestion, or `null` when none applies. |

Example record from `flamme check --json`:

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

Always filter scripts by `code` (for example `jq '.[] | select(.code == "FLM1031")'`) rather than matching `message` prose, and remember that exit code `0` can still include warnings such as deprecated fields (`FLM1031`).

## Headless verification loop

Because `@flamme-graphql/content-mapper` and `@vue/content-mapper` map `.gql` and `.vue` files in memory inside TypeScript 7.1, you do **not** need to run `flamme generate` before typechecking on a clean checkout:

```bash
flamme check --json
tsc --runExternalCode --noEmit --pretty false
```

Run them in that order:

1. `flamme check --json` validates every GraphQL document, checks 1:1 fragment ownership (`FLM1075`/`FLM1076`), emits machine-readable diagnostics (`[]` on a clean project), and exits `1` on any compile error. If it fails, stop before running `tsc`.
2. `tsc --runExternalCode --noEmit --pretty false` runs `@vue/content-mapper` and `@flamme-graphql/content-mapper` directly over your `.vue` and `.gql` files, type-checking `$result`, `$input`, `$data`, `$key`, and `fragmentProp(...)` with zero generated files on disk.

Passing `--pretty false` disables ANSI color codes and formats every TypeScript error onto a single parseable line:

```text
<file>(<line>,<column>): error TS<code>: <message>
```

### Example: catching an unmasked field read

Suppose a component reads a field (`pokedexNumber`) that its colocated fragment (`SpriteInfo.gql`) did not select:

```vue:src/components/Sprite/Sprite.vue
<script setup vapor lang="ts">
import { fragmentProp } from '@flamme-graphql/vue';
import SpriteInfo from './SpriteInfo.gql';

const props = defineProps({ species: fragmentProp(SpriteInfo) });
export const label = props.species.pokedexNumber;
</script>
```

1. `flamme check --json` exits `0` because the GraphQL documents themselves are valid and `SpriteInfo.gql` is owned by `Sprite.vue`.
2. `tsc --runExternalCode --noEmit --pretty false` exits `2` with a clear error:

```console
$ tsc --runExternalCode --noEmit --pretty false
src/components/Sprite/Sprite.vue(6,36): error TS2339: Property 'pokedexNumber' does not exist on type 'SpriteInfo$key'.
```

3. Adding `pokedexNumber` to `src/components/Sprite/SpriteInfo.gql` or reading it from the parent query resolves the error immediately on the next pass, with no regeneration step required.
