---
title: "For agents and CI"
group: "Operating"
order: 2
slug: "agents-and-ci"
---

# For agents and CI

Every compiler check that Vite runs in development has a non-interactive CLI equivalent with stable exit codes and `--json` output so CI jobs and coding agents can gate builds and inspect compiled documents without scraping terminal formatting.

::: diagram Checking and generating in CI
scriptable-surfaces
:::

## Exit codes

| Code | Meaning                                                 | Action                                   |
| ---- | ------------------------------------------------------- | ---------------------------------------- |
| `0`  | Clean compile (warnings may still appear)               | Continue pipeline                        |
| `1`  | One or more `FLM1xxx` error diagnostics                 | Fix reported documents                   |
| `2`  | Bad CLI flags, missing config, or unknown document name | Fix CLI invocation or `flamme.config.ts` |
| `3`  | GraphQL schema load failure (`FLM2002`)                 | Check `schemaPath`, `schema`, or `url`   |
| `4`  | Internal crash (prints stack trace)                     | Report bug with stack trace              |

## Command overview

| Command                                           | Purpose                                                              |
| ------------------------------------------------- | -------------------------------------------------------------------- |
| `flamme check [--json] [--persisted]`             | Read-only validation (plus persisted manifest drift check `FLM1025`) |
| `flamme explain <Document> [--fragment] [--json]` | Prints hash, variables, cache keys, types, and printed wire GraphQL  |
| `flamme refs <Fragment> [--json]`                 | Lists every file, line, and column spreading a fragment              |
| `flamme generate [--declarations] [--persisted]`  | Materializes `.flamme/`, `*.d.gql.ts` sidecars, or `persisted.json`  |
| `flamme lsp [--stdio]`                            | Rust-backed GraphQL LSP ([Editor setup](/editor-setup))              |
| `tsc --runExternalCode --noEmit`                  | Native typechecking over `.vue`, `<fragment>`, `.gql`, and `.ts`     |

## Validating in CI with `flamme check`

`flamme check` validates all GraphQL documents without writing files, exiting `1` on errors and `0` on warnings (such as `FLM1023` or `FLM1031`). Diagnostics format as `<file>:<line>:<column>  FLMxxxx  <message>` (stdout in `check`, stderr in `generate`). See [Errors](/errors) for every diagnostic code.

```bash
pnpm exec flamme check --json
```

```proof
id: flamme-check-json-diagnostic
claim: `flamme check --json` outputs machine-readable diagnostics with code, severity, file, line, and column.
check: flamme-check-json-diagnostic
expected: The JSON output is an array containing an `FLM1xxx` error record with exact file, line, and column coordinates.
```

For persisted-query allowlists, commit `.flamme/persisted.json` locally (`flamme generate --persisted`) and run `flamme check --persisted` alone in CI so drift fails with `FLM1025`.

## Inspecting documents (`explain` and `refs`)

```bash
pnpm exec flamme explain Info
pnpm exec flamme explain --fragment SpriteInfo
pnpm exec flamme refs SpriteInfo
```

```text:flamme explain Info
rootType    Query
hash        97a269a62aa1c2118c59ed0009e56e1dcd686a89efe354e93194349d09842de2
source      src/pages/[[id]]/+page.gql
types       Info$result, Info$input, Info$unmasked, Info$artifact
variables   after: String, before: String, first: Int = <default>, id: Int! = <default>, last: Int
loading     global
policy      CacheOrNetwork
partial     false
pagination  species.moves (cursor, SinglePage, pageSize 1)
keys        species  Species  id
```

```text:flamme refs SpriteInfo
definition  src/components/Sprite/SpriteInfo.gql:1:1
spreads     2
  SpeciesPreview            src/components/SpeciesPreview/SpeciesPreview.gql:4:3  fragment
  Info                      src/pages/[[id]]/+page.gql:8:4  query
```

## Structured `--json` output

Pass `--json` to `check`, `explain`, or `refs` for one valid JSON value on stdout (`[]` for a clean `check`; `{ "error": { "code", "message" } }` on early config failures like `FLM2001`). Every diagnostic record shares seven keys:

| Key        | Type             | Meaning                             |
| ---------- | ---------------- | ----------------------------------- |
| `code`     | `string`         | Stable `FLMxxxx` code               |
| `severity` | `string`         | `"error"`, `"warning"`, or `"info"` |
| `message`  | `string`         | Human-readable message              |
| `file`     | `string`         | POSIX path relative to project root |
| `line`     | `number`         | 1-based line number                 |
| `column`   | `number`         | 1-based column number               |
| `hint`     | `string \| null` | Fix suggestion, or `null`           |

Filter scripts by `code` (e.g. `jq '.[] | select(.code == "FLM1031")'`) rather than matching message prose.

## Headless verification loop

Because `@flamme-graphql/content-mapper` and `@vue/content-mapper` type `.gql` files and `<fragment lang="graphql">` blocks directly in memory, CI does not need `flamme generate` before typechecking:

```bash
pnpm exec flamme check --json
pnpm exec tsc --runExternalCode --noEmit --pretty false
```

1. `flamme check --json` validates GraphQL documents and 1:1 fragment ownership (`FLM1075`, `FLM1076`). Stop here if exit code is non-zero.
2. `tsc --runExternalCode --noEmit --pretty false` type-checks `.vue`, `.gql`, and `.ts` with one parseable line per error:

```console
$ tsc --runExternalCode --noEmit --pretty false
src/components/Sprite/Sprite.vue(6,36): error TS2339: Property 'pokedexNumber' does not exist on type 'SpriteInfo$key'.
```

Adding `pokedexNumber` to the component's fragment fixes the error on the next pass with zero regeneration step.
