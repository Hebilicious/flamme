---
title: "For agents and CI"
group: "Operating"
order: 2
slug: "agents-and-ci"
---

# For agents and CI

Every compiler check that Vite runs in development has a non-interactive CLI equivalent built on [AcidCat](https://github.com/Hebilicious/acidcat): JSON-first output by default, stable exit codes, and an MCP stdio server (`flamme mcp`) exposing the same capabilities to coding agents without scraping terminal output.

::: diagram Checking and generating in CI
scriptable-surfaces
:::

## Exit codes

| Code  | Meaning                                                                                                                                                                                                | Action                                        |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| `0`   | Clean run (warnings may still appear) or clean shutdown of `mcp` or `lsp` after `SIGINT`                                                                                                               | Continue pipeline                             |
| `1`   | Negative check/typecheck/impact/diff verdict or declared failure (`ConfigError`, `SchemaError`, `ManifestError`, `GitError`, `FixConflictError`, `TypeScriptUnavailable`, `CompileFailed`, `NotFound`) | Inspect JSON `_tag` / `diagnostics` on stdout |
| `2`   | Unknown command                                                                                                                                                                                        | Check `flamme --help`                         |
| `3`   | Invalid CLI flags or missing required input                                                                                                                                                            | Fix CLI invocation                            |
| `5`   | Internal error                                                                                                                                                                                         | Report bug                                    |
| `130` | Cancellation before dispatch, an interrupted one-shot command or a forced server exit                                                                                                                  | Re-run when ready                             |

## Command overview

| Command                                                                                                             | Purpose                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flamme check [--persisted] [--client <name>]`                                                                      | Read-only validation (plus persisted manifest drift check `FLM1025`)                                                                                                                                                                                                                          |
| `flamme typecheck [-p <tsconfig>] [--no-unread-fields] [--unread-fields-only] [--include-keys] [--fail-on <level>]` | Runs TypeScript 7.1 `--noEmit` diagnostics and default-on `FLM1079` unread-fragment-field warnings in one shared session                                                                                                                                                                      |
| `flamme fix [--dry-run] [--client <name>]`                                                                          | Applies proven-safe, AST-span-backed diagnostic fixes atomically (`project.fix`, separate from read-only `project.check`)                                                                                                                                                                     |
| `flamme explain <name> [--fragment] [--client <name>]`                                                              | Prints hash, variables, cache keys, static list cardinality, types, and printed wire GraphQL                                                                                                                                                                                                  |
| `flamme fixture <name> [--fragment] [--type <Name>] [--seed <n>] [--client <name>]`                                 | Generates a deterministic JSON test fixture from the compiled IR for `@flamme-graphql/runtime/testing`                                                                                                                                                                                        |
| `flamme refs <fragment> [--client <name>]`                                                                          | Lists every file, line, and column spreading a fragment                                                                                                                                                                                                                                       |
| `flamme usage [Type] [--unused] [--overlaps] [--client <name>]`                                                     | Indexes authored schema coordinate usage and optional same-client Query root overlaps                                                                                                                                                                                                         |
| `flamme impact <next-schema> [--manifest <path>] [--fail-on <level>] [--client <name>]`                             | Compares the workspace schema against a proposed schema across source documents and deployed `persisted.json` manifests                                                                                                                                                                       |
| `flamme diff [--base <ref>] [--markdown] [--fail-on <level>] [--client <name>]`                                     | Diffs current operations and static list cardinality against a git merge-base (in-memory compile or base `persisted.json`)                                                                                                                                                                    |
| `flamme inspect --capabilities [--client <name>]`                                                                   | Lists enabled and pruned `FLAMME_CAP_*` runtime capabilities with first-cause file, document, directive, or config attribution                                                                                                                                                                |
| `flamme generate [--declarations] [--persisted] [--force]`                                                          | Materializes `.flamme/`, `*.d.gql.ts` sidecars, or `persisted.json`                                                                                                                                                                                                                           |
| `flamme init [--dry-run]`                                                                                           | Scaffolds `flamme.config.ts`, `tsconfig.json` extends (plus `vueCompilerOptions.plugins: ["@flamme-graphql/vue/volar"]` for TS < 7.1 Vue projects), and `.gitignore`                                                                                                                          |
| `flamme lsp [--stdio]`                                                                                              | Rust-backed GraphQL LSP ([Editor setup](/editor-setup))                                                                                                                                                                                                                                       |
| `flamme mcp`                                                                                                        | Serves `project_check`, `project_typecheck`, `project_fix`, `project_generate`, `project_inspect`, `document_explain`, `document_fixture`, `fragment_refs`, `schema_usage`, `schema_impact`, `operations_diff`, and `project_init` plus bundled offline Flamme skill resources over MCP stdio |
| `tsc --runExternalCode --noEmit`                                                                                    | Native TypeScript compiler for `--watch`, emit, and composite `tsc -b` builds                                                                                                                                                                                                                 |

Pass `--human` to any command for human-formatted terminal output; `--json` remains accepted as an explicit JSON flag.

Cancelling `flamme generate` before it starts to write or delete leaves the project unchanged. After that it finishes writing and reports its real result, unless a second `SIGINT`, or one second after the first, stops the process.

## Validating in CI with `flamme check`

`flamme check` validates all GraphQL documents without writing files, exiting `1` on errors and `0` on warnings (such as `FLM1023` or `FLM1031`). Stdout emits a single JSON report (`{ "ok", "documents", "diagnostics" }`) whenever compilation runs, or a tagged declared failure (`{ "_tag": "ConfigError" | "SchemaError", "code", "message" }`) when config or schema loading fails. See [Errors](/errors) for every diagnostic code.

```bash
pnpm exec flamme check
```

```proof
id: flamme-check-json-diagnostic
claim: `flamme check` outputs machine-readable JSON diagnostics with code, severity, file, line, and column.
check: flamme-check-json-diagnostic
expected: The JSON output is a report object whose `diagnostics` array contains an `FLM1xxx` error record with exact file, line, and column coordinates.
```

For persisted-query allowlists, commit `.flamme/persisted.json` locally (`flamme generate --persisted`) and run `flamme check --persisted` alone in CI so drift fails with `FLM1025`.

## Typechecking and unread fragment fields (`flamme typecheck`)

`flamme typecheck` (`project.typecheck`) loads TypeScript 7.1+ (`typescript/async`) lazily from the target workspace and runs both TypeScript `--noEmit` diagnostics and default-on `FLM1079` unread-fragment-field warnings in one shared session, keeping `flamme check` pure Rust.

```bash
pnpm exec flamme typecheck
pnpm exec flamme typecheck -p tsconfig.app.json --fail-on warning
pnpm exec flamme typecheck --include-keys
pnpm exec flamme typecheck --unread-fields-only
```

- Pass repeatable `-p <tsconfig>` / `--project <tsconfig>` to target specific projects; solution-style `tsconfig.json` files (`"files": []` with `"references"`) expand automatically.
- `FLM1079` is a warning (exit `0`) by default; pass `--fail-on warning` for strict CI, or `--no-unread-fields` to run TypeScript diagnostics only.
- Pass `--include-keys` to also emit `FLM1080` info diagnostics for unread explicit cache-key and `__typename` selections.
- Suppress an intentional unread selection on the preceding line with `# flamme-ignore-next-line FLM1079` (unmatched suppressions emit `FLM1081`).
- Non-Vue projects and projects with `fragmentOwnership: 'off'` skip the unread-field pass cleanly and still run TypeScript diagnostics; Vue projects without `@vue/content-mapper` fail cleanly with `FLM2016`. Keep native `tsc --runExternalCode` for `--watch`, emit, and composite `tsc -b` builds.

## Applying safe quick fixes (`flamme fix`)

`flamme fix` (`project.fix`, marked `destructive: true`, `idempotent: true`) applies deterministic, semantics-preserving diagnostic fixes computed from real AST spans mapped through `sourceOffsets` (such as removing ineffective `@cache` directives reported by `FLM1071`, or migrating single-argument `@cache(partial: true)` reported by `FLM1077`), while keeping `flamme check` (`project.check`) strictly read-only.

```bash
pnpm exec flamme fix --dry-run
pnpm exec flamme fix
```

- `--dry-run` returns the planned `{ applied, filesChanged, diagnostics }` JSON report without writing to disk.
- Edits are validated against host-file UTF-16 spans before writing; overlapping edits, out-of-project paths, or files modified on disk fail with `FixConflictError` (`FLM2015`), and mid-batch write errors roll back earlier files atomically.
- Re-running `flamme fix` after fixes land applies zero edits and touches no files.

## Inspecting documents (`explain` and `refs`)

```bash
pnpm exec flamme explain Info
pnpm exec flamme explain SpriteInfo --fragment
pnpm exec flamme refs SpriteInfo
```

Pass `--human` for column-aligned terminal text:

```text:flamme explain Info --human
rootType    Query
hash        97a269a62aa1c2118c59ed0009e56e1dcd686a89efe354e93194349d09842de2
source      src/pages/[[id]]/+page.gql
types       Info$result, Info$input, Info$unmasked, Info$artifact
variables   after: String, before: String, first: Int = <default>, id: Int! = <default>, last: Int
loading     global
policy      CacheOrNetwork
partial     false
pagination  species.moves (cursor, SinglePage, pageSize 1)
cardinality default(1) (maxDepth 1, 1 list(s))
            species.moves  MoveConnection!  default(1)
keys        species  Species  id
```

```text:flamme refs SpriteInfo --human
definition  src/components/Sprite/SpriteInfo.gql:1:1
spreads     2
  SpeciesPreview            src/components/SpeciesPreview/SpeciesPreview.gql:4:3  fragment
  Info                      src/pages/[[id]]/+page.gql:8:4  query
```

## Generating deterministic test fixtures (`flamme fixture`)

`flamme fixture <name>` (`document.fixture`, `readOnly: true`) walks the compiled IR of an operation or fragment and emits a deterministic JSON payload ready for `@flamme-graphql/runtime/testing` (`createMockClient` and `mockFragment`) without editing.

```bash
pnpm exec flamme fixture SpeciesDetail
pnpm exec flamme fixture SearchCard --fragment --type Trainer --seed 7
```

- Pass `--fragment` to restrict resolution to fragment definitions.
- Pass `--type <Name>` to pick a concrete object type for abstract union or interface selections (fails with `NotFound` listing `possibleTypes` when the requested type matches none of the document's abstract selections).
- Pass `--seed <n>` to vary generated values deterministically (defaults to `1`).
- Cyclic schemas terminate cleanly (`[]` for cyclic lists, `null` for cyclic nullable objects), and materialized custom scalars are listed explicitly under `customScalars`.

## Inspecting schema usage (`usage`)

`flamme usage` builds a read-only per-client usage index over authored GraphQL documents covering object fields, interface fields, union members, enum values, and input object fields. It preserves response aliases, direct authored source locations, and transitive operation reachability, while excluding compiler-injected keys/`__typename`, composed `Route__*` queries, and synthesized pagination or refetch companions.

```bash
pnpm exec flamme usage Species
pnpm exec flamme usage Species --unused
pnpm exec flamme usage --overlaps
```

- `--unused` filters to coordinates unselected by the analyzed documents in this workspace. It does **not** prove a field or enum value is globally safe to delete, because external clients or dynamic GraphQL variable payloads may still use it.
- `--overlaps` lists non-failing Query root-field overlaps within the same client, canonicalizing argument and input-object order and marking overlaps that depend on runtime variables as `conditional`.
- Deprecated field and enum usage warnings (`FLM1031`) stay on `flamme check`.

## Analyzing schema impact (`impact`)

`flamme impact <next-schema>` compares the current workspace schema against a proposed schema (SDL file, introspection JSON file, inline SDL, or GraphQL URL) while keeping the valid baseline usage index even when the proposed schema invalidates current documents.

```bash
pnpm exec flamme impact ./schema.next.graphql
pnpm exec flamme impact ./schema.next.graphql --manifest ./deployed/persisted-v1.json --manifest ./deployed/persisted-v2.json
pnpm exec flamme impact https://staging.example.com/graphql --fail-on risk
```

- Changes are classified into `breaking`, `risk` (such as widened output nullability, changed argument/input defaults, added enum values or union/interface members), `deprecated`, and `safe` (including removals unused by both source and manifests).
- `--manifest <path>` is repeatable and validates historical `persisted.json` bodies with plain GraphQL validation (not Flamme ownership or naming rules), marking operations absent from current source as `deployedOnly: true`. Malformed manifests fail with a declared `ManifestError` (`FLM2013`).
- `--fail-on <breaking|risk|deprecated|none>` defaults to `breaking` and returns an AcidCat negative verdict (exit `1` with structured JSON on stdout, `isError: true` over MCP) when any change meets or exceeds the threshold.

## Diffing operations and list cardinality (`diff`)

`flamme explain` and `flamme diff` share a Rust static list-cardinality analyzer that distinguishes guaranteed `literal` limits, overridable `default` limits (including `first: 50 @paginate`, which lowers to a defaultable `$first` variable), pure `variable` limits, and `unbounded` lists, multiplying nested bounds only when justified.

```bash
pnpm exec flamme diff --base origin/main
pnpm exec flamme diff --base origin/main --markdown --fail-on regression
```

- `flamme diff` compares current compiled operations against the git merge-base by reading base `persisted.json` when committed or compiling base source files in memory, without checking out branches, executing historical config, or requiring a second committed snapshot file.
- Whitespace-only edits and pure route file renames produce zero false added/removed operations or cost regressions.
- Missing git repositories or unknown `--base` refs fail with a declared `GitError` (`FLM2014`).
- `--fail-on <none|regression|unbounded|removed|any>` defaults to `none` and returns an AcidCat negative verdict (exit `1` with structured JSON, `isError: true` over MCP) when triggered.

## Serving coding agents over MCP (`flamme mcp`)

`flamme mcp` starts a local MCP server over stdio exposing the same validated catalog (`project_check`, `project_typecheck`, `project_fix`, `project_generate`, `document_explain`, `document_fixture`, `fragment_refs`, `schema_usage`, `schema_impact`, `operations_diff`, and `project_init`):

```bash
pnpm exec flamme mcp
```

Every tool carries MCP hint annotations (`readOnlyHint`, `idempotentHint`) and returns typed JSON results with `isError: true` on negative check verdicts or declared failures.

`flamme mcp` also serves Flamme's bundled downstream agent skill (`skill://flamme/SKILL.md` plus all topic references under `skill://flamme/references/<topic>.md`) offline from `@flamme-graphql/cli` under MCP revision `2026-07-28` (`server/discover`, `resources/list`, `resources/read`, and the `io.modelcontextprotocol/skills` `skills/list` and `skills/get` extension). To install the concise `SKILL.md` entry directly into a coding agent without MCP, run:

```bash
pnpm dlx skills add Hebilicious/flamme
```

## Quick reference

- **Client setup:** Create the client with `createFlamme({ fetch, keys: cacheKeys, defaultKeys })` from `@flamme-graphql/vue` and `virtual:flamme/runtime`, and install `flamme.plugin` via `app.use(flamme.plugin)`.
- **Queries and mutations:** Import `.gql` files directly as default exports and pass them to `useQuery(Doc, variables?)` or `useMutation(Doc)` from `@flamme-graphql/vue`. For optimistic updates with automatic rollback on error, pass `optimistic` to `mutate({ variables, optimistic })`.
- **Colocated fragments and fragment arguments:** Define component fragments in a `<fragment lang="graphql">` SFC block or a sibling `ComponentName.gql` file (1:1 ownership per component). Parameterized fragments use native GraphQL fragment arguments (`fragment Foo($limit: Int = 2) on Book { ... }`, spread with `...Foo(limit: 3)`). Accept masked references with `defineProps({ prop: fragmentProp(Fragment) })` and unmask with `useFragment(() => props.prop, Fragment)`.
- **Declarative list updates:** Annotate list fields with `@list(name: "MyList")` and spread `...MyList_insert`, `_remove`, `_upsert`, or `_toggle` (with optional `@prepend` / `@append`) inside a mutation's returned record selection so the cache updates without refetching.
- **Pagination:** Annotate Relay connection or offset fields with `@paginate` (or `@paginate(name: "...")`) in the query so `useQuery` exposes `loadNextPage()` and `loadingNextPage` (plus `loadPreviousPage()`, `hasNextPage`, `hasPreviousPage`, `loadingPreviousPage`, and `pageInfo` for cursor connections). Inspect compiled wire queries with `flamme explain <name>` when schemas restrict connection arguments.
- **SSR and hydration:** Create a fresh `createFlamme()` per request and call `flamme.dispose()` in `finally`. Prefetch with `await flamme.client.query(Doc)` (or `useAwaitedQuery`) before `renderToString(app)`, serialize with `flamme.client.serialize()`, and hydrate in the browser via `createFlamme({ ..., hydrate: snapshot })` so initial mount issues 0 requests.
- **Testing:** Use `createMockClient` and `mockFragment` from `@flamme-graphql/runtime/testing`, or import them alongside `mountWithFlamme` from `@flamme-graphql/vue/testing`.

## Structured JSON output

Every command prints one valid JSON object on stdout by default (pretty-printed on a TTY, compact one-line JSON when piped). Declared failures carry a `_tag` (`ConfigError`, `SchemaError`, `ManifestError`, `GitError`, `FixConflictError`, `TypeScriptUnavailable`, `CompileFailed`, or `NotFound`). Every diagnostic record shares seven keys:

| Key        | Type             | Meaning                             |
| ---------- | ---------------- | ----------------------------------- |
| `code`     | `string`         | Stable `FLMxxxx` code               |
| `severity` | `string`         | `"error"`, `"warning"`, or `"info"` |
| `message`  | `string`         | Human-readable message              |
| `file`     | `string`         | POSIX path relative to project root |
| `line`     | `number`         | 1-based line number                 |
| `column`   | `number`         | 1-based column number               |
| `hint`     | `string \| null` | Fix suggestion, or `null`           |

Filter scripts by `code` (e.g. `jq '.diagnostics[] | select(.code == "FLM1031")'`) rather than matching message prose.

## Headless verification loop

Because `@flamme-graphql/content-mapper` and `@vue/content-mapper` type `.gql` files and `<fragment lang="graphql">` blocks directly in memory, CI does not need `flamme generate` before typechecking:

```bash
pnpm exec flamme check
pnpm exec flamme typecheck
```

1. `flamme check` validates GraphQL documents and 1:1 fragment ownership (`FLM1075`, `FLM1076`) in pure Rust. Stop here if exit code is non-zero.
2. `flamme typecheck` runs TypeScript 7.1 `--noEmit` diagnostics across `.vue`, `.gql`, and `.ts` plus default-on `FLM1079` unread-fragment-field warnings in one shared session (pass `--human` for one line per diagnostic, or use native `tsc --runExternalCode --noEmit` for `--watch` and `tsc -b`):

```console
$ flamme typecheck --human
src/components/Sprite/Sprite.vue(6,36): error TS2339: Property 'pokedexNumber' does not exist on type 'SpriteInfo$key'.
```

Adding `pokedexNumber` to the component's fragment fixes the error on the next pass with zero regeneration step.
