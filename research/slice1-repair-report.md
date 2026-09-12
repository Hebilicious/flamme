# Slice 1 repair report — damaged test call sites, lint and the branch gate

Scope: `packages/core/test/**` and `packages/core/src/**` only. Nothing else was
edited; nothing was committed. Branch: `slice/contracts`. `packages/core/src/**`
was not modified by this repair (only `test/**` was).

## 1. State before the repair

### 1.1 `moon run core:test --force`

`Test Files 10 failed | 3 passed (13)`, `Tests 34 failed | 63 passed | 15 skipped (112)`,
`Type Errors no errors` — 37 reported failures: 34 failed tests plus 3 failed suites
(`config.test.ts`, `schema.test.ts`, `glob.test.ts > walkFiles`).

| File | Failing tests | Assertion message |
|---|---|---|
| `config.test.ts` (suite) | — | `EACCES: permission denied, mkdtemp '/tmpzY9cgk'` |
| `schema.test.ts` (suite) | — | `EACCES: permission denied, mkdtemp '/tmp398Stc'` |
| `glob.test.ts` (suite) | `walkFiles` | `EACCES: permission denied, mkdtemp '/tmpulPFCO'` |
| `glob.test.ts` | `treats **/ as zero or more directories…`, `escapes regular expression metacharacters`, `subtracts negated patterns` | `TypeError: Cannot read properties of undefined (reading 'replaceAll')` |
| `extract-branches.test.ts` | `filters extraction by file list and by include globs` | `TypeError: Cannot read properties of undefined (reading 'replaceAll')` |
| `extract-branches.test.ts` | `reports an unreadable included file` | `EISDIR: illegal operation on a directory, open '…/src'` |
| `generate.test.ts` | `writes the tree, reports the changed files and is idempotent`, `generates an empty tree for a project without documents` | `EISDIR: illegal operation on a directory, read` |
| `generate.test.ts` | `deletes stale artifacts and stale temporaries`, `fails loudly when the generated tree cannot be written` | `EISDIR: illegal operation on a directory, open '…/.houdini-vue'` |
| `golden.test.ts` | `matches the frozen golden tree byte for byte` | `expected [ …(15) ] to deeply equal []` |
| `golden.test.ts` | `prints raw byte for byte as the spec golden and hashes it untrimmed`, `compiles twice into identical bytes` | `EISDIR: illegal operation on a directory, read` |
| `golden.test.ts` | `compiles the generated tree with tsc, no emit` | `EISDIR: illegal operation on a directory, open '…/houdini-vue-fixture-FiAfdE'` |
| `offsets.test.ts` | `sums a block offset with a node offset without any line conversion` | `TypeError: Cannot read properties of undefined (reading 'length')` |
| `public-api.test.ts` | `exposes working offset, glob and directive helpers` | `TypeError: Cannot read properties of undefined (reading 'length')` |
| `public-api.test.ts` | `exposes working schema helpers` | `AssertionError: expected false to be true` |
| `branch-gaps.test.ts` | `skips entries whose stat fails and follows absolute src paths` | `EEXIST: file already exists, symlink '<root>' -> '<root>/src'` |
| `validate.test.ts` | 17 tests, `HV1001`–`HV1018` (all but HV1005/HV1008/HV1011/HV1015 families) | `AssertionError: expected [] to have a length of 1 but got +0` |

The damage was wider than the six files in the brief: `validate.test.ts`,
`glob.test.ts`, `offsets.test.ts`, `schema.test.ts`, `config.test.ts` and
`branch-gaps.test.ts` were hit by the same pass.

### 1.2 `moon run core:lint --force`

`Found 0 warnings and 25 errors.` (`packages/core/src` was already clean.)

| Rule | Location |
|---|---|
| `vitest(valid-expect)` | `test/generate.test.ts:147:7`, `test/config.test.ts:97:7` |
| `eslint(no-unused-vars)` | `test/golden.test.ts:118:32`, `test/golden.test.ts:167:30` |
| `eslint(no-useless-escape)` | `test/extract-branches.test.ts:55:87`, `:55:124` |
| `typescript(unbound-method)` | `test/branches.test.ts:72:70`, `test/emit.test.ts:50:61` |
| `typescript(no-unsafe-type-assertion)` | `test/emit.test.ts:67:33`, `:86:33`, `:106:33`, `:122:31`, `:127:7`, `:139:7`, `:152:22`, `:166:36`, `:169:22`, `:178:22`, `:189:22`, `:208:22`; `test/branches.test.ts:276:22`, `:341:30`; `test/generate.test.ts:44:22`; `test/schema.test.ts:123:15` |
| `typescript(no-unnecessary-type-assertion)` | `test/schema.test.ts:147:27` |

## 2. Root cause

The last lint pass ran two `python3 - <<'PY'` heredocs over `glob.glob('test/*.ts')`
(session `3d00abdf`, steps 1283 and 1288). Step 1288 was the destructive one:

```python
s = re.sub(r",\s*(?:`[^`\n]*`|'[^'\n]*'|relative|`[^`]*`)\)", ")", s)
```

It deletes any *trailing* argument that is a string literal, a template literal or
the identifier `relative`, so `join(root, 'manifest.json')` became `join(root)`,
`mkdtemp(join(tmpdir(), 'x-'))` became `mkdtemp(join(tmpdir()))` (the inner `join`
loses its second argument) and `writeFile(p, c, 'utf8')` lost its encoding. Only
`test/fixtures.ts` was repaired afterwards, and only for `relative`.

## 3. Reconstruction method (why the restored arguments are the originals)

The damaged files are untracked, so nothing could be recovered from git. The
session store (`~/.dsh/sessions/--home-heb-GitHub-houdini-vue--/`, multi-frame
zstd) still holds the full transcript: every `write`, every heredoc and every
edit made before step 1283.

1. The last full write of each test file before step 1288 was extracted from the
   transcript (`/tmp/orig`, then replayed through the recorded edits up to step
   1263: `/tmp/replay`).
2. The exact step-1283/1288 pipeline was reimplemented (`/tmp/damage.py`).
3. For `branch-gaps`, `config`, `extract-branches`, `glob`, `public-api` and
   `schema`, `damage(replay) == damaged-file` **byte for byte**, which proves the
   replay content is exactly the pre-damage file; those six files were restored
   from it verbatim.
4. For the remaining files the replay predates some later legitimate edits, so the
   stripped arguments were restored individually and the same check was run again:
   `damage(restored) == damaged backup` for 13 of 14 files. The only exception is
   `fixtures.ts`, where the single difference is the agent's earlier, correct
   repair of `join(root, relative)`.
5. `emit.test.ts` and `extract.test.ts` had **zero** stripped arguments; their
   failures were only lint refactors, which were kept.

This check also proves no assertion was weakened: every restored file differs from
the damaged one only by text the damage regex removes.

## 4. Repaired call sites — 109 across 12 files

| File | Sites | Representative before → after (why) |
|---|---|---|
| `glob.test.ts` | 24 | `matchesGlob('src/**/*.vue')` → `matchesGlob('src/**/*.vue', 'src/App.vue')` (the path argument is the whole point of the matcher); `mkdtemp(join(tmpdir()))` → `mkdtemp(join(tmpdir(), 'houdini-vue-glob-'))` (`join` needs the prefix, otherwise `mkdtemp` lands in `/`); `mkdir(join(root))` → `mkdir(join(root, 'src/routes'), { recursive: true })`; `writeFile(join(root))` → `writeFile(join(root, 'src/App.vue'), '<template />')`; `expect(files[0]?.absolute).toBe(join(root))` → `…toBe(join(root, 'src/App.vue'))`; `walkFiles(join(root), …)` → `walkFiles(join(root, 'does-not-exist'), …)` (the missing directory is what makes `readdir` fail and produce HV2001) |
| `config.test.ts` | 15 | `mkdtemp(join(tmpdir()))` → `…'houdini-vue-config-'`; `writeFile(join(root), schema)` → `writeFile(join(root, 'schema.graphql'), schema, 'utf8')` (line 40 resolves `./schema.graphql`); `mkdtemp(join(root))` → `…'project-'`/`…'found-'`; `writeFile(join(directory))` → `…'houdini-vue.config.ts'`; `expect(config.runtimeDir).toBe(join(root))` → `…join(root, '.houdini-vue')` and `…join(root, 'gen/out')`; `replaceAll('<runtimeDir>')` → `replaceAll('<runtimeDir>', '.houdini-vue')`; `resolveConfig({}, join(root))` → `join(root, 'empty')` (a directory without `schema.graphql`, so HV2001 is thrown); `resolveConfig({schemaPath}, )` → `…, '')`; `findConfigFile(withConfig)` → `findConfigFile(withConfig, './graphql.config.ts')` / `'./missing.config.ts'` and `.toBe(join(withConfig, 'graphql.config.ts'))` |
| `validate.test.ts` | 17 | `only(diagnostics)` → `only(diagnostics, 'HV1001')` … `'HV1018'`, one per `it('HVxxxx: …')` title (`only` filters by code; with no code it matched nothing) |
| `golden.test.ts` | 17 | `join(REPO_ROOT)` → `join(REPO_ROOT, 'node_modules/typescript/bin/tsc')`; `join(REPO_ROOT)` → `join(REPO_ROOT, 'packages/runtime')`; `${join(GOLDEN_DIR)}.golden` → `${join(GOLDEN_DIR, relative)}.golden`; `readFile(join(GOLDEN_DIR))` → `join(GOLDEN_DIR, '../info.raw.txt')`, `…'../spriteinfo.raw.txt'`, `'utf8'`; `readdir(join(GOLDEN_DIR))` → `readdir(join(GOLDEN_DIR, 'artifacts'))` and `entry.replace(/\.golden$/)` → `entry.replace(/\.golden$/, '')`; `join(project.root)` → `join(project.root, '.houdini-vue-check')`; `join(runtimeDir)` → `join(runtimeDir, relative)` / `'check.ts'` / `'tsconfig.check.json'`; `join(project.root)` → `join(project.root, 'node_modules/@houdini-vue')`; `symlink(join(REPO_ROOT), join(linkedModules))` → `symlink(join(REPO_ROOT, 'packages/runtime'), join(linkedModules, 'runtime'), 'dir')`; `readFile(join(project.config.runtimeDir))` → `…, relative), 'utf8')` |
| `public-api.test.ts` | 11 | `new core.ConfigError('HV2001')` → `…, 'bad config')`; `core.nodeRange({…})` → `core.nodeRange({…}, 'abc')`; `core.matchesGlob('**/*.gql')` → `…, 'src/a.gql')`; `core.matchesAny([…])` → `…, 'skip.gql')`; `core.hasDirectiveDefinition(sdl)` → `…, 'key')`; `core.buildSchemaIndex(sdl, {})` → `…, 'schema.graphql')`; `index.fieldType('Query')` → `index.fieldType('Query', 'a')` / `'missing'` (three sites) |
| `generate.test.ts` | 9 | `readFile(join(config.runtimeDir))` → `readFile(join(config.runtimeDir, 'manifest.json'), 'utf8')`; `writeFile(join(config.runtimeDir), 'export default 1\n')` → `…, 'artifacts/Stale.ts'), …, 'utf8')`; `…'partial\n'` → `…'artifacts/Other.ts.tmp'`; `…'keep me\n'` → `…'artifacts/notes.md'`; `readdir(join(config.runtimeDir))` → `readdir(join(config.runtimeDir, 'artifacts'))`; `readFile(join(config.runtimeDir))` → `…'index.ts'), 'utf8')`; the "cannot be written" fixture: `writeFile(join(config.runtimeDir), 'busy')` → `…'index.ts.tmp'), 'busy', 'utf8'`, `rm(join(config.runtimeDir))` → `rm(join(config.runtimeDir, 'index.ts.tmp'))`, `writeFile(join(config.runtimeDir), 'stale')` → `…'manifest.json'), 'stale', 'utf8'` |
| `branches.test.ts` | 5 | `graphql('query B { favorites { id } }')` → `graphql('query B { favorites { id } }', 'extra')`; `scanCode('const x = 1', '/a.ts', 'a.ts', 0)` → `…, 0, 'const x = 1', 'ts')`; `analyzeVueSfc('<script setup>\nconst a = 1\n')` → `…, '/tmp/Broken.vue')`; `analyzeVueSfc('<template><div></template>')` → `…, '/tmp/Bad.vue')`; `analyzeVueSfc('<template><div /></template>')` → `…, '/tmp/Ok.vue')` |
| `extract-branches.test.ts` | 4 | `isIncluded(config)` → `isIncluded(config, 'src/One.gql')` / `'other/Three.gql'`; `matchesGlob('!src/**')` → `matchesGlob('!src/**', 'other/x.gql')`; `writeFile(join(fixture.root, 'src'), '')` → `writeFile(join(fixture.root, 'src', 'Empty.gql'), '', 'utf8')` |
| `schema.test.ts` | 3 | `mkdtemp(join(tmpdir()))` → `…'houdini-vue-schema-'`; `writeFile(join(root), sdl)` → `…'schema.graphql'), sdl, 'utf8')`; `writeFile(join(root), JSON.stringify(…))` → `…'introspection.json'), …, 'utf8')` |
| `fixtures.ts` | 2 | `readFile(SCHEMA_PATH)` → `readFile(SCHEMA_PATH, 'utf8')` (the function is typed `Promise<string>`; without the encoding it returns a `Buffer`); `writeFile(absolute, content)` → `writeFile(absolute, content, 'utf8')` |
| `branch-gaps.test.ts` | 1 | `symlink(join(fixture.root), join(fixture.root, 'src'))` → `symlink(join(fixture.root, 'missing.ts'), join(fixture.root, 'src', 'broken.ts'))` (a dangling symlink is the "stat fails" case) |
| `offsets.test.ts` | 1 | `nodeRange(node)` → `nodeRange(node, 'second line\n\nfourth')` (`nodeRange` takes the block text; `text.length` was `undefined`) |
| `emit.test.ts`, `extract.test.ts` | 0 | no stripped arguments |

Two legitimate rewrites from the same pass were deliberately re-applied after the
byte-exact restore, because they were lint fixes and not argument damage:
`public-api.test.ts` (`Object.keys(core).toSorted()` + `expect(exported).toContain(name)`
instead of `expect(core[name], name)`) and `extract-branches.test.ts`
(`lib['graphql']('…')` and `GraphQL<\`query A { favorites { id } }\`>`).

No test was deleted and no assertion was weakened. No test intent was
unrecoverable, so no test needed to be rewritten.

## 5. Lint fixes (25 errors → 0 warnings / 0 errors)

No rule was disabled, no file-level ignore, no `@ts-ignore`.

| Sites | Fix |
|---|---|
| `typescript/no-unsafe-type-assertion` (12× `as IrDocument`, 1× `as RawDocument`) in `emit.test.ts`, `branches.test.ts` | Replaced with an `artifactOf` / `named` lookup helper that throws on a missing artifact, and a `document === undefined` guard before `buildIr`. No casts. |
| `typescript/no-unsafe-type-assertion` (3× `JSON.parse(...) as {…}`) in `emit.test.ts`, `branches.test.ts`, `generate.test.ts` | Typed variable annotation (`const manifest: {…} = JSON.parse(...)`) instead of an assertion. |
| `typescript/no-unsafe-type-assertion` in `schema.test.ts:123` | `recordOf` + `isRecord` type guard (the same idiom `src/schema.ts` uses) instead of `as Readonly<Record<string, unknown>>`. |
| `typescript/no-unnecessary-type-assertion` in `schema.test.ts:147` | Dropped the redundant `as Readonly<Record<string, unknown>>`. |
| `typescript/unbound-method` in `branches.test.ts:72`, `emit.test.ts:50` | `dispose: fixture.dispose` → `dispose: () => fixture.dispose()`. |
| `eslint(no-useless-escape)` ×2 in `extract-branches.test.ts:55` | Removed the unnecessary `\`` escapes inside a double-quoted string. |
| `eslint(no-unused-vars)` ×2 in `golden.test.ts` | The unused `relative` parameters disappeared with the restored `join(GOLDEN_DIR, relative)` calls. |
| `vitest(valid-expect)` ×2 in `generate.test.ts:147`, `config.test.ts:97` | Dropped the unsupported second `expect` message (this is what step 1283 intended; the loop label is now the assertion value). |

## 6. Coverage

| | Statements | Branches | Functions | Lines |
|---|---|---|---|---|
| Before the damage (documented) | 91.96 | 83.35 | 93.33 | 92.01 |
| After the repair, before new tests | 92.01 | 83.35 | 93.33 | 91.96 |
| After the added tests | **93.14** | **85.7** | **94.4** | **93.08** |
| Threshold | 90 | 85 | 90 | 90 |

Thresholds were not lowered and no file was excluded from coverage.

Added tests (`packages/core/test/branch-gaps.test.ts`, 3 existing tests kept,
8 added; 120 tests total):

1. `carries every variable default kind into the artifact input` — `ir.ts`
   `valueFromAst` and `emit.ts` `literalToText`/`serialize` for int, float, string,
   null, boolean, enum, list, empty list and input object defaults.
2. `prints offset pagination and a paginate without arguments` — `ir.ts`
   `keyRawFor` (`field::paginated` vs `field(args)::paginated`) and the offset
   `method`.
3. `records forward, backward and cursor-less pagination directions` — the
   `direction` branches and the missing `cursorType`.
4. `injects an id key next to __typename and follows deep same-type nesting` —
   `withInjections`, the `name === 'id' ? 'ID'` branch, the depth-6 cutoff and the
   `Injected key field` doc comment on a fragment's `$data`.
5. `prints inline fragments with and without a type condition` — `printRaw`'s
   inline-fragment branches (the latter was uncovered before).
6. `collects lists and inline fragments declared inside nested selections` —
   `validate.ts` list collection through an inline fragment.
7. `rejects a paginate on a non-connection and accepts a boolean list argument` —
   the `@paginate requires a connection field` diagnostic and
   `directiveHasArgument` on a boolean argument.
8. `builds IR and raw text for a subscription` — the subscription root-type and
   `operationKind` branches.

## 7. Gates

* `moon run core:lint core:typecheck core:test core:build --force` — **exit 0**:
  `Found 0 warnings and 0 errors`; `Test Files 13 passed (13)`, `Tests 120 passed (120)`,
  `Type Errors no errors`; coverage `93.14 / 85.7 / 94.4 / 93.08`; `Tasks: 4 completed`.
* `moon run :lint :typecheck :test :build` — **exit 1**, only `runtime:lint`
  fails: `Found 0 warnings and 76 errors`, every one in
  `packages/runtime/test/cache/**` (`vitest(valid-expect)`,
  `vitest(no-conditional-expect)`, …). That is the concurrent
  `packages/runtime/src/cache/**` work, outside this scope. Every other package's
  lint is 0/0, including `core:lint`.
* `moon run :typecheck :test :build` — everything passes except `runtime:test`,
  which fails with `The coverage report directory "…/coverage/runtime" is already
  in use by another Vitest process (pid 1536259)` — the concurrent agent's own
  Vitest run, not a test failure. `core`, `vue`, `vite`, `router`, `cli` and
  `pokedex` tests all pass (`core` 120/120).
* `packages/core/test/golden/**` was never touched (all files still have their
  14:57 mtime, before this session) and was not regenerated: `UPDATE_GOLDENS` was
  not used. The emitter is unchanged, and the byte-for-byte golden test
  (`matches the frozen golden tree byte for byte`, `prints raw byte for byte as
  the spec golden and hashes it untrimmed`) passes against the emitter output.

## 8. Still failing, and why

Nothing in `packages/core`. The only red tasks in the repo-wide gate belong to
`packages/runtime`: `runtime:lint` (76 errors in `test/cache/**`) and
`runtime:test` (a coverage-directory collision with another live Vitest process).
Both are the concurrent `packages/runtime/src/cache/**` edit, outside this scope.
