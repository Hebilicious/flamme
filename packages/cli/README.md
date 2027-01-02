# @flamme-graphql/cli

AcidCat-powered GraphQL compiler CLI, LSP launcher, and MCP stdio server for [Flamme](https://github.com/Hebilicious/flamme).

## Install

```sh
pnpm add -D @flamme-graphql/cli
```

## Entry points

- `@flamme-graphql/cli`: programmatic `run()` entry point, `flamme` AcidCat application, and `cliVersion()`.

## Commands

Every command outputs structured JSON by default (pass `--human` for terminal text):

- `flamme check` — validate documents and schema without writes
- `flamme typecheck` — run TypeScript 7.1 `--noEmit` diagnostics and `FLM1079` unread-fragment-field warnings
- `flamme fix` — apply proven-safe, AST-span diagnostic quick fixes atomically
- `flamme generate` — compile documents and write `.flamme/` or `*.d.gql.ts` declarations
- `flamme explain <name>` — inspect a compiled operation or fragment
- `flamme fixture <name>` — generate a deterministic JSON test fixture from compiled IR
- `flamme refs <fragment>` — list every spread site of a fragment
- `flamme usage [<type>]` — inspect authored schema usage and Query root overlaps
- `flamme impact <nextSchema>` — compare the workspace schema against a proposed schema and manifests
- `flamme diff` — diff operations and static list cardinality against a git merge-base
- `flamme inspect --capabilities` — list enabled and pruned runtime capabilities with first-cause attribution
- `flamme init` — scaffold `flamme.config.ts`, `tsconfig.json` (including `@flamme-graphql/vue/volar` for TS < 7.1 Vue), and `.gitignore`
- `flamme lsp` — run the Rust-backed GraphQL Language Server over stdio
- `flamme mcp` — serve Flamme tools and bundled offline skill resources over MCP stdio

## Documentation

- [For agents and CI](https://flamme.hebilicious.workers.dev/agents-and-ci)
- [API reference](https://flamme.hebilicious.workers.dev/api-reference/cli)
- [Agent skill](https://github.com/Hebilicious/flamme/blob/main/skills/flamme/SKILL.md) (`npx skills add Hebilicious/flamme`)

## License

MIT
