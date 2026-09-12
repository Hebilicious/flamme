# Blocker-fix report — recovery pass over slice 2 (cache) and slice 5 (build integration)

Recovery agent, branch `slice/contracts`, working tree at `HEAD c646ba0` plus the previous agent's
uncommitted work. Sources of truth: `research/review-slice25-adversarial.md` (7 BLOCKER · 10 MAJOR)
and `research/review-slice25-correctness.md` (4 MAJOR · 6 MINOR). Nothing was committed.

**Counts: 4 findings fixed in this session · 15 already fixed in the tree (re-verified) · 8 deferred.
Every BLOCKER from both files is fixed or already fixed.**

## 1. Findings

Statuses: **fixed** = I changed code in this session; **already-fixed** = the previous agent's work,
verified by reading the code and re-running the reproduction; **deferred** = not fixed, reason in §6.

| finding | source file | severity | status | fix | test that proves it |
|---|---|---|---|---|---|
| C1 subscription deafness | `runtime/src/cache/read.ts`, `subscriptions.ts` | BLOCKER | already-fixed | `readRecord` pushes the selection's refs before returning on a missing record; `flush` re-indexes from read ∪ walk | `runtime/test/cache/subscription-recovery.test.ts` (5) |
| C2 throwing listener aborts flush | `runtime/src/cache/subscriptions.ts` | BLOCKER | already-fixed | per-listener `try/catch`, failures collected and reported via `onListenerError` / one `console.error` after the flush | `runtime/test/cache/listener-isolation.test.ts` (4) |
| C3 aliased connection fields empty | `runtime/src/cache/pages.ts`, `write.ts`, `keys.ts` | BLOCKER | already-fixed | `responseKeyFor(selection, fieldName)` locates `edges`/`pageInfo`/`node`/`cursor` by field name and indexes by response key | `runtime/test/cache/aliased-connections.test.ts` (3) |
| C4 quadratic `serialize()` | `runtime/src/cache/storage.ts` | BLOCKER | already-fixed | `#flattenBoth(top)` flattens records+links once, then walks both | `runtime/test/cache/serialize-performance.test.ts` |
| K1/K1b/K1c/K1d fragment-marker drift | `runtime/src/cache/read.ts`, `core/src/emit.ts`, `core/src/ir.ts` | BLOCKER | already-fixed | no ` $fragments` on embedded objects; unmasked reads carry no marker; frames keep refs but only where addressable; `@loading(count:n)` elements typed as frames | `core/test/fragment-contract.test.ts` (7), `core/test/hardening.test.ts` A15 |
| F1 `<gql src>` unbuildable | `vite/src/virtual.ts`, `actions.ts`, `rewrite.ts` | BLOCKER | already-fixed | `srcBlockRequestId` + `serveSrcBlock` serve the src **target's** artifact, never SFC-parse the `.gql` | `vite/test/src-blocks.test.ts` (6) |
| A1 `--config` outside cwd | `cli/src/commands/project.ts` | BLOCKER | already-fixed | project dir derived from the config file's directory, not `io.cwd` | `cli/test/config-outside-cwd.test.ts` (2) |
| C5 pagination no-op on repeated/null cursor | `runtime/src/cache/index.ts` | MAJOR | **fixed** | `adoptPage` returns `false` when the resolved target is already the current page, so `loadNextPage` fetches instead of stalling | `runtime/test/cache/pagination.test.ts` (3 C5 tests) |
| C6 `reset()` with in-flight layer | `runtime/src/cache/storage.ts`, `index.ts` | MAJOR | already-fixed | `isDetached` guard; late writes land in the new base layer; rollback is a no-op | `runtime/test/cache/layers.test.ts` (C6 test added) |
| C7 response-key aliasing | `core/src/ir.ts` | MAJOR | already-fixed | `keyRaw` is the **field name** (`keyRawFor(node.name.value, …)`), never the response key | `core/test/hardening.test.ts` A15; `runtime/test/cache/aliased-fields.test.ts` (2, added) |
| C8 serialize edge values | `runtime/src/cache/write.ts`, `storage.ts` | MAJOR | **deferred** | needs a new diagnostic code; see §6 | — |
| C9 `__proto__` dropped | `runtime/src/cache/index.ts`, `storage.ts` | MINOR | unverified | — | — |
| F2 wrong document for block `index=1` | `vite/src/actions.ts`, `virtual.ts` | MAJOR | already-fixed | `&lang.` marker selects plugin-vue's global map; own rewrite uses the per-type map | `vite/test/vize.test.ts` "serves a gql block requested with plugin-vue global index" |
| F3 `skipCodegen` ships uncompiled `.vue` blocks | `vite/src/actions.ts` | MAJOR | **partially fixed** | named `<gql>` block with no artifact now throws `VizeSeamError` instead of serving `export default null`; the `graphql()`-tag half is deferred (§6) | `vite/test/edges.test.ts` "unnamed block … uncompiled one" |
| F4 `import …?v=1` ignored | `vite/src/actions.ts` | MINOR | unverified | — | — |
| F5 `collectGqlBlocks` clobber | `vite/src/codegen.ts` | MINOR | already-fixed | non-`gql` blocks filtered out of both maps | `vite/test/internals.test.ts` |
| F6 `<gql>` name used but unbound | `vite/src/rewrite.ts` | MINOR | unverified | — | — |
| A2 half-updated tree / false summary | `cli/src/commands/generate.ts`, `core/src/generate.ts` | MAJOR | already-fixed | rollback + honest summary | `cli/test/generate-write-failure.test.ts` (2) |
| A3 read-only dir exit 4 | `cli/src/commands/generate.ts` | MAJOR | already-fixed | `EmitError`/HV2003 diagnostic, exit 1, no stack | `cli/test/generate-write-failure.test.ts` |
| A4 partial `init` | `cli/src/commands/init.ts` | MAJOR | already-fixed | all-or-nothing: restores created/updated files | `cli/test/init-write-failure.test.ts` (2) |
| A5 EPIPE | `cli/src/pipe.ts`, `bin.ts` | MAJOR | already-fixed | `ignoreBrokenPipes`/`isBrokenPipe` swallow EPIPE only | `cli/test/pipe-errors.test.ts` (4) |
| A6–A12 CLI minors | `cli/src/**` | MINOR | unverified | — | — |
| correctness C1 serialize layer purity | `runtime/src/cache/index.ts` | MAJOR | already-fixed | lists resolve at the base layer; layer-only pages are left out; `onListenerError` forwarding | `runtime/test/cache/layers.test.ts` "layers are dropped at serialize time" |
| correctness C2 throwing listener | same as C2 above | MAJOR | already-fixed | — | same test |
| correctness C3 `.vue` build sourcemap drift | `vite/src/rewrite.ts` | MAJOR | already-fixed | all artifact imports emitted on **one line**, so no net-new line precedes mapped content | `vite/test/sourcemap.test.ts` (real `vite build` map assertion, added) |
| correctness C4 HMR-delete | `vite/src/actions.ts`, `hmr.ts` | MAJOR | **fixed** | `runConfigureServer` reports a `CompileError` through logger + `ws.send({type:'error'})` and still wires the runner; `regenerate` catches it and resolves; `onDelete` prunes the deleted document's artifact | `vite/test/hmr.test.ts` "reports a failing regeneration after a delete instead of rejecting"; `vite/test/edges.test.ts` "diagnoses … without killing the dev server" |
| correctness C5 dropped-layer GC records | `runtime/src/cache/storage.ts` | MINOR | already-fixed | `#prune` drops records no remaining layer holds | `runtime/test/cache/layers.test.ts` (C5 test added) |
| correctness C6 HV2004 vs HV2001 | `cli/src/commands/project.ts` | MINOR | already-fixed | config/usage failures report HV2001 | `cli/test/cli.test.ts` |
| correctness C7 spec rule 7 wording | `spec/spec.md` §6.10 | MINOR | **fixed** | rule 7 now says the mismatch is rejected with HV4005 and the cache is left untouched | `runtime/test/cache/serialize.test.ts` (hydrate rejection + byte-identical) |
| correctness C8 JSON boundary | same as C8 above | MINOR | **deferred** | see §6 | — |
| correctness C9 unfalsifiable `exists()` / M-i | `cli/test/fixture.ts`, `cli.test.ts` | MINOR | already-fixed | `exists()` uses `stat`; `snapshot()` added; a dirty-tree `check` test asserts the tree is byte-identical | `cli/test/cli.test.ts` "writes nothing on a dirty tree" |
| correctness C10 leak test / mask guard | `runtime/test/cache/subscriptions.test.ts`, `invalidation.test.ts` | MINOR | **fixed** | leak test asserts the reverse index and pins, not just `.size`; the mask test now changes an invisible field and flushes first | both tests, mutant-killed (see §5) |

## 2. `serialize()` performance (C4)

| records | before (review `P2`) | after |
|---|---|---|
| 5 000 | 21 139.1 ms | **38.6 ms** |

Ratio before ≈ 99.3 for a 10× record increase (quadratic); after the run is a single flatten plus two
linear walks. The assertion in `serialize-performance.test.ts` is a deliberately loose 500 ms bound, so
it fails on a return to the quadratic shape without being flaky.

## 3. Gate output

Required command (priority 1), `--force`, run after every fix:

```
moon run vite:lint vite:typecheck vite:test vite:build \
         cli:lint cli:typecheck cli:test cli:build \
         core:lint core:typecheck core:test core:build --force
→ GATE_EXIT=0 · Tasks: 13 completed
  vite:lint / cli:lint / core:lint | Found 0 warnings and 0 errors.
  vite:test | 13 files · 142 passed · Type Errors no errors | All files 96.09 | 88.71 | 95.83 | 96.3
  cli:test  | 15 files ·  93 passed · Type Errors no errors | All files 98.21 | 94.08 | 98.71 | 98.14
  core:test | 16 files · 175 passed · Type Errors no errors | All files 93.6  | 85.57 | 94.8  | 93.59
```

Runtime (in scope and touched), run directly because `moon run runtime:test` is separately broken (§6):

```
npx vitest run --project runtime --coverage --coverage.include='packages/runtime/src/**/*.ts' \
  --coverage.thresholds.{lines,functions}=90 --coverage.thresholds.branches=85 --coverage.thresholds.statements=90
→ EXIT=0 · 30 files · 383 passed · Type Errors no errors | All files 94.42 | 86.55 | 96.67 | 94.34
```

Every package is above 90/90/90/85.

## 4. Spec wording change (§6.10 rule 7)

Exactly one rule was edited; no other spec change was made.

Before:
> 7. A version mismatch (`snapshot.v !== 1`, or a `compiler` major change) is ignored with a dev warning
>    (`SnapshotVersionMismatchError`, HV4005) rather than throwing, and the cache starts empty.

After:
> 7. A version mismatch (`snapshot.v !== 1`, or a `compiler` major change) is **rejected with a typed
>    `SnapshotVersionMismatchError` (HV4005)**, and the cache is left untouched: nothing from the
>    snapshot is applied, rather than the mismatch being ignored with a warning.

The implementation throws and is atomic (rejection leaves `serialize()` byte-identical), pinned by
`runtime/test/cache/serialize.test.ts`.

## 5. RED → GREEN evidence for this session's fixes

**correctness C4 (HMR delete).** RED at session start, `vitest run --project vite`:
`2 failed | 140 passed` — `hotUpdate … reports a failing regeneration after a delete instead of
rejecting` (promise rejected with `CompileError HV1017`) and `… diagnoses the same failure from
configureServer without killing the dev server`. GREEN after the `actions.ts` change: `13 files ·
142 passed`.

**C5 (pagination).** RED before the guard: three `loadNextPage` calls against a server repeating its
`endCursor` produced `fetches = 1` (expected 3); `adoptPage(…, { after: null })` returned `true`
(expected `false`). GREEN after the guard: `pagination.test.ts` 17 tests pass.

**F3 (`<gql>` block without artifact).** RED (guard reverted): the test failed; GREEN:
`edges.test.ts` 23 pass. The test now asserts `runLoad` rejects with `/has no compiled artifact/`.

**C6 (reset with a layer in flight).** RED with `isDetached` forced to `false`: 1 failed (the late
write was lost and the rollback threw). GREEN: `layers.test.ts` 19 pass.

**correctness C5 (dropped-layer GC).** RED with `#prune` removed: 1 failed. GREEN: `layers.test.ts` 19 pass.

**C7 (compiler keyRaw).** RED with `keyRawFor(context.responseKey, …)` restored: `hardening.test.ts`
A15 failed. GREEN: A15 passes and `aliased-fields.test.ts` (2) passes.

**correctness C10 (leak test / mask guard).** Leak test now kills the M-d mutant directly (3 failures
with `listeners.size === -1`, including the leak test itself). The mask test kills the `#walk`
visibility guard when it is removed.

**Extra fixes needed to green the gates (not review findings):** `core:lint`/`core:typecheck` errors in
the previous agent's `core/test/fragment-contract.test.ts` (assertion outside a test block, unsafe
type assertion, unused import, two type errors); `vite:lint` (`await` in a loop, two unsafe test
assertions, one unnecessary template literal); and the cross-package DOM-type leak (below).

## 6. Not fixed, with reasons

1. **C8 (both files): non-JSON values at the serialize boundary.** `NaN`/`Infinity` become `null` on
   the wire, `undefined` is dropped, `BigInt`/cycles make `serialize()` throw a bare `TypeError`.
   Deferred: doing this honestly means a new diagnostic code (HV4009 `NonSerializableValueError`) and a
   new §12.1 table row, and the brief allows only the §6.10 rule 7 spec edit. Proposal: a
   dev-only walk in `Cache.write` that throws `NonSerializableValueError` on a non-JSON scalar
   (`bigint`, `symbol`, `function`, non-finite number, `Map`/`Set`/`Date`) and a cycle detector in
   `serialize()`; PIN it with the review's `attack-serialize.test.ts` S5/S6 probes.
2. **F3's second half: a renamed `graphql()` template left in the bundle under `skipCodegen`.** The
   `<gql>`-block hole is closed; the template hole needs `rewriteFile` to report document names it
   could not resolve against the manifest and `runBuildEnd` to fail on them. Proposed but not
   implemented: it changes the rewrite diagnostics contract for both the codegen and skip paths.
3. **`moon run runtime:test` exits before running: duplicated coverage flags.** The previous agent
   added the four `--coverage.thresholds.*` flags to `packages/runtime/moon.yml`, but moon *appends*
   project args to the inherited ones, so vitest receives
   `Expected a single value for option "--coverage.thresholds.lines <number>", received [90, 90]`.
   `packages/runtime/moon.yml` is outside my scope, so I did not edit it. Fix: add
   `options: { mergeArgs: 'replace' }` to that task (the mechanism `.moon/tasks/all.yml` documents), or
   drop the four repeated flags. The runtime suite itself is green (383 tests, coverage above gate).
4. **Not verified (deferred for time):** adversarial C9 (`__proto__` id/field dropped), F4 (`?v=1`),
   F6 (`<gql>` name used but unbound), CLI A6–A12. My brief listed them after the PoC-critical MAJORs;
   I ran out of budget before reproducing each. No claim is made either way.

## 7. Cross-package DOM-type leak (decision D12)

`packages/runtime/src/network/transport.ts` types its public transport seam against the web platform
(`RequestCredentials`, `RequestInit`, `Response`) and the barrel re-exports it. `core/src/contract.ts`
type-imports the runtime barrel, so `packages/core`, `packages/cli` and `packages/vite` typecheck that
source and failed with `TS2304: Cannot find name 'RequestCredentials'` on every gate. Per the
orchestrator's approval I widened `lib` (not the runtime source, not the barrel) with
`["ES2023", "DOM"]` in those three `tsconfig.json`s and commented why. I audited my own edits: no
`document`/`window`/`localStorage`/`navigator` use was introduced.

## 8. Report-claim corrections (in place, minimal)

* `research/slice2-report.md` §3 property 4 and §4 property-4 GREEN block — the byte-identical
  snapshot step is vacuous as layer-purity evidence (review R2).
* `research/slice2-report.md` §5 — "Per-module lines/branches" relabelled **statements**/branches
  (correctness §10 claim 2).
* `research/slice2-report.md` §6 bullet 2 — the user-selected `pageInfo` `visible:false` claim
  corrected: it is `visible: true`, the `visible:false` branch is dead code (review R1).
* `research/slice5-report.md` — CLI "12 modules" → **11** (claim 1); coverage "no exclusions" →
  `**/main.ts` is excluded (claim 3); the "repo-wide red" note marked stale, both areas green at
  `4a873c8` (review R3); the files-restricted `generate` "destructive" finding marked stale (claim 7).

## 9. Files changed in this session

* `runtime/src/cache/index.ts` (C5 guard), `runtime/src/cache/storage.ts` (already fixed; unchanged by me)
* `runtime/test/cache/pagination.test.ts`, `layers.test.ts`, `subscriptions.test.ts`,
  `invalidation.test.ts`, `aliased-fields.test.ts` (new), `aliased-connections.test.ts` (unchanged)
* `vite/src/actions.ts` (HMR-delete + F3), `vite/test/hmr.test.ts`, `vite/test/edges.test.ts`,
  `vite/test/sourcemap.test.ts`
* `core/test/fragment-contract.test.ts`, `core/test/hardening.test.ts` (unchanged by me)
* `packages/{core,cli,vite}/tsconfig.json` (DOM lib, decision D12)
* `spec/spec.md` §6.10 rule 7
* `research/slice2-report.md`, `research/slice5-report.md` (corrections)
