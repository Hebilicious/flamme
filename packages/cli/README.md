# @flamme-graphql/cli

Codegen and inspection CLI for [Flamme](https://github.com/Hebilicious/flamme).

## Install

```sh
pnpm add -D @flamme-graphql/cli
```

## Commands

```sh
pnpm exec flamme generate          # compile documents and write .flamme/
pnpm exec flamme generate --watch  # watch and recompile on edits
pnpm exec flamme check             # validate documents and verify generated tree is current
pnpm exec flamme explain <name>    # inspect a compiled document's types, keys, and lists
pnpm exec flamme refs <fragment>   # list every spread site of a fragment
pnpm exec flamme init              # scaffold flamme.config.ts
pnpm exec flamme lsp --stdio       # run the GraphQL Language Server over stdio
```

## Programmatic API

```ts
import { run } from "@flamme-graphql/cli";

const exitCode = await run(["check"]);
```

## License

MIT
