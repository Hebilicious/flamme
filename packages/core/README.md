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

## Entry points

- `@flamme-graphql/core`: configuration loading (`defineConfig`, `loadConfig`), compilation (`generate`, `compileProject`, `compileDocuments`), diagnostics, inspection (`explainDocument`, `findReferences`), and compiler plugins (`definePlugin`, `createCompilerHost`).
- `@flamme-graphql/core/sfc`: backend-neutral Vue SFC analysis (`analyzeVueSfc`, `createVueAnalyzer`).

## Native compiler binaries

Prebuilt Rust compiler binaries are distributed via platform `optionalDependencies`:

- `@flamme-graphql/core-linux-x64-gnu`
- `@flamme-graphql/core-linux-arm64-gnu`
- `@flamme-graphql/core-linux-x64-musl`
- `@flamme-graphql/core-linux-arm64-musl`
- `@flamme-graphql/core-darwin-arm64`
- `@flamme-graphql/core-darwin-x64`
- `@flamme-graphql/core-win32-x64-msvc`

Resolution order: `FLAMME_NATIVE_PATH` override, then the matching platform package, then a local source-checkout build (`native/flamme.node`).

## License

MIT
