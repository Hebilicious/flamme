# Independent correctness review — slice 0 (runtime contracts) and slice 1 (core compiler)

Reviewed commit `f0400dc` in the pristine worktree `/tmp/hv-review-s01` (sibling worktree
`/tmp/hv-verify-s01` exists; `/home/heb/GitHub/houdini-vue` was not touched except this report).
Reference: `spec/spec.md` §2, §3, §4, §7, §9, §10.1–§10.2, §13, `spec/decisions.md` D1–D5/D11,
`spec/requirements.md`, and the three slice reports (treated as claims to verify).

Gate command (all eight tasks, forced): `moon run core:lint core:typecheck core:test core:build
runtime:lint runtime:typecheck runtime:test runtime:build --force` → **exit 1**; `runtime:lint` is red.
Per-task: `core:lint` 0/0, `core:typecheck` exit 0, `core:test` **120 passed (120), Type Errors no
errors, coverage 93.14 / 85.7 / 94.4 / 93.08**, `core:build` exit 0, `runtime:lint` **Found 0 warnings
and 1 error**, `runtime:typecheck` exit 0, `runtime:test` **265 passed (265)** / 15 files, coverage
95.65 / 87.1 / 99.31 / 95.58, `runtime:build` exit 0.

## 1. Findings

| id | severity | file:line | finding | evidence | required fix |
|---|---|---|---|---|---|
| B1 | BLOCKER | `packages/core/test/golden/tree/artifacts/Info.ts.golden:492,499,505,510,514` vs `spec/spec.md:4134,4144` | `<Name>$unmasked` violates §9.2 twice: `__typename` is `string`, not the literal `"Species"` §9.2 requires for a known concrete type, and transitive spreads are not inlined (`$unmasked.species.evolution_chain[]` has `id/name/pokedexNumber` but no `sprites`, although `SpeciesPreview` spreads `SpriteInfo`). The spec's own §3.3 example has both (`spec/spec.md:1152` `readonly __typename: "SpeciesSprites";`, `:1155` closes with `} | null;`). | `diff <(sed -n '618,1160p' spec/spec.md) packages/core/test/golden/tree/artifacts/Info.ts.golden` shows exactly these hunks; `$unmasked` at `Info.ts.golden:490-535`. No test asserts a literal `__typename` (`grep -rn '__typename: "' packages/core/test` → empty), so the golden silently enshrines the deviation and passes. | Emit literal `__typename` when the concrete type is known and inline the full transitive spread closure in the unmasked flatten; regenerate `test/golden/tree` and re-diff against §3.3/§3.4. |
| B2 | BLOCKER | `packages/core/test/golden/tree/artifacts/Info.ts.golden:491,493,506,508,512,522` vs `spec/spec.md:4150` | Nullable composite selections are emitted non-null. §9.2: "a field whose schema type is nullable is `| null`". `species(id: $id): Species` is nullable in the schema, yet `$unmasked.species`, `evolution_chain`, `moves`, `node` and `sprites` have no `| null` (while nullable *scalars* like `cursor`, `endCursor`, `accuracy` correctly do). The same hunk drops `| null` from the `$data` loading branch (`spec/spec.md:1155` `} | null;`). Generated types are unsound: `data.species.id` typechecks but throws at runtime on a null species. | The diff in B1; plus `grep -n 'species' Info.ts.golden` showing `readonly species: {` with no union branch at both `$result` and `$unmasked`. | Carry the schema nullability into every selection-derived property (composite as well as scalar) for `$data`/`$result`/`$unmasked`; add a golden case with a null parent. |
| B3 | BLOCKER | `packages/core/test/golden.test.ts:165-180`, `packages/core/tsconfig.build.json:12` (`"paths": {}`), `vitest.config.ts:73-74` | The primary test/build gates are not hermetic. `core:build` and the golden `tsc` test both require `packages/runtime/dist` (gitignored `dist/`), resolved through `packages/core/node_modules/@houdini-vue/runtime`; moon declares no `deps` between `core:*` and `runtime:build`. On a clean checkout (no `dist/`) `moon run core:test --force` fails: `Test Files 1 failed | 12 passed (13)`, `Tests 1 failed | 119 passed (120)`, 9× `error TS2307: Cannot find module '@houdini-vue/runtime'`; `core:build` fails with the same TS2307 plus 24 cascading `TS7006/TS18046` errors. After `moon run runtime:build` both are green. `vitest.config.ts:73-74` documents the opposite invariant ("no build is required before `moon run :test`"). | Reproduced twice (moved `packages/runtime/dist` away, `core:test` exit 1; restored with `runtime:build`, `core:test` exit 0). Three runs of `moon run core:build core:test runtime:build --force` after deleting `dist` passed only because `runtime:build` won the race, so the combined invocation is timing-dependent, not ordered. | Declare the dependency (`build` on `@houdini-vue/runtime` for `core:build`/`core:test`, or a moon dependency/`deps` entry), or make the golden check resolve the runtime *sources* as `tsconfig.base.json` already does. |
| M1 | MAJOR | `packages/runtime/test/cache/edges.test.ts:56` (shadowing declaration at `:67`) | The reviewed commit's `runtime:lint` is red: `eslint(no-shadow): 'field' is already declared in the upper scope` → `Found 0 warnings and 1 error` (42 files, 227 rules). Both slice reports claim green runtime lint (`slice0-report.md` §3 "0 warnings and 0 errors"; `slice1-repair-report.md` §7 "every other package's lint is 0/0"). | `moon run runtime:lint --force` → exit 1 with that error; the error is in a tracked file at `f0400dc`, not in a concurrent edit. | Rename the inner `const field` (or the helper) in `edges.test.ts`; re-run `runtime:lint`. |
| M2 | MAJOR | `packages/core/src/sfc.ts:152` (and `:169` for `<gql>`) | **Survived mutant**: replacing `offset: block.loc.start.offset` with `offset: 0` for the script blocks passes the entire 120-test core suite (13 files) and the four extraction test files, yet it is semantically wrong: for a `.vue` with `<script>` before `<script setup>` the correct diagnostics are `Two.vue:4:52` and `Two.vue:9:47` with document offsets `[110, 240]`; the mutant reports both at `Two.vue:4:6` / `4:34`, offsets `[63, 92]`, and even flips the document ordering. No test asserts a diagnostic location inside a `.vue` at all. | `node_modules/.bin/vitest run --project core` under the mutant: `Test Files 13 passed (13) Tests 120 passed (120)`; probe under the mutant: lines `[4,4]` vs `[4,9]`. | Add an extraction test that puts a `graphql()` document after a preceding `<script>` block (or any content) in a `.vue` and asserts the *absolute* line/column of a diagnostic plus the document offsets; assert `<gql>` block offsets the same way. |
| M3 | MAJOR | `research/slice1-report.md:118-120` vs `packages/core/test/golden/tree/artifacts/SpriteInfo.ts.golden:1-6,96-103` | The claim "`SpriteInfo.ts.golden` is byte-identical to spec §3.4" is false. The diff has three hunks: the sanctioned `FragmentRef` runtime-type import, the sanctioned removal of `$key`'s frame discriminant, and an **undocumented** extra blank line plus removal of the `/** Frame discriminant … */` comment before `export type SpriteInfo$data`. | `diff -u <(sed -n '1186,1303p' spec/spec.md) packages/core/test/golden/tree/artifacts/SpriteInfo.ts.golden` → 3 hunks (shown in §3 below). | Fix the claim or add the third difference to the sanctioned-deviation list in the report/spec. |
| M4 | MAJOR | `packages/core/test/golden.test.ts:126-135,156,228-234`; `packages/core/test/generate.test.ts:174-182`; `packages/core/test/branches.test.ts:291`; `packages/core/test/public-api.test.ts:194`; `packages/runtime/test/errors.test.ts:91-94,108-115`; `packages/runtime/test/cache/edges.test.ts:1024`; `packages/runtime/test/cache/subscriptions.test.ts:190-192` | Test theater (full list in §4). The most consequential: the golden byte-compare is the only byte-level spec check and it accepts B1/B2; `golden.test.ts:156` compares `hashDocument(info)` with `hashDocument(info.trimEnd() + '\n')` where `info` already ends in exactly one `\n` (a tautology); `golden.test.ts:228-234` converts a `tsc` launch failure (ENOENT/crash with no output) into `expect('').toBe('')`; `errors.test.ts:91-94` and `:108-115` both **passed in the RED run** against placeholder implementations (`test/__red-evidence.txt:38-39`); `edges.test.ts:1024` asserts `expect(calls).toBeGreaterThanOrEqual(0)` as the only check of a notification; `subscriptions.test.ts:190-192` asserts a `refetch` message that can never be delivered (`expect(seen).toEqual([])`). | Mutating `core:build`/`dist` away (B3) shows the tsc gate can pass with no compiler output; `__red-evidence.txt` lines 38-39 (`✓ uses each code exactly once`, `✓ is catchable by class`) sit among 12 `×` code/name failures. | Strengthen the golden test (assert the §9.2 rules explicitly, e.g. literal `__typename`, `| null`, spread closure), compare `hashDocument(info)` against a literal, fail on a tsc spawn error, restore a real failure setup in `generate.test.ts`, and replace/repair the tautological assertions above. |
| M5 | MAJOR | `research/slice0-report.md:79-87` vs the reviewed commit | Slice 0's gate table ("`runtime:lint` 0 warnings 0 errors (18 files, 229 rules); `runtime:test` 5 passed files / **70 tests** / 100 % coverage") does not describe `f0400dc`: runtime:lint is red (M1) and the runtime project is 15 files / **265 tests** with coverage 95.65 / 87.1 / 99.31 / 95.58. The 70 figure is only the five slice-0 files (17+27+5+2+19 = 70) and remains correct for them. | `moon run runtime:test --force` output above; per-file counts in the same run. | Restate the numbers as slice-0-file-scoped, and record the lint failure. |
| M6 | MINOR | `packages/core/src/validate.ts` (fragment-set assembly) | A legitimate fragment cycle produces three correct diagnostics plus **bogus** ones: with `Circular.gql → A.gql → B.gql → A.gql`, validation reports `HV1006 Fragment cycle detected: A → B → A.` **and** `src/A.gql:1:10 There can be only one fragment named "A".` / `src/B.gql:1:10 …"B"` / `Cannot spread fragment "A" within itself via "B"` at `A.gql:1:26`. The duplicates come from validating a document that contains its own definition twice (itself + as a transitive dependency). | Edge-case probe output (below). | De-duplicate the validated definition set so a cycle yields exactly one HV1006 (plus, at most, the graphql-js cycle error), not "only one fragment named" noise. |
| N1 | NIT | `packages/runtime/src/cache/index.ts:125` | `// oxlint-disable-next-line typescript/no-unsafe-type-assertion` is the one rule suppression in the reviewed packages (core has none), used at the cache read boundary. The repair report's "no rule was disabled" holds for `packages/core` only. | `grep -rn "oxlint-disable" packages/core packages/runtime` → that single line. | Either justify the assertion with a checked narrow (as `src/schema.ts` does) or scope the claim. |
| N2 | NIT | `packages/core/src/extract.ts:875-905` | The unbound-`graphql`-tag case reuses **HV1011 with `severity: 'warning'`**, but §4.5's table defines HV1011 as an error code and does not document a warning variant (only HV1018 is marked "(warning, not an error)"). Observed: `HV1011:warning src/Local.ts: a graphql\`…\` tag is not bound to an import from '$houdini-vue' and was ignored.` | Edge-case probe output. | Document the warning variant in §4.5 or give it its own code. |
| N3 | NIT | `packages/core/test/extract-branches.test.ts:122-136` | "reports an unreadable included file" writes an **empty regular file**, so the `read`-error branch (`extract.ts:574-580`, HV1011 "cannot read the file") is never reached and no diagnostic is asserted; the test passes if unreadable-file handling is deleted. | Test writes `writeFile(join(fixture.root, 'src/Empty.gql'), '', 'utf8')` and asserts only `documents == ['Gone']`. | Use a directory (or chmod 000) as the include target and assert the HV1011 diagnostic. |

## 2. Mutation spot-check (implementation mutated in the worktree, then reverted)

| # | mutant | test command | verdict | killed by |
|---|---|---|---|---|
| a | `hash.ts`: `Buffer.from(raw.trim(), 'utf8')` | `vitest --project core test/golden.test.ts` | **KILLED** (2 failed) | `matches the frozen golden tree byte for byte`; `prints raw byte for byte as the spec golden and hashes it untrimmed` |
| b | `ir.ts:277`: `return [...found];` (definitions unsorted) | same | **KILLED** (2 failed) | same two tests |
| c | `ir.ts`: `__typename` not injected | same | **KILLED** (1 failed) | `matches the frozen golden tree byte for byte` |
| d | `ir.ts`: `injectKeys` keys `= []` | same | **KILLED** (1 failed) | `matches the frozen golden tree byte for byte` |
| e | `validate.ts:421`: anonymous-op condition never true | `vitest --project core test/validate.test.ts` | **KILLED** (1 failed) | `HV1003: an operation without a name` |
| f | `validate.ts`: every `RESERVED_DIRECTIVES.includes(…)` → `false && …` | same | **KILLED** (1 failed) | `HV1008: a reserved directive on a field, a spread, an operation and @key in a document` |
| g | `emit.ts:405-410`: `$key` emits `readonly " $loadingFrame"?: undefined` | `vitest --project core test/golden.test.ts -t "compiles the generated tree"` | **KILLED** (1 failed) | `compiles the generated tree with tsc, no emit` — the F4 assignability pin (`okFrame: SpriteInfo$key = frame`) fails to compile |
| h | `sfc.ts:152`: script-block `offset: 0` | full `--project core` (13 files) + 4 extraction files | **SURVIVED** (120/120, 35/35) | none → finding M2 |
| i | `loading.ts`: frame branch returns `false` from `containsPending` | `vitest --project runtime test/loading.test.ts` | **KILLED** (6 failed) | `finds a placeholder inside a loading frame at any depth` (+5) |
| j | `loading.ts`: `isLoaded(): boolean` (no predicate) | `vitest --project runtime test/types.test-d.ts` | **KILLED** (1 failed) | `isLoaded narrows a result or a field union to its loaded branch` |

Note on (b): the first variant tried, `[...found].reverse()`, **survived** but was an *equivalent*
mutant, not a test gap: the DFS insertion order for the PoC documents is already the reverse of the
sorted order, so the emitted bytes were identical. The table records the non-equivalent variant.
Every mutant was reverted with `git checkout -- <path>`; `git status --short` in the worktree is clean
apart from the pre-existing `pnpm-lock.yaml` modification.

## 3. Spec conformance by diff (§3.3/§3.4 vs goldens)

`diff -u <(sed -n '618,1160p' spec/spec.md) packages/core/test/golden/tree/artifacts/Info.ts.golden`
(543 vs 540 lines) yields exactly four groups of differences:

1. `import type { Artifact, LoadingType }` → `{ Artifact, FragmentRef, LoadingType }` and an added
   `import type { Type$options } from '../graphql/enums'`. Justified: §9.1 mandates the enum import
   (`spec.md:4112`), and the runtime-type-import deviation is sanctioned by the orchestrator.
2. `@loadingFrame`-discriminant removal is in `SpriteInfo` only (see below), not in `Info`.
3. `$data` loading branch: spec `} | null;` → golden `};` → **unjustified (B2)**.
4. `$unmasked`: `__typename: "…"` → `string` throughout, `| null` dropped on composites, and
   `evolution_chain[]` loses `sprites` → **unjustified (B1, B2)**.

`diff -u <(sed -n '1186,1303p' spec/spec.md) …/SpriteInfo.ts.golden` (118 vs 117 lines): the
`FragmentRef` import (sanctioned), the removed `$key` frame discriminant (sanctioned, F4), and one
**unjustified** extra blank line / removed comment before `SpriteInfo$data` (M3).

Everything else in the two spec examples (literal `name`/`hash`, `raw` bytes, selection tree,
`stripVariables`, `$input`, ordering) matches byte for byte, and the two spec `raw` hash literals
(`f2e3a6dc…`, `24dc3491…`) reproduce.

## 4. Test-theater entries (read-only audits of all 28 test files)

Core (`packages/core/test/**`): `golden.test.ts:126-135` (golden generated by the code under test, now
demonstrably encoding B1/B2), `:116-125` (`UPDATE_GOLDENS` writes and returns before asserting),
`:228-234` (swallowed tsc failure), `:156` (self-comparison), `generate.test.ts:174-182` (removes its
own failure setup, asserts the happy path), `extract-branches.test.ts:122-136` (unreachable read-error
branch), `branches.test.ts:291` (impossible `not.toContain` pattern), `:302` (`HV1006` count
`toBeLessThanOrEqual(2)` passes with zero), `:102-112` (`GraphQL<…>` path never positively asserted),
`public-api.test.ts:194` (`version === COMPILER_VERSION`, one binding), `:96-99` (namespace presence
presented as API coverage; 17 exported names never called, vs §13.7 "every public export has at least
one test that calls it"), `:221-222` (only the fixed header asserted), `validate.test.ts:177-178`
(duplicated `toHaveLength(4)`), `branch-gaps.test.ts:107-114,214,262-265` (name promises unverified
paths; `"pageSize":10` pins an implementation constant no spec section fixes), `config.test.ts:44-46`
(expected defaults re-derived from the implementation constant).
Runtime slice-0 files: `errors.test.ts:91-94` and `:108-115` passed in the RED run (`__red-evidence.txt:38-39`)
and are unfalsifiable; `types.test-d.ts:442,473,475` (`T extends T`) and `:117-122,404-406,643-648`
(assertions over locally declared aliases) cannot fail; `mask.test.ts:31-35` pins `fragmentKey` five
ways where four follow from the first. By contrast `loading.test.ts` (17 tests), `types.test-d.ts:169-197`
narrowing pins, and `exports.test.ts` are load-bearing — mutants (i) and (j) kill through them.
Cache tests (tracked at `f0400dc`, outside the two slices' listed scope): `cache/edges.test.ts:1024`
(`toBeGreaterThanOrEqual(0)`), `:1105-1108` (no-op `dropLayer` observable), `:1133`
(`fnv1a32(x) === fnv1a32(x)`), `:1320` (expected id re-derived from the SUT), `cache/serialize.test.ts:96-101`
(JSON round-trip passes for `{}`), `cache/subscriptions.test.ts:190-192` (asserts nothing is delivered),
`cache/invalidation.test.ts:93-101,229-237,292-305,308-322` (property never exercised / weaker than
the title), `cache/storage.test.ts:199-205` (default budget unpinned).
No `.skip`, `.only`, `.todo` or `xit` exists anywhere in the reviewed packages.

## 5. Edge cases (temporary probe project, all run against the unmutated commit)

Correct behaviour, no crash and no wrong offset: `.vue` with `<script>` before `<script setup>`
(diagnostics `4:52`/`9:47`, correct); a document in each of `<script>` and `<script setup>`;
two definitions in one `.gql` (HV1011 error, surfaced by `generate`); `graphql(…)` inside a string
literal not extracted; a locally declared `graphql` helper not extracted (HV1011 warning, N2);
CRLF document (diagnostic line 3); `#` comment before the operation (line 3); emoji earlier on the
line and on a preceding line (line/column exact, UTF-16 offsets consistent); a fragment spread twice;
circular fragments (HV1006 fires, plus M6 noise); `@key(fields: "slug")` whose field is not selected
(`slug` injected `visible: true` into both the operation selection and the fragment `$data`, no
HV1005); introspection-JSON schema through the documented `schema:` option (loads, 4 enums).
`generate` twice produced identical bytes, `generate(root, {check:true})` wrote nothing, a stale
`artifacts/Stale.ts` and a stale `.tmp` file were deleted, and `tsc --noEmit -p .houdini-vue/tsconfig.json`
with `node_modules/@houdini-vue/runtime` linked to `packages/runtime` exited 0 with empty output (10
files generated, matching §4.7). Mutating a golden made the golden test fail; `UPDATE_GOLDENS=1`
rewrote it byte-identically to the committed content, proving goldens cannot drift without the flag.

## 6. Claim-by-claim audit

| claim | source | verdict |
|---|---|---|
| `moon run --force runtime:lint runtime:typecheck runtime:test runtime:build` exit 0; lint 0 warnings 0 errors (18 files, 229 rules) | `slice0-report.md:4,79-87` | **WRONG** — runtime:lint exit 1, 42 files, 227 rules, 1 error (M1) |
| runtime:test 5 files / 70 tests / 100 % coverage | `slice0-report.md:79-87` | **PARTLY CONFIRMED** — the five slice-0 files are still 70 tests (17+27+5+2+19); the project is 15 files / 265 tests, coverage 95.65/87.1/99.31/95.58 (M5) |
| `index.ts` re-exports the world; types verified in `dist/index.d.ts` | `slice0-report.md:28-33` | **CONFIRMED** — `runtime:types`-style tests pass, `runtime:build` exit 0, `exports.test.ts` green |
| TDD RED→GREEN evidence (REQ-1.3) | `slice0-report.md` §2, `slice1-report.md` §RED→GREEN, `test/__red-evidence.txt` | **CONFIRMED** (artefact) — the transcript is committed and shows real failures; note it also proves two error tests were green in RED (M4) |
| module map / public API lists | `slice1-report.md` §Module map, §Public API | **CONFIRMED** — every listed name is exported (public-api test) and core:typecheck/build pass |
| diagnostic table HV1001–HV1018 as implemented | `slice1-report.md` §Diagnostic table | **CONFIRMED** — all 18 codes exist in `packages/core/src`, each has a test title in `validate.test.ts`, HV1018 is `severity: 'warning'`; message templates match §4.5 for the cases fired independently (HV1001, HV1002, HV1003, HV1006, HV1007, HV1008, HV1011, HV1018) |
| `info.raw.txt`/`spriteinfo.raw.txt` verbatim from §3.3/§3.4, both hashes match | `slice1-report.md` §Golden fixtures | **CONFIRMED** — `hashDocument` returns the two spec literals; `golden.test.ts:147-162` passes |
| 15-file golden tree; `SpriteInfo.ts.golden` **byte-identical** to §3.4 | `slice1-report.md` §Golden fixtures | **WRONG** — 15 files ✓, but 3 diff hunks, one unjustified (M3) |
| `Info.ts.golden` conformance to §3.3 | implied by §Golden fixtures + `golden.test.ts:126-135` | **WRONG** — B1/B2 |
| regenerate only explicitly: `UPDATE_GOLDENS=1` | `slice1-report.md` §Golden fixtures | **CONFIRMED** — mutated golden fails without the flag, is rewritten with it |
| determinism: `check` writes nothing, second `generate` writes `[]`, disk equals emitted bytes | `slice1-report.md` §Golden fixtures | **CONFIRMED** (independently reproduced, §5) |
| `moon run core:lint core:typecheck core:test core:build --force` exit 0; 120 tests; coverage 93.14/85.7/94.4/93.08; 0 warnings 0 errors | `slice1-repair-report.md` §7 | **CONDITIONALLY CONFIRMED** — all numbers reproduce *when `packages/runtime/dist` exists*; the command fails on a clean checkout (B3, 119/120) |
| "no rule disabled, no file-level ignore, no `@ts-ignore`" | `slice1-repair-report.md` §5 | **CONFIRMED for `packages/core`**, WRONG repo-wide (N1) |
| "no test weakened"; 109 call sites restored; no test deleted | `slice1-repair-report.md` §4, §116-117 | **UNSUPPORTED** — the byte-exact damage/replay proof is not reproducible here; no skips/only/todo exist and the mutation kills show real assertions, but 25 weak assertions remain (§4) |
| thresholds not lowered, no file excluded from coverage | `slice1-repair-report.md` §6 | **CONFIRMED** — thresholds 90/90/85/90 unchanged in `.moon/tasks/all.yml` and `vitest.config.ts`; the only coverage exclusion is `**/main.ts`, which no reviewed file matches |
| `core:test` 47/47 with coverage gate failing (79.53/81.41/79.49/69.06); `core:lint` 87 errors | `slice1-report.md` §Gate results | **SUPERSEDED/CONFIRMED** — matches the report's own pre-repair state; final state is 120 tests / 93.14/85.7/94.4/93.08 / 0 errors |
| repo-wide gate fails only at `runtime:lint` because of concurrent out-of-scope work | `slice1-repair-report.md` §7, §8 | **WRONG** — it fails (1 error) in a file tracked at `f0400dc`; the "76 errors in concurrent work" figure no longer describes the commit |

## 7. Verdicts

**Slice 0 — ACCEPT WITH FIXES.** The contract module matches §3.2/§8.7 (types, `Pending` sentinel,
frame marker, `isPending`/`isLoaded` predicates, error taxonomy); mutants (i) and (j) are killed,
`loading.test.ts` is a real suite, and the `70`-test/100 %-coverage slice-0 figures are accurate for
its five files. The single most important thing to fix: `runtime:lint` is red in the committed
`packages/runtime/test/cache/edges.test.ts:56` (`no-shadow`), so the claimed green runtime gate does
not exist at `f0400dc`; the claimed test/coverage totals also need re-scoping to the slice-0 files.

**Slice 1 — ACCEPT WITH FIXES.** The compiler is substantially real: byte-exact `raw`/hash handling,
injections, validation table, diagnostics, atomic generation, determinism and the generated-tree
typecheck all reproduce independently, and 8 of 10 mutants die. The single most important thing to
fix: the emitted `$unmasked` type violates §9.2 (B1) and nullable composites lose `| null` (B2), and
because the goldens were frozen from the emitter, the only byte-level spec check now certifies those
violations as correct. Fix the emitter, add explicit §9.2 assertions, then regenerate the goldens.
Second priority: make the test gate hermetic (B3) and cover `.vue` offset arithmetic (M2), the one
behaviour a plausible mutant walks straight through.
