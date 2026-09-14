# The Rust compiler

The Flamme compiler is written twice on purpose. `crates/flamme-core` is the
implementation; `packages/core` keeps the TypeScript compiler as the **parity
oracle** and selects between the two backends.

## Layout

| Crate | What it is |
| --- | --- |
| `crates/flamme-core` | The compiler: schema indexing from SDL, extraction from `.vue`/`.ts`/`.tsx`/`.gql`, validation (`FLM1001`-`FLM1031`), the normalized IR and emit of the whole generated tree. A pure library: no Node, no filesystem, no clock. |
| `crates/flamme-napi` | The napi-rs binding. One JSON-in/JSON-out entry point, `compile(requestJson) -> responseJson`, plus `version()`. |

## Build

```sh
pnpm build:native            # release build, copies the module to packages/core/native/flamme.node
moon run core:native         # the same thing through moon
node crates/flamme-napi/install-native.mjs --debug   # fast edit/test loop
```

`packages/core/native/` and `/target/` are gitignored: the module is a build
artifact, not a source file. The build is reproducible from a clean checkout
(`rust-toolchain.toml` pins the toolchain, `Cargo.lock` the crates).

## What runs where

Rust owns the compile pipeline. TypeScript keeps orchestration:

- config-file loading (`flamme.config.ts` is TypeScript, loaded by Node) and
  `resolveConfig`, which crosses the boundary as JSON;
- discovery and file reading (`glob.ts`), so the native crate never touches a
  filesystem;
- schema *sourcing* (an SDL file, an introspection JSON file, a URL), while the
  schema *index* is built in Rust from the SDL text;
- the compiler plugin host, the emit-bag semantics, the atomic writer with its
  rollback and tombstones, the incremental cache, and route planning.

## Selecting a backend

`compiler: 'rust' | 'ts'` in `flamme.config.ts`; `FLAMME_COMPILER=ts|rust`
overrides it for one process. `rust` is the default. When the native module is not
built the run falls back to the TypeScript compiler with a message naming
`pnpm build:native`; `@flamme/core` works without it, and the test suite skips the
native-only assertions rather than failing.

A project whose plugins use `transformDocument`, `validate` or `afterExtract`
needs the compiler's IR in TypeScript, so it falls back to the TypeScript
compiler with a message. Plugins that observe (`config`, `configResolved`,
`beforeExtract`) or contribute files (`beforeEmit`, `afterEmit`) run unchanged on
the Rust backend; the request asks for the full IR when a hook reads
`context.documents`.

## Parity and benchmarks

- `cargo test -p flamme-core` covers the port against fixtures; the integration
  suites (`tests/oracle.mjs`) shell out to the TypeScript compiler and compare
  byte for byte.
- `packages/core/test/native-parity.test.ts` compiles `apps/pokedex` and every
  fixture project under `crates/flamme-core/tests/fixtures` with both backends and
  asserts identical file maps and identical diagnostics.
- `node packages/core/bench/native-bench.mjs` reports wall time and peak RSS for
  a full run and a one-edit run, per backend, on the Pokédex and on a synthetic
  ~400-document corpus.
