# Slice 1 report — the compiler (`@houdini-vue/core`)

Scope: `packages/core/**` only. Nothing else was edited. Nothing committed.

> **Correction (hardening pass).** The "nothing else was edited" sentence describes this slice's own
> session, not the squashed commit `f0400dc`: that commit also changes `apps/pokedex/**`,
> `packages/{cli,router,vite,vue,runtime}/**` and `research/**` (attributed in the commit message to
> "restores the green baseline for the placeholder packages"). See
> `research/review-slice01-correctness.md` A20.
Branch: `slice/contracts`.

## Module map (`packages/core/src/`)

| Module | Responsibility |
|---|---|
| `index.ts` | public surface (§2.1) |
| `config.ts` | `defineConfig`, config type, `loadConfig`/`resolveConfig`, defaults, validation, plugin `config` hook |
| `schema.ts` | `loadSchema`/`buildSchemaIndex` (SDL, introspection JSON/object, URL), `@key`, `isEmbedded`, enums/inputs/possibleTypes, schema hash |
| `sfc.ts` | `analyzeVueSfc`/`createVueAnalyzer` over `@vue/compiler-sfc.parse()` (no `pad`, `innerLoc` offsets, `<gql>` naming, `src` resolution) |
| `extract.ts` | six-step extraction: discovery walk, offset extraction, Babel scan (tags, calls, `GraphQL<\`…\`>`), `<gql>` blocks, `.gql` imports, HV1011/HV1017/unbound-tag warning |
| `validate.ts` | the whole HV1xxx table, fragment/list indexing, reachability, `graphql.validate` over document+fragments |
| `ir.ts` | artifact IR: selection tree with injections, pagination/list/loading metadata, `input`, `refetch`, printer for `raw` |
| `emit.ts` | artifact module emitter (literal + types), `index.ts`, `runtime/index.ts`, `tsconfig.json`, `schema.graphql`, `manifest.json`, `ambient.d.ts`, `graphql/enums.ts`, `graphql/inputs.ts` |
| `generate.ts` | `compileProject`/`emitProject`/`generate({files?,update?,check?})`, atomic writes, stale deletion, plugin emit hooks |
| `glob.ts`, `offsets.ts`, `naming.ts`, `hash.ts`, `diagnostics.ts`, `contract.ts` | discovery/offset/hash/name/diagnostic primitives; `contract.ts` mirrors the runtime artifact types |

## Public API (one list)

`defineConfig`, `loadConfig`, `findConfigFile`, `resolveConfig`, `runtimeDirRelative`, `HoudiniVueConfig`, `ResolvedConfig`, `ScalarConfig`, `TypeConfig`, `CompilerPlugin`, `DiagnosticSink`, `EmitContext`, `LoadConfigOptions`, `DEFAULT_INCLUDE/EXCLUDE/RUNTIME_DIR`, `CONFIG_FILE_NAMES`, `BUILT_IN_SCALARS`;
`extractProject`, `scanCode`, `walkAst`, `unescapeTemplate`, `isIncluded`, `RawDocument`, `ExtractOptions`, `ExtractResult`, `GqlImport`, `ScanResult`, `DocumentSurface`;
`analyzeVueSfc`, `createVueAnalyzer`, `deriveBlockName`, `SfcAnalysis`, `SfcScriptBlock`, `SfcCustomBlock`, `SfcAnalyzer`, `SfcAnalyzerName`;
`loadSchema`, `buildSchemaIndex`, `SchemaIndex`, `SchemaIndexOptions`, `SchemaSource`, `INTROSPECTION_QUERY`, `SCHEMA_DIRECTIVE_DEFINITIONS`, `typeRefString`, `namedTypeOf`, `listDepth`, `isNullableType`, `mergeDirectiveDefinitions`, `hasDirectiveDefinition`;
`validateProject`, `indexProject`, `documentWithFragments`, `findFragmentCycle`, `listElementType`, `listFragmentAction`, `findDirective`, `directiveArguments`, `directiveStringArgument`, `directiveIntArgument`, `directiveHasArgument`, `valueNodeToGraphQLValue`, `RESERVED_DIRECTIVES`, `SUPPORTED_DIRECTIVES`, `PASS_THROUGH_DIRECTIVES`, `DocumentIndex`, `FragmentDefinition`, `ListRegistration`, `ValidateOptions`;
`buildIr`, `printRaw`, `transitiveSpreads`, `IrDocument`;
`emitArtifact`, `emitTree`, `emitIndex`, `emitRuntimeIndex`, `emitTsconfig`, `emitSchemaFile`, `emitManifest`, `emitAmbient`, `emitEnums`, `emitInputs`, `COMPILER_VERSION`, `RUNTIME_VERSION`;
`compileProject`, `emitProject`, `generate`, `CodegenResult`, `CompiledArtifact`, `GenerateOptions`, `relativePath`;
`hashDocument`, `fnv1a32`, `base36`, `canonicalJson`, `cloneFragmentName`, `artifactModulePath`, `isIdentifier`;
`CompileError`, `ConfigError`, `SchemaError`, `EmitError`, `Diagnostic`, `DiagnosticSeverity`, `SourceLocation`, `RelatedInformation`, `createDiagnostic`, `formatDiagnostic(s)`, `hasErrors`, `sortDiagnostics`;
`walkFiles`, `matchesGlob`, `matchesAny`, `globToRegExp`, `expandBraces`, `toPosix`, `locationAt`, `lineAt`, `columnAt`, `buildLineIndex`, `nodeRange`;
artifact contract types (`Artifact`, `ArtifactKind`, `FieldSpec`, `SubscriptionSelection`, `PaginationSpec`, `RefetchSpec`, `ListSpec`, `LoadingSpec`, `GraphQLValue`, `InputObject`, `CachePolicy`, `DirectiveSpec`, `FragmentSpec`, `ListOperation`) and `version`.

## Diagnostic table as implemented

HV1001 unknown fragment · HV1002 unreachable fragment (+ include-glob hint when there are no operations) · HV1003 anonymous operation · HV1004 duplicate name (with `related`) · HV1005 key a non-embedded type cannot provide · HV1006 fragment cycle (reported once) · HV1007 `graphql.validate` (message prefixed with `file:line:col`) · HV1008 reserved directive set, `@key` in a document, `@cache` on a fragment, `@paginate` in a fragment (names `<F>_Pagination_Query`) · HV1009 two `@paginate` fields · HV1010 ambiguous `.gql` basename · HV1011 `${}` interpolation, two definitions, `<gql>` name/count failure, unresolvable/escaping `src`, non-integer `count`, unbound `graphql` tag (**warning**) · HV1012 list name on two element types · HV1013 `@loading(count:)` on a non-list · HV1014 conflicting mask directives · HV1015 `@key` not a scalar field / two `@key`s (schema-level) · HV1016 unknown list pseudo-fragment · HV1017 `.gql` import outside `include` / with no document · HV1018 `<gql>` name never imported (warning).

## RED → GREEN evidence (vitest, `--project core`)

1. **Extraction, three surfaces** — RED (`/tmp/redcap/01-extract-red.txt`): `7 failed | 0 passed`, e.g.
   `AssertionError: expected [] to deeply equal [ 'SpeciesPreview', 'SpriteInfo' ]` (both script blocks),
   `AssertionError: expected undefined to be 'script'` (`<script setup>` offset),
   `AssertionError: expected undefined to be 'warning'` (unbound tag). GREEN: `Tests 7 passed (7)`.
2. **Diagnostics** — RED (`/tmp/redcap/02-validate-red.txt`): `23 tests | 12 failed`, e.g.
   `AssertionError: expected [] to have a length of 1 but got +0` for HV1004/HV1012/HV1014/HV1017,
   `expected [ …(2) ] to have a length of 1 but got 2` (HV1006 reported twice),
   `expected [ { code: 'HV1007' }, …(10) ] to deeply equal []` (the PoC project: per-document
   `graphql.validate` could not see project-global fragments). GREEN: `Tests 23 passed (23)`.
3. **sha256 rule + byte-exact golden** — RED: hash and golden mismatches
   (`"hash": "f2e3a6…"` vs the emitted hash; `diff /tmp/gold/Info.ts` hunks for missing `__typename`,
   `id`, loading metadata). GREEN after fixes: `Tests 4 passed (4)`, including
   `hashDocument(infoRaw) === f2e3a6dc…` and `hashDocument(spriteRaw) === 24dc3491…` over the exact
   spec bytes (1172 and 112 bytes, trailing newline included) plus `hash(raw) !== hash(raw.trimEnd())`.

## Golden fixtures (`packages/core/test/golden/`)

* `info.raw.txt`, `spriteinfo.raw.txt` — extracted verbatim from spec §3.3/§3.4; both hashes match the
  spec exactly (verified with `sha256sum`, no trimming).
* `tree/**/*.golden` — the whole generated tree (15 files: 7 artifacts, `index.ts`, `runtime/index.ts`,
  `tsconfig.json`, `schema.graphql`, `manifest.json`, `ambient.d.ts`, `graphql/enums.ts`,
  `graphql/inputs.ts`). `SpriteInfo.ts.golden` is **not** byte-identical to spec §3.4: it differs by the
  sanctioned `FragmentRef` runtime-type import, the sanctioned removal of `$key`'s frame discriminant,
  and one undocumented blank line before `SpriteInfo$data` (see `review-slice01-correctness.md` M3).
  Regenerate only explicitly: `UPDATE_GOLDENS=1 vitest run --project core test/golden.test.ts`.
* Determinism: `generate(root, {check:true})` writes nothing, the first `generate` writes files and the
  second writes `[]`, and every on-disk file equals the emitted bytes.

## Gate results

* `moon run core:typecheck` — pass. `moon run core:build` — pass (`dist/index.js`, `dist/index.d.ts`, `dist/sfc.js`).
* `moon run core:test` — 47/47 tests pass, **coverage gate fails**: lines 79.53% / functions 81.41% /
  statements 79.49% / branches 69.06% against 90/90/90/85. Not fixed (see below).
* `moon run core:lint` — **fails**: 87 type-aware errors, dominated by
  `typescript/no-unsafe-type-assertion` (48, mostly `as never` in the printers),
  `typescript/no-unsafe-enum-comparison` (10), `eslint/no-await-in-loop` (10, sequential file writes),
  `eslint/no-shadow`, `unicorn/no-useless-fallback-in-spread`, `typescript/consistent-type-imports`.
  `unicorn/no-array-sort` (32) was fixed by moving to `toSorted()`.
* Full `moon run :lint :typecheck :test :build` therefore fails at `core:lint`; other packages were not
  re-verified after this slice. Build/typecheck of `core` are green.

## Ambiguities (decisions taken)

1. **Runtime contract** — `packages/runtime` is a placeholder mid-edit, so `core` mirrors the §3.2
   artifact types in `src/contract.ts` instead of `import type`ing them. No value import exists and
   `dist` contains no `@houdini-vue/runtime` specifier; switching to a type-only import is a one-file change.
2. **Spec goldens omit imports** — §3.3/§3.4 use `FragmentRef` and `Type$options` without importing them.
   The emitter reproduces the goldens exactly (no `FragmentRef`/enum import), so the generated tree will
   not typecheck under `vue-tsc` until this is amended. Flagged, not silently fixed.
3. **`raw` field order** — `Info.raw` is sorted (`__typename` first, spreads last) while `SpriteInfo.raw`
   is source order with `__typename` appended; both are reproduced exactly (§3.3 vs §3.4/§4.6 disagree).
4. **Key fields are not printed into `raw`** (the `SpriteInfo` golden omits the injected `id`), but they
   are injected into `selection` with `visible: true`.
5. **`keyFieldsForType` filters to fields the type has**, so `SpeciesMove: { keys: ['name'] }` is the
   verified no-op: no HV1005, no key injection. HV1005 fires when a *configured* key names a composite
   field the selection cannot turn into an id; `@key` misuse is HV1015 (schema-level).
6. **`@key` is declared `repeatable` in the index SDL only** so two `@key` directives surface as HV1015;
   the emitted `schema.graphql` uses the spec's declaration.
7. **Own `@loading` ordering** — a field with its own `@loading(count:)` emits `loading`/`visible` before
   `selection` (the golden's `edges`); cascade-only fields emit `selection` first.
8. **Frame rules** — a leaf inside a frame-producing list element (`evolution_chain`) is `kind: 'continue'`;
   in a frame a leaf with no selection is `LoadingType`; `$fragments` values stay `FragmentRef` when the
   frame shows at least one leaf placeholder, else `LoadingType`; the loaded-branch `' $loadingFrame'?: undefined`
   sits on the document's root composite (the fragment object, or an operation's root *field* objects).
9. **`type: "ID"`** is emitted for response keys named `id` while `modifiers` keeps the schema type (golden quirk).
10. **Infinite pagination** is implemented structurally (keyRaw `::paginated`, `updates`) but has no golden;
    `pageSize` defaults to 10 when the field has no integer `first`/`last`.
11. **Abstract selections** — inline fragments are merged into the parent selection; the `%other`
    discriminated-union type generation of §9.2 is not implemented (no abstract selections in the PoC).
12. **`vite`/`cli` surfaces** (`@houdini-vue/core/sfc` subpath) exist as `src/sfc.ts` with an `exports` entry
    and build output, but the Vite/CLI slices are not written here.

## Left out deliberately

Vite plugin/HMR (steps 5–6 of the algorithm), fragment-argument clones (`cloneFragmentName` + `fnv1a32`
implemented, naming reserved), `@mask_disable` field inlining in generated types, `abstractFields`/
`%other` unions, persisted-query manifest, and test coverage of the emitter/printers to the 90% gate.

---

## Continuation (items 1–5)

1. **Lint**: `packages/core/src` is 0 warnings / 0 errors (`moon run core:lint` passed before the final
   test-file pass): `errorMessage()` helper replaced every `(error as Error).message`, `SchemaIndex.fieldType`
   now returns `GraphQLOutputType` (dropping all casts), guarded readers replaced `as never`/`as unknown as`
   in the printers, `Kind`/`OperationTypeNode` enum members replaced string comparisons, `Promise.all`
   replaced every `await` inside a loop (`walkFiles`, `extractProject` via a concurrent `prepareFile`
   phase, `emitProject`, `removeStaleArtifacts`), object spreads moved out of `map` callbacks, `toSorted()`.
2. **Rulings 3 & 4 are implemented**: `$key` no longer carries `' $loadingFrame'`; artifacts emit
   `import type { ... } from '@houdini-vue/runtime'` with only the referenced names plus
   `import type { <Enum>$options } from '../graphql/enums'` and configured scalar modules;
   `graphql()` overloads return `never`. `test/golden.test.ts` writes the tree to a temp dir, symlinks
   the real runtime package and runs the repo's `tsc --noEmit` over it (exit 0), and pins the F4 handoff:
   loaded species and frame both assignable to `SpriteInfo$key`, raw unmasked object not.
3. **Contract**: `src/contract.ts` is now a type-only re-export from `@houdini-vue/runtime`, which is
   declared in `package.json`; `dist` carries no runtime import of it.
4. **Coverage**: reached lines 92.01 / functions 93.33 / statements 91.96 / **branches 83.35** against
   90/90/90/85 with 112 tests, before the final lint pass on test files damaged call sites.
5. **Known damage to fix first**: the last mechanical lint fix on `test/**` stripped trailing arguments
   that were string literals or the identifier `relative` (e.g. `join(root, relative)` → `join(root)`).
   `test/fixtures.ts` was repaired; 34 assertions still fail from the same cause. Revert or repair those
   call sites, then re-run `moon run core:lint core:typecheck core:test core:build`.

---

## Defect fixes (cache-slice review)

### Defect 1 — spread fields are inlined into the parent selection

`ir.ts`: a `FRAGMENT_SPREAD` now adds its `fragments` entry **and** inlines the
fragment's fields at that position (`inlineFragment` → `hideSelection` /
`mergeSelection`). Masking is expressed by `visible`, not by absence:

| Field origin | `visible` |
|---|---|
| the parent's own selection | `true` |
| a spread under masking (default) | `false`, recursively at every depth |
| a spread with `@mask_disable` (or `defaultFragmentMasking: 'disable'`) | `true` (its nested spreads keep their own setting) |
| compiler-injected `__typename`, `pageInfo`/`edges`/`cursor` | `false` |
| compiler-injected key field | `true` (§3.5 and the `$data`/`$result` contract still expose it; this is the one deviation from "all injected fields are invisible" — say the word and I flip it) |

Nested spreads recurse through `buildSelection`, so a fragment that spreads
another one inlines at both depths and emits each spread's own `fragments` entry
at the depth it occurs. `raw` is unchanged: the operation still prints only
`...SpeciesInfo`, and the transitive definitions keep their fields (hashes for
the `raw` strings for `Info`/`SpriteInfo` are byte-identical to the spec's: `f2e3a6dc…`, `24dc3491…`;
the *emitted modules* are not byte-identical to §3.3/§3.4 — see the note under "Golden fixtures").
A cycle cannot recurse forever: `inlineFragment` carries an `inlining` chain
(HV1006 is the real report) and `collectRefs` in `emit.ts` visits each fragment
once.

### Defect 2 — a user-selected `pageInfo` is visible

`ir.ts`'s `buildField` no longer forces `visible: false` for a paginated
`pageInfo`; only the injected one (created when the document does not select it)
and the injected `endCursor`/`startCursor`/`cursor` stay invisible. `hasNextPage`
/`hasPreviousPage` are `visible: true`, so a masked read and `extractPageInfo`
see them.

### New tests (`packages/core/test/fragment-inlining.test.ts`, 10 cases)

masked spread inlined with `visible: false` + `raw` keeps the spread ·
`@mask_disable` visible at every depth · `defaultFragmentMasking: 'disable'` and
`@mask_enable` · two-level spread at both depths · one fragment used twice at
different depths · `$result` excludes masked fields while `$unmasked` includes
them · user-selected `pageInfo` visible / injected `pageInfo` + `cursor`
invisible · `@loading` on a spread plus nested-selection merging · spread inside
a nested list element · **cache round trip with no `registerFragment`**:
`cache.write({ selection: Q.selection, data })` then
`cache.read({ selection: SpeciesInfo.selection, parent: 'Species:1' })` returns
`{ name: 'Bulbasaur', sprites: { front: 'front.png' } }` with `partial: false`,
while the parent's masked read of `Q` has no `name` and does have ` $fragments`.

### Golden diff (unified, `test/golden/tree/**`)

Three artifacts changed; the operation `raw` and every hash are unchanged.

```diff
--- a/artifacts/Info.ts.golden
+++ b/artifacts/Info.ts.golden
@@ -115,6 +115,57 @@   (species.evolution_chain.selection.fields)
                                         "visible": true,
                                     },
+
+                                    "name": {                 // inlined from SpeciesPreview
+                                        "type": "String", "modifiers": "String!", "keyRaw": "name",
+                                        "loading": { "kind": "value" }, "visible": false,
+                                    },
+                                    "pokedexNumber": {         // inlined from SpeciesPreview
+                                        "type": "Int", "modifiers": "Int!", "keyRaw": "pokedexNumber",
+                                        "loading": { "kind": "value" }, "visible": false,
+                                    },
+                                    "sprites": {               // inlined from SpriteInfo (via SpeciesPreview)
+                                        "type": "SpeciesSprites", "modifiers": "SpeciesSprites!",
+                                        "selection": { "fields": { "__typename": …, "front": { …, "visible": false } } },
+                                        "loading": { "kind": "continue" }, "visible": false,
+                                    },
@@ species.selection.fields (tail)
+                                    "sprites": {               // inlined from the direct ...SpriteInfo spread
+                                        "selection": { "fields": { "__typename": …, "front": { "visible": false } } },
+                                        "visible": false,
+                                    },
@@ pageInfo (moves.selection.fields.pageInfo)
-                                        "visible": false,
+                                        "visible": true,
--- a/artifacts/Favorites.ts.golden      (same shape: FavoritePreview's fields inlined, visible false)
--- a/artifacts/SpeciesPreview.ts.golden (SpriteInfo's fields inlined, visible false)
```

`/tmp/info.diff` (259 lines) is the full unified diff of the Info golden; the
tree-wide changes are exactly those three files.

### Corrected `Info.selection.fields.species` excerpt for §3.3/§3.5

```ts
"species": {
    "type": "Species", "modifiers": "Species", "keyRaw": "species(id: $id, delay: 500)", "nullable": true,
    "selection": {
        "fields": {
            "__typename": { "type": "String", "modifiers": "String!", "keyRaw": "__typename" },
            "id":   { "type": "ID", "modifiers": "Int!", "keyRaw": "id", "loading": { "kind": "value" }, "visible": true },
            "pokedexNumber": { "type": "Int", "modifiers": "Int!", "keyRaw": "pokedexNumber", "loading": { "kind": "value" }, "visible": true },
            "name": { "type": "String", "modifiers": "String!", "keyRaw": "name", "loading": { "kind": "value" }, "visible": true },
            "flavor_text": { … "visible": true },
            "favorite": { … "visible": true },
            "evolution_chain": {
                "type": "Species", "modifiers": "[Species!]!", "keyRaw": "evolution_chain",
                "selection": {
                    "fields": {
                        "__typename": { … },
                        "id": { "type": "ID", "modifiers": "Int!", "keyRaw": "id", "loading": { "kind": "continue" }, "visible": true },
                        // inlined from ...SpeciesPreview (masked ⇒ invisible)
                        "name": { "type": "String", "modifiers": "String!", "keyRaw": "name", "loading": { "kind": "value" }, "visible": false },
                        "pokedexNumber": { "type": "Int", "modifiers": "Int!", "keyRaw": "pokedexNumber", "loading": { "kind": "value" }, "visible": false },
                        // inlined from ...SpriteInfo, one level deeper
                        "sprites": { "type": "SpeciesSprites", "modifiers": "SpeciesSprites!",
                            "selection": { "fields": {
                                "__typename": { … },
                                "front": { "type": "String", "modifiers": "String!", "keyRaw": "front", "loading": { "kind": "value" }, "visible": false } } },
                            "loading": { "kind": "continue" }, "visible": false }
                    },
                    "fragments": {
                        "SpeciesPreview": { "arguments": {}, "loading": true },
                        "SpriteInfo": { "arguments": {}, "loading": true }
                    }
                },
                "loading": { "kind": "continue" }, "visible": true
            },
            "moves": {
                … "pageInfo": { … "visible": true }   // user-selected ⇒ visible
            },
            // inlined from the direct ...SpriteInfo spread (masked ⇒ invisible)
            "sprites": { "type": "SpeciesSprites", "modifiers": "SpeciesSprites!",
                "selection": { "fields": { "__typename": { … },
                    "front": { "type": "String", "modifiers": "String!", "keyRaw": "front", "loading": { "kind": "value" }, "visible": false } } },
                "loading": { "kind": "continue" }, "visible": false }
        },
        "fragments": {
            "SpeciesPreview": { "arguments": {}, "loading": true },
            "SpriteInfo": { "arguments": {}, "loading": true }
        }
    },
    "loading": { "kind": "continue" }, "visible": true
}
```

### Gates

* `moon run core:lint core:typecheck core:test core:build --force` — **all four green**:
  130 tests, coverage lines 92.99 / branches 85.27 / functions 94.42 / statements 92.92.
* `moon run :lint :typecheck :test :build --force` — every task green **except
  `vite:lint`** (23 type-aware errors in `packages/vite/test/{hmr,vize,plugin,fixtures}*`,
  e.g. `(error as VizeSeamError).hint`), which belongs to the in-flight vite slice
  and is not touched by this change.
