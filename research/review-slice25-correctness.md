# Slice 2 + Slice 5 — independent correctness review

Reviewed commit: `4a873c8` (`fix(core,runtime): hardening pass over the compiler and cache contracts`).
Worktree: `/tmp/hv-review-s25` (pristine, dependencies installed). Attack artifacts: `/tmp/hv-s25-attack/`.
Spec references: `spec/spec.md` §6, §7, §10, §13.1; `spec/decisions.md` D4/D6/D7/D8/D10; `spec/requirements.md`
REQ-2.4…REQ-2.7, REQ-3.2, REQ-3.5. Reports audited: `research/slice2-report.md`, `research/slice5-report.md`.

Method: all 12 gates with `--force`; 11 mutation spot-checks (introduce → targeted test run → `git checkout --`);
23 adversarial probes authored in `/tmp/hv-s25-attack/` (17 cache + 6 serialize, copied into the worktree to run
and removed afterwards); a real fixture app at `/tmp/hv-s25-attack/app` built with the built plugin (Vize analyzer
and `@vue/compiler-sfc` fallback), a real `vite dev` session for HMR; the built CLI exercised in `/tmp/hv-s25-cli`.

Process note: a second agent shares the worktree and left untracked scratch files (`packages/runtime/test/cache/zz-adversarial.test.ts`,
`zz-perf.test.ts`, `tmp-review/`). Every run below used explicit tracked test paths and `--exclude '**/zz-*'`, so the
counts are for the committed suite. No tracked file was modified by this review; `git diff` is empty.

---

## 1. Gates

`export PATH="$HOME/.proto/shims:$PATH"` then
`moon run runtime:lint runtime:typecheck runtime:test runtime:build vite:lint vite:typecheck vite:test vite:build cli:lint cli:typecheck cli:test cli:build --force`

| Run | Result | Evidence |
|---|---|---|
| 1st (`--force`, cold `dist/`) | **exit 1** — 10 tasks completed, `vite:build` and `cli:build` failed | `cli:build | ../core/src/contract.ts(25,8): error TS2307: Cannot find module '@houdini-vue/runtime'` + 25 cascading errors; the 12 forced tasks ran concurrently while `runtime/dist/*.d.ts` did not exist yet |
| 2nd (`--force`, warm `dist/`) | **exit 0** — `Tasks: 12 completed` | see per-task output below |

| Task | Evidence |
|---|---|
| `runtime:lint` | `Found 0 warnings and 0 errors.` (42 files, 229 rules) |
| `vite:lint` / `cli:lint` | `Found 0 warnings and 0 errors.` (28 files each) |
| `runtime:test` | `Test Files 15 passed (15) · Tests 265 passed (265) · Type Errors no errors`; `All files 95.66 | 87.1 | 99.32 | 95.58` (gate 90/90/85/90) |
| `vite:test` | `Test Files 11 passed (11) · Tests 131 passed (131)`; `All files 96.11 | 88.14 | 95.65 | 96.34` |
| `cli:test` | `Test Files 11 passed (11) · Tests 82 passed (82)`; `All files 99.31 | 95.58 | 98.5 | 99.29` |
| `*:typecheck`, `*:build` | exit 0. `packages/vite/src/context.ts` and `src/index.ts` report 0 % (barrel/type-only); `plugin.ts` 84.61 % (lines 59, 68 uncovered). `packages/cli/src/main.ts` is excluded from coverage by `vitest.config.ts` `COVERAGE_EXCLUDE` |

The first-run failure is a **build-ordering artefact of a cold tree**, not a defect of the reviewed commit: `tsc -b packages/core/tsconfig.build.json`
run directly succeeds, and the same 12 forced tasks pass once `runtime/dist` exists. Worth fixing (declare `runtime:build`
as a dependency of `vite:build`/`cli:build`) but not attributed to slices 2/5.

Environmental: `moon run core:build cli:build` (without `--no-actions`) first runs a pnpm install that this machine's
supply-chain policy rejects (`ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`, 9 `@vizejs/native*@0.419.0` entries);
`moon run --no-actions core:build cli:build` exits 0 and the built `dist/` matches `src/`.

---

## 2. Findings

`id | severity | file:line | finding | evidence | required fix`

| id | sev | file:line | finding | evidence | required fix |
|---|---|---|---|---|---|
| C1 | **MAJOR** | `packages/runtime/src/cache/index.ts:222` (lists), `:225-231` (pages), vs `:211` | `serialize()` is not layer-pure. Records/links come from `storage.serialize(baseLayer())`, but list membership uses `this.lists.ids(name)` and pages use `entry.current`, both of which resolve **through the open optimistic layer**. An unresolved optimistic list insert leaks into the payload as a dangling id, and an optimistic delete removes a base member. Violates §6.10 rule 6 ("Optimistic layers are dropped at serialize time (only the resolved base layer is written)"). | Attack F2: `payload.lists.FavoriteSpecies.ids = ['Species:9','Species:1']` while `records['Species:9'] === undefined`; hydrate restores `['Species:9','Species:1']` with no `Species:9` record. Attack F3: `payload.pages[...].ids = [<layer connection record>]` with `records[id]` and `links[id]` both absent. Attack S4 repeats both after hydrate | Snapshot list ids and page snapshots from the base layer only (e.g. `lists.ids(name, baseLayer)` / serialize `entry.known` snapshots that are layer-free), and add a "serialize with an open layer" test asserting the payload is byte-identical with and without the layer |
| C2 | **MAJOR** | `packages/runtime/src/cache/subscriptions.ts:136-138` (loop), `:100-106` (microtask flush) | A subscriber that throws aborts the whole flush: no per-listener guard, so the remaining listeners of that key **and every other pending key** are skipped, and the exception escapes the `queueMicrotask` callback as an unhandled rejection. | Attack D2: three listeners A/B/C; A throws; observed `calls = ['A']` and `expect(() => cache.flush()).toThrow('listener A failed')`. §6.6 only mandates the flush-copy for unsubscription | Wrap each `listener(...)` in `try/catch`, report through an injectable error hook (or `console.error`), and continue with the remaining listeners and keys |
| C3 | **MAJOR** | `packages/vite/src/rewrite.ts:298-307` (import insertion); claim §10.2 "splice the rewritten script back into the SFC with a corrected sourcemap"; §13.1 vite row "sourcemap position mapping" | In `vite build`, positions **after** an inserted artifact import in a `.vue` file are shifted by +1 line per inserted import. Dev is exact, so the plugin's own map is right; the drift comes from the pre-transform's inserted lines not being accounted for by plugin-vue/rolldown map composition. | Build A (`sfc:'vize'`): `const label = inline.name` (App.vue line 8, col 14) maps to **line 10** (2 imports). Tag-only variant: +1 (line 9). Dev server `transformRequest('/src/App.vue')`: maps to line 8 col 14 exactly. Control: a generic pre-plugin inserting one line with a correct MagicString map reproduces +1 identically, so the fix must be in how the imports are emitted, not in the map | Emit all artifact imports on a single line (or append them at the end of the script block) so no net-new line precedes mapped content, and add a **build-mode** sourcemap assertion (the shipped `rewrite.test.ts` only inspects the plugin's own map; `e2e-build.test.ts` asserts no positions) |
| C4 | **MAJOR** | `packages/vite/src/hmr.ts:109-120` (`runBatch` → `regenerate` rejects), `packages/vite/src/actions.ts:236`, `:204` | Deleting a `.gql` file that is still imported by another module makes `hotUpdate` reject with a `CompileError`; the rejection is unhandled, the stale artifact is **not** pruned, and a subsequent dev-server start fails at `configureServer` (`context.error`) with a stack instead of a diagnostic. §10.2/§4.8 promise delete handling and transitive regeneration. | HMR probe step 3: `Info.ts` still present after the delete, two `unhandledRejection`s carrying `HV1017 src/Info.gql is imported by src/main.ts but is not matched by include`, no artifact removal; a fresh `createServer().listen()` with the dangling import throws `CompileError` from `runConfigureServer` | Catch codegen diagnostics inside `hotUpdate`/`runConfigureServer`, report them through the plugin logger and `server.ws.send({ type: 'error' })`, and prune the deleted document's artifacts even when the batch has unrelated errors |
| C5 | MINOR | `packages/runtime/src/cache/storage.ts:235-237`; consumer `packages/runtime/src/cache/index.ts:107-112` | `knownRecords()` returns the write-time `#known` set, which neither `resolveLayer` nor layer removal prunes, so records that exist only in a dropped layer stay in the GC candidate universe and inflate `gc.recordCount`. | Attack E2: after `clearLayer(layer, {resolve:false})`, `hasRecord(id) === false` and `records().has(id) === false`, but `knownRecords()` still contains it and `gc.recordCount` is 5 against 3 real records. E3: ten dropped-layer records leave `recordCount = 10`, `existing = 3` | Prune `#known` on layer removal/`forget`, or make `recordCount`/the GC candidate list derive from the flattened, layer-resolved `records()` |
| C6 | MINOR | `packages/cli/src/commands/project.ts:27`, `packages/cli/src/options.ts:103-106` vs §10.5 | Config-load failures exit 2 (correct) but report `HV2004`, while §10.5 labels exit 2 as "config/usage error (HV2001)" and §12.1 maps HV2004 to the SFC-analyzer/Vize seam. `HV2001` is only used for option validation. | `houdini-vue: HV2004: No houdini-vue.config.ts or graphql.config.ts found in "…"` (exit 2); `HV2004: config file not found: nope.ts`; also for a config syntax error | Use HV2001 for config/usage errors (keep HV2004 for the analyzer seam) or amend the §10.5/§12.1 tables |
| C7 | MINOR | `packages/runtime/src/cache/index.ts:632-659` vs §6.10 rule 7 | The spec says a version/compiler mismatch "is ignored with a dev warning (`SnapshotVersionMismatchError`, HV4005) rather than throwing, and the cache starts empty"; the implementation throws. The thrown behaviour is the one this review's brief asks for and it is atomic, so the conflict is in the spec text. | Attack S2: `v:2` → `SnapshotVersionMismatchError` (`code HV4005`, `found 2`); `compiler '9.0.0'` → HV4005 `found 1`; every rejection leaves `serialize()` byte-identical | Reword §6.10 rule 7 to "rejected with HV4005 and the cache is left untouched" |
| C8 | MINOR | `packages/runtime/src/cache/write.ts` (no validation), `packages/runtime/src/cache/index.ts:210-243` | Nothing enforces §6.10 rule 8's "the cache is required to hold only JSON values by construction": a `NaN` scalar is stored and silently becomes `null` over the wire, and a `Map` from a custom scalar unmarshal is stored and flattens to `{}`. | Attack S5: `stored NaN`, wire `null`, `jsonUnsafePaths` non-empty. S6: `storage.get('Thing:1','blob') instanceof Map === true`, wire `{}` | Add a dev-only JSON-value check in `write()`/`serialize()` (fail loudly), or document that custom `scalars[].unmarshal` must return JSON data |
| C9 | MINOR | `packages/cli/test/fixture.ts:132-139`; assertions `packages/cli/test/cli.test.ts:96`, `:106`, `:124` | Test theatre that hides a real gap: `exists()` uses `readFile`, so it returns `false` for a **directory**. `expect(await project.exists('.houdini-vue')).toBe(false)` therefore cannot fail, and "check writes nothing" is not enforced. | Mutation M-i (`generate(config, {check:true})` → `{check:false}`) **survived the entire CLI suite** (11 files, 82 tests, exit 0). The product itself is correct: the CLI run verified `check` leaves an identical `find -printf '%p\t%T@\t%i'` snapshot | Make the fixture use `stat`/`existsSync` and add an fs-snapshot assertion around `check` |
| C10 | MINOR | `packages/runtime/test/cache/subscriptions.test.ts:34-48`; `packages/runtime/test/cache/invalidation.test.ts:237` | The test named for the leak property asserts only `cache.subscriptions.size`, and `size` counts listeners on surviving entries, so the M-d leak mutant passes it; only the two adjacent tests catch the leak. Separately, `invalidation.test.ts:237` asserts `dirty === []` after a **no-op** write, so the mask guard it names is never exercised. | M-d (never delete the entry at refcount 0) killed by 2 of 96 tests; the "registry size is the refcount" test survived. M-a (masking disabled on record reads) was killed by **1 of 265** runtime tests, all of them `read-write.test.ts:61` | Assert on the registry's internal maps (or add a `keysForRecords` probe) in the leak test, and drive the mask guard with a changed invisible field |

No finding met the `[BLOCKER]` bar (no dependent slice or PoC flow is impossible); C1 and C4 are the highest-impact.

---

## 3. Mutation table (11 mutants, 1 survived)

Each mutant was introduced with an exact single-occurrence patch, the listed tests were run, then the file was reverted with
`git checkout -- <path>` and the tree re-verified clean.

| # | file:line | mutation | tests run | result | killed by |
|---|---|---|---|---|---|
| M-a | `runtime/src/cache/read.ts:105` | `if (state.mask && spec.visible !== true)` → `if (state.mask && false)` (masked read returns invisible fields) | full runtime suite | **KILLED** 1 failed / 264 passed | `read-write.test.ts:61` "returns the parent's own visible fields and nothing else" (the only killer) |
| M-b | `runtime/src/cache/subscriptions.ts:167` | dirty set from `#fieldSubs` → `#recordSubs` (no field granularity) | invalidation, subscriptions, read-write, edges | **KILLED** 3 failed | `invalidation.test.ts:57`, `:113`; `subscriptions.test.ts` "only sees the fields its selection resolved" |
| M-c | `runtime/src/cache/index.ts:184` | `clearLayer` always `resolve: true` (rollback resolves) | layers, edges, serialize | **KILLED** 8 failed | layers "byte-identical rollback", "LIFO", "stale after rollback", "overrides not a copy", "optimistic toggle rolls back" + 2 edges tests |
| M-d | `runtime/src/cache/subscriptions.ts:87` | refcount cleanup never runs (`size === 0` → `=== -1`) | subscriptions, invalidation, edges | **KILLED** 2 failed | "a write after every listener left reports no dirty keys"; "evicts the last-snapshot slot when the refcount reaches zero". The leak test that asserts `.size` alone **survived** |
| M-e | `runtime/src/cache/index.ts:425-426` | `#pageByVariables` ignores the cursor args (lookup by variable set) | pagination, edges, serialize | **KILLED** 4 failed | all four pagination "property 6" tests |
| M-f | `runtime/src/cache/keys.ts:146-151` | `keyFieldsForType` always returns `DEFAULT_KEY_FIELDS` (`computeID` prefers `id`) | keys, read-write, edges, serialize, pagination | **KILLED** 5 failed | keys ×4 ("config.keys → defaultKeys → [id]", "empty key set preserved", "joins values", "non-id keys") + read-write "keyed composite becomes a record" |
| M-g | `vite/src/rewrite.ts:278` | document range replaced by the local binding → dropped (import kept, template kept) | rewrite, e2e-build, plugin | **KILLED** 12 failed | 7 rewrite + 3 plugin + 2 e2e-build (real `vite build`) tests |
| M-h | `vite/src/actions.ts:645-649` | `assertBlocksServed(...)` call removed (HV2004 disabled) | vize, edges, e2e-build | **KILLED** 1 failed | `vize.test.ts` "fails the build when a `<gql>` file in the graph was never served" (the only killer) |
| M-i | `cli/src/commands/check.ts:24` | `generate(config, {check:true})` → `{check:false}` (**check writes files**) | whole CLI project | **SURVIVED** 11 files / 82 tests passed, exit 0 | — (finding C9) |
| M-j | `runtime/src/cache/write.ts:335-340` | `mark()` reports every written field, not only changed ones | invalidation, subscriptions, edges | **KILLED** 3 failed | §6.12 rule 1/2 tests |
| M-k | `runtime/src/cache/read.ts:138` | `return reuse(previous, out)` → `return out` (structural sharing disabled) | read-write, subscriptions, edges | **KILLED** 5 failed | read-write identity tests |

Survived mutants: **M-i** (reported as C9). The cache slice's kill rate on its required mutants is 8/8; the CLI's
"check writes nothing" contract is unenforced.

---

## 4. Cache correctness attack (`/tmp/hv-s25-attack/attack-cache.test.ts`, 17 probes, all passing)

| scenario | result |
|---|---|
| A1 write to an embedded type (`sprites.front`) | OK: no `SpeciesSprites` record, absent from `typeIndex`, inlined value updated, masked fragment read sees it, second read identity-stable |
| B1/B2 list op inside an optimistic layer, then rollback | OK: `insert`+`toggle` visible in the layer; rollback restores `['Species:1','Species:2']` and a byte-identical base snapshot; a resolved layer keeps the change |
| C1/C2/C3 two subscriptions on the same fragment at different parents | OK: a write to `Species:1.name` dirties only `Species:1::attack`; a *shared child record* (Species:1 nested in Species:2's `evolution_chain`) legitimately wakes both (field granularity follows the read graph); the same key twice is one entry with independent unsubscribe |
| D1 unsubscribe during notification | OK: the sibling unsubscribed mid-flush is not called; registry size returns to 1 |
| D2 throwing listener | **DEFECT C2**: remaining listeners are not called and the exception escapes `flush()` |
| E1/E1b pagination interleaved with `refresh` | OK, no defect: fetch page 1, fetch page 2, back to page 1 is a free cache hit (`fetches ['0','1']`, `endCursor '1'`, 3 known pages); inserting a `refresh(Species:1)` + `flush()` between the pages gives exactly the same result |
| E2/E3 dropped optimistic layer bookkeeping | **DEFECT C5**: `knownRecords()`/`gc.recordCount` keep dropped-layer records |
| F1 serialize with pages, lists, an open layer and a deleted id | records/links base-only, optimistic field absent from the payload, base-layer delete survives hydrate, page and list round-trip |
| F2/F3/S4 optimistic list insert / page leak into the payload | **DEFECT C1**: dangling ids after hydrate |
| G1 GC with a live subscription pinning a record | OK: `maxRecords 5`, subscribed `Species:1` survives, LRU evicts `Species:2`, survivors `['Species:1','Species:3','Species:4','Species:5','_ROOT_']` |
| H1/H2 cross-document masked read | OK: a fragment reads fields another document wrote when both selected them (partial `false`); a field written as invisible stays stored but out of the masked read |

## 5. Serialize/hydrate honesty (`attack-serialize.test.ts`, 6 probes, all passing)

* **JSON-safe**: `serialize()` → `JSON.parse(JSON.stringify(x))` deep-equals the payload, `structuredClone` too, and a
  recursive scan finds no `Map`/`Set`/`Date`/`undefined`/function/symbol/non-finite number (S1).
* **Foreign schema version rejected with a typed error**: `v: 2` → `SnapshotVersionMismatchError` `code HV4005`,
  `found 2`; `v: '1'` → HV4005 `found NaN`; `compiler '9.0.0'` → HV4005; `compiler '0.9.0'` (same major) accepted;
  missing `fetchedAt` and a malformed `records` table → HV4005. Every rejection leaves the cache byte-identical (S2).
  §6.10 rule 7's "ignored with a dev warning rather than throwing" wording conflicts (C7).
* **No optimistic resurrection for records/links**: with a layer open, the payload has no optimistic field and a fresh
  cache hydrates the base value (S3) — but **lists and pages do leak** (C1, S4).
* **Non-JSON values are not guarded**: `NaN` → `null` on the wire, `Map` → `{}` (C8, S5/S6).

## 6. Vite plugin reality (`/tmp/hv-s25-attack/app`, built plugin)

Fixture: `src/Info.gql`, a `graphql()` template in `src/App.vue` and `src/main.ts`, a `<gql>` block in `App.vue`.
Build A used `houdiniVue({ sfc: 'vize' })` (real `@vizejs/native` 0.419.0); Build B renamed the peer away and used
`sfc: 'auto'`; Build D used a plugin named `vize` with the peer absent.

| check | Build A (Vize) | Build B (fallback) |
|---|---|---|
| bundle contains the 4 artifact hashes | yes | yes |
| `graphql\`` tag compiled away | yes | yes |
| each document text appears exactly once (artifact `raw`) | yes (Inline/Other/Second = 1 each) | yes |
| `<gql>` block text absent from the bundle | yes | yes |
| exit code | 0 | 0 |
| sourcemap of a token after the document | **wrong in build**: line 8 → 10 (C3); dev server exact | same |

* `vite dev`: `transformRequest('/src/App.vue')` returns the rewritten module (`import Inline from "/.houdini-vue/artifacts/Inline.ts"`,
  `const inline = Inline;`), the HTTP fetch of `/src/App.vue` returns 200 `text/javascript` with no `graphql\`` and no `<gql>`.
* The `<gql>` block module `/src/App.vue?vue&type=gql&index=0&lang.gql` is served by the plugin: `export { default } from "/.houdini-vue/artifacts/Second.ts"`.
* **HV2004 fail-loudly**: the reachable loud failures are (a) `sfc: 'vize'` with the peer absent → exit 1,
  `VizeSeamError: @vizejs/native could not be loaded but sfc: 'vize' was requested.` `code: 'HV2004'`;
  (b) a `<gql>` block that cannot be named → exit 1 with `HV1011 ... a <gql> block must contain exactly one operation or fragment`.
  The `assertBlocksServed` seam guard itself could not be triggered from an app fixture (the codegen diagnostics fire first);
  it is pinned only by the unit test that M-h kills.

## 7. CLI contract (`/tmp/hv-s25-cli/project`, built `dist/bin.js`) — all 12 items PASS

`generate` 0; diagnostics 1 with `file:line:col  HVxxxx  message` (two spaces confirmed with `cat -A`, sorted);
missing config 2 (`houdini-vue: HV2004: …`, 0 stack frames); bad flag/command 2 + usage; schema failure 3
(`HV2002`, 0 frames); `check` 0/1 and **nothing written** (identical `find -printf '%p\t%T@\t%i'` snapshot, no
`.houdini-vue` created or touched, valid-but-stale doc not regenerated); `generate --force` rewrites every artifact
(0 shared inodes/mtimes across 13 paths) while plain `generate` is a no-op; `--update` does not exist (consistent with
§10.5); `--help`/`-h` 0; `--version`/`-v` `0.0.0`; internal error 4 with a stack (throwing plugin `config()` hook);
`init` 0, idempotent, `--dry-run` writes nothing. No stack trace leaked on any expected failure. Deviation: C6.

## 8. HMR (real dev server, `/tmp/hv-s25-attack/hmr-probe*.mjs`)

| edit | generated tree | served module | self-write loop |
|---|---|---|---|
| `<gql>` block only (`Second` → `SecondEdited`) | `Second.ts` removed, `SecondEdited.ts` written | block module re-served: `export { default } from "/.houdini-vue/artifacts/SecondEdited.ts"` (before: `Second.ts`) | none: artifact mtimes stable over 1.5 s |
| `graphql()` template (`Other` → `OtherEdited`) | `Other.ts` removed, `OtherEdited.ts` written | `/src/main.ts` 200, imports `OtherEdited`, no `Other.ts` | none |
| delete `src/Info.gql` | **artifact not removed** | `/src/main.ts` 200; codegen error `HV1017` escapes as 2 unhandled rejections; a later dev-server start throws at `configureServer` | none, but broken (C4) |

## 9. Vize claims

| claim | verdict | evidence |
|---|---|---|
| (a) primary path touches zero Vize internals | **CONFIRMED** | the primary path (`analyzer.ts:206-236`, `actions.ts:442-520`, `virtual.ts`) uses only the peer's public NAPI (`extractSfcCustomBlocks`, `parseSfc`) plus our own `resolveId`/`load`; no Vize module id, resolver or version is consulted. The one Vize-specific string (`.vue.ts?vue&vize`) is confined to the secondary path, feature-detected by suffix (`actions.ts:408-439`) |
| (b) fallback works when Vize is absent | **CONFIRMED** | Build D (`vize()`-named plugin, peer renamed away): `houdini-vue: SFC analyzer: vue-compiler-sfc (vize-load-failed)`, exit 0. Shipped suite with the peer renamed: `vize.test.ts` `17 passed | 1 skipped` (18), which also settles the slice5 report's previously unsupported "17 passed | 1 skipped" claim |
| (c) `sfc: 'vize'` fails loudly when Vize is missing | **CONFIRMED** | Build C: exit 1, `VizeSeamError: @vizejs/native could not be loaded but sfc: 'vize' was requested.` `code: 'HV2004'` (thrown from `selectAnalyzer`) |

---

## 10. Claims audit

### `research/slice2-report.md` — 35 CONFIRMED / 7 WRONG / 6 UNSUPPORTED (48 claims)

CONFIRMED (selection): module map (11 modules, all 12 §6 symbols implemented, `cache.ts` interfaces byte-equal to §6);
"265 tests, 15 files" (246 + 19 type tests); all ten per-file cache test counts (14/23/15/17/9/14/14/15/72/2);
the additive member inventory; all 24 named property-4…8 test names exist and assert what is claimed; `package.json`
has no `dependencies` block; the cache imports neither `vue` nor `@houdini-vue/core`.

| # | claim | verdict | evidence | command that settles it |
|---|---|---|---|---|
| 1 | RED→GREEN summaries `8 failed|6 passed (14) / 99 failed|93 passed (192)` and `7 failed|3 passed (10) / 48 failed|147 passed (195)` | **WRONG / unsupported** | `packages/runtime/test/__red-evidence.txt` contains **zero** cache test names; its only summary (line 947) is the typecheck run. Three of the eight cited line numbers are wrong (`read-write.test.ts:60`→61, `keys.test.ts:21`→22, `subscriptions.test.ts:40`→46) | the original stub-run logs (not in the tree) |
| 2 | §5 per-module table is "lines/branches" | **WRONG label** | the first column is Statements (keys 93.96 stmts vs 93.69 lines; index 92.45 vs 92.33; write 97.1 vs 97.03); all ten branch values match | `coverage/runtime/lcov-report/src/cache/*.html` |
| 3 | §5 "All files 95.65|87.1|99.31|95.58" | **WRONG by 0.01** | on disk 95.66 stmts / 87.1 br / 99.32 funcs / 95.58 lines | `moon run runtime:test --force` |
| 4 | uncovered lines are "defensive guards … + production MissingRecordError fallback" | **WRONG** | `index.ts` 635, 643, 682, 688, 710, 720, 730, 736, 744, 750 are `hydrate`-validator `fail()` branches for malformed payloads | `read packages/runtime/src/cache/index.ts:632-760` |
| 5 | "§6.12 rules 1–10 in `invalidation.test.ts`" | **WRONG** | only rules 3, 4, 5, 7, 8, 9, 10 are named there; 1, 2, 6 are pinned elsewhere or not at all | `grep -n 'rule ' packages/runtime/test/cache/invalidation.test.ts` |
| 6 | `InMemoryStorage` additive list | **INCOMPLETE** | `has()`, `links()`, `resolve()` are themselves additions (spec §6.1 has `resolveLayer`, not `resolve`) | `grep -n 'resolve' packages/runtime/src/cache/storage.ts` |
| 7 | `fetchedAt` "is the newest base-layer write time (or the hydrated time, or the clock)" | **WRONG precedence** | `stale.ts:174` returns `#snapshotTime ?? latest ?? clock`, so a post-hydration write never advances it | `read packages/runtime/src/cache/stale.ts:165-180` |
| 8 | lint "42 files, 229 rules"; "29 tasks completed"; typecheck/build exit codes; RED details | **UNSUPPORTED** | package now has more `.ts` files and the cited logs are absent | `moon run --force runtime:lint runtime:typecheck runtime:test runtime:build`; `moon run :lint :typecheck :test :build` |

Most misleading slice-2 claim: the RED→GREEN evidence section (load-bearing for REQ-1.3, no artifact, wrong line numbers).

### `research/slice5-report.md` — 42 claims audited; WRONG items listed

CONFIRMED (selection): 16 modules / 2566 lines in `packages/vite/src`; the two plugins and their names/order/hook list;
transform surfaces; block virtual ids and `load` bodies; manifest module; `hotUpdate` ownership/debounce/lock/self-write
guard/delete handling; `buildEnd` HV2004 naming files and version; `this.emitFile` never used; the Vize composition and
fallback; CLI command/flags/exit codes; diagnostics format and `check` writes nothing; test counts 131/82 and coverage
numbers; the final slice gate run; the repo-wide gate failures.

| # | claim | verdict | evidence | command that settles it |
|---|---|---|---|---|
| 1 | "`packages/cli/src`: 12 modules + 5 commands" | **WRONG** | 11 top-level modules + 5 commands; the report's own list enumerates 11 | `ls packages/cli/src/*.ts | wc -l` |
| 2 | CLI public API exports `resolveIo` | **WRONG** | `cli/src/index.ts` exports `type CliIo` only; `resolveIo` is internal (`io.ts:27`) | `grep -n resolveIo packages/cli/src/index.ts` |
| 3 | thresholds "with no exclusions" | **WRONG** | `vitest.config.ts:10` excludes `**/main.ts` | `sed -n '8,30p' vitest.config.ts` |
| 4 | "the mixed-block test is served through the Vize analyzer" | **WRONG** | `vize.test.ts:366-393` registers no `vize` plugin → `hasVizePlugin:false` → `@vue/compiler-sfc` | `vitest run --project vite -t 'plugin-vue global index'` |
| 5 | typecheck RED "14 errors (placeholder schemaPath, magic-string SourceMap, …)" | **WRONG** | the cited log has 5 tsc errors; only `schemaPath` matches | `moon run vite:typecheck --force` against the pre-fix tree |
| 6 | coverage RED "with 87.45 lines" | **WRONG** | the cited log says 93.54 lines; 87.45 comes from a different log | the cited log files |
| 7 | Finding 1: core's files-restricted `generate` "is destructive … deletes every artifact outside the batch" | **WRONG in this tree** | `core/src/generate.ts:54` declares `files` and never reads it; `:109-115` emits the whole tree; `core/dist/generate.js` matches. The `actions.ts:291-295` comment defending the unrestricted rerun is stale | node probe importing `/tmp/hv-review-s25/packages/core/dist/index.js` with `generate(config, {files: [...]})` |
| 8 | Ambiguity 10: "added nine `minimumReleaseAgeExclude` entries to `pnpm-workspace.yaml`" | **WRONG** | the file is 3 lines (`packages`, `packages/*`, `apps/*`); zero `minimumReleaseAge` hits repo-wide | `cat pnpm-workspace.yaml` |
| 9 | RED→GREEN items 2/3 (plugin/virtual/HMR RED details), item 5's `PARSE_ERROR` line, "17 passed | 1 skipped" Vize-absent run | **UNSUPPORTED at audit time** | the Vize-absent part is now **CONFIRMED** (this review: `17 passed | 1 skipped`, see §9) | re-run with the fixes reverted / `mv packages/vite/node_modules/@vizejs /tmp/vize-off && moon run vite:test` |

Most misleading slice-5 claim: the HMR blocker (finding 1) — the destructive `generate(config,{files})` no longer exists
at the reviewed commit, so the stated reason for the unrestricted regenerate is stale (the regenerate itself behaves as
described).

---

## 11. Verdicts

**Slice 2 — the normalized cache: ACCEPT WITH FIXES.**
Gates green (265 tests, 95.66/87.1/99.32/95.58), all 8 required cache mutants killed, and the adversarial pass confirms
the headline properties (masking, field-granular invalidation, structural sharing, layers/LIFO rollback, list
layer-scoping, page-cache hits, GC pins, hydrate atomicity). Four real defects: the serialize layer leak (C1), the
throwing-listener flush abort (C2), dropped-layer GC bookkeeping (C5), and the unguarded JSON boundary (C8).
**Single most important fix: make `Cache.serialize()` layer-pure for lists and pages** (`index.ts:222`, `:225-231`) —
an open optimistic layer currently produces a payload that resurrects phantom list entries and dangling page ids on
hydrate, directly contradicting §6.10 rule 6 and endangering the SSR slice that consumes it.

**Slice 5 — build integration: ACCEPT WITH FIXES.**
Both plugins build and rewrite reality (real `vite build` with and without Vize, real dev server, correct artifact
modules, loud failures, CLI contract verified end-to-end with no leaked stacks). Three defects: the build-mode
sourcemap drift (C3), the delete-HMR unhandled rejection plus stale artifact and non-starting dev server (C4), and the
unenforced `check`-writes-nothing test (C9, product correct). Slice5's own report has 8 wrong claims, mostly stale
probe evidence and two inventory/exclusion slips.
**Single most important fix: correct the `.vue` build sourcemap** (emit the artifact imports without adding lines before
mapped content) and pin it with a build-mode assertion — §10.2 and §13.1 both promise a corrected sourcemap, and today
debugging a `<script setup>` token after a document resolves to the wrong line in production bundles.

Artifacts: probes `/tmp/hv-s25-attack/attack-cache.test.ts`, `attack-serialize.test.ts`, `probe*.test.ts`,
`hmr-probe*.mjs`, `dev-probe.mjs`, `mapcheck.mjs`, `mut.sh`; app fixture `/tmp/hv-s25-attack/app`;
CLI evidence `/tmp/hv-s25-cli/`; gate logs `/tmp/hv-s25-gates.log`, `/tmp/hv-s25-gates2.log`.
