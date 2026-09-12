# Adversarial review — slice 0 (`@houdini-vue/runtime`) and slice 1 (`@houdini-vue/core`)

Reviewed commit: `f0400dc` in a pristine worktree at `/tmp/hv-review-s01` (deps installed).
Both packages were built first: `tsc -p packages/runtime/tsconfig.build.json` then
`tsc -p packages/core/tsconfig.build.json` (both exit 0). Every repro drives the built `dist`, or
`vitest` on the committed tree, never a mutated source file. The worktree was left clean
(`git status --short -uall` → only the pre-existing ` M pnpm-lock.yaml`).

Repro scripts live under `/tmp/hv-attack/` (`w1/`, `w2/`, `w3/`, `w4/`, `w5/`, `myoffs/`, `offsets/`,
`env/`). `graphql@16.14.2` is at
`/tmp/hv-review-s01/node_modules/.pnpm/graphql@16.14.2/node_modules/graphql/index.js`.
The runner used throughout materialises a temp project, calls `generate(root)`, and loads the emitted
artifact modules by transpiling them with the `typescript` package and importing them from a
`data:` URL (`/tmp/hv-attack/w1/load.mjs`). The `raw`-vs-`selection` comparison is an independent
walk of the GraphQL AST (`/tmp/hv-attack/w1/compare.mjs`), not a compiler helper.

Counting rule: a "silent" finding means `generate` returns **no error diagnostic** and the wrong
bytes reach disk.

**Totals: 7 `[BLOCKER]`, 19 `[MAJOR]`, 11 `[MINOR]`, 5 `[NIT]` = 42 findings.** Rows `F*` come from the
dedicated offset/SFC battery (`/tmp/hv-attack/reports/offsets.md`, scripts + `run-all.sh` in
`/tmp/hv-attack/offsets/`); rows `E*` came from the environment/concurrency/determinism battery (`/tmp/hv-attack/reports/env.md`,
scripts in `/tmp/hv-attack/env/`); rows `A*` are mine. Every `F` and `E` row I kept was re-run by hand
before it went in this table. The wider script set for the config/environment surface is in `/tmp/hv-attack/env/`.

## Findings

| id | severity | attack | reproduction (exact commands/code) | observed | expected | required fix |
|---|---|---|---|---|---|---|
| E1 | `[BLOCKER]` | A fragment and an operation that share a name silently collide onto one artifact file, and the generated barrel does not link | `cd /tmp/hv-attack/myoffs && node verify3.mjs` (case F01); also `node /tmp/hv-attack/env/a05b-fragment-operation-collision.mjs` | `query Thing` in `src/Thing.gql` + `fragment Thing on Species` in `src/FragThing.gql` (spread by a third query, so HV1002 does not fire): `diags = []`, `artifacts = ["Thing","Thing","Uses"]`, `artifacts dir = [ 'Thing.ts', 'Uses.ts' ]` (the fragment artifact was overwritten by the query), `index.ts` emits `export { default as Thing }` twice, and importing it gives `SyntaxError: Duplicate export of 'Thing'`. `manifest.json` lists both documents at `artifacts/Thing.ts` | two distinct documents need two distinct artifacts, or HV1004 for the collision | `indexProject` keys fragment and operation names in separate maps (`fragments` / `operationNames`), so `Thing` is two legal documents to validation; `emitTree` derives the module path from the bare name and the barrel from the same name. Key both by name+kind, or reject cross-kind duplicates with HV1004 |
| F1 | `[BLOCKER]` | `${` inside a document is emitted unescaped into the artifact's backtick template literal, so the module's `raw` is not the document and its `hash` is a lie | `cd /tmp/hv-attack/myoffs && node dollar.mjs`; also `node /tmp/hv-attack/offsets/find08-artifact-raw-injection.mjs` | `<gql name="Tpl">query Tpl { pokemon(first: 1, after: "${globalThis}") { totalCount } }</gql>` → `in-memory raw : "…after: \"[object global]\"…"`, `hash field : 8efa6a98…`, `sha256(raw) : 9bfc575d…`, `match: false`. With `${nope}` instead: `variant ${nope}: module import THREW ReferenceError: nope is not defined` | `raw` equals the document text, `hash === sha256(raw)`, and the emitted module imports cleanly (the whole point of the hash-keyed cache) | `emit.ts:531` escapes `\` and `` ` `` but not `${`. Use `JSON.stringify(document.raw)` (or escape `$` too). Same defect through a plain `.gql` file |
| A1 | `[BLOCKER]` | Fields selected under an inline fragment whose parent field is an abstract type are dropped from `selection` while `raw` still requests them | `cd /tmp/hv-attack/w2 && node battery.mjs` (cases `unionTwo`, `outerThenInline`, `inlineThenOuter`, `nestedInline`, `deepInline`, `deepList`) | `=== unionTwo *** MISMATCH *** {"missing":["actor.handle","actor.name"]}`, `=== outerThenInline *** MISMATCH *** {"missing":["node.bestFriend","node.bestFriend.__typename","node.bestFriend.name"]}`. Diagnostic list is empty. Dump of `Q.selection.fields.node.selection.fields` for `query Q { node(id:"1") { id ... on User { bestFriend { name } } } }` is `["__typename","id"]` while `raw` prints `... on User { __typename bestFriend { __typename name } }` | `selection` covers every response key `raw` requests; the cache must store `bestFriend` | `buildSelection` (`packages/core/src/ir.ts` ~L436) recurses for `Kind.INLINE_FRAGMENT` with the enclosing `context.parentType`; `buildField` (L560-563) returns `undefined` when `schema.fieldType(parentType, name)` misses, so a field that exists only on the concrete type is discarded. Thread the inline fragment's type condition as the `parentType` (and implement the `%other`/`abstractFields` union of §9.2) |
| A2 | `[BLOCKER]` | Union fields lose their whole selection and are typed `unknown` | `cd /tmp/hv-attack/w4 && node gen.mjs` | `readonly actor: unknown \| null;` and `readonly author: unknown;` in `Q$result`, from `query Q { actor(id:"1") { ... on User { name } ... on Bot { handle } } }`. `Q$unmasked` too | `actor` is a discriminated union of the concrete branches | `buildSchemaIndex` (`packages/core/src/schema.ts` L269-283) fills `possibleTypes` for object and interface types only; union types are absent, so `renderFieldType`'s `context.schema.possibleTypes[named] !== undefined` test fails and `leafTsType` falls through to `unknown` (`emit.ts`, `leafTsType`). Add `isUnionType(type) → schema.getPossibleTypes(type)` |
| A3 | `[BLOCKER]` | The ` $fragments` masking channel has two incompatible shapes: the generated type says flat, the runtime emits `{loading, values}` | `cd /tmp/hv-attack/w3 && node handoff.mjs` | `runtime marker value : {"loading":false,"values":{"SpriteInfo":{"parent":"Species:1","variables":{}}}}`; `documented access path: species[" $fragments"].SpriteInfo = undefined`; `isFragmentRef(species[" $fragments"]) = false`; `isFragmentRef(marker.values.SpriteInfo) = true`. Generated type: `readonly " $fragments": { SpriteInfo: FragmentRef; }` (`packages/core/test/golden/tree/artifacts/Info.ts.golden` L424-436) | one shape, the one `useFragment` reads: spec §8.4 "reads `reference[' $fragments'][<Name>]` to get `{parent, variables}`" | `buildMarker` (`packages/runtime/src/cache/read.ts` L363-379) returns `{loading, values}`; either it must emit the refs directly (with `loading` alongside as a sibling key the type also declares), or the emitter must generate `{ readonly loading: boolean; readonly values: { Name: FragmentRef } }`. Both slices ship today, so this is a live contract break, not a deferred one |
| A4 | `[BLOCKER]` | List operations for mutation payloads are computed by the IR and then dropped by the emitter | `cd /tmp/hv-attack/myoffs && node listops.mjs` | `ToggleFavorite: IR selection operations = "operations":[{"action":"toggle","list":"FavoriteSpecies","position":"last","target":"single"}]` but `emitted ToggleFavorite.ts contains the string "operations": false`; `grep -c operations packages/core/test/golden/tree/artifacts/*.golden` → `0` for all seven artifacts | spec §7.4/§6.4 + L3224: "on a mutation, `operations: [{ action, list, position?, target? }]` on the payload field that carries the spread"; `ListManager.apply` (L151) consumes `artifact.operations` | `selectionLit` (`packages/core/src/emit.ts` L~470) emits only `fields` and `fragments`; it never writes `selection.operations`. Emit it (and cover the PoC `...FavoriteSpecies_toggle` in a golden) |
| A5 | `[BLOCKER]` | `document.offset` + `document.raw` cannot locate the document in its own source for CRLF or escaped-backtick templates, so the next slice's rewrite would corrupt the file | `cd /tmp/hv-attack/myoffs && node slicecheck.mjs` | `[crlf] offset=84 rawLen=55 slice==raw: false indexOf(raw)==offset: false (indexOf=-1)`; `[tick] offset=82 rawLen=65 slice==raw: false indexOf(raw)==offset: false (indexOf=-1)`; `[lf] offset=82 rawLen=55 slice==raw: true` | `source.slice(offset, offset + raw.length) === raw`, or an explicit `end`/source span the rewriter can use | Babel's `quasi.value.raw` normalises `\r\n`→`\n` and `\``→`` ` `` while the offset arithmetic stays in raw-file units (`extract.ts` scan → `unescapeTemplate`). Carry the true source `start`/`end` of the template (before unescaping) on `RawDocument`, and derive line/column from the unmodified file text |
| E2 | `[MAJOR]` | Concurrent `generate` into a cold tree races: `ENOENT` on `rename`, and it can leave mixed trees | `cd /tmp/hv-attack/myoffs && node verify3.mjs` (case F04); `node /tmp/hv-attack/env/a09-concurrency.mjs` | with `.houdini-vue` deleted before each round and 4 Node processes on the same tree: `[F04] cold round 1: failures=1 ["Error: ENOENT: no such file or directory, rename '.../artifacts/F0.ts.tmp' -> '.../artifacts/F0.ts'"]`, `round 3: failures=2` (`ambient.d.ts.tmp`, `Q3.ts.tmp`). A warm tree is clean (every write is a content-identical no-op), which is why a warm-tree test hides it. The environment battery's shared-`runtimeDir` variant left `index.ts` exporting documents whose artifact files were gone | either an inter-process lock, or per-process temp names plus write-if-absent, or a documented single-writer contract | the temp path is `${absolute}.tmp`, a fixed name two processes share; both write it and both `rename` it, so the loser gets `ENOENT`. `emitProject` (`packages/core/src/generate.ts`) `Promise.all`s writes with no error handling (see A23) |
| E3 | `[MAJOR]` | Generator output depends on the ambient locale: `LC_ALL=tr_TR.UTF-8` changes `index.ts`, `manifest.json` and `ambient.d.ts` bytes | `cd /tmp/hv-attack/myoffs && node locale2.mjs` | two documents named `info` and `Info`: under `LC_ALL=en_US.UTF-8` `index.ts` sha256 `edfe0f598e89859f`, `manifest.json` `2f33a3a10562547d`; under `LC_ALL=tr_TR.UTF-8` `5835dc5d7284928c` and `13cab7d162cfa9f7` (`identical: false` for all three files); the export order flips (`export { default as info }` first vs `export { default as Info }` first). Mechanism: `node -e "['i','I'].toSorted((a,b)=>a.localeCompare(b))"` → `["i","I"]` under `C`/`en_US`, `["I","i"]` under `tr_TR` | byte-identical output regardless of `LANG`/`LC_ALL` | the emitter sorts names with `localeCompare(...)` without a locale argument (e.g. `emitIndex`, `emitManifest`, `emitAmbient`), so the default locale's collation applies. Use a fixed collation (`a < b ? -1 : a > b ? 1 : 0`, or `localeCompare(b, 'en')`) |
| E4 | `[MAJOR]` | An introspection endpoint that accepts the connection and stalls hangs `generate` forever | `cd /tmp/hv-attack/myoffs && node verify4.mjs` (case C, a `node:http` server on `127.0.0.1:0` that never responds); `node /tmp/hv-attack/env/a03-url-sources.mjs` | `[stall] after 6002ms: STILL RUNNING` (the process had to be killed); the environment battery killed it at 12 s with no diagnostic | a timeout with a diagnostic (or a documented `AbortSignal` option) | `loadSchema`'s URL path calls `fetch` with no `AbortSignal`/timeout |
| E5 | `[MAJOR]` | An alias named `id` silently becomes the record-key source, so the cache computes ids from the wrong field | `cd /tmp/hv-attack/myoffs && node alias2.mjs` | `query AliasId { favorites { id: name flavor_text } }` → `raw = "query AliasId { favorites { __typename flavor_text id: name } }"` but `selection.favorites.selection.fields.id = {"type":"ID","modifiers":"String!","keyRaw":"id","visible":true}`: the payload value at response key `id` is the species *name*, and `computeID` reads that key, so the record id becomes `Species:<name>`. The real `id` is never requested | either forbid aliasing a non-key field to a key field name (diagnostic), or make `keyRaw` carry the alias so the mapping is explicit and the id source is correct | `buildField` sets `type: context.responseKey === 'id' ? 'ID' : named.name` and `keyRaw: keyRawFor(context.responseKey, ...)`, so response-key text is trusted as a schema field name |
| E6 | `[MAJOR]` | An alias on a paginated connection's `edges` loses the injected `cursor` | `cd /tmp/hv-attack/myoffs && node alias2.mjs` | `query AliasEdges @loading { species(id: 1) { moves(first: 2) @paginate(mode: SinglePage) { myEdges: edges { node { method } } pageInfo { hasNextPage } } } }` → `moves fields: [ '__typename', 'myEdges', 'pageInfo' ]` with `myEdges.selection.fields = [ '__typename', 'node' ]` (no `cursor`) | every edge of a paginated connection carries the injected `cursor` (§3.5) | the injection in `buildSelection` tests `fieldName === 'edges'` (the **response key**), not the field name; an alias skips it |
| A6 | `[MAJOR]` | Two inline fragments with the same type condition, or a repeated response key, silently drop the second sub-selection | `cd /tmp/hv-attack/myoffs && node merge.mjs` | `=== sameConditionMerge *** MISMATCH *** {"missing":["user.bestFriend.name"]}` for `query Q { user(id:"1") { id ... on User { bestFriend { id } } ... on User { bestFriend { name } } } }` (valid: mergeable per `FieldsInSetCanMerge`); `=== nestedMerge *** MISMATCH *** {"missing":["user.bestFriend.name"]}`. Also without any inline fragment: `cd /tmp/hv-attack/myoffs && node verify4.mjs` → `[merge] raw fields: __typename,pokedexNumber,__typename,flavor_text`, `[merge] selection favorites fields: __typename,flavor_text,id`, `$result = { readonly favorites: ReadonlyArray<{ readonly id; readonly flavor_text; ... }> }` for the valid `query Merged { favorites { pokedexNumber } favorites { flavor_text } }` | merged sub-selection `{ __typename id name }` | `buildSelection` merges inline-fragment fields with `if (name !== '__typename' && fields[name] === undefined)` (L~436-441) instead of deep-merging the two selections |
| A7 | `[MAJOR]` | `propagateFragments` hoists a fragment marker onto ancestors/siblings, producing a `$key` whose fields were never written to that record | `cd /tmp/hv-attack/w3 && node prop.mjs && node runtime.mjs` | `prop.mjs`: `Q$result` for `user(id:"1") { name bestFriend { ...UserBits } }` carries `readonly " $fragments": { UserBits: FragmentRef }` on `user`, and the `user` selection has `fragments: {UserBits}` although no spread was written there. `runtime.mjs`: reading `UserBits` through that marker yields `fragment read data = {"id":"1"}` and `email present? false`, while `UserBits$data` requires `email: string` | a fragment marker only where a spread exists, so a child handed the parent object can actually read the fragment | `propagateFragments` (`ir.ts` L685-730) walks **descendant** selections of the same type and adds their spreads to the current selection's `fragments` map. The golden's `species`/`SpeciesPreview` pair is only accidentally benign because `Info` also selects those fields on `species`. Remove the propagation, or restrict it to selections that already contain the same fields |
| A8 | `[MAJOR]` | Nullability of a nullable composite field (and of nullable list elements) is dropped whenever any nested rendered field contains `\| null` | `cd /tmp/hv-attack/w4 && node types2.mjs` | `test/types.test-d.ts(29,14): error TS2322: Type 'null' is not assignable to type '{ readonly id: string; readonly name: string; readonly email: string \| null; ... }'` and `(30,50): Type 'null' is not assignable to type '{ readonly id: string; readonly email: string \| null; ... }'`. Minimal: `node nul.mjs` → `friends { id }` renders `ReadonlyArray<{id} \| null> \| null` (correct) but `friendsWithEmail: friends { id email }` renders `ReadonlyArray<{id; email: string \| null}> \| null` (element `\| null` gone) | `Query.user` is `User` and `Query.friends` is `[User]`, so `null` and `[null]` are both reachable | `applyWrappers` (`emit.ts`) decides with `!text.includes('\| null')` on the **whole rendered object text**. Track nullability through the `TypeNode`, never by substring-matching the rendered body |
| A9 | `[MAJOR]` | Input objects are not typed at all: `$input` variables and nested input-object fields are `unknown` | `cd /tmp/hv-attack/w4 && node types.mjs && node inputcheck.mjs` | `Q$input = { readonly f?: unknown \| null; readonly id: string }`; `graphql/inputs.ts` → `nested?: unknown \| null`. `inputcheck.mjs` prints `CLEAN: every bogus input accepted` for `{ id:'1', f: { bogus: 1, limit: 'nope', nested: { flag: 'not-a-bool' } } }` and `{ id:'1', f: 'not-an-object' }` | `f?: PostFilter` and `nested?: NestedFilter`; bogus members rejected | `inputType` (`emit.ts`) calls `tsTypeOfTypeString(type, undefined)` with no schema, and ignores `document.input.types` (which already maps `f` → `PostFilter`). Pass the schema/`inputTypes` through |
| A10 | `[MAJOR]` | `@mask_disable` (and `defaultFragmentMasking: 'disable'`) is accepted and silently ignored | `cd /tmp/hv-attack/w3 && node maskdisable.mjs`; `cd /tmp/hv-attack/myoffs && node maskdefault.mjs` | `species selection fields: [ '__typename', 'id' ] fragments: {"SpriteInfo":{...}}` and the same for `@mask_disable`, `@mask_enable`, and `defaultFragmentMasking: 'disable'`; zero diagnostics in all four | spec §7.12: with `@mask_disable` the fragment's fields appear in the parent's `$result` with `visible: true` and **no** ` $fragments` entry for that fragment | Either implement §7.12 or reject the directive and the config option with a diagnostic. Silently keeping masking is the opposite of what was asked for |
| A11 | `[MAJOR]` | Document names that are TypeScript reserved words emit syntactically invalid modules with zero diagnostics | `cd /tmp/hv-attack/myoffs && node names.mjs`; then `cd name-class/.houdini-vue && tsc --noEmit --target ES2023 --module ESNext --moduleResolution bundler --strict --skipLibCheck index.ts` | `artifacts/class.ts(74,1): error TS1128: Declaration or statement expected.` / `(74,13): error TS2457: Type alias name cannot be 'class'.`; same for `null`, `default`, `enum` (the environment battery sweeps 41 legal names and finds 26 broken: `default, class, null, true, false, enum, import, export, extends, function, return, typeof, void, delete, new, this, super, in, instanceof, var, const, if, else, switch, case, break`). `index.ts` also emits `export { default as class } from './artifacts/class'`. `generate` reports `diags=[]` | either a sanitised module/identifier (`class$result` is fine, `export type class` is not) or an error diagnostic before writing | `emitArtifact` uses the document name verbatim for the exported type alias and the barrel binding. Add an `isIdentifier`/reserved-word check (the helper already exists in `naming.ts`) and mangle or reject |
| F2 | `[MAJOR]` | CRLF `.vue` files report every in-document position shifted left by the number of CRs; a column-1 token can be reported on the wrong line | `node /tmp/hv-attack/offsets/case02-crlf.mjs` (controls `find01-crlf-controls.mjs`); independently reproduced in `cd /tmp/hv-attack/myoffs && node off2.mjs` | `HV1007 src/App.vue:6:4` where `nope` is truly at `6:7`; a column-1 token reports `6:16` (`species(id: 1) {`) instead of `7:1` (`nope`); a lone-CR file reports `1:147` for a token on line 7. The identical CRLF content in a `.gql` file reports `3:5` correctly | the true position | Babel normalises `\r\n`→`\n` in `quasi.value.raw` while `validate.ts` `localOffset()` adds raw-relative offsets to a file offset. Re-slice from `block.content` using the quasi's `start`/`end` |
| F3 | `[MAJOR]` | An escaped backtick inside a `graphql()` template shifts every later location left by the number of escapes | `node /tmp/hv-attack/offsets/case11-interpolation-escapes.mjs`; independent repro in `node /tmp/hv-attack/myoffs/off2.mjs` | one escape: reported `8:10`, true `8:11`; two escapes: `8:9` vs `8:11` | the true position | `unescapeTemplate()` shortens `raw` by one char per escape without adjusting offsets |
| A12 | `[MAJOR]` | CRLF files report wrong diagnostic line **and** column | `cd /tmp/hv-attack/myoffs && node off2.mjs` | `[CRLF col1]` a token truly at `App.vue:6:1` is reported as `5:20`; the first CRLF case reports `7:3` for a token truly at `7:7`. Control: the same document as `src/q.gql` reports `4:5` for a token truly at `4:5` | the position of the offending token in the original bytes | the Babel template path unescapes/`\n`-normalises the quasi, then `validate.ts` `localOffset()` adds raw-relative offsets to a file offset (`offsets.ts` `locationAt` then converts in the original text). Keep a source map from quasi offset → file offset |
| F4 | `[MAJOR]` | `<gql name="X">` is ignored for naming the document | `node /tmp/hv-attack/offsets/find03-gql-name-attr.mjs`; independent repro in `cd /tmp/hv-attack/myoffs && node off.mjs` | `analyzeVueSfc().customBlocks[0].name === "X"` and `deriveBlockName(...).name === "X"`, but `generate()` emits artifact `Y` for `query Y`, HV1018 says `declares <gql> "Y"`, and `<gql name="Queryish">` around an anonymous `query {` fails with HV1003 | spec §4.3 rule 1: the declared name wins, and step 5 imports `$houdini-vue/artifacts/<block.name>` | use `block.name` in `documentFromCandidate` for the `gql-block` surface |
| A13 | `[MAJOR]` | `<gql name="X">` is ignored for naming the document | `cd /tmp/hv-attack/myoffs && node off.mjs` | `[GQL] analyzeVueSfc block name = "X" attrs = {"name":"X"}` but `[GQL] artifacts = [ 'Y' ] diags = [ 'HV1018' ]` for a body of `query Y { ... }`; `<gql name="Queryish">` around an anonymous `query {` gives `[GQL] anonymous query diags = ["HV1003: Anonymous operations are not supported..."]` | spec §4.3 rule 1/step 5: the block's `name` attribute names the artifact (`X`), and an anonymous operation inside a named block is named by the block | `deriveBlockName` returns `name` correctly but `extractProject` reads the operation's own name for `RawDocument.name`; use `block.name` when present |
| A21 | `[MAJOR]` | `runtimeDir` pointing at the source directory silently excludes every document and overwrites the user's own `index.ts` | `cd /tmp/hv-attack/myoffs && node rt.mjs` | `diags: []`, `artifacts: []`, `src/index.ts now starts with: "export * from './runtime/index'\n\n\n/** Typed \`graphql()\`..."` — the hand-written file was replaced by the generated barrel | either a diagnostic ("runtimeDir is inside include") or the default `exclude` must not silently swallow the sources | `resolveConfig` accepts any `runtimeDir`; `DEFAULT_EXCLUDE` contains `<runtimeDir>/**`, so `runtimeDir: './src'` excludes `src/**` from discovery while `emitTree` still writes the barrel to `src/index.ts`. Reject a `runtimeDir` that overlaps `include`, or at least warn when the two collide |
| A22 | `[MAJOR]` | A config whose default export is a Promise is accepted and silently ignored, so the declared `schemaPath`/`include` never apply | `cd /tmp/hv-attack/myoffs && node env2.mjs` | `promise-config with bogus schemaPath+include: diags= [] artifacts= ["Q"]` for `export default Promise.resolve({ schemaPath: './nope.graphql', include: ['nothing/**'] })` | `ConfigError`, as for a missing default export | `isConfigObject` (`packages/core/src/config.ts`) only checks `typeof value === 'object'`; a Promise passes and every field reads as `undefined`, so all defaults win |
| A23 | `[MAJOR]` | A write failure is an unhandled rejection with a raw Node stack, no diagnostic, and a half-written tree plus `.tmp` litter | `cd /tmp/hv-attack/myoffs && node env2.mjs` | `readonly-dir THREW: Error EACCES: permission denied, open '.../.houdini-vue/index.ts.tmp'`; `artifacts: [ 'Q.ts', 'Q.ts.tmp' ]` after the throw | a `Diagnostic` (the module already has `EmitError`) and no partial tree | `emitProject` (`packages/core/src/generate.ts`) `Promise.all`s `writeFile`/`rename` with no per-file error handling and no `CompileError` conversion |
| A14 | `[MINOR]` | `@list(connection: false)` is treated as `connection: true` (only the argument's presence is tested) | `cd /tmp/hv-attack/myoffs && node listconn.mjs` | `bare @list: {"connection":false}` / `@list(connection: true): {"connection":true}` / `@list(connection: false) on a plain list: {"connection":true}` | `connection: false` means the entries are the list values, not `edges[].node` | `validate.ts` L992 uses `element.connection \|\| directiveHasArgument(directive, 'connection')`; read the boolean value instead |
| A15 | `[MINOR]` | An alias of `__typename` is dropped from the selection, and aliasing a real field to `__typename` also drops it | `cd /tmp/hv-attack/myoffs && node merge.mjs` | `=== typenameAlias *** MISMATCH *** {"missing":["species"]}` for `query Q { species: __typename }`; `selection.fields = ` (empty), `raw` prints `species: __typename`. `Q$result` is `Record<string, never>` | the aliased `__typename` is a normal selected field | `buildField` looks `__typename` up in `schema.fieldType`, which returns `undefined` for meta fields. Special-case `__typename` before the schema lookup. Same family: `node alias2.mjs` → `{ favorites { __typename: name } }` keeps the *injected* `__typename` and silently drops the user's aliased `name` (`raw` requests `__typename: name`, selection has `keyRaw: "__typename"` plus an injected `id`) |
| A16 | `[MINOR]` | `runtime:lint` fails at the reviewed commit, so the repo-wide `check` gate is red on slice 0's own package | `cd /tmp/hv-review-s01 && node_modules/.bin/oxlint --type-aware --deny-warnings packages/runtime` | `Found 0 warnings and 1 error.` → `eslint(no-shadow): 'field' is already declared in the upper scope. packages/runtime/test/cache/edges.test.ts:56:10`. `core:lint` is clean (`Found 0 warnings and 0 errors`, 29 files, 227 rules) | `moon run :lint` green | rename the shadowed `field` helper in `packages/runtime/test/cache/edges.test.ts:56` |
| A17 | `[MINOR]` | `validateProject({ index })` does not populate `index.lists`, so an exported entry point silently loses `@list` registrations | `cd /tmp/hv-attack/myoffs && node listops.mjs` | `index.lists = []` after `indexProject` + `validateProject({..., index})`, although the same documents register `FavoriteSpecies` through `generate()` | `validateProject` either registers lists itself or documents that the index must come from `prepareProject` | `prepareProject` = `indexProject` + `registerLists`; `validateProject` only calls `registerLists` when `options.index === undefined` (`validate.ts`) |
| A18 | `[MINOR]` | Report claim that cannot be true: "`SpriteInfo.ts.golden` is byte-identical to spec §3.4" (`research/slice1-report.md`, Golden fixtures) | `python3 -c "..."` diff of the §3.4 fence (spec/spec.md L1185-1304) against `packages/core/test/golden/tree/artifacts/SpriteInfo.ts.golden` (script: `/tmp/hv-attack/myoffs`, see "report claim checks" below) | 30 diff lines: the spec's import is `Artifact, LoadingType`, the golden's is `Artifact, FragmentRef, LoadingType`; the spec's `$key` has `readonly " $loadingFrame"?: undefined;` plus its doc comment, the golden omits it; the golden inserts a blank line before `export type SpriteInfo$data` | the report's wording matches the file | fix the report (the deviations are deliberate and documented in the same report's "Rulings 3 & 4", so only the "byte-identical" sentence is wrong) |
| A24 | `[MINOR]` | A leftover `.tmp` next to a live artifact is never removed, so a crashed run leaves permanent litter | `cd /tmp/hv-attack/myoffs && node env1.mjs` (case `user-files`) | after a successful `generate`, `artifacts dir: [ 'Q.ts', 'Q.ts.tmp', 'notes.md' ]` — `Q.ts.tmp` survives | the test named "deletes stale artifacts and stale temporaries" implies temporaries are cleaned | `removeStaleArtifacts` maps `Q.ts.tmp` → base `Q`, which is in the keep set, so it is retained. Only temporaries whose base name is stale are deleted |
| F5 | `[MINOR]` | A `src` that resolves outside the project is reported twice, once at `1:1` | `node /tmp/hv-attack/offsets/find04-duplicate-src-diagnostic.mjs`; independent repro in `cd /tmp/hv-attack/myoffs && node gqlsrc.mjs` | two identical HV1011 at `src/App.vue:1:1` and `src/App.vue:2:41` (same for `<script src>`: `1:1` and `2:32`); independently: `[src-escaping] diags=["HV1011: error","HV1011: error"]` | one diagnostic, at the block start | `prepareFile()` calls `resolveBlockTarget(...)` for its own probing and pushes the diagnostic; it must not report, or must pass the block offset |
| F6 | `[MINOR]` | SFC parse errors are reported as I/O failures at `1:1` with the absolute path leaked | `node /tmp/hv-attack/offsets/find05-sfc-parse-as-io-error.mjs` | `HV1011 src/App.vue:1:1 :: src/App.vue: cannot read the file: /tmp/hv-attack/offsets/proj-find05/src/App.vue: Invalid end tag.` (also for an unbalanced `<template>` and for `</script>` inside a JS string) | a parse diagnostic at the offending tag, no absolute path | `prepareFile()` turns the analyzer's `throw` into `readError`; keep parse errors separate |
| F7 | `[MINOR]` | Document *syntax* errors are reported at the document start; graphql's own position is dropped | `node /tmp/hv-attack/offsets/find06-doc-parse-error-location.mjs` | `.vue`: `HV1011 src/App.vue:3:20` while the offending `!` is at `6:12`; `.gql`: `1:1` while the offending `!` is at `3:10` | the offending character, as `error.locations[0]` maps through the document offset (which HV1007 already does) | in `documentFromCandidate` use `error.locations[0]` + `localOffset()` |
| F8 | `[MINOR]` | `${` is unrepresentable inside a `graphql()` template: `\${` hard-fails, `${` is HV1011 | `node /tmp/hv-attack/offsets/find07-escaped-dollar-brace.mjs` | `HV1011 … cannot parse the document: Syntax Error: Invalid character escape sequence: "\$".` at the document start, while the JS value of the same template is valid GraphQL | follow JS string semantics (`value.cooked` for everything but `` \` ``), or document the limitation | `unescapeTemplate()` only replaces `` \` ``; `\$`, `\\`, `\n`, `\uXXXX` keep their backslash. (`\u0024` is not a workaround: it produces `${` in `raw`, which then hits F1) |
| F10 | `[MINOR]` | A `<gql src="…">` block that also carries a body silently drops the body | `node /tmp/hv-attack/offsets/case08-gql-src.mjs`; independent repro in `cd /tmp/hv-attack/myoffs && node gqlsrc.mjs` | `<gql name="X" src="./doc.gql">query Inline { … }</gql>` compiles `doc.gql`, drops `Inline` with no diagnostic (`artifacts=["Q"] diags=["HV1018: warning"]`); the block's own `name="X"` does not appear either | spec §4.3 says a `src` block's content is empty, so a body plus `src` is ambiguous and must be reported | `extract.ts` prefers `src` and never inspects `block.content`; emit HV1011 when both are present |
| A19 | `[NIT]` | Report claim that cannot be true: slice 0 §5 says `packages/runtime/package.json` "still lists `@houdini-vue/core` as a workspace dependency" | `cd /tmp/hv-review-s01 && git show HEAD:packages/runtime/package.json` | the manifest has no `dependencies` block at all (it was removed before the commit); slice 0's export table also lists `Cache`, `InMemoryStorage`, `computeKey`, … as `declare`-only, but the commit ships them as values | the report describes its own session, not `HEAD` | mark the two slice-0 report sections as superseded by the commit |
| A20 | `[NIT]` | Report claim that cannot be true: slice 1 says "Scope: `packages/core/**` only. Nothing else was edited" | `cd /tmp/hv-review-s01 && git show --name-only --format="" HEAD` | the commit changes 15 files outside `packages/core`: `apps/pokedex/src/App.vue`, `apps/pokedex/test/app.test.ts`, `packages/cli/src/index.ts`, `packages/cli/test/index.test.ts`, `packages/router/src/index.ts`, `packages/vite/src/index.ts`, `packages/vue/src/index.ts`, `packages/vue/test/*`, `packages/runtime/**`, `research/**` | the claim is about the slice's session, not the squashed commit | the commit message already attributes this to "restores the green baseline for the placeholder packages"; qualify the report sentence |
| A25 | `[NIT]` | A duplicate document name reports two diagnostics for one mistake | `cd /tmp/hv-attack/myoffs && node env1.mjs` (case `dup-names`) | `dup-names: diags=["HV1004","HV1010"]` for `src/a/Thing.gql` + `src/b/Thing.gql` | one diagnostic (HV1004) is enough | `indexProject` reports HV1004 first and then the basename pass reports HV1010 for the same pair |
| F9 | `[NIT]` | HV1011 tells the user to declare `name` while reporting that `name` is declared | `node /tmp/hv-attack/offsets/case09-two-defs.mjs` (section B) | `src/App.vue: a <gql> block must contain exactly one operation or fragment, or declare \`name\`; found 2, and the block declares name="Two".` | a message without the impossible suggestion | `describeBlockFailure()` always appends "or declare `name`"; branch on `attrs.name` |
| F11 | `[NIT]` | HV1011 message bodies do not carry the position prefix HV1007 messages have | `node /tmp/hv-attack/offsets/case11-interpolation-escapes.mjs` (section A) | `HV1011 … :: src/App.vue: graphql\`…\` must be a static string; interpolation is not supported.` vs `HV1007 … :: src/App.vue:8:10 Cannot query field …` | a consistent `file:line:column` prefix | prepend `location` to the HV1011 messages |

### Scope note

Everything above is a property of **`f0400dc` only**. The review ran in a detached worktree of that
commit; the branch `slice/contracts` in the main checkout has moved on since and other agents are editing
`packages/core/src/emit.ts`, `packages/core/src/ir.ts` and the goldens while this was being written. Re-run
each repro against whatever commit you are about to build on before deciding a finding is still open.

### Config / environment surface (A21-A25)

The wider config/environment battery is re-runnable from `/tmp/hv-attack/env/` (`a01-config-hazards.mjs` …
`a10-runtime-dir-paths.mjs`). Rows A21-A25 were re-run by hand from `/tmp/hv-attack/myoffs/env1.mjs`,
`env2.mjs`, `rt.mjs` and `conc.mjs` before being written down, and the parts of that surface that behaved
correctly are listed under "attacks that failed" below. Two items from that battery are **unconfirmed** and
therefore not counted in the totals: an introspection URL that accepts the connection and then stalls (the
fetch carries no `AbortSignal`/timeout, so a `generate` against it has nothing to stop it), and
`manifest.json` maps keyed by a document or fragment literally named `__proto__`. Both have scripts in
`/tmp/hv-attack/env/`; treat them as leads, not findings.

## Attacks that failed (what is actually solid)

* **`raw`-vs-`selection` agreement on ordinary shapes.** `/tmp/hv-attack/w1/run1.mjs` (nested fragment three
  deep, a spread inside a list element, a spread inside a list element inside a fragment, `@paginate`
  connection) and the `twice`, `aliasArgs`, `abstractOnly`, `plainMerge`, `aliasId`, `samePath`,
  `spreadInInline`, `typenameAlias2`, `includeSkip` cases of `/tmp/hv-attack/w2/battery.mjs` and
  `/tmp/hv-attack/myoffs/merge.mjs` all report `ok`. The failure mode is specific to inline fragments
  (A1/A6) and aliased `__typename` (A15), not general.
* **The `sha256(raw)` rule and the two spec raw strings.** `info.raw.txt` and `spriteinfo.raw.txt` are
  1172 and 112 bytes and their sha256 values are exactly the spec's
  `f2e3a6dce54cc74c801622b8e1d2a4dd63a0928b6b41c380bb9b4cc69295bf76` and
  `24dc349133e0fb906ce51acf439d49b0ef3eeb6b984df4a3422fd8b2fd810e2c`. Extracting the template literal
  from the spec's own §3.3/§3.4 code fences reproduces both files byte-for-byte. The hash is over the
  untrimmed bytes (trailing newline included).
* **Determinism, with one important exception.** `cd /tmp/hv-attack/myoffs && node det.mjs` generates the
  5-document PoC project three times in child processes under `TZ=Pacific/Kiritimati LANG=C`,
  `TZ=Asia/Kathmandu LC_ALL=en_US.UTF-8` and the inherited environment: all three recursive sha256 tree
  hashes are `afcd53533db3adcf` over 13 files. `grep -rInE "/tmp/|/home/|20[0-9]{2}-[0-9]{2}-[0-9]{2}|Math\.random|process\.cwd"`
  over the emitted tree returns nothing, so no absolute path, timestamp or random value is embedded.
  **This is not the whole story: E3 shows the output is locale-dependent** (`LC_ALL=tr_TR.UTF-8` changes
  three files for a project with documents named `info` and `Info`). My first conclusion of "deterministic"
  was wrong because the PoC name set contains no collation pair that Turkish reorders; the fix is to stop
  passing the ambient locale to `localeCompare`, and the regression test has to include such a pair.
* **Discovery order does not matter.** `cd /tmp/hv-attack/myoffs && node det2.mjs` writes the 6-document
  PoC project with the files created in forward and in reverse order (with distinct mtimes) into two
  different project directories, then generates each in its own child process:
  `forward written: 14 tree sha256: 9968366403ed2300` and
  `reverse written: 14 tree sha256: 9968366403ed2300`, `identical trees: true`.
* **The declared-stub design holds under both `tsc` and the bundler.** From the built `dist`:
  `node -e "import('/tmp/hv-review-s01/packages/runtime/dist/index.js')"` shows
  `createClient`/`Client`/`DisposalStack` absent (`false`), and a named import fails hard
  (`SyntaxError: The requested module ... does not provide an export named 'createClient'`), so nothing
  is `undefined` by accident. `tsc -p /tmp/hv-attack/w5/tsconfig.json` rejects the value use with
  `TS1362: 'createClient' cannot be used as a value because it was exported using 'export type'` (and
  `TS1485` under `verbatimModuleSyntax`). Vite 8 / rolldown **fails the build** rather than emitting
  `undefined`: `[MISSING_EXPORT] "createClient" is not exported by ".../runtime/dist/index.js"`, exit 1.
  A type-only reference is elided cleanly.
* **Dependency direction.** `grep -rn "from 'node:\|from 'vue\|from '@houdini-vue/core\|from 'graphql\|require("
  packages/runtime/src packages/runtime/test` returns nothing: the runtime really has no `vue`, `core`,
  `graphql` or `node:*` import, and `HEAD:packages/runtime/package.json` has no dependencies at all.
* **The committed core suite passes.** In a clean checkout of `f0400dc`
  (`node_modules/.bin/vitest run --project core`) the 13 committed test files report
  `Test Files 13 passed (13) · Tests 120 passed (120) · Type Errors no errors`, matching the repair
  report's 120/120. The only failure in that run came from a sibling agent's temporary probe file, which
  is not part of the commit.
* **`__typename` handling, injected keys and key ordering.** `__typename` is absent from `$result` and
  `$data` and present in `$unmasked`; injected key fields are `visible: true`; `pageInfo`/`cursor`
  injections are `visible: false` on paginated connections; `@include`/`@skip` mark the generated field
  optional and survive into `raw`. All checked in `/tmp/hv-attack/myoffs/misc.mjs` and the golden tree.
* **`@arguments` and the other reserved directives are rejected**, not silently dropped:
  `cd /tmp/hv-attack/myoffs && node misc.mjs` → `HV1007: Unknown directive "@arguments"` plus
  `HV1008: Directive "@arguments" is not supported by houdini-vue 0.x`. Same for a `.gql` file with two
  definitions (`HV1011`) and for an unbound `graphql` tag.
* **BOM handling.** A BOM before `<script setup>` does not shift the reported position:
  `[BOM] reported 7:7` for a token truly at line 7 column 7 (`/tmp/hv-attack/myoffs/off2.mjs`).
* **Every LF `.vue` shape in the brief extracts correctly and the source span is exact.**
  `cd /tmp/hv-attack/myoffs && node vue.mjs` reports `span_ok=true, idx=true` (i.e.
  `source.slice(offset, offset + raw.length) === raw` and `source.indexOf(raw) === offset`) and no
  diagnostics for: `<template>` before `<script setup>`; `<script>` then `<script setup>` and the reverse;
  a document in each of two script blocks (`artifacts=["Q","R"]` from one file); `//` and `/* */` comments
  containing the literal text ``graphql`…` `` (only the real `Q` is picked up); `lang="ts" generic="T"`;
  `generic="T extends { a: 1 }"` (a `>` inside the attribute value); an SFC with only `<script>`;
  non-ASCII identifiers, CJK comments and emoji before the `graphql()` call. A `<gql>` block inside an HTML
  comment is not scanned (`documents=[], artifacts=[]`, no diagnostics).
* **`<gql src>` resolution works and is guarded.** `cd /tmp/hv-attack/myoffs && node gqlsrc.mjs`:
  `src="./doc.gql"` compiles the external file and emits `Q` with only the HV1018 import warning;
  `src="./missing.gql"` → `HV1011 <gql src="./missing.gql"> cannot be read: ENOENT`;
  `src="../../../etc/passwd"` → `HV1011 src="../../../etc/passwd" resolves outside the project.`
  (the traversal guard holds). A `<gql>` block with two definitions → `HV1011`.
* **A `.gql` file with two definitions is rejected** (`HV1011: a document must contain exactly one
  operation or fragment, found 4.`) rather than silently taking the first.
* **The rest of the offset/SFC surface holds** (`/tmp/hv-attack/reports/offsets.md`, "Attacks that
  failed"): non-BMP emoji both before and inside a document (no byte-vs-UTF16 confusion);
  `graphql<T>(...)` generic calls; `<script src="…">` diagnostics landing in the sourced file;
  custom-block index counting with several `<gql>`/`<i18n>` blocks; `analyzeVueSfc` attribute quoting
  (single, unquoted, `>` inside the value, `Map<string, Array<number>>`); `${interpolation}` reported at
  the right place; and `raw` matching the source document byte-for-byte modulo the documented printing
  (sorted root selection, injected `__typename`, injected pagination arguments and injected key fields).
* **Concurrent `generate` against a warm tree looks safe, and that is misleading.** My first run
  (`node conc.mjs`, 3 rounds x 4 processes on a tree that already existed) reported
  `failures=0 tmp-leftovers=[]`. Re-running with `.houdini-vue` deleted before each round
  (`node verify3.mjs`, case F04) produces `ENOENT` on `rename` in two of three rounds. The reason the warm
  run is clean is that every file is content-identical, so every write is skipped and the four processes
  never race. See E2: the temp-file + `rename` design is not concurrency-safe; it only looks atomic when
  nobody else writes.
* **Config loading fails loudly for the common mistakes.** `cd /tmp/hv-attack/myoffs && node env1.mjs`:
  a config that throws → `ConfigError Cannot load "...": boom`; no default export → `ConfigError "... has no
  default export."`; a syntax error → `ConfigError Cannot load "...": Unexpected token`. All three are
  clean `ConfigError`s, not raw stacks.
* **Bad schema sources are diagnosed, not crashed on.** Same script: missing `schemaPath` → `HV2002`,
  `schemaPath` pointing at a directory → `HV2002`, an introspection payload that is not a schema
  (`{data:{__schema:{}}}`) → `HV2002`. No throw, no partial write.
* **Duplicate document names abort the write.** `dup-names: diags=["HV1004","HV1010"] artifacts=[]` and
  `<runtimeDir>/artifacts` is never created, so a name collision cannot leave a half-generated tree.
* **A user file in the generated directory is not clobbered by accident.** `notes.md` survives a
  regeneration. (`index.ts` and any `*.ts` under `artifacts/` are the compiler's own namespace and are
  overwritten/deleted by design.)
* **Two documents with the same name, `include` globs that match nothing, a generated dir that does not
  exist** all behave acceptably: the first is an error, the second produces an empty tree with no
  diagnostics (a project with no documents is legal), the third is created with `mkdir -p`.
* **The declared-stub design holds under both `tsc` and the bundler** (details above); the only way to
  reach a missing binding is a plain JavaScript import, which fails at module link time rather than
  yielding `undefined`.
* **`raw`-vs-`selection` agreement on ordinary shapes** (details above): the only mismatches found are the
  inline-fragment, aliased-`__typename` and union cases in A1/A2/A6/A15.
* **Determinism** across `TZ`/`LANG` and across repeated runs is byte-exact (details above).

## Report claim checks (commands used)

```bash
# A18: golden vs spec §3.4
cd /tmp/hv-review-s01 && python3 - <<'PY'
import difflib
lines=open('spec/spec.md').read().split('\n')
spec='\n'.join(lines[1184:1304])+'\n'
gold=open('packages/core/test/golden/tree/artifacts/SpriteInfo.ts.golden').read()
print('\n'.join(difflib.unified_diff(spec.split('\n'), gold.split('\n'), 'spec3.4','golden', lineterm='')))
PY

# raw byte/hash identity (holds)
cd /tmp/hv-review-s01 && python3 - <<'PY'
import hashlib,re
lines=open('spec/spec.md').read().split('\n')
for a,b,g in [(617,1161,'packages/core/test/golden/info.raw.txt'),(1185,1304,'packages/core/test/golden/spriteinfo.raw.txt')]:
    block='\n'.join(lines[a-1:b])+'\n'
    raw=re.search(r'"raw": `(.*?)`,\n', block, re.S).group(1)
    print(len(raw.encode()), hashlib.sha256(raw.encode()).hexdigest(), raw==open(g).read())
PY

# A16: lint state of the reviewed commit
cd /tmp/hv-review-s01 && node_modules/.bin/oxlint --type-aware --deny-warnings packages/core    # 0 warnings 0 errors
cd /tmp/hv-review-s01 && node_modules/.bin/oxlint --type-aware --deny-warnings packages/runtime # 0 warnings 1 error
```

## Verdict

**No — the remaining slices must not be built on this yet.** The compiler produces plausible, byte-stable
goldens for the PoC, and the runtime/cache is real code with real tests, but seven defects break the
contracts the later slices consume:

1. **F1 (emitted `raw` is not the query).** A `${` anywhere in a document (a legal GraphQL string
   argument, e.g. a template placeholder the server understands) is interpolated when the artifact module
   is evaluated. `raw` silently becomes a different query while `hash` stays the digest of the real one,
   and `${nope}` makes the generated module throw on import. This is the worst kind of failure: the
   cache key and the wire query disagree and nothing reports it.
2. **A1/A2/A6/A7 (silent data loss).** Valid documents using inline fragments on interface/union types
   produce a `selection` that omits fields the wire document requests, and a union field's type collapses
   to `unknown`. This is the exact feature the pokedex example needs next (`evolution_chain`, `moves`,
   `author`), and it produces no diagnostic.
3. **A3 (masking).** The generated ` $fragments` type and the runtime marker have different shapes, so
   the documented `useFragment` handoff resolves to `undefined` today. The Vue slice cannot be written
   against both.
4. **A4 (list operations).** `@list` mutation payloads lose their `operations`, so the flagship
   "toggle a favourite without refetching" flow cannot work.
5. **A5 (source spans).** `offset` + `raw` is not a usable source span for CRLF files or escaped
   templates, which is precisely what the Vite transform slice rewrites.
6. **A8/A9 (type generation).** Nullability is dropped by a substring heuristic and input objects are
   `unknown`, so `$input`, `$data` and `vue-tsc` cannot be trusted as the safety net the design promises.
7. **E1 (name collision).** An operation and a fragment with the same name collapse onto one artifact file
   and the generated barrel stops linking (`SyntaxError: Duplicate export of 'Thing'`). A document named
   that way is legal GraphQL and produces zero diagnostics, so any project that names a page query and a
   fragment alike emits an unimportable tree.

Two more are worth fixing in the same pass even though they need an unusual environment: **E2** (cold-tree
concurrent `generate` races on the shared `.tmp` name) and **E3** (output bytes depend on `LC_ALL` because
the emitters call `localeCompare` with no locale). **E5/E6** (an alias named `id` becoming the record key,
an aliased `edges` losing its cursor) belong to the same `ir.ts` pass as A1/A6.

Fix order: F1 and E1 (both are one-file fixes with no design content), then A1/A2/A6/E5/E6 (one pass over
`ir.ts` + `schema.ts` `possibleTypes`), then A3 (a shape decision both packages must agree on, plus a
cross-package contract test), then A4, then A5, then E3 (a `localeCompare` locale argument), then
A8/A9/A11/A13/E2/E4, then the MINORs. A7 should be settled with the same decision as A3, since a marker that points at a record
with no data is indistinguishable from a masking bug at runtime.

Add three guards to the golden suite while fixing: (a) an independent `raw`-vs-`selection` walk
(`/tmp/hv-attack/w1/compare.mjs` is a starting point) over a document that uses inline fragments on every
abstract type in the fixture; (b) one test that asserts the generated ` $fragments` type against the value
`cache.read` actually returns, so the two packages can never drift apart again; (c) one test that imports
every emitted artifact module and asserts `hash === sha256(raw)` over the **imported** value, which is what
would have caught F1.
