# @flamme-graphql/core

Framework-agnostic GraphQL compiler, IR, and artifact pipeline for [Flamme](https://github.com/Hebilicious/flamme).

## Install

```sh
pnpm add -D @flamme-graphql/core
```

## Usage

```ts
import { defineConfig, generate } from "@flamme-graphql/core";

export default defineConfig({
  schemaPath: "./schema.graphql",
  include: ["src/**/*.{vue,ts,gql,graphql}"],
});
```

```ts
const result = await generate({ projectDir: process.cwd() });
```

Reading `result.files` gives you a snapshot of the generated text, including plugin edits.
You can keep the map across rebuilds. Disk generation leaves unchanged files in place and
reports the changed paths in `result.written`.

## Entry points

- `@flamme-graphql/core`: configuration loading (`defineConfig`, `loadConfig`), compilation (`generate`, `compileProject`, `compileDocuments`), compiler capability manifest parsing and AST import detection (`parseRuntimeCapabilities`, `mergeProjectRuntimeCapabilities`, `hasRuntimeModuleImport`, `ProjectRuntimeCapabilities`, `EMPTY_PROJECT_RUNTIME_CAPABILITIES`, `PROJECT_RUNTIME_CAPABILITY_KEYS`), diagnostics, inspection (`explainDocumentOf`, `findReferences`, `analyzeSchemaUsage`, `analyzeSchemaImpact`, `analyzeDocumentCardinality`, `analyzeOperationsDiff`, `generateDocumentFixture`), and compiler plugins (`definePlugin`, `createCompilerHost`).
- `@flamme-graphql/core/sfc`: backend-neutral Vue SFC analysis (`analyzeVueSfc`, `createVueAnalyzer`; uses `@vue/compiler-sfc` as an optional peer dependency, which Vue apps provide via `vue` / `@vitejs/plugin-vue` unless using `@vizejs/native`).

## Native compiler binaries and WASM fallback

Prebuilt Rust compiler binaries are distributed via platform `optionalDependencies`:

- `@flamme-graphql/core-linux-x64-gnu`
- `@flamme-graphql/core-linux-arm64-gnu`
- `@flamme-graphql/core-linux-x64-musl`
- `@flamme-graphql/core-linux-arm64-musl`
- `@flamme-graphql/core-darwin-arm64`
- `@flamme-graphql/core-darwin-x64`
- `@flamme-graphql/core-win32-x64-msvc`
- `@flamme-graphql/core-wasm32-wasi` (WebAssembly `wasm32-wasip1` fallback for StackBlitz / WebContainers and platforms without a prebuilt native binary)

Resolution order: `FLAMME_NATIVE_PATH` override, then the matching native platform package, then a local source-checkout build (`native/flamme.node`), then `@flamme-graphql/core-wasm32-wasi`. Native binaries are always preferred whenever available.

## License

MIT
