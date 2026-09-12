# Rename report: `houdini-vue` → Flamme

Branch `slice/contracts`, workspace `/home/heb/GitHub/houdini-vue`, HEAD `986c5c6`. Nothing was
committed. `research/**` contents are untouched (`git status --short research/` is empty); this file is
the only addition to it.

## 1. Mapping actually applied

2477 occurrences of the old identifiers were rewritten outside `research/`, plus the
`HVxxxx` / `HV\d+` / `` `HV${number}` `` doc-and-test variants listed under "variants added".

| From | To | Applied |
| --- | --- | --- |
| `@houdini-vue/{core,runtime,vue,vite,cli,router}` | `@flamme/{…}` | yes |
| `@houdini-vue/pokedex` (not in the brief's table) | `@flamme/pokedex` | yes |
| root package `houdini-vue` | `flamme` | yes |
| `.houdini-vue/` | `.flamme/` | yes |
| `$houdini-vue` | `$flamme` | yes |
| CLI bin `houdini-vue` | `flamme` | yes |
| `houdini-vue.config.ts` | `flamme.config.ts` (file renamed with `git mv`; `graphql.config.ts` kept in `CONFIG_FILE_NAMES`) | yes |
| `houdiniVue()` | `flamme()` | yes |
| `vite:houdini-vue:transform` / `vite:houdini-vue` | `vite:flamme:transform` / `vite:flamme` | yes |
| `createHoudini` / `HoudiniVue` / `useHoudini` / `HOUDINI_KEY` / `HoudiniRuntimeError` / `HoudiniVuePluginOptions` / `HOUDINI_VUE_ALIAS` / `__HOUDINI_VUE_CONFIG__` / `houdini-vue:artifact-update` | `createFlamme` / `FlammePlugin` / `useFlamme` / `FLAMME_KEY` / `FlammeRuntimeError` / `FlammePluginOptions` / `FLAMME_ALIAS` / `__FLAMME_CONFIG__` / `flamme:artifact-update` | yes |
| `HV1001`…`HV4009` | `FLM1001`…`FLM4009` | yes |
| `HOUDINI_VUE_SKIP_GENERATE`, `HOUDINI_VUE_PROBE`, every other `HOUDINI_*` | `FLAMME_*` | yes |

### Variants not in the brief's table (same rule applied)

| Variant | Became | Where |
| --- | --- | --- |
| `HoudiniVueOptions` | `FlammePluginOptions` | `@flamme/vue` install options |
| `HoudiniVueConfig` | `FlammeConfig` | `@flamme/core` config interface, re-exported by `@flamme/vite` |
| `HoudiniRuntimeErrorOptions` | `FlammeRuntimeErrorOptions` | runtime error constructors |
| `HoudiniApp` / `HoudiniOptions` | `FlammeApp` / `FlammeOptions` | `createFlamme`'s return and options |
| `HoudiniVue` (the install object, distinct from the plugin-options type) | `FlammePlugin` | `@flamme/vue` |
| `houdiniVueAliases` | `flammeAliases` | `@flamme/vite` alias helper |
| `$houdiniVue` (Vue global property) | `$flamme` | plugin install, tests, docs, spec |
| `` `HV${number}` `` (the open error-code type) | `` `FLM${number}` `` | `diagnostics.ts` (2), `format.test.ts`, `types.test-d.ts`, spec/docs |
| `HVxxxx`, `HV\d+`, `HV1xxx` (doc/test placeholders, regexes, comments) | `FLM…` | CLI tests, `exit-codes.ts`, `diagnostics-output.ts`, `validate.ts`, docs |
| `HoudiniR…` (truncated old type name in pasted evidence) | `FlammeR…` | `packages/runtime/test/__red-evidence.txt` |
| bare local variable `houdini` (our container object) | `flamme` | vue tests, app helpers, `main.ts`, docs/spec code blocks |
| `packages/vue/test/create-houdini.test.ts` | `create-flamme.test.ts` (`git mv`) | test file named after our factory |
| prose naming our own library (`"Codegen CLI for Houdini Vue."`, `"…for Houdini artifacts."`, `plugins/houdini.ts`, the app's "Houdini container", root description) | Flamme wording | 7 files |
| `hudiniData` typo in spec §SSR sample | left as-is | not our token, pre-existing typo |
| `HoudiniLoader` in the spec's `@flamme/router` export row | **`QueryLoader`** | the one place the mechanical rule would have produced a name the code does not export: the router exports `QueryLoader`, not `*Loader` |

## 2. Files touched per category

230 files changed (2311 insertions / 2263 deletions), plus 2 staged renames.

| Category | Files |
| --- | --- |
| package manifests (`name`, `bin`, `workspace:*` deps, descriptions) | 7 |
| package sources (`packages/*/src`) | 71 |
| package tests, fixtures, type tests, goldens | 102 |
| package configs (`tsconfig.json`, `moon.yml`) | 3 |
| app (`apps/pokedex`: sources, tests, configs, `.gitignore`, README, `flamme.config.ts`) | 27 |
| docs pages | 11 of 12 |
| spec pages | 3 (`spec.md`, `decisions.md`, `glossary.md`) |
| root files | 6 (`.oxlintrc.json`, `README.md`, `package.json`, `pnpm-lock.yaml`, `tsconfig.base.json`, `vitest.config.ts`) |
| `research/**` existing contents | 0 |

`docs/plan.md` and `spec/requirements.md` are unchanged because their only Houdini mentions name the
real Houdini project or the `HoudiniGraphql/intro` example, which the brief requires to survive.

`pnpm-lock.yaml` was re-derived: the workspace package names are the only changed lines
(13 deleted/added pairs). A blanket `HV`→`FLM` pass briefly corrupted six `sha512-…` integrity strings;
the file was restored from HEAD and re-renamed with the name-only substitution, and `pnpm install`
accepts it. No other file contained an `HV` sequence outside our error codes.

`node_modules` was re-linked (`pnpm install`), and two stale pre-rename artifacts inside it were
removed: `node_modules/.pnpm/node_modules/@houdini-vue/` and `apps/pokedex/node_modules/.bin/houdini-vue`.

## 3. Golden regeneration

Goldens were regenerated from the emitter with `UPDATE_GOLDENS=1 npx vitest run --project core
packages/core/test/golden.test.ts` (8 tests pass). No golden was hand-edited.

`12 files changed, 20 insertions(+), 20 deletions(-)`:

- 7 × `tree/artifacts/*.ts.golden`: header comment `@houdini-vue/core` → `@flamme/core`, and the
  artifact's `import type { … } from '@flamme/runtime'`.
- `tree/ambient.d.ts.golden`, `tree/graphql/{enums,inputs}.ts.golden`: header comment only.
- `tree/runtime/index.ts.golden`: `export * from '@flamme/runtime'`.
- `tree/tsconfig.json.golden`: `paths` keys `$houdini-vue` / `$houdini-vue/*` → `$flamme` / `$flamme/*`.

`tree/manifest.json.golden` and `tree/schema.graphql.golden` are **unchanged**. The brief expected a
manifest diff; there is none because the manifest records document paths, names and hashes (all
`src/…` paths, unaffected by the rename), and the schema golden's one Houdini mention is the comment
"the introspection interface Houdini's documents need", which names the real Houdini project and is
preserved.

## 4. Verification

### 4.1 `moon run :lint :typecheck :test :build --force`

```
$ moon run :lint :typecheck :test :build --force
...
Tasks: 30 completed
 Time: 36s 749ms
EXIT=0

$ grep -cE 'failed|× Task|error TS|✗' /tmp/gate-full.log
0
```

Test totals from the same run:

```
      router:test |  Test Files  6 passed (6)     Tests  44 passed (44)   Type Errors  no errors
         cli:test |  Test Files  15 passed (15)   Tests  93 passed (93)   Type Errors  no errors
     runtime:test |  Test Files  33 passed (33)   Tests  393 passed (393) Type Errors  no errors
        core:test |  Test Files  20 passed (20)   Tests  200 passed (200) Type Errors  no errors
         vue:test |  Test Files  16 passed (16)   Tests  89 passed (89)   Type Errors  no errors
        vite:test |  Test Files  13 passed (13)   Tests  148 passed (148) Type Errors  no errors
     pokedex:test |  Test Files  10 passed (10)   Tests  110 passed (110)
```

Baseline note: the first `--force` run against the pre-rename tree (same command) failed three tasks
with vitest **worker-start timeouts under full parallelism** (`vue:test` could not start forks;
`cli:test`'s `generate | head -1` hit 44 s; one `core:test` config test hit its 5 s budget). Re-running
those three suites together passed, and the post-rename gate above passed 30/30 in a single run.
Nothing in the rename touched that behaviour.

### 4.2 Pokedex tests, both builds, Vize bundle

```
$ moon run pokedex:test --force
 pokedex:test |  Test Files  10 passed (10)
 pokedex:test |       Tests  110 passed (110)
=== pokedex:test exit: 0 ===

$ moon run pokedex:build pokedex:build-vize --force
     pokedex:build | ✓ built in 1.95s
pokedex:build-vize | ✓ built in 2.19s
Tasks: 11 completed
EXIT=0

$ grep -c 'graphql(`' apps/pokedex/dist-vize/assets/*.js
0
grep exit=1        # 1 = zero matches, i.e. no uncompiled document in the Vize bundle
```

### 4.3 Built CLI and codegen target

```
$ node packages/cli/dist/bin.js --version
0.0.0

$ node packages/cli/dist/bin.js --help
flamme — GraphQL codegen for Vue
Usage:
  flamme generate [--config <path>] [--watch] [--force] [--silent]
  flamme check [--config <path>]
  flamme init [--dry-run]
...

$ moon run pokedex:codegen --force
src/pages/SpeciesPage.vue:26:7  FLM1023  Fragment "MoveDisplay" is spread on "SpeciesMove", …
Tasks: 1 completed

$ find apps/pokedex/.flamme -type f | sort
.flamme/ambient.d.ts, artifacts/{FavoritePreview,Favorites,Info,MoveDisplay,SpeciesPreview,SpriteInfo,ToggleFavorite}.ts,
.flamme/graphql/{enums,inputs}.ts, index.ts, manifest.json, runtime/index.ts, schema.graphql, tsconfig.json

$ ls -d apps/pokedex/.houdini-vue
ls: cannot access 'apps/pokedex/.houdini-vue': No such file or directory

$ find . \( -name node_modules -o -name .git \) -prune -o -name '.houdini*' -print
(empty)
```

`.flamme/` is the only generated directory in the tree, and the codegen run writes the renamed alias:
`apps/pokedex/.flamme/tsconfig.json` has `"$flamme": ["./index.ts"]`.

### 4.4 Leftover audit

```
$ grep -rn --exclude-dir={node_modules,dist,dist-vize,coverage,.git,.moon} \
    -E 'houdini-vue|@houdini-vue|useHoudini|createHoudini|HoudiniVue|\$houdini-vue|\.houdini-vue|HV[0-9]{4}' .
total hits: 364
in research/: 352
outside research/: 12
```

The 12 non-`research/` hits, verbatim, all inside the new rename documentation:

```
./README.md:7:The workspace directory is still named `houdini-vue`. The name is historical: it predates the rename
./spec/decisions.md:232:The library is named **Flamme**, after the Frieren character. It was previously called `houdini-vue`,
./spec/decisions.md:239:| npm scope `@houdini-vue/{core,runtime,vue,vite,cli,router}` | `@flamme/…` |
./spec/decisions.md:240:| root package `houdini-vue` | `flamme` |
./spec/decisions.md:241:| generated directory `.houdini-vue/` | `.flamme/` |
./spec/decisions.md:242:| import alias `$houdini-vue` | `$flamme` |
./spec/decisions.md:243:| CLI bin `houdini-vue` | `flamme` |
./spec/decisions.md:244:| config file `houdini-vue.config.ts` | `flamme.config.ts` (`graphql.config.ts` stays an accepted alias) |
./spec/decisions.md:246:| plugin names `vite:houdini-vue[:transform]` | `vite:flamme[:transform]` |
./spec/decisions.md:247:| `createHoudini`, `HoudiniVue`, `useHoudini`, … | `createFlamme`, `FlammePlugin`, `useFlamme`, … |
./spec/decisions.md:248:| error codes `HV1001`…`HV4009` and the `` `HV${number}` `` code type | the same numbers with `FLM` |
./spec/decisions.md:261:- **The workspace directory is still `/home/heb/GitHub/houdini-vue`.** The directory name is historical;
```

Explanation: every one is a line of the rename record itself (D13's from/to table, and the README
sentence that tells a reader the directory name is historical). They are the only place the old name
must still appear, because they are the mapping.

The 352 `research/**` hits are the historical evidence about the real Houdini project
(`houdini-architecture.md` citations, `HoudiniGraphql/houdini`, `$houdini`, `.houdini/`, `HoudiniQuery`
literals, `AlecAivazis/houdini`) and are required to stay verbatim. `git status --short research/` is
empty.

Deliberate keeps outside `research/`, each a pointer to a real design decision and therefore not
renameable under the brief:

| Kept | Why |
| --- | --- |
| `houdini-architecture.md` citations (81) | research report filename, the section anchors the spec cites |
| `HoudiniGraphql/intro`, `HoudiniGraphql/houdini`, `AlecAivazis/houdini`, `code.houdinigraphql` | the real project's repo and docs |
| `Houdini's …`, `Houdini does …` prose in `spec/spec.md`, `spec/decisions.md`, `spec/requirements.md`, `spec/glossary.md`, `docs/**` | explain where each copied semantic came from |
| `.houdini/` + `$houdini` in the §14 deviations table | the real project's naming, the left-hand side of the comparison |
| `"HoudiniHash=<hash>"`, `HoudiniQuery`, `isEmbedded()`, `CacheTypeDef`, `Writable`, `InMemoryStorage`, `observe`, `writeSelectionDocument` | real Houdini API names quoted as evidence |
| `houdini/src/runtime/cache/index.ts:1525-1530` | real source path |
| `Houdini's` in `apps/pokedex/{server/schema.graphql,data/NOTICE.md,data/generate.ts,README.md}`, `docs/tutorial-pokedex.md`, `docs/limitations.md` | attribution of the example and dataset |
| `**/*.houdini_tmp` in `packages/vite/src/actions.ts` | the watcher ignore glob copied verbatim from Houdini's own Vite plugin (`research/extraction-and-vite.md:1152`); our codegen writes its temp files inside `.flamme/`, so renaming this glob would change a config value without changing behaviour |

## 5. Human surface

- `spec/decisions.md`: **D13** added (new name, the full mapping, the `research/**` boundary, the
  historical workspace directory).
- `README.md`: intro rewritten for Flamme; the historical-directory sentence added; `packages/router`
  added to the layout list, which previously omitted it.
- `docs/limitations.md`: the stale "Not yet implemented on this branch" table (router placeholder, app
  shell, unwired codegen) replaced with a "Landed" table stating what exists (router API + 44 tests, the
  app + 110 tests + acceptance behaviours, the codegen script/task/outputs and its `test`/`typecheck`/
  `build` deps). Every other row was re-checked against the code and three were corrected:
  - `@optionalKey` → `@optimisticKey` (the code reserves `@optimisticKey`; `@optionalKey` exists nowhere);
  - "deep imports are unsupported: every package declares only `.`" → `@flamme/core` also declares `./sfc`;
  - `MutationOptions.stream` is not merely unwired: `spec/spec.md` §5.1 declares it but the runtime's
    `MutationOptions` has no such field, so a caller cannot pass it;
  - `FrozenSnapshotError`'s code `FLM4008` is reused by `@flamme/vue`'s SSR shared-client warning, noted
    so the row is not read as a dormant code;
  - the two closing bullets ("unimplemented router design", "the app that is not built yet") corrected.
- `docs/api-reference.md`: the `MutationOptions` row dropped the non-existent `readonly stream?: boolean`
  so the transcription matches the source (the page states signatures are transcribed from source).
- `docs/*` (11 pages), `spec/{spec,decisions,glossary}.md`, `apps/pokedex/README.md`,
  `packages/router/README.md` and every code comment naming the library were renamed.
- `.oxlintrc.json` keeps its `no-underscore-dangle` allow-list entry, now `__FLAMME_CONFIG__`.

## 6. Not renamed / could not rename

- `research/**` existing contents (required by the brief; verified untouched).
- The workspace directory `/home/heb/GitHub/houdini-vue` (required by the brief; documented in
  `README.md` and D13).
- The keeps listed in §4.4.
- `pnpm-lock.yaml` resolution entries for third-party packages are untouched; only the seven workspace
  package names changed.
- No semantic change was needed anywhere, so nothing was stopped and reported as blocked. The one
  near-miss is `HoudiniLoader` in the spec's router export row (§1, last row): applying the letter of
  the rule would have renamed a symbol that does not exist, so the real export name `QueryLoader` is
  used instead.

Environment note: `pnpm` reports `Unsupported engine: wanted {"node":">=22.12.0 <23"} (current
v25.9.0)` on this machine despite `.prototools` pinning `node = "22.23.2"`. That predates the rename and
the gate is green under it.
