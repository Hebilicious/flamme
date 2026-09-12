# App shell fixes — coverage gate + fixture API mount

Scope: `apps/pokedex/vite.config.ts` (modified) and `apps/pokedex/server/vitest.config.ts`
(verified, already correct). No other app file, no `packages/**`, no root config, no
`spec/**`, no `apps/pokedex/src/**`. Nothing committed; `git status apps/pokedex` shows
only `M apps/pokedex/vite.config.ts`. All four background servers were killed (port 5199
has no listener).

## 1. Coverage gate — already present, now proven live

`apps/pokedex/server/vitest.config.ts` **already contains** the exact block the audit
prescribed; it is in the committed revision (`git show 8543fae:apps/pokedex/server/vitest.config.ts`)
and is unchanged in the working tree:

```ts
coverage: {
  provider: 'v8',
  reporter: ['text', 'lcov'],
  reportsDirectory: 'coverage/pokedex',
  include: ['src/**/*.ts', 'server/**/*.ts'],
  exclude: ['src/main.ts', 'server/test/**', 'server/vitest.config.ts'],
  thresholds: { lines: 90, functions: 90, branches: 85, statements: 90 },
},
```

No edit was needed, so the report claims no code change here. What was missing was proof
that the gate fires through `moon run pokedex:test` (whose `mergeArgs: 'replace'` discards
the inherited CLI threshold flags, but not config-file thresholds). Probe: moved
`server/test/handler.test.ts` to `/tmp/pokedex-red-probe/`, ran, restored, verified with
`md5sum -c` (`OK`).

### RED — `moon run pokedex:test --force` with `server/test/handler.test.ts` removed (EXIT=1)

```
 RUN  v5.0.0 /home/heb/GitHub/houdini-vue/apps/pokedex
      Coverage enabled with v8
 ✓ |pokedex-server| server/test/pubsub.test.ts (3 tests) 11ms
 ✓ |pokedex-server| server/test/connections.test.ts (10 tests) 18ms
 ✓ |pokedex-server| server/test/dataset.test.ts (6 tests) 169ms
 ✓ |pokedex-server| server/test/schema.test.ts (17 tests) 204ms
 ✓ |pokedex-app| test/app.test.ts (2 tests) 5ms
 Test Files  5 passed (5)
      Tests  38 passed (38)
All files        |   63.28 |    46.49 |   74.07 |   62.68 |
  handler.ts     |    1.31 |        0 |       0 |    1.33 | 62-242
ERROR: Coverage for lines (62.68%) does not meet global threshold (90%)
ERROR: Coverage for functions (74.07%) does not meet global threshold (90%)
ERROR: Coverage for statements (63.28%) does not meet global threshold (90%)
ERROR: Coverage for branches (46.49%) does not meet global threshold (85%)
task_runner::run_failed
  × Task pokedex:test failed to run.
  ╰─▶ Process vitest failed: exit code 1
EXIT=1
```

### GREEN — file restored (`md5sum -c` OK), same command (EXIT=0)

```
 ✓ |pokedex-server| server/test/handler.test.ts (23 tests) 303ms
 Test Files  6 passed (6)
      Tests  61 passed (61)
All files        |   99.03 |     92.1 |     100 |      99 |
 server          |   99.02 |    91.96 |     100 |      99 |
 src             |     100 |     100 |     100 |     100 |
Tasks: 1 completed
EXIT=0
```

## 2. Fixture API mounted on dev **and** preview

`apps/pokedex/vite.config.ts` now exports the app config with a `pokedex-api` plugin:

```ts
const mount: Connect.NextHandleFunction = (request, response) => {
  void graphqlHandler(request, response);
};

function pokedexApi(): Plugin {
  return {
    name: 'pokedex-api',
    configureServer(server) {
      server.middlewares.use('/graphql', mount);
    },
    configurePreviewServer(server) {
      server.middlewares.use('/graphql', mount);
    },
  };
}

export default defineConfig({ plugins: [vue(), pokedexApi()], ... });
```

Hook names were checked in the installed Vite **8.3.0**
(`node_modules/vite/dist/node/index.d.ts`): `configureServer` (line 2253) and
`configurePreviewServer` (line 2263) both take a server with `middlewares: Connect.Server`
(lines 2501 and 2035), so preview mounting has the same shape as dev and the two calls are
identical. No separate adapter module was needed: the fixture already exports
`graphqlHandler(req, res): Promise<void>`, and connect's `use()` is `(req, res) => void`.
Handing the async function over directly fails type-aware lint
(`typescript/no-misused-promises`, 2 errors), so the three-line `mount` wrapper discards
the promise; the fixture writes its own response and catches its own request errors.
Hoisting `mount` to module scope was required by `unicorn/consistent-function-scoping`
(an in-`pokedexApi` const triggered the rule). `graphqlHandler` keeps its singleton
schema, so favourites persist for the life of a dev/preview process, exactly as the
fixture documents.

## 3. Verification

### Test task (final tree)

```
$ moon run pokedex:test --force          # 61 passed, coverage 99.03/92.1/100/99, EXIT=0
```

### Dev server — `pnpm --filter ./apps/pokedex exec vite --port 5199 --strictPort`
(`moon run pokedex:dev` does not exist: `apps/pokedex/moon.yml` has no `dev` task)

```
--- POST {"query":"{ species(id: 1) { name pokedexNumber } }"}
{"data":{"species":{"name":"Bulbasaur","pokedexNumber":1}}} [HTTP 200]
--- POST {"query":"{ species(id: 152) { name pokedexNumber } }"}
{"errors":[{"message":"No Pokémon found with id 152","locations":[{"line":1,"column":3}],"path":["species"]}],"data":{"species":null}} [HTTP 200]
--- POST {"query":"{ species(id: 1) { name "}
{"errors":[{"message":"Syntax Error: Expected Name, found <EOF>."}]} [HTTP 400]
```

### Build + preview

```
$ moon run pokedex:build --force
pokedex:build | ✓ 15 modules transformed.
pokedex:build | dist/index.html                 0.31 kB │ gzip:  0.22 kB
pokedex:build | dist/assets/index-Ct7ftpS6.js  61.14 kB │ gzip: 24.15 kB │ map: 535.39 kB
pokedex:build | ✓ built in 188ms
Tasks: 6 completed
EXIT=0
```

`pnpm --filter ./apps/pokedex exec vite preview --port 5199 --strictPort`:

```
--- PREVIEW POST {"query":"{ species(id: 1) { name pokedexNumber } }"}
{"data":{"species":{"name":"Bulbasaur","pokedexNumber":1}}} [HTTP 200]
--- PREVIEW POST {"query":"{ species(id: 152) { name pokedexNumber } }"}
{"errors":[{"message":"No Pokémon found with id 152","locations":[{"line":1,"column":3}],"path":["species"]}],"data":{"species":null}} [HTTP 200]
--- PREVIEW POST {"query":"{ species(id: 1) { name "}
{"errors":[{"message":"Syntax Error: Expected Name, found <EOF>."}]} [HTTP 400]
--- GET / ---
HTTP 200 text/html
```

### Lint + typecheck

```
$ moon run pokedex:lint pokedex:typecheck --force
pokedex:lint | Found 0 warnings and 0 errors.
pokedex:lint | Finished in 501ms on 20 files with 229 rules using 22 threads.
pokedex:typecheck-server   ✔
pokedex:typecheck          ✔
Tasks: 3 completed
EXIT=0
```

## 4. Notes / residual risks

1. **Vite config-loader warning (not a failure).** Both dev, preview and build print:
   `Your Vite config uses features that are unsupported by configLoader: 'native' ...
   JSON import "../data/dataset.json" without import attributes (server/dataset.ts:10:24)`.
   It appears because the config now imports the fixture, which imports the dataset JSON.
   Building the plugin context out of the config bundle is impossible (the fixture must
   load in the server process), and the fix belongs in `server/dataset.ts`
   (`with { type: 'json' }`), which is outside this slice's scope. Current default loader
   (`bundle`) handles it; it only matters if Vite flips the default to `native`.
2. **Ambient Node is 25.9.0** while `.prototools` pins `22.23.2`, so pnpm prints
   `Unsupported engine: wanted: {"node":">=22.12.0 <23"}` before starting. Vite 8.3.0,
   vitest 5.0.0 and the fixture all ran correctly on it; `moon`-run tasks use the pinned
   toolchain and are unaffected.
3. **No `moon run pokedex:dev` task exists**, so the dev server was started through the
   package script the app ships (`pnpm --filter ./apps/pokedex exec vite`). Adding a moon
   `dev` task was not required by this slice and was left alone.
4. **`vite.config.ts` is not covered by the coverage gate** (`include` is `src/**` +
   `server/**`), so the mount wrapper adds no uncovered lines; the app stays at
   99.03 / 92.1 / 100 / 99.
