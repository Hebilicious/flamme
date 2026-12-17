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
```

## Programmatic API

```ts
import { run } from '@flamme-graphql/cli';

const exitCode = await run(['check']);
```

## Static launcher

`flamme-static` invokes a local native static binary when available (`FLAMME_STATIC_PATH` or a source-checkout build) and otherwise falls back cleanly to `flamme generate --config flamme.config.json` across Linux, macOS, and Windows.

## License

MIT
