# Spec revision report — `spec/spec.md` against `research/spec-review-findings.md`

Revision: every `[BLOCKER]`, every `[MAJOR]`, and every `[MINOR]`/`[NIT]` whose fix was local and
unambiguous. Findings F1–F40: **40/40 resolved**, none deferred.

Toolchain used for every check below: the repo's own `typescript@5.9.3` and `vue-tsc@3.3.11`
(`node_modules/.bin`), compiled at `--strict --exactOptionalPropertyTypes --noUncheckedIndexedAccess`
(the generated `.houdini-vue/tsconfig.json` settings, §2.4).

## 1. Findings

| finding | severity | resolution | section(s) changed | evidence |
|---|---|---|---|---|
| F1 | [BLOCKER] | Adopted Houdini's `isEmbedded()` semantics as a static, compile-time rule: a composite with no key field available (no `id`, no `config.types[T].keys`, no `@key`) is **embedded**, stored inline in its parent record, never given a record key, and exempt from HV1005. HV1005 now fires only when a type declares/is configured with keys the selection cannot provide. Stated when an embedded object still needs list/pagination storage (the connection gets a record; its edges/pageInfo/elements stay inline). §6.10's payload rewritten so every keyless type (`SpeciesSprites`, `SpeciesMove`, `SpeciesMoveEdge`, `SpeciesMoveConnection`, `PageInfo`, `SpeciesConnection`, `ToggleFavoriteOutput`, `SpeciesFavoriteToggledOutput`) is inline and no id is invented. | §4.5 (new **§4.5.1**), §4.5 HV1005 row, §3.5 injection table, §6.1, §6.3, §6.4, §6.10, §14.2 rows 35–37, glossary | §4.5.1 table + §6.10 payload; `grep -n 'SpeciesSprites:1\|SpeciesMoveEdge:1\|PageInfo:SpeciesMoveConnection\|"SpeciesMove:tackle"' spec/spec.md` → **no matches** |
| F2 | [BLOCKER] | §3.3 replaced with the React-final document from `pokedex-example-spec.md` C.1 (`species(id: $id, delay: 500)`, `evolution_chain { id ...SpeciesPreview }`, `moves(first: 1) @paginate(mode: SinglePage) { edges @loading(count: 1) { node { ...MoveDisplay } } pageInfo }`), with the React/Svelte `@loading(count:)` placement difference noted in one line. Artifact example, all three fragment artifacts' types, `selection`, `input`, `refetch` and the hash regenerated. §8.7's snippet now uses a field that exists (the evolution chain's element type). §14.1 row 9 is consistent again (`delay` **is** used by `Info`). | §3.3 (whole), §8.7, §14.1 row 9, §15.2 rows 1/3/4/6 and the fragment-structure row | §3.3 source document and artifact; §15.2 rows cite the real selections; `grep -n 'evolution_chain' spec/spec.md` now hits §3.3 (lines 572–1114) and the sections that derive from it; before the revision it occurred only in §6.10 and §8.7 |
| F3 | [BLOCKER] | One rule everywhere: `hash = sha256(raw)` over the **exact** string stored in the artifact, trailing newline included, no `trim()`, no normalization (emitter, CLI, Vite plugin and tests hash identical bytes). Both example hashes and every `manifest.json` truncation recomputed and reprinted. | §3.2 `Artifact.hash` doc, §3.3, §3.4, §4.4(a), §4.6 hash row, §4.7 `manifest.json` | §4 below (commands + output) |
| F4 | [BLOCKER] | Adopted as specified: `$key` is a plain object shape `{ readonly ' $fragments': { readonly [FragmentName]: FragmentRef } }` (plus `' $loadingFrame'?: undefined`); the loading frame for a field carries the **same** ` $fragments` refs, so both branches are assignable to the child prop while a raw unmasked object is still rejected (it has no ` $fragments`); `isPending` stays a real predicate and a new exported `isLoaded<T>(value: T): value is LoadedBranchOf<T>` narrows the frame away, with `LoadedBranchOf<T> = Exclude<T, { readonly ' $loadingFrame': true }>`. §8.3/§8.4/§8.7 use it with no `as` and no non-null `!`. | §3.2 (`FragmentRef`, `FrameKey`), §3.3, §3.4, §8.3, §8.4, §8.7, §8.9, §14.2 row 37, glossary | §3 below (vue-tsc NEW exit=0 / OLD TS2322) |
| F5 | [BLOCKER] | `"bin": { "houdini-vue": "./dist/bin.js" }` with source at `packages/cli/src/bin.ts`, compiled by the package build; the hand-written `.js` entry is gone. | §2.1 (cli row), §2.3 (cli delta) | §2.1/§2.3 text; REQ-1.2 row unchanged and now honest |
| F6 | [BLOCKER] | D8's **Musea pattern** is primary (§10.3 step 2: our plugin owns the block end to end, serves `?vue&type=gql&index=n` from its own `load`, zero Vize internals); the `.vue.ts?vue&vize` append is demoted to the secondary path. `SfcCustomBlock` gained real `name` (derived by parsing the block content: `attrs.name` wins, else the single definition's name, else HV1011) and `index`; the code iterates **all** `<gql>` blocks via `analyze(source, filename)` with both arguments. The document-name rule (zero/multiple definitions) is stated. | §4.3 analyzer contract, §4.3 step 5, §9.3, §10.1 `resolveId`/`load` row, §10.3 (rewritten), §10.4 table, glossary (`Musea pattern`) | §10.3 steps 1–8, both code blocks; `analyze(source, filename)` appears in §4.3 and both §10.3 blocks; `grep -n 'find((b) => b.type' spec/spec.md` → no matches |
| F7 | [BLOCKER] | `createQueryLifecycle<TData>(options: QueryLifecycleOptions<TData>): QueryLifecycle<TData>` declared, `ClientConfig.lifecycle?` added (§5.1 and §5.8), `DocumentStoreOptions.lifecycle?` added (§5.3), and §5.8 now states that `DocumentStore` **wraps** a lifecycle rather than implementing it. | §2.1 exports, §5.1, §5.3, §5.8, §15.1 REQ-2.9 row | §5.8 factory + both injection points; negative control `DocumentStore implements DefaultQueryLifecycle` → **TS2420** (the shape the review rejected) |
| F8 | [MAJOR] | One precedence, stated once and reused: `send({ policy })` > `artifact.policy` (compiler-baked `@cache` **or** `defaultCachePolicy`) > `config.cachePolicy`. §5.5's contradictory "`config.cachePolicy` above the baked default" sentence and §7.8's "reads `artifact.policy` as the default" paragraph now point at the same order. | §5.5, §7.8 | §5.5 precedence block; §7.8 runtime row cites §5.5 |
| F9 | [MAJOR] | Each of `CachePolicy`, `RecordId`, `FragmentKey`, `Variables` is declared **once**, in §3.2; §5.1/§5.5/§6.1 reference them instead of re-declaring. | §3.2, §5.1, §5.5, §6.1 | negative control with the four duplicate pairs → **TS2300 ×8** (the shape that was removed) |
| F10 | [MAJOR] | `CacheConfig` is a `runtime` export only; core's export row no longer lists it and says core imports runtime types `import type` only. | §2.1 (core row, runtime row), §6.3 | §2.1 rows; §2.2 rule 2 test unchanged |
| F11 | [MAJOR] | `markRaw` moved out of `createClient`: it is applied in `@houdini-vue/vue` when the plugin installs the client (`markRaw(client)` in `createHoudini`), so `runtime` keeps no Vue import. | §8.1 (`createHoudini` snippet + rationale bullet) | §8.1 does-four-things list item 4 and the `markRaw` bullet |
| F12 | [MAJOR] | `app.onUnmount(() => houdini.dispose())` on the `HoudiniApp` object (client disposal + `scope.stop()`); the TS2339 `app.dispose()` form is explicitly called out as the bug it is, with the SSR-leak consequence. | §8.1 | §8.1 `createHoudini` body + bullet; `grep -n 'app.dispose()'` → only the explanatory sentence |
| F13 | [MAJOR] | One wire format: records **plus** links (the storage shape), with `Cache.serialize(): SerializedCache` no longer interleaving links into `records`. The page key has a grammar (`<artifact name>.<path joined by '.'>\|<root key raw>`), and the hydrate mapping table says exactly how a `SerializedPage` becomes a `ConnectionSnapshot` (path/ids/edges/pageInfo/complete) and which records own it. | §6.1 (`StorageSnapshot`), §6.10 (rewritten), §5.1 (`Cache.serialize`) | §6.10 `SerializedCache`/`PageKey`/`SerializedPage` + grammar + hydrate table + payload |
| F14 | [MAJOR] | The payload rule is JSON on both sides (`JSON.stringify` / `JSON.parse` into `<script type="application/json">`); the "`devalue`-equivalent" claim is gone and the round-trip test asserts the real contract (data-only values, no `Map`/`Set`/`Date`/`undefined`, deep equality through the JSON round trip). | §6.10 rule 8, §8.11 payload row, §13.3 | §6.10 rule 8; `grep -n devalue spec/spec.md` → 1 match, the sentence that rejects it ("There is no `devalue` on either side") |
| F15 | [MAJOR] | All thirteen runtime error classes declared with their codes and fields, hanging off `HoudiniRuntimeError`, exported from `@houdini-vue/runtime` and listed in §2.1; §8.1's `client.ts` example now imports `HttpError`, `TransportRequest`, `TransportResponse` and `SerializedCache`; §5.5's `CacheMiss` is stated to be a marker object, not a class. | §2.1, §8.1, §12.1, §5.5 | §12.1 declaration block; extracted §12.1 snippet compiles clean (§5) |
| F16 | [MAJOR] | Pagination ownership stated in a new **§6.8.1**: the cache owns page keys and merge; the **Vue handle** owns the cursor stacks and the forward/backward pending flags; `pageInfo` is derived from `data` via `extractPageInfo` and is the only rendering source; `cursorHandlers` is reduced to an imperative helper (`loadNextPage`/`loadPreviousPage`/`nextCursor`/`previousCursor`, non-reactive) with no `pageInfo`/`fetchingForward` members. | §6.8 (signature + new §6.8.1), §8.3, §11.2 | §6.8.1 table; `grep -n fetchingForward spec/spec.md` → no matches |
| F17 | [MAJOR] | `FieldSpec.modifiers` added: the full GraphQL type string (`[Species!]!`) beside the stripped `type`. Every `FieldSpec` literal in §3.3/§3.4 now carries it (23 + 6 examined, none missing), and §7.2 defines `depth` as the number of `]` in `modifiers`. | §3.2, §3.3, §3.4, §7.2, §9.2, §6.4, §14.2 row 36 | script check: 29/29 artifact field specs carry `modifiers` |
| F18 | [MAJOR] | §2.1's runtime, `core/sfc` and `vue` rows completed with every §5/§6 export the review listed (`DisposalStack`, `CacheLayer`, `StorageSnapshot`, `ReadOptions`/`WriteOptions`/`ReadResult`/`WriteResult`, `SubscriptionSpec`, `CacheMessage`, `ListHandle`/`ListSnapshot`, `PageInfo`, `ConnectionSnapshot`, `DocumentStoreOptions`, `SendOptions`, `ObserveOptions`, `QueryOptions`, `MutationOptions`, `TransportRequest`/`TransportResponse`, `GraphQLResponseError`, `SubscribeFn`, `ResolvedClientConfig`, `PipelineStage`, `RecordId`, `Variables`, `FragmentMarker`, …), and the row now says §5/§6 are authoritative. | §2.1 | §2.1 rows; every §5/§6 export name greps to the runtime row |
| F19 | [MAJOR] | `RawDocument`, `CompiledDocument`, `DiagnosticSink`, `EmitContext`, `ResolvedConfig` declared in §4.1 next to `CompilerPlugin`; `SchemaIndex` declared in §9.1 with `possibleTypes`, `keyFields`, `keyFieldsForType`, `isEmbedded`, `enums`, `inputTypes`, `hash`. | §4.1, §4.1.2, §9.1 | §4.1 declarations; §9.1 `SchemaIndex`; extracted §4.1 snippet compiles clean (§5) |
| F20 | [MAJOR] | Multi-block rewrite specified: all script blocks are rewritten in one pass, splices applied in **descending offset order**, one sourcemap per block, plus a test for a two-block fixture. | §4.3 step 3/4 | §4.3 steps 3–4 |
| F21 | [MAJOR] | Rule stated: injected key fields are `visible: true` and **do** appear in `$result`/`$data`; §3.4's `SpriteInfo$data` now includes `readonly id: LoadingType \| number`; §9.2's `$data` row says so. | §3.5, §3.4, §9.2, §8.9 | §3.4 `SpriteInfo$data`; §3.5 key-field row; §8.9 `$data` row |
| F22 | [MAJOR] | The cache/masking row is split per behaviour: HV4001–HV4005 warn in DEV, HV4006/HV4008 throw in every build, HV4007 throws in DEV and returns `undefined` in production. §12.2's per-code table was already per-code and agrees. | §12.1 | §12.1 row + §12.2 rows 4–8 |
| F23 | [MAJOR] | The unreachable "Not found" row is gone; the fixture answers `/152` with `data: null` + a `GraphQLError`, so the **Error** row renders `errors[].message` verbatim. The `data: null, errors: null` combination is documented as unreachable and §14.1 row 7 now says "three-state contract". | §12.3, §14.1 row 7, §13.4 step 6 | §12.3 three-state table + note |
| F24 | [MAJOR] | `manifest.json` → `"paginated": { "Info": ["moves"] }` (one paginated field, HV1009-compatible). | §4.7 | §4.7 manifest block |
| F25 | [MAJOR] | The SSR payload no longer contains a `SpeciesMove` record or a `name` key: `SpeciesMove` is embedded and inlined in its edge; §6.3 keeps the `types: { SpeciesMove: { keys: ['name'] } }` no-op claim with the mechanism explanation. | §6.10, §6.3 | §6.10 payload; the F25 grep finds no record assertion |
| F26 | [MINOR] | `declare const brand: unique symbol; declare class Pending { private constructor(); private readonly __brand: typeof brand }; export declare const PendingValue: Pending` — the exact form that compiles (TS1331/TS1155 gone), with a note that removing the private member would make `{}` assignable and is not the fix. | §8.7 | negative control with the old declaration → **TS1331 + TS1155**; §8.7 snippet compiles clean |
| F27 | [MINOR] | Both cross-references fixed: "(`§7.12` reserved)" → **§7.11**, and HV1008's message → `spec/spec.md §7.11`. | §4.5 HV1008 row, §4.6 artifact-path row | §4.5/§4.6 lines; `grep -n '§7.12' spec/spec.md` → **no matches** |
| F28 | [MINOR] | Compile-time range is now `HV1001–HV1018`. | §12.1 | §12.1 first row |
| F29 | [MINOR] | Dangling `§13.9` → `§13.7`. | §2.3 (root delta row) | §2.3 row |
| F30 | [MINOR] | The diagram lists the five `PipelineStage` values and says `cleanup` is a plugin **hook**; the default plugin order now places all seven plugins (`cachePlugin`, `fetchPlugin`, then the kind plugin, then user plugins, then `throwOnError`). | §1.3, §5.2 | §1.3 diagram; §5.2 default-order bullet |
| F31 | [MINOR] | `'Dark'` added to `Type$options`. | §9.1 | §9.1 enum block |
| F32 | [MINOR] | `reroute` is imported in `packages/router/src/loader.ts` (the single `vue-router/experimental` file) and re-exported from the package index; the §11.1 block is split into the loader file and the index file so the API file no longer imports the subpath. | §11.1, §11.2 redirect row | §11.1 two blocks; `grep -n "reroute' from 'vue-router/experimental" spec/spec.md` → the loader block only |
| F33 | [MINOR] | Kept the options-object signature and flagged it as a binding-decision deviation that needs the D9 amendment (listed in §6 of this report); §11.1 carries a comment pointing at it and §14.2 row 32 says "needs a `decisions.md` D9 amendment". | §11.1, §14.2 row 32 | §11.1 comment + §14.2 row 32; amendment text below |
| F34 | [MINOR] | The rstore claim is now specified rather than dropped: `commit(patch)` is the result sink and `signal`/`fetchNetwork()` the abort/transport seam, with a sentence mapping rstore's `{ getResult, setResult, abort }` onto them and stating that `setResult`/`abort` are not exported names. §15.1's REQ-4.3 row cites §5.2/§6.2/§6.6. | §6 intro, §5.2, §15.1 REQ-4.3 row | §6 intro paragraph; §15.1 row |
| F35 | [MINOR] | REQ-1.3 → D10 + REQ-1.3 process text; REQ-1.4 → §10.6 now wires the `lint` task (`oxlint --type-aware --deny-warnings`) and the `build` deps chain; REQ-1.5 → §2.3 (scaffold base tsconfig + `.oxlintrc.json` rules) and §2.4 labelled as the *generated* config. | §15.1 rows REQ-1.1/1.3/1.4/1.5, §10.6 (new lint-task block) | §15.1 rows; §10.6 lint block |
| F36 | [MINOR] | Both rows re-pointed at the real content: the evolution-chain row cites §3.3's `evolution_chain { id ...SpeciesPreview }` and the fragment-structure row spells out `Info → SpriteInfo`, `Info → evolution_chain → SpeciesPreview → SpriteInfo`, `Info → moves.edges.node → MoveDisplay`. | §15.2 rows 3, 4, 6 and the fragment-structure row | §15.2 rows |
| F37 | [MINOR] | Stated: the **subscription registry** owns one last-snapshot slot per `FragmentKey`, passes it as `ReadOptions.previous`, and evicts it at refcount zero; §6.5 rule 1 names that owner and says a read with no registered key allocates. | §6.5 rule 1, §6.6, §6.4 `ReadOptions.previous` | §6.6 "Last snapshot per key"; §6.5 rule 1 |
| F38 | [MINOR] | `$input` for a no-variable operation is `Record<string, never>` (an empty variables object), not `null \| undefined`. | §9.2 `$input` row | §9.2 row |
| F39 | [NIT] | Smoke step 2 now names dex 2 as **Ivysaur**. | §13.4 step 2 | §13.4 |
| F40 | [NIT] | Dead members annotated as reserved (`FieldSpec.required`, `abstractHasRequired`, `optimisticKey`, `ListSpec.includeListID`) with the directive that rejects them, and the stray `@key` doc-comment is gone from `TypeConfig` (replaced by a real "reserved" note). | §3.2 (`FieldSpec`, `ListSpec`), §4.1 (`TypeConfig`) | §3.2/§4.1 comments |

## 2. Reviewer findings the revision also had to correct

Two of the review's own diagnoses were imprecise, and the revision uses the measured behaviour:

* **`isPending`'s predicate.** The review states F4's predicate is `value is Exclude<T, LoadingType>`
  (and that the existing `isPending` "already is" one). Measured with `tsc 5.9.3`, that form does **not**
  narrow an imported class with a private brand (`tsc` cannot reduce `Exclude` against a nominal type
  across modules), while `value is T & LoadingType` narrows both branches. §8.7 therefore declares
  `isPending<T>(value: T): value is T & LoadingType`, which is a real predicate for exactly the leaf case
  the spec asks for. A negative control with the `Exclude` form fails both branch assignments.
* **`app.dispose()`.** The review reports `TS2339`; with the repo's Vue 3.5.42 types, `App` has no
  `dispose`, and the revision calls `houdini.dispose()` on the `HoudiniApp` (which also runs
  `scope.stop()`), so the leak the review describes is closed.

## 3. F4 proof: the parent→child handoff, `vue-tsc@3.3.11`

Scratch tree: `/tmp/hv-spec-fix/proof/{new,old}` (same `Parent.vue`, `Child.vue`, `documents.ts`,
`shims.d.ts`, `tsconfig.json`; only the artifact types and the parent snippet differ). `new/` uses the
revised §3.3/§3.4/§8.3/§8.4/§8.7 declarations, `old/` uses the pre-review `$key` (all-optional `never`
brand) and the pre-review parent snippet.

```
$ cd /tmp/hv-spec-fix/proof/new && /tmp/hv-spec-fix/node_modules/.bin/vue-tsc --noEmit -p tsconfig.json
(new: exit 0, no output)

$ cd /tmp/hv-spec-fix/proof/old && /tmp/hv-spec-fix/node_modules/.bin/vue-tsc --noEmit -p tsconfig.json
Parent.vue(27,46): error TS2322: Type 'LoadedSpecies | LoadingSpecies' is not assignable to type 'SpriteInfo$key | null'.
  Type 'LoadedSpecies' is not assignable to type 'SpriteInfo$key'.
    The types of '' $fragments'.SpriteInfo' are incompatible between these types.
      Type 'Pending' has no properties in common with type '{ readonly 'expected a SpriteInfo fragment spread'?: never; }'.
(exit=2)
```

(`old/artifacts.ts` is also generated from the revised spec: the only differences are the pre-review
`$key` brand, the pre-review loading branch's ` $fragments` entries typed `LoadingType` instead of
`FragmentRef`, and the absence of the ` $loadingFrame` discriminant.)

The new tree also proves the two properties that must survive: `Child.vue`'s
`defineProps<{ species: SpriteInfo$key | null }>()` resolves (no `Unresolvable type`), and the child reads
`data.value.sprites.front` / `data.value.name` through `isPending`, so a required brand with a concrete
alias is still usable in a template.

## 4. F3 hashes: exact commands and output

The `raw` strings were extracted from the revised `spec/spec.md` itself (the exact bytes between the
backticks of each artifact's `"raw"` field) into `/tmp/hv-hash/{Info,SpriteInfo}.extracted.raw`, then
hashed with `sha256sum`:

```
$ python3 -c "…extract the raw literal from spec/spec.md…"     # writes the .raw files, 1172 and 112 bytes
$ wc -c /tmp/hv-hash/Info.extracted.raw /tmp/hv-hash/SpriteInfo.extracted.raw
1172 /tmp/hv-hash/Info.extracted.raw
 112 /tmp/hv-hash/SpriteInfo.extracted.raw

$ sha256sum /tmp/hv-hash/Info.extracted.raw /tmp/hv-hash/SpriteInfo.extracted.raw
f2e3a6dce54cc74c801622b8e1d2a4dd63a0928b6b41c380bb9b4cc69295bf76  /tmp/hv-hash/Info.extracted.raw
24dc349133e0fb906ce51acf439d49b0ef3eeb6b984df4a3422fd8b2fd810e2c  /tmp/hv-hash/SpriteInfo.extracted.raw

$ node -e "const c=require('node:crypto'),f=require('node:fs'); \
  const h=s=>c.createHash('sha256').update(s,'utf8').digest('hex'); \
  for (const n of ['Info','SpriteInfo']) { const r=f.readFileSync('/tmp/hv-hash/'+n+'.extracted.raw','utf8'); \
  console.log(n, 'raw      ', h(r)); console.log(n, 'raw.trim ', h(r.trim())); }"
Info raw       f2e3a6dce54cc74c801622b8e1d2a4dd63a0928b6b41c380bb9b4cc69295bf76
Info raw.trim  64f9e2b4845af0baba5f3553bb108613179e4b1e287de9309adccd5e8f68db24
SpriteInfo raw       24dc349133e0fb906ce51acf439d49b0ef3eeb6b984df4a3422fd8b2fd810e2c
SpriteInfo raw.trim  aad08825b5a1f19826dc7774d4e8ee697d9a86a1bdf396697bd464199dad9a03
```

The printed hashes in the revised §3.3 and §3.4 are the **untrimmed** values; the review's recomputed
trimmed values (`2d92dbfa…` for the old §3.3, `aad08825…` for §3.4) are gone from the document, and the
rule now matches the examples. §4.7's `manifest.json` prints both hashes in full (no `…` truncation),
and `manifest.json`'s `paginated` entry is `{ "Info": ["moves"] }` (F24).

## 5. Type-extraction check (the reviewer's TS1331/TS1155/TS2300/TS2304/TS2552/TS2739/TS2339/TS2322 sweep)

Every self-contained TypeScript fence in the revised spec was extracted and compiled with the repo's
`typescript@5.9.3` at the generated-tsconfig settings:

```
$ cd /tmp/hv-spec-fix/extract && node extract.mjs
ts fences total: 55
candidate snippets: 52

$ ./run.sh          # one `tsc -p bNNN/tsconfig.json --noEmit` per snippet, ~3 min
=== pass=52 fail=0 ===
```

`run.sh` compiles each `bNNN/snippet.ts` with
`tsc -p bNNN/tsconfig.json --noEmit` where the project extends

```json
{ "compilerOptions": { "strict": true, "noUncheckedIndexedAccess": true,
  "exactOptionalPropertyTypes": true, "verbatimModuleSyntax": true, "isolatedModules": true,
  "noUnusedLocals": true, "noUnusedParameters": true, "types": [],
  "paths": { "@houdini-vue/runtime": ["./lib/runtime.d.ts"] } } }
```

plus a `globals.d.ts` that re-exposes the runtime surface the spec declares **once** (§3.2/§5/§6), so a
snippet that legitimately refers to `Artifact`, `CachePolicy` or `Client` compiles in isolation instead
of reporting a spurious TS2304/TS2552.

Negative controls confirm the harness can still see each error family the review reported:

```
$ tsc -p neg/tsconfig.json --noEmit            # the pre-review `Pending` declaration
neg/old.ts(4,20): error TS1331: A property of a class whose type is a 'unique symbol' type must be both 'static' and 'readonly'.
neg/old.ts(6,14): error TS1155: 'const' declarations must be initialized.

$ tsc -p neg2/tsconfig.json --noEmit           # the four duplicate declarations (F9)
8 × error TS2300: Duplicate identifier …

$ tsc -p neg3/tsconfig.json --noEmit           # `DocumentStore implements DefaultQueryLifecycle` (F7)
neg3/store.ts(11,22): error TS2420: Class 'DocumentStore<TData>' incorrectly implements interface 'DefaultQueryLifecycle<TData>'.
  Type 'DocumentStore<TData>' is missing the following properties from type 'DefaultQueryLifecycle<TData>': result, snapshot, subscribe, fetch, and 2 more.

$ tsc -p neg4/tsconfig.json --noEmit           # the pre-review parent→child handoff (F4)
neg4/snippet.ts(12,9): error TS2322: Type 'Species' is not assignable to type 'SpriteInfo$key | null'.
  Type 'LoadedSpecies' is not assignable to type 'SpriteInfo$key'. …
```

None of the eight error codes the reviewer listed (TS1331, TS1155, TS2300, TS2304, TS2552, TS2739,
TS2339, TS2322) appears in the 52 revised snippets; each appears only in a negative control that
deliberately restores the pre-review declaration. The remaining non-compiling fences in the document are the ones the review also
skipped (generated artifact modules as a whole, the `*.gql` ambient declaration, moon YAML, `.vue`
templates, and elided snippets such as `export type Info$result = { … }`), which are checked by §3's
vue-tsc run where they are executable.

## 6. `decisions.md` amendments required (not applied — the file is orchestrator-owned)

1. **D2 (artifact format), hash rule.** Replace "`hash` (sha256 of `raw`)" with
   "`hash` (**sha256 of `raw` exactly as stored, trailing newline included; no `trim()`**)". The review's
   F3 ruling makes this the rule, and D2 currently states the `raw`-only form that the old examples
   contradicted.
2. **D3 (fragment masking), the loading-frame paragraph.** D3 currently says "`isPending` stays a
   non-narrowing, total predicate; an exported `isLoaded` helper narrows a field to its loaded branch".
   Amend to: "`isPending<T>(value: T): value is T & LoadingType` is a real predicate for leaf fields;
   `isLoaded<T>(value: T): value is LoadedBranchOf<T>` narrows a result or field union to its loaded
   branch. Both are total. The generated loading frame for a spread field carries the same
   ` $fragments` references as the loaded branch, so both branches are assignable to a child's `$key`
   prop; every generated composite also carries the type-level `' $loadingFrame'` discriminant
   (`undefined` loaded, `true` on a frame), which is what makes `isLoaded` decidable. The runtime
   masking rule (a parent cannot read a sibling fragment's fields) is unchanged."
3. **D4 (cache), embedded types.** Add one line: "A composite type with no key field available (no `id`,
   no `config.types[T].keys`, no `@key`) is **embedded**: it is stored inline in its parent record, never
   gets a record id, and is exempt from HV1005. HV1005 fires only when a type declares or is configured
   with keys the selection cannot provide. A connection under `@paginate`/`@list` whose element type is
   embedded still gets its own record (`<Type>:<parentId>:<keyRaw>`) so pages and list membership are
   addressable."
4. **D9 (router integration).** Replace `queryLoader(artifact, vars)` with
   `queryLoader({ client, artifact, variables?, policy?, enabled? })`, with the reason recorded in
   `spec/spec.md` §11.1/§14.2 row 32 (a loader runs outside any component, so it has no injection
   context and the client must be passed explicitly). Without this amendment the spec reverses a binding
   decision (review F33).
5. **D8 (Vize integration).** Optional but recommended for the same reason: change the primary-strategy
   description from "append artifact imports onto Vize's compiled module" to "the Musea pattern (our
   plugin owns the `<gql>` block end to end and serves its own virtual module; zero Vize internals) is
   primary, and the `.vue.ts?vue&vize` append is the secondary strategy". D8's bullet list already
   orders them this way; only the two labels "Primary"/"Secondary" would change places.

## 7. Known limitations left in place

* The `<gql>` block's typed access still requires an explicit import of the document name (HV1018
  warning); this is a Vize/`vue-tsc` limitation, not something the revision could remove (§9.3, §14.3).
* §3.3's `Info$unmasked` inlines `MoveDisplay`, so a `Move` reached through the embedded
  `SpeciesMove` edge appears in `records` only when the *unmasked* payload is written; §6.10's example
  says so explicitly rather than pretending the record is absent.
* The `SpeciesMove: { keys: ['name'] }` config entry stays in the PoC for fidelity and stays a verified
  no-op (D4, §6.3, §14.2 row 34, §15.2); nothing depends on it.
