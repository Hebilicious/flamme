# @flamme-graphql/cli

AcidCat-powered codegen, inspection CLI, and MCP stdio server for [Flamme](https://github.com/Hebilicious/flamme).

## Install

```sh
pnpm add -D @flamme-graphql/cli
```

## Commands

Every command outputs structured JSON by default (pass `--human` for line-oriented text):

```sh
pnpm exec flamme check                       # validate documents and schema with zero writes
pnpm exec flamme typecheck [-p <tsconfig>] [--fail-on warning] # run TypeScript 7.1 --noEmit + default-on FLM1079 unread-fragment-field warnings
pnpm exec flamme fix [--dry-run]             # apply proven-safe AST-span diagnostic fixes atomically
pnpm exec flamme generate                    # compile documents and write .flamme/
pnpm exec flamme explain <name> [--fragment] # inspect a compiled document's types, keys, and lists
pnpm exec flamme fixture <name> [--fragment] [--type <Name>] [--seed <n>] # generate a deterministic JSON test fixture from compiled IR
pnpm exec flamme refs <fragment>             # list every spread site of a fragment
pnpm exec flamme usage [Type] [--unused] [--overlaps] # inspect authored schema usage and Query root overlaps
pnpm exec flamme impact <next-schema> [--manifest <path>] [--fail-on <level>] # analyze schema-to-schema impact against source and deployed manifests
pnpm exec flamme diff [--base <ref>] [--markdown] [--fail-on <level>] # diff operations and static list cardinality against a git merge-base or persisted.json
pnpm exec flamme init [--dry-run]            # scaffold flamme.config.ts, tsconfig extends (plus @flamme-graphql/vue/volar for TS < 7.1 Vue), .gitignore
pnpm exec flamme lsp --stdio                 # run the GraphQL Language Server over stdio
pnpm exec flamme mcp                         # serve Flamme capabilities as an MCP server over stdio
pnpm exec flamme listCatalog                 # list capabilities and their command usage
pnpm exec flamme callCapability <id> [input] # call a capability by ID with optional JSON input
```

## Programmatic API

```ts
import { run } from "@flamme-graphql/cli";

const exitCode = await run(["check"]);
```

## License

MIT
