# @flamme-graphql/cli

## 0.1.0 (2026-12-26)

### Features

- Migrate @flamme-graphql/cli to AcidCat with JSON-first output by default and an MCP stdio server (`flamme mcp`), remove `--watch` / watch mode, drop internal CLI package exports, and bump minimum Node.js support to >=24.0.0. ([#154](https://github.com/Hebilicious/flamme/pull/154), [`ddccdd4`](https://github.com/Hebilicious/flamme/commit/ddccdd4d0b112200ced1fd74d22d63cc6f641f5d))
- Update @flamme-graphql/cli to AcidCat 0.55, which no longer installs `ws` and `yaml`. ([#164](https://github.com/Hebilicious/flamme/pull/164), [`256e140`](https://github.com/Hebilicious/flamme/commit/256e1401d6d6751de5907eb32a57acb5256771d4))
- Add Rust schema coordinate usage indexing, analyzeSchemaUsage, and the flamme usage / schema_usage CLI and MCP capability with optional same-client Query root overlap detection. ([#226](https://github.com/Hebilicious/flamme/pull/226), [`c01ca58`](https://github.com/Hebilicious/flamme/commit/c01ca58b2ebe389f16329c989badeab6acf2c6de))
- Add Rust schema-to-schema impact analysis (analyzeSchemaImpact, FLM2013 ManifestError) and the flamme impact / schema_impact CLI and MCP capability across workspace documents and deployed persisted.json manifests. ([#229](https://github.com/Hebilicious/flamme/pull/229), [`fce3c5d`](https://github.com/Hebilicious/flamme/commit/fce3c5d6dac230f6192fec86a84c83e17debd6b1))
- Add Rust static list-cardinality analysis in flamme explain, git merge-base and persisted.json operations diffing (analyzeOperationsDiff, FLM2014 GitError), and the flamme diff / operations_diff CLI and MCP capability. ([#235](https://github.com/Hebilicious/flamme/pull/235), [`b8842a1`](https://github.com/Hebilicious/flamme/commit/b8842a13a97ab3d7ac36e78881ddc328734f4e18))
- Add deterministic Rust IR test fixture generator (generateDocumentFixture, flamme fixture, and MCP document_fixture) validated against @flamme-graphql/runtime/testing. ([#252](https://github.com/Hebilicious/flamme/pull/252), [`15a704f`](https://github.com/Hebilicious/flamme/commit/15a704f055085e8081f199f724fd1d015f9800f0))
- Add AST-span diagnostic fixes, LSP textDocument/codeAction quick fixes, and atomic flamme fix (project.fix) CLI/MCP capability. ([#250](https://github.com/Hebilicious/flamme/pull/250), [`3f89513`](https://github.com/Hebilicious/flamme/commit/3f89513abc62252a5abc54058d271a445b583a9c))
- Add GraphQL Language Server (flamme-lsp) and flamme lsp CLI command for schema/directive completion, hover, fragment go-to-definition, and live FLM diagnostics. ([#110](https://github.com/Hebilicious/flamme/pull/110), [`4880061`](https://github.com/Hebilicious/flamme/commit/488006101218675bf779c1a1661c46aca0786727))
- Add virtual: true in-memory .gql/.graphql serving and content-hashed HMR in @flamme-graphql/vite, Node ESM loader (@flamme-graphql/content-mapper/register), and flamme generate --declarations. ([#125](https://github.com/Hebilicious/flamme/pull/125), [`e0e9784`](https://github.com/Hebilicious/flamme/commit/e0e97848bded6271b8e0c17c62aa07e5e4e5ad7e))

### Improvements

- Start `flamme` faster: commands load on demand and Node caches the compiled code. ([#165](https://github.com/Hebilicious/flamme/pull/165), [`8c91e07`](https://github.com/Hebilicious/flamme/commit/8c91e0784ae9ef6a3e4258e1b28a6cf180eb20cf))
- Use AcidCat 0.57 to stop `flamme mcp` on interrupt. Update scripts from `flamme call` to `flamme callCapability` and from `flamme list` to `flamme listCatalog`. ([#174](https://github.com/Hebilicious/flamme/pull/174), [`bdee5a6`](https://github.com/Hebilicious/flamme/commit/bdee5a60d89e5f9d656db98446ea13e5dc754985))
- A running `flamme mcp` or `flamme lsp` now exits with 0 and empty stderr on a clean stop via SIGINT or `RunOptions.signal`. Cancellation before dispatch, interrupted one-shot commands and forced server exits still return 130. ([#175](https://github.com/Hebilicious/flamme/pull/175), [`43dcadd`](https://github.com/Hebilicious/flamme/commit/43dcadd7ac457d5d1f7f0173635c70c0862bf8dd))
- Speed up `flamme generate` by loading fewer core modules at startup and validating independent documents in parallel while preserving diagnostic order. ([#190](https://github.com/Hebilicious/flamme/pull/190), [`38262cb`](https://github.com/Hebilicious/flamme/commit/38262cbe801e2dff464fbd6cb425b875d4867809))
- Reduce generation time and peak memory on large projects by writing the generated files from native code (measured on Linux). On Windows, writing them now blocks the event loop until it is done. ([#191](https://github.com/Hebilicious/flamme/pull/191), [`088c564`](https://github.com/Hebilicious/flamme/commit/088c564490c565dff492b7beeb85a272f01f9df4))
- `flamme` starts faster: the executable loads one file, with AcidCat included. ([#192](https://github.com/Hebilicious/flamme/pull/192), [`a4567dd`](https://github.com/Hebilicious/flamme/commit/a4567dd870979dd51567a520ffefc14bb4f09979))
- Update `@acid-cat/*` to `0.57.2` for faster CLI startup. ([#208](https://github.com/Hebilicious/flamme/pull/208), [`e6feff6`](https://github.com/Hebilicious/flamme/commit/e6feff6d8c674c0e46572b88c8318d4f509b8ee2))
- Trim internal classes and helpers from public @flamme-graphql/* package barrels before freezing the 0.1.0 API surface. ([#119](https://github.com/Hebilicious/flamme/pull/119), [`fe33a63`](https://github.com/Hebilicious/flamme/commit/fe33a63a8dfdfecdc44aa1e5d36526f4694e112f))
- Upgrade workspace toolchain to TypeScript 7.1.2 and @vue/content-mapper, drop removed baseUrl from emitted tsconfigs, and keep all packages compatible with strict TS 7.1 checks. ([#123](https://github.com/Hebilicious/flamme/pull/123), [`d5fa01b`](https://github.com/Hebilicious/flamme/commit/d5fa01bf2da2a94054d34d2385e6fe247aa2a507))

### Fixes

- `flamme explain <name>` finds the document in a project with several clients when `--client` is omitted. ([#170](https://github.com/Hebilicious/flamme/pull/170), [`6263b3a`](https://github.com/Hebilicious/flamme/commit/6263b3a19cdcd0eef7760ed2902301c7a98f366f))
- Cancelling `flamme generate` stops it before it writes or deletes any file. ([#179](https://github.com/Hebilicious/flamme/pull/179), [`4288351`](https://github.com/Hebilicious/flamme/commit/42883514f897efa96ae7746e0f3d6846e49cab6a))

### Updated dependencies

- Updated dependency `@flamme-graphql/core@0.1.0`

### Internal

- `flamme generate` has one implementation: the separate path for minimal JSON configs is removed. ([#184](https://github.com/Hebilicious/flamme/pull/184), [`7fe6599`](https://github.com/Hebilicious/flamme/commit/7fe6599751967c14076cdf0b358d0020dbe5f73f))
- Update AcidCat to 0.57.1. ([#189](https://github.com/Hebilicious/flamme/pull/189), [`d3f0a3c`](https://github.com/Hebilicious/flamme/commit/d3f0a3c39c7ee0423c19ed861c6947d843127809))
- Update inspect-cli test fixture from removed @cache(partial: true) to @partial. ([#217](https://github.com/Hebilicious/flamme/pull/217), [`8fb55e7`](https://github.com/Hebilicious/flamme/commit/8fb55e7413d1ab5d50c65b4f94db95317438dce5))
