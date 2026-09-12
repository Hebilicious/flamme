# Adversarial review — slice 2 (normalized cache) and slice 5 (build integration)

Reviewed commit: `4a873c8` (`fix(core,runtime): hardening pass over the compiler and cache contracts`),
in the pristine worktree `/tmp/hv-review-s25`. Every finding was reproduced by running the code in that
worktree; all scratch suites were deleted and the worktree was left clean
(`git status --porcelain` is empty, `git diff --stat` is empty).

Scope: `packages/runtime/src/cache/**` + `serialize.ts` (slice 2) and `packages/vite/**` +
`packages/cli/**` (slice 5), plus the compiler↔cache contract (`@houdini-vue/core` artifacts consumed
by the cache).

**Counts: 7 BLOCKER · 10 MAJOR · 11 MINOR/NIT · 3 report claims falsified.** (BLOCKER = must fix
before the runtime client, the Vue layer or the Pokedex app are built on this.)

| Area | BLOCKER | MAJOR | MINOR/NIT |
|---|---|---|---|
| Cache (C) | C1 C2 C3 C4 | C5 C6 C7 C8 | C9 |
| Contract drift (K) | K1 (4 drifts) | | |
| Vite (F) | F1 | F2 F3 | F4 F5 F6 |
| CLI (A) | A1 | A2 A3 A4 A5 | A6 A7 A8 A9 A10 A11 A12 |

---

## 1. Findings

### 1.1 Cache — `packages/runtime/src/cache/**`

| # | Severity | Finding | Reproduction | Observed → expected |
|---|---|---|---|---|
| C1 | **BLOCKER** | A subscription goes **permanently deaf** once a record it reads is missing. `CacheSubscriptions.flush` re-indexes a key from the *last read*'s refs (`subscriptions.ts:127`), and `readRecord` returns before pushing any ref when the record is absent (`read.ts:96-99`). The key is removed from `#fieldSubs`/`#recordSubs` and nothing re-indexes it, so delete→re-add, GC eviction→refetch, or a momentarily missing nested record leaves the UI silently stale forever. | snippet §4.1 (probes `F1`, `F3`, `A5`); diagnostic `J1` printed `indexed before delete=["diag"] after delete+flush=[] write.dirty=[]` | `hits = ['null']` → `['null','{"name":"Revived"}']` |
| C2 | **BLOCKER** | One throwing listener aborts the whole flush. Later listeners (same key and later keys) are never called, and the dirty set was already cleared, so those updates are lost until an unrelated write re-dirties them. In production the flush runs in `queueMicrotask`, so the throw is an uncaught exception. | snippet §4.3 (probe `C2`: two keys on `Species:1.name`, listener `a` throws) | `calls: ['a']`, `thrown: 'Error: listener boom'` → `calls: ['a','b']`, `thrown: null` |
| C3 | **BLOCKER** | Aliased connection fields return **empty** edges and empty membership. The compiler emits `myEdges: edges` (`packages/core/test/hardening.test.ts:239`, corpus `F08`, no diagnostics), but the cache hardcodes the response key `'edges'`: `pages.ts:356`, `pages.ts:360`, `write.ts:206`, `write.ts:210`. | snippet §4.2 (probes `I1`/`I2`) | `connection.edges = []` with `complete: true` → `[{cursor:'0', id:'SpeciesMove:1'}]`; `cache.list('Moves').ids() = []` → `['SpeciesMove:1']` |
| C4 | **BLOCKER** | `serialize()` is **O(n²)**: `InMemoryStorage.serialize` calls `this.records(top)`/`this.links(top)` inside the per-record loop (`storage.ts:247-248`, `257-258`), rebuilding the entire flattened store once per record. `Client.serialize()` (`client.ts:120`) is the SSR surface, so a hydrated page of 5,000 records costs ~11–21 s per request. | snippet §4.3 (probe `P2`) | `P2 serialize 500=212.9ms 5000=21139.1ms ratio=99.3 (linear≈10)` |
| C5 | **MAJOR** | `adoptPage` returns `true` for a page that is **not** cached: `#pageByVariables` looks up the `''|''` signature and finds the page just registered as current. `cursorHandlers.loadNextPage` then performs no request while `hasNextPage` stays `true`, so pagination silently stalls (repeating server cursor, or `hasNextPage: true` with a null `endCursor`). The doc comment at `cache/index.ts:346-352` says "Returns `false` when nothing is cached there, so the caller fetches". | snippet §4.3 (probes `D1`: 3 × `loadNextPage` → 2 fetches, and `D2`) | `fetches: 2` → `3`; `adopted: true` → `false` |
| C6 | **MAJOR** | `reset()`/`dispose()` with an in-flight optimistic layer: a write into the now-detached layer is **silently lost** (the layer is no longer in the stack), and the rollback the caller then performs throws a raw `Error` instead of being a no-op. This is exactly the `MutationOptions.optimistic` flow (`client.ts:150-152`: layer before the request, rolled back on error). | snippet §4.3 (probe `B2`) | read back `null` (lost write) → `{name:'Late'}`; rollback → `Error: Cannot roll back layer 1: optimistic layers are resolved in LIFO order…` |
| C7 | **MAJOR** | Fields are keyed by *response key* only (`ir.ts:1100`). (a) A write through a document that aliases `name` to `title` neither updates nor notifies a reader of `name`. (b) Two documents that alias **different schema fields** to the same response key share one slot, so the second write silently serves the wrong field's value. | snippet §4.3 (probes `A3` with the compiler's actual keyRaw `title`, and `F2`) | A3: `hits: 0`, value stays `'Bulbasaur'` → `hits: 1`, `'Aliased'`. F2: doc A (alias of `name`) reads `thing: 1` (written by a doc aliasing `id`) |
| C8 | **MAJOR** | The wire form silently loses non-JSON values, and a cyclic or `BigInt` value makes `serialize()` throw a bare `TypeError` (the value is accepted by `write` first, so the cache holds data it can never ship). | snippet §4.3 (probes `E4`, `E6`) | `NaN → null`, `Infinity → null`, `undefined → field dropped`; `BigInt → TypeError: Do not know how to serialize a BigInt`; cyclic → `TypeError: Converting circular structure to JSON` |
| C9 | MINOR | `__proto__` as a record id or field name is silently dropped: `validateRecords`/`validateLists` assign into `{}` (`out[id] = …`, `index.ts:672/722`) and `storage.serialize` does `sorted[field] = …` (`storage.ts:251`), so the `__proto__` setter runs instead of creating an own property. No *global* pollution is possible (checked). | snippet §4.3 (probes `E1`, `E2` fail; `E3` passes) | hydrate of a `__proto__` record → `hasData: false`; `serialize` drops the `__proto__` field |

### 1.2 Contract drift — generated `$result`/`$key` types vs the cache's runtime value

The probe generated real artifacts with `@houdini-vue/core` for a document that spreads fragments, has an
embedded composite, an embedded field on a keyed record, and a `@loading(count: 2)` list, then wrote a
real response through `Cache` and compared every promised property (TypeScript compiler API walk over
the emitted `$result`/`$unmasked` + runtime value). **13 runtime tests: 8 failed / 5 passed; 6/6
type-level pins green; exit 1.** The machine check was clean on every *other* promised property, so the
drift is confined to the four classes below.

| # | Severity | Drift | Promised | Observed |
|---|---|---|---|---|
| K1 | **BLOCKER** | Fragment reference on an **embedded** composite (`MoveDisplay` on the `Move` inside an embedded edge) | `readonly move: { readonly " $fragments": { MoveDisplay: FragmentRef } }` | `"move": {" $fragments":{}}` with `partial: false` → the promised key is `undefined` |
| K1b | **BLOCKER** | The same gap on an embedded field of a keyed record (`StatsInfo` on `stats`) | `stats[" $fragments"].StatsInfo: FragmentRef` | `{"hp":45," $fragments":{}}` |
| K1c | **BLOCKER** | The frame branch promises `LoadingType` for that marker but the cache returns a `FragmentRef` pointing at a record that holds none of the fragment's fields | `MoveDisplay: LoadingType` (`Pending`) | `FragmentRef {parent,variables}`; a child read at it gives `data: null, partial: true` |
| K1d | **BLOCKER** | An **unmasked** read returns ` $fragments` markers `$unmasked` never declares; `@loading(count: 2)` list elements **are** runtime frames while the generated element type carries no `' $loadingFrame': true` (typed as loaded) | `$unmasked` declares no marker; element typed as loaded | markers on `species`, `move`, `stats`; `isLoaded(edges[0]) === false` |

Root cause (reader): `readInlineObject` calls `buildMarker(selection, null, …)` (`read.ts:319`) and
`buildMarker` skips every ref when `recordId === null` (`read.ts:378-383`), while the emitter's
`collectRefs` (`emit.ts:857-880`) has no notion of embedded-ness and still promises one entry per spread.
This is the gap `slice2-report.md` §6.5 flagged for the client/Vue slices; the probe shows it is a real
type-level violation, not merely a missing feature — the Vue layer's `useFragment` reads exactly
`reference[' $fragments'][Name]`.

Reproduce. The probe's fixture was removed with the scratch worktree; rebuild it from these four
documents (schema: `Species{id,name,favorite,stats:Stats!,sprites:SpeciesSprites!,moves(...):SpeciesMoveConnection!}`,
`Stats{hp,attack}`, `Move{name,power}`, a `SpeciesMoveEdge`/`Connection` pair, `SpeciesSprites{front,back}`)
plus a `houdini-vue.config.ts`, run `generate`, then:

```graphql
# src/Info.gql
query Info($id: Int! = 1) @loading {
	species(id: $id) {
		id name favorite
		stats { hp ...StatsInfo }
		sprites { front }
		moves(first: 3) @paginate(mode: SinglePage) {
			edges @loading(count: 2) { node { learned_at move { ...MoveDisplay } } }
			pageInfo { hasNextPage hasPreviousPage }
		}
		...SpeciesInfo
	}
}
# src/MoveDisplay.gql  fragment MoveDisplay on Move { name power }
# src/SpeciesInfo.gql  fragment SpeciesInfo on Species { name pokedexNumber sprites { back } }
# src/StatsInfo.gql    fragment StatsInfo on Stats { attack }
```

```bash
pnpm vitest run --project runtime packages/runtime/test/zz-contract/
pnpm vitest run --project runtime --typecheck packages/runtime/test/zz-contract/zz-contract.test-d.ts
# observed: 13 tests, 8 failed | 5 passed; 6/6 type-level pins pass
```

Not covered by this probe (marked unverified): `@houdini-vue/vue` `useFragment`/`useQuery` (the probe
drove `Cache.read`/`write` directly), `@mask_disable`, `@list`, abstract types, Infinite pagination,
subscriptions, serialize/hydrate, and payloads missing key fields. What did match: the keyed
`species[" $fragments"]` marker (`{SpeciesInfo:{parent:'Species:1',variables:{}}}`) with a working
fragment read and **no** `registerFragment` call, `visible:false` masking, `__typename` visibility, and
the count-2 placeholder leaves.

### 1.3 Vite — `packages/vite/**`

Note: the scratch attack suites and raw logs were deleted when the worktree was left clean; each
"Probe" cell names the probe that produced the row, and every probe builds a real fixture project
(`mkdtemp` + `vite.build()` with `plugins: [houdiniVue({ config }), vue()]`, schema/config from
`packages/vite/test/helpers/fixtures.ts`) and asserts on the emitted bundle.

| # | Severity | Finding | Probe | Observed → expected |
|---|---|---|---|---|
| F1 | **BLOCKER** | `<gql src="…">` can never build. plugin-vue emits `import block0 from "<src-target>?vue&type=gql&index=0&src=true&lang.gql"`; `parseBlockRequest` claims it and `serveBlock` tries to SFC-parse the `.gql` text → `SfcParseError` → `VizeSeamError` ("cannot be served: the SFC could not be analyzed"), blaming a valid `.gql` file. Codegen already emitted the artifact. | `<gql src="./Second.gql" />` in a `.vue`, build (target inside `include`, and excluded) | build fails → the block is served from the target's artifact (spec §4.3) |
| F2 | **MAJOR** | `serveBlock` conflates plugin-vue's **global** custom-block index with the rewrite's **per-type** index (`byType.get(index) ?? byGlobal.get(index)`), so a request can be served the **wrong document**: with `<i18n>`, `<gql>Second</gql>`, `<route>`, `<gql>Third</gql>`, `?type=gql&index=1` (Second) resolves to `artifacts/Third`. | `<i18n>`, `<gql>Second</gql>`, `<route>`, `<gql>Third</gql>` in one `.vue`, build | `index=1` → `artifacts/Third` → `Second` |
| F3 | **MAJOR** | `skipCodegen: true` against a stale manifest silently ships uncompiled documents: a renamed query leaves ``graphql`…` `` in the bundle plus the runtime guard, no artifact, **no diagnostic**, green build; a `<gql>` block absent from the manifest is served `export default null`. `assertBlocksServed` never runs under `skipCodegen`. | build once, rename the query, rebuild with `skipCodegen: true` | build green with an uncompiled document → fail loudly (spec §10.4) |
| F4 | MINOR | `import Info from './Info.gql?v=1'` is silently ignored and left to the bundler, which parses GraphQL as JS (`[PARSE_ERROR] … src/Info.gql?v=1:1:6`). | `import Info from './Info.gql?v=1'`, build | misleading bundler error → rewrite or an HV diagnostic (`?raw` is correctly passed through) |
| F5 | MINOR | `collectGqlBlocks` (the `buildStart` seed) registers **every** custom block in the gql index maps, so a non-`gql` block following a `<gql>` block overwrites `byType.get(perTypeIndex)` with `undefined`; the on-demand `registerBlocks` path filters correctly, so the two paths disagree. Enabling mechanism for F2. | `collectGqlBlocks` dump for `[{route,0},{gql,0,name:'Second'},{i18n,0}]` | `10 → undefined` while `byGlobal: 1 → "Second"` |
| F6 | MINOR | A `<gql>` name that is only *used* (not imported from `$houdini-vue`) gets an aliased, unused `import Second$artifact …` while the use site stays an unbound global; build green, only an HV1018 warning. | a `<gql>` name used but not imported from `$houdini-vue` | `ReferenceError` in the browser → a compile-time error |

### 1.4 CLI — `packages/cli/**`

Note: the scratch attack suites and raw logs were deleted when the worktree was left clean; `repro.sh`
below is a description of the probe, not a surviving path. Every CLI probe was either an in-process
`run(argv, io, { signal })` with a captured io or a real `node packages/cli/dist/bin.js` process.

| # | Severity | Finding | Repro | Observed → expected |
|---|---|---|---|---|
| A1 | **BLOCKER** | `--config <path outside the cwd>` silently generates the **cwd project** and never opens the named one, exit 0. `commands/project.ts` calls `loadConfig(io.cwd, …)` with an absolute cwd, so core's "defaults to the config file's directory" fallback is unreachable and every relative `schemaPath`/`include`/`runtimeDir` resolves against the process cwd. | `generate --config <abs path to project A>` run from project B | exit 0, `.houdini-vue/artifacts/FromB.ts` written into project **B**; project A untouched → A generated, B untouched |
| A2 | **MAJOR** | A write failure mid-emit leaves a **half-updated tree** while printing `nothing was written`; the rollback list in `emitProject` is always empty. | block one artifact target (a directory named `Beta.ts`), change all sources, `generate --force` | exit 1 + "nothing was written", yet `Alpha.ts` (and `schema.graphql`, `manifest.json`) were rewritten while the failing file stayed stale |
| A3 | **MAJOR** | `generate --force` on a read-only generated dir exits **4 (internal error) with a stack** (`EACCES` from `rm`). | `chmod 0555 .houdini-vue` then `generate --force` | `internal error: EACCES: … unlink '.houdini-vue/ambient.d.ts'` + stack → an FS diagnostic (HV2003) and exit 1 |
| A4 | **MAJOR** | `init` writes some of its three files and then exits **4 with a stack** when one target is unwritable. | `init` with `tsconfig.json` at mode 0444 | exit 4 + stack; `houdini-vue.config.ts` and `.gitignore` created → all-or-nothing |
| A5 | **MAJOR** | Piping stdout to a consumer that exits early crashes with an **unhandled EPIPE** and exit 1 on a successful generation. | `generate \| head -1` on a 300-document project | `pipeline exit=1` + `Unhandled 'error' event … write EPIPE` → exit 0, no stack |
| A6 | MINOR | A diagnostic without a location renders `undefined:undefined:undefined`, and a plugin diagnostic missing `file` crashes rendering (`TypeError: Cannot destructure property 'file'`) → exit 4 + stack. | `formatCliDiagnostic({code,severity,message})` with no location; a plugin diagnostic missing `file` | a `file:0:0`-style fallback, never a throw |
| A7 | MINOR | `--watch` ignores SIGINT (shell status 130); `RunOptions.signal` is never wired by `bin.ts` (in-process `run(…, {signal})` + abort does return 0). | spawn `generate --watch`, then send SIGINT | `exit=130` → clean exit 0 |
| A8 | MINOR | Diagnostic lines repeat the location: `file:line:col  HV1011  file:line:col message` (7 templates in `core/extract.ts` embed the coordinates, the CLI prepends them again). | `generate` on a `src/Bad.gql` that cannot parse | duplicated coordinates |
| A9 | MINOR | A whitespace-only `.gql` matched by `include` is silently skipped: exit 0, no diagnostic, no artifact (a comment-only file *is* an error). | an `include`-matched `.gql` containing only whitespace | exit 0, no artifact → HV1011 or a warning |
| A10 | NIT | `--config <directory>` reports a Node module-resolution error naming the CLI's own dist path instead of "that path is a directory". | `generate --config <directory>` | misleading `HV2004` message |
| A11 | NIT | `--config` swallows the next token: `--config --watch` → `config file not found: --watch`. | `node dist/bin.js generate --config --watch` | usage error expected |
| A12 | NIT | Watcher installed only after the initial build, so a change in that window is never rebuilt (observed once: a deleted document's artifact survived 20 s). | spawn `--watch`, delete the only document as soon as the first artifact appears | install the watcher before (or re-scan after) the first build |

### 1.5 Report claims falsified

| # | Claim | Command | Result |
|---|---|---|---|
| R1 | `slice2-report.md` §7: "§3.3's `Info` marks the user-selected `pageInfo` field `visible: false` (a masked read then drops `hasNextPage`/`hasPreviousPage`, so `extractPageInfo(data, path)` cannot see them)". | `pnpm vitest run --project core packages/core/test/fragment-inlining.test.ts -t pageInfo` | `1 passed | 9 skipped`: at `4a873c8` a user-selected `pageInfo` is `visible: true`; only the injected one is `false`. The `visible:false` branch at `ir.ts:766-770` is dead code, overridden by the later `visible: true` (`ir.ts:779`). |
| R2 | `slice2-report.md` §3 property 4: "rolling a layer back leaves the cache byte-identical to before (assert on a snapshot)". | probe `B3` (passes; snippet shape in §4.3) | The evidence cannot fail for the claimed reason: `serialize()` reads only the base layer (`storage.serialize(this.storage.baseLayer())`), so with `'Optimistic'` written in an open layer the snapshot still yields `'Bulbasaur'`. A snapshot assertion cannot observe an optimistic layer at all. |
| R3 | `slice5-report.md` "Repo-wide gates": `runtime:test` 6 failures (`edges.test.ts`, `read-write.test.ts`) and `core:test` 1 failure at this commit. | `pnpm vitest run --project runtime --exclude '**/zz-*'`; `--project core`; `--project vite --project cli` | 15 files / 265 tests ✓; 15 files / 168 tests ✓; 22 files / 213 tests ✓. Both red areas named in that section are green at `4a873c8`. |

---

## 2. Attacks that failed (the code survived these)

All executed against `4a873c8`; each item was a passing probe in the (now deleted) scratch suite. Probe
IDs are kept so the table can be read against §4.

| Attack | Evidence |
|---|---|
| Over-invalidation: 50 independent subscriptions, one write to an unrelated record | `A1` passes: the fired list stays `[]` |
| Two fragments on one record, only one field changed | `A2` passes: `{nameHits: 0, dexHits: 1}` |
| A nested list element mutated in place notifies the parent document | `A4` passes (notified once) |
| Connection page appended (`@paginate(mode: Infinite)` + `applyUpdates:['append']`) | `G1` passes (one notification) |
| Record deleted then re-added (the part that works: the delete itself dirties) | `A5` first half: `hits = 1` after `delete` + flush |
| LIFO layers: roll back the inner layer, resolve the outer | `B1` passes: `{favorite:true}` / `{favorite:true,name:'Outer'}` |
| `serialize()` with an open optimistic layer, then hydrate elsewhere | `B3` passes: base-only, and `JSON.parse(JSON.stringify(snapshot))` deep-equals the snapshot |
| Hydrate twice into one cache | `E5` passes: membership `['Species:1','Species:2']`, not duplicated |
| Hostile `__proto__` payload | `E3` passes: `({}).polluted === undefined` (no global pollution) |
| 10,000 subscribe/unsubscribe cycles | `C2` probe passes: registry size 0, pins 0, no dirty keys, heap growth < 10 MB |
| Unsubscribe + resubscribe **inside** a notification | `C3` probe passes: `['old:First','new:Second']` |
| Microtask coalescing (listener sees the final state) | `H1` passes: three writes → one message, `{name:'c'}` |
| Structural sharing of an untouched subtree across a write | `H2` passes: `after.evolution_chain === before.evolution_chain` |
| Empty page | `D3` passes: one fetch, cursor becomes `null` |
| 5,000-record write / 100-element masked read (write path is linear) | `P1`: `write5000=366.4ms write500=26.0ms read100=4.7ms elements=100` |
| 200,000-record hydrate | `E7` passes in 1.4–2.3 s |
| Two `@paginate` fields in one document | rejected at compile time (`validate.ts:600`, "only one paginated field per document is supported") |
| Vite: two `<gql>` blocks + a `graphql()` tag in one `.vue`; documents in comments/strings; duplicate names; deleted artifact (regenerated; loud under `skipCodegen`); two `houdiniVue()` instances; `skipCodegen` with no tree; mid-build `.gql` mutation (stale but consistent); CRLF; fragment-only docs; `.gql` re-export/dynamic import; plain `<script>`; local-name collision; reserved-word name; `src` outside the project; `?raw` | the surviving Vite probes listed in §2 of the attack run (all builds asserted on the emitted bundle) |
| CLI: two/three concurrent real `generate` runs (byte-identical trees, no `.tmp` litter); throwing config → exit 2, no stack; `check` on a dirty tree writes nothing (hash-identical); `init --dry-run` writes nothing; exit codes 0/2/3/1/2 for empty project / no schema source / missing schema / unparsable doc / missing config; non-TTY output clean, no ANSI; watch delete+recreate recovers; `-h`/`-v`/unknown flag/`--silent` | the surviving CLI probes listed in the attack run |

---

## 3. Verdict

**The remaining slices are not safe to build on these two yet.** Three of the four cache blockers sit
exactly on the contracts the runtime client, the Vue layer and the Pokedex app consume:

1. **Reactivity (Vue layer).** `cache.subscribe` is the only update channel for components. C1 means a
   component whose record is momentarily absent (deleted, evicted, or a missing nested node) stops
   updating **forever, silently**; C2 means one component's exception during a flush silently starves
   every other component in that flush (and becomes an uncaught microtask error). Both are
   correctness bugs with no workaround above the cache.
2. **The `useFragment` contract.** K1 means the generated `$key`/`$result` types promise a
   `FragmentRef` for a spread on an **embedded** composite while the masked read returns
   `{" $fragments":{}}` and the promised key is `undefined`. The Vue layer's child-component path is
   exactly `reference[' $fragments'][Name]`, so every fragment spread on an embedded type would be
   `undefined` at runtime while type-checking green. K1c/K1d add a wrong-typed frame branch and
   frames that the generated element type cannot discriminate.
3. **Pagination and lists.** `ConnectionSnapshot.edges[].id` and `ListHandle.ids()` are `[]` for an
   aliased connection field (C3) that the compiler accepts and emits (`F08`), and `loadNextPage`
   silently no-ops on a repeating or null cursor (C5). The Vue layer's pager and `@list` rendering
   would ship empty/duplicated content.
4. **SSR.** `client.serialize()` is O(n²) (C4): ~11–21 s for 5,000 records, measured. Any SSR page
   (Pokedex, app-shell) with a non-trivial cache is unusable until `storage.serialize` hoists the
   flattened views out of the loop.
5. **Mutations.** The client's documented optimistic flow (layer → request → rollback,
   `client.ts:150-152`) loses the write and then throws a raw `Error` if the cache is reset/disposed
   mid-flight (C6) — the exact SSR/abort teardown path.

**Must fix before dependents (BLOCKER):** C1, C2, C3, C4, K1/K1b/K1c/K1d (the embedded-fragment
contract the Vue layer consumes); Vite F1 (`<gql src>` cannot build at all); CLI A1 (`--config`
generates the wrong project silently). **Strongly recommended (MAJOR):** C5–C8, Vite F2/F3, CLI A2–A5
— F3 and C8 in particular turn "wrong in production" into "green build".

The build-integration work is otherwise in good shape: the extraction/rewrite, HMR ownership, virtual
block modules, duplicate-name diagnostics, concurrency and the exit-code table all survived direct
attack, and the authored gates are green (runtime 265 ✓, core 168 ✓, vite+cli 213 ✓). The two slices
are not "broken" in the sense of being non-functional; they are broken in the ways that are hardest to
notice — silent staleness, silent empty lists, and a quadratic SSR path — which is why the dependents
should wait for C1–C4 to be fixed rather than route around them.

---

## 4. Reproduction harness

The review's scratch suites were deleted when the worktree was left clean. Each snippet below is
self-contained: paste it into `packages/runtime/test/cache/repro.test.ts` (importing the shared
fixtures from `./fixture.js`, which is the repo's own `Info` fixture) and run

```bash
cd /tmp/hv-review-s25
pnpm vitest run --project runtime packages/runtime/test/cache/repro.test.ts
# R1 (report falsification)
pnpm vitest run --project core packages/core/test/fragment-inlining.test.ts -t pageInfo
# K1 (rebuild the fixture from §1.2 first)
pnpm vitest run --project runtime packages/runtime/test/zz-contract/
```

The Vite and CLI rows in §1.3/§1.4 are recipes over a real fixture project
(`mkdtemp` + `vite.build()` with `plugins: [houdiniVue({ config }), vue()]`, or a real
`node packages/cli/dist/bin.js` process); no scratch file needs to exist to re-run them.

### 4.1 C1 — the subscription never recovers (`nameOnly = { fields: { name: { type:'String', modifiers:'String!', keyRaw:'name', visible:true } } }`)

```ts
const cache = new Cache({ keys: { Species: ['id'] }, defaultKeys: ['id'] });
cache.write({ selection: infoSelection, data: infoPayload(), variables: { id: 1 } });
const hits: unknown[] = [];
cache.subscribe({ key: 'k', rootType: 'Species', selection: nameOnly, parentID: 'Species:1',
  variables: () => ({ id: 1 }), onMessage: (m) => hits.push((m as { data: unknown }).data) });
cache.flush();
cache.delete('Species:1');
cache.flush();                       // hits = [null]
cache.write({ selection: speciesSelection, parent: 'Species:1',
  data: { species: speciesPayload({ name: 'Revived' }) }, variables: { id: 1 } });
cache.flush();                       // observed hits = [null]; expected [null, {name:'Revived'}]
// and the index is gone: cache.write(...).dirty === []
```

### 4.2 C3 — aliased connection field (compiler corpus `F08` shape)

```ts
// selection: moves(first: 1) @paginate { myEdges: edges { node { learned_at } } pageInfo { hasNextPage } }
cache.write({ selection: { fields: { species: speciesWithAliasedEdges } }, variables: { id: 1 },
  data: { species: speciesPayload({ moves: { __typename: 'SpeciesMoveConnection',
    myEdges: [{ __typename: 'SpeciesMoveEdge', cursor: '0',
      node: { __typename: 'SpeciesMove', learned_at: 1 } }],
    pageInfo: { __typename: 'PageInfo', startCursor: '0', endCursor: '0',
      hasNextPage: true, hasPreviousPage: false } } }) } });
cache.connection(artifact, { id: 1 })?.edges;   // observed [] with complete: true; expected [{cursor:'0', id:'SpeciesMove:1'}]
```

### 4.3 The remaining cache findings, as one-liners

```ts
// C2: a throwing listener starves every later listener
subscribe(cache, 'a', () => { calls.push('a'); throw new Error('listener boom'); });
subscribe(cache, 'b', () => calls.push('b'));            // never called after a's throw
// C4 (perf): write N records, then time cache.serialize() at N=500 vs N=5000
//   observed 213 ms vs 21,139 ms  (ratio 99.3; linear would be ~10)
// C5: three loadNextPage calls with a server that repeats its endCursor → 2 fetches, third is a silent no-op;
//     cache.adoptPage(artifact, vars, { direction:'forward', pageVariables:{ after:null } }) → true with 0 fetches
// C6: const layer = cache.createLayer(true); cache.write({...layer}); cache.reset();
//     cache.write({...layer});                 // silently lost: read back null
//     cache.clearLayer(layer, { resolve:false }) // throws Error: Cannot roll back layer 1: ... LIFO ...
// C7: write { species: { id:1, title: 'Aliased' } } with keyRaw 'title' → a subscriber on 'name' gets 0 notifications
//     and the value stays 'Bulbasaur'; two docs aliasing different fields to one response key share the slot
// C8: write NaN/Infinity/undefined → JSON round-trip gives null/null/dropped; BigInt → TypeError;
//     a cyclic object is accepted by write and makes JSON.stringify(cache.serialize()) throw
// C9: hydrate a payload whose records table has a "__proto__" key → the record is dropped, hasData:false
```
