# Fixture GraphQL API — implementation report

Tested, runnable local GraphQL endpoint that serves Houdini's Pokédex documents,
built as an **independent reimplementation**. Scope:
`apps/pokedex/{server,data,moon.yml,package.json,tsconfig.json}`.

## 1. Provenance (rework after the licensing decision)

An earlier revision vendored the example's `data/data.json` byte-for-byte. That
copy has been **deleted**; the fixture now ships only our own generated data and
our own implementations:

| Artefact | Status |
|---|---|
| `apps/pokedex/data/data.json` (copied dataset) | deleted |
| `apps/pokedex/data/data.ts` (wrapper of the copy) | deleted |
| `apps/pokedex/data/generate.ts` | new: deterministic generator (ours) |
| `apps/pokedex/data/dataset.json` | new: generated output, 116,164 bytes, compact JSON |
| `apps/pokedex/data/NOTICE.md` | rewritten: provenance, no third-party data |
| `apps/pokedex/server/{connections,resolvers}.ts` | rewritten / re-commented as independent implementations |
| `apps/pokedex/server/schema.graphql` | header comment added: independent reimplementation of the documented shape |

- No data is copied from `HoudiniGraphql/intro` (which publishes no LICENSE on
  `react-final` `ae3d20c7…` or `svelte-final` `146d8ea5…`, i.e. all rights
  reserved), from PokéAPI, or from the games.
- Species names and National Pokédex numbers 1..151 are factual identifiers and
  the interoperability surface the documents display. Flavour text is composed
  from original templates; move names are invented for this fixture; types,
  stats, move sets and evolution chains come from a seeded PRNG (mulberry32) and
  hand-authored tables in `generate.ts`.
- Shape is unchanged and still exactly what the resolvers/documents expect:
  `{ species: [{ name, id, evo_chain, flavor_text, types, sprites{front,back},
  moves[{learned_at,method,name}], base_stats }], moves: { slug: {accuracy, pp,
  power, name, type} } }` with 151 species and 38 moves.
- `sprites.*` are URLs to the public PokeAPI sprite mirror
  (`raw.githubusercontent.com/PokeAPI/sprites/...`); only URLs are stored, no
  image bytes. The images are copyright The Pokémon Company.
- `server/schema.graphql`: type, field and argument names plus nullability are
  reproduced because they are the interface the documents need;
  `printSchema` of our SDL is identical to `printSchema` of the example's
  documented `typeDefs` (checked mechanically). `connections.ts` implements
  Relay-style cursor pagination from the specification (cursors are base64
  `offset:<n>`), not from any library source. The error message
  `No Pokémon found with id 152` is kept because client behaviour depends on it.

## 2. Files

| File | Lines | Purpose |
|---|---|---|
| `apps/pokedex/data/generate.ts` | 521 | Pure, seeded generator: name table, type themes, evolution rule, move pool, flavour templates, `generateDataset()`, CLI entry that writes `dataset.json` |
| `apps/pokedex/data/dataset.json` | 116,164 bytes | Committed generation output (compact JSON, well under 200 KB) |
| `apps/pokedex/data/NOTICE.md` | 33 | Provenance / no-third-party-data statement |
| `apps/pokedex/server/schema.graphql` | 111 | Exact SDL (with "independent reimplementation" header) |
| `apps/pokedex/server/connections.ts` | 97 | Own Relay-style pagination (`connectionFromArray`, `encodeCursor`, `decodeCursor`) |
| `apps/pokedex/server/dataset.ts` | 14 | Types the committed JSON against `PokedexDataset` (no assertion) |
| `apps/pokedex/server/pubsub.ts` | 62 | In-process pub/sub for the subscription field |
| `apps/pokedex/server/context.ts` | 25 | `PokedexContext` + `createContext()` (per-instance favourites) |
| `apps/pokedex/server/resolvers.ts` | 188 | Resolvers (independent implementation of the documented behaviour) |
| `apps/pokedex/server/schema.ts` | 118 | `createSchema(context?, typeDefs?)`, `loadTypeDefs()`, cast-free wiring |
| `apps/pokedex/server/handler.ts` | 243 | `createGraphqlHandler()` + singleton `graphqlHandler(req, res)` |
| `apps/pokedex/server/index.ts` | 20 | Public surface |
| `apps/pokedex/server/tsconfig.json` | 8 | Strict Node project (`types: ["node"]`) |
| `apps/pokedex/server/vitest.config.ts` | 62 | App (jsdom) + fixture (node) projects, coverage thresholds |
| `apps/pokedex/server/test/connections.test.ts` | 100 | 10 tests |
| `apps/pokedex/server/test/dataset.test.ts` | 165 | 6 tests (drift gate + invariants) |
| `apps/pokedex/server/test/handler.test.ts` | 321 | 23 tests |
| `apps/pokedex/server/test/pubsub.test.ts` | 44 | 3 tests |
| `apps/pokedex/server/test/schema.test.ts` | 738 | 17 tests |

Modified: `apps/pokedex/package.json` (exact deps `graphql 16.14.2`,
`@types/node 22.20.2`, `@vitest/coverage-v8 5.0.0`, `vitest 5.0.0`; scripts
`test` = `vitest run --config server/vitest.config.ts --coverage`,
`generate` = `node --experimental-strip-types data/generate.ts`,
`typecheck` = `vue-tsc -p tsconfig.json && tsc -p server/tsconfig.json`),
`apps/pokedex/moon.yml` (tasks `test`, `typecheck` + `typecheck-server`, `lint`,
project `fileGroups`), `pnpm-lock.yaml` (via `pnpm install`; frozen-lockfile
clean). Nothing under `packages/`, `.moon/`, root `package.json`,
`pnpm-workspace.yaml`, `tsconfig.base.json`, `vitest.config.ts` was edited.

## 3. TDD evidence

### 3.1 RED 1 — original cycle (tests first, no implementation)

```
$ pnpm exec vitest run --config apps/pokedex/server/vitest.config.ts

 RUN  v5.0.0 /home/heb/GitHub/houdini-vue/apps/pokedex

 ❯ |pokedex-server| server/test/handler.test.ts (0 test)
 ❯ |pokedex-server| server/test/schema.test.ts (0 test)
 ✓ |pokedex-app| test/app.test.ts (2 tests) 6ms

⎯⎯⎯⎯ Failed Suites 2 ⎯⎯⎯

 FAIL  |pokedex-server| server/test/handler.test.ts [ server/test/handler.test.ts ]
Error: Cannot find module '../handler.js' imported from .../server/test/handler.test.ts
 ❯ server/test/handler.test.ts:10:1
     10| import { createGraphqlHandler } from '../handler.js';
       | ^

⎯⎯[1/2]⎯
 FAIL  |pokedex-server| server/test/schema.test.ts [ server/test/schema.test.ts ]
Error: Cannot find module '../context.js' imported from .../server/test/schema.test.ts
 ❯ server/test/schema.test.ts:24:1
     24| import { createContext } from '../context.js';
       | ^

 Test Files  2 failed | 1 passed (3)
      Tests  2 passed (2)
```

Behavioural RED followed (`5 failed | 18 passed`) with
`Cannot read properties of undefined (reading 'favorites')`, which pinned down
resolver context wiring before it was fixed.

### 3.2 RED 2 — rework cycle (generated dataset, before implementing it)

```
$ pnpm exec vitest run --config apps/pokedex/server/vitest.config.ts

 ❯ |pokedex-server| server/test/dataset.test.ts (0 test)
 ❯ |pokedex-server| server/test/schema.test.ts (0 test)
 ❯ |pokedex-server| server/test/handler.test.ts (0 test)
 ✓ |pokedex-app| test/app.test.ts (2 tests) 6ms

 FAIL  server/test/dataset.test.ts
Error: Cannot find module '../../data/generate.js' imported from .../server/test/dataset.test.ts
     11| import { generateDataset, type PokedexDataset } from '../../data/generate.js';

 FAIL  server/test/handler.test.ts
Error: Cannot find module '../data/data.js' imported from .../server/resolvers.ts

 FAIL  server/test/schema.test.ts
Error: Cannot find module '../dataset.js' imported from .../server/test/schema.test.ts
     24| import { dataset } from '../dataset.js';

 Test Files  3 failed | 1 passed (4)
```

### 3.3 Drift gate proven

After changing the generator (deduplicating move picks) without regenerating:

```
 FAIL  |pokedex-server| server/test/dataset.test.ts > generated dataset > matches the committed dataset.json byte-for-byte
AssertionError: expected '{"species":[{"name":"bulbasaur","id":…' to be '{"species":[{"name":"bulbasaur","id":…'
      Tests  1 failed | 5 passed (6)
```

Then `pnpm --filter ./apps/pokedex generate` rewrote the file and the suite went
green. Running the generator under Node 22.23.2 produced a byte-identical file.

### 3.4 RED 3 / GREEN — coverage thresholds

The project-local config now enforces the same gates as the packages
(`lines 90, functions 90, branches 85, statements 90`). Before the extra tests:

```
$ pnpm --filter ./apps/pokedex test          # exit 1
All files        |   85.99 |    65.78 |   98.14 |   85.57 |
ERROR: Coverage for lines (85.57%) does not meet global threshold (90%)
ERROR: Coverage for statements (85.99%) does not meet global threshold (90%)
ERROR: Coverage for branches (65.78%) does not meet global threshold (85%)
[ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL] @houdini-vue/pokedex@0.0.0 test: `vitest run --config server/vitest.config.ts --coverage`
```

After adding `connections.test.ts`, `pubsub.test.ts`, the handler error paths and
the schema-factory/public-surface tests:

```
$ pnpm --filter ./apps/pokedex test          # exit 0
 ✓ |pokedex-server| server/test/pubsub.test.ts (3 tests) 13ms
 ✓ |pokedex-server| server/test/connections.test.ts (10 tests) 27ms
 ✓ |pokedex-server| server/test/dataset.test.ts (6 tests) 279ms
 ✓ |pokedex-server| server/test/schema.test.ts (17 tests) 285ms
 ✓ |pokedex-server| server/test/handler.test.ts (23 tests) 334ms
 ✓ |pokedex-app| test/app.test.ts (2 tests) 8ms

 Test Files  6 passed (6)
      Tests  61 passed (61)

All files        |   99.03 |     92.1 |     100 |      99 |
 server          |   99.02 |    91.96 |     100 |      99 |
  connections.ts |     100 |      100 |     100 |     100 |
  dataset.ts     |     100 |      100 |     100 |     100 |
  handler.ts     |   98.68 |    86.66 |     100 |   98.66 |
  pubsub.ts      |     100 |    83.33 |     100 |     100 |
  resolvers.ts   |     100 |      100 |     100 |     100 |
  schema.ts      |   97.56 |      100 |     100 |   97.56 |
 src             |     100 |      100 |     100 |     100 |
```

(`index.ts` is a re-export barrel with no instrumented statements; it is loaded
and asserted by the public-surface test.)

## 4. Final verification (all commands green)

```
$ pnpm --filter ./apps/pokedex test                  # 61 passed, coverage gates pass, exit 0
$ pnpm exec tsc --noEmit -p apps/pokedex/server/tsconfig.json   # exit 0, no output
$ pnpm exec oxlint --type-aware --deny-warnings apps/pokedex    # 0 warnings, 0 errors, 20 files
$ moon run pokedex:test pokedex:typecheck pokedex:lint
▮▮▮▮ pokedex:test (2s 728ms)
▮▮▮▮ pokedex:typecheck-server (2s 914ms)
▮▮▮▮ pokedex:typecheck (2s 802ms)
Tasks: 4 completed
[moon exit: 0]
$ PATH=$HOME/.proto/tools/node/22.23.2/bin:$PATH pnpm --filter ./apps/pokedex test
 Test Files  6 passed (6)      Tests  61 passed (61)     [node 22.23.2, exit 0]
$ pnpm exec vitest run --project pokedex           # root config (hardened by the other agent)
 ✓ |pokedex| apps/pokedex/test/app.test.ts (2 tests) 6ms
 Test Files  1 passed (1)   Tests  2 passed (2)   Type Errors  no errors   [exit 0]
```

Root-config compatibility: re-read `vitest.config.ts` after the concurrent
hardening. Its coverage gates are identical (90/90/85/90), the `pokedex` project
now also enables `typecheck` against `apps/pokedex/tsconfig.json` (green, "Type
Errors no errors"), and the root coverage `include` still covers only
`apps/*/src/**`; the app's own `server/**` coverage is enforced by
`apps/pokedex/server/vitest.config.ts`, which moon and the app's `test` script
both use.

Vite dev-server integration re-checked after the rework (external harness at
`/tmp/hv-vite-check`, not committed):

```
POST 200 {"data":{"species":{"id":1,"name":"Bulbasaur","favorite":false,"moves":{"edges":[{"node":{"move":{"name":"Toxin Drip"}}}],"pageInfo":{"hasNextPage":true}}}}}
GET-ERR 200 {"errors":[{"message":"No Pokémon found with id 152",...}],"data":{"species":null}}
GET-BAD 400 {"errors":[{"message":"Cannot query field \"nope\" on type \"Query\".",...}]}
MUTATION 200 {"data":{"toggleFavorite":{"species":{"id":4,"favorite":true}}}}
FAVORITES 200 {"data":{"favorites":[{"id":4,"name":"Charmander","favorite":true}]}}
```

## 5. Notes and remaining blockers

1. **Out of scope:** `apps/pokedex/vite.config.ts` is not in my scope, so the
   middleware is not wired into the app's dev server. Add
   `server.middlewares.use('/graphql', graphqlHandler)` from a Vite plugin
   `configureServer`; the external harness above proves it works.
2. **Harness Node version:** this shell defaults to `node v25.9.0` (proto's
   `22.23.2` pin is not applied to `node` on `PATH`), so pnpm warns about the
   engine range. Every command was re-run with
   `~/.proto/tools/node/22.23.2/bin` on `PATH` with identical results.
3. **Coverage report location:** because the project-local vitest config's root
   is `apps/pokedex`, coverage lands in `apps/pokedex/coverage/pokedex`
   (gitignored) rather than the repo-root `coverage/`.
4. **Type/field names in the SDL** are necessarily reproduced (interface
   requirement) and mechanically verified to match the documented shape;
   `base_stats` and `sprites.back` are kept even though no document selects
   them, so the endpoint answers any valid query against the SDL.
5. **HTTP subscriptions:** queries and mutations are served over GET/POST; the
   subscription field is fully wired through the pub/sub and verified with
   `graphql`'s `subscribe()`, but no SSE/WebSocket transport is provided because
   no example document uses subscriptions.
