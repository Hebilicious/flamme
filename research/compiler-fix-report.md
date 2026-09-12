# Compiler fixes for the four Pokedex-exposed defects

Scope: `packages/core/**` only (source, tests, goldens). No runtime/Vue/app changes.
Branch: `slice/contracts`. All gates re-run at `19:30` after the last edit.

| defect | status | fix | test that proves it |
|---|---|---|---|
| 1. Compiler-only directives leak into `raw` | fixed | `ir.ts` prints only `@include`/`@skip` on fields, inline fragments and spreads (`printPassThroughDirectives`, `printSpread`); every other directive stays in the AST for the IR but is stripped from the wire document (spec §7 intro, §7.6) | `directive-stripping.test.ts` (13 tests: one per compiler-only directive, plus `@include`/`@skip` present on field, spread and inline fragment); golden `artifacts/Info.ts.golden` now carries `...MoveDisplay` while the fixture source says `...MoveDisplay @mask_enable` |
| 2. `@paginate` bakes argument literals into `raw` | fixed | new `paginate.ts` plans the four cursor arguments (`first`, `after`, `last`, `before` — the exact shape `cursorHandlers` → `pageRequestVariables` sends). A literal becomes the binding variable's default (`first: 1` → `$first: Int = 1`), a missing argument is bound with no default, a user-written variable (`first: $limit`) is left alone. The variables are declared in the operation header and in `input`, so `marshalInputs` supplies the default. `keyRaw` keeps all four in canonical order (SinglePage) and the `::paginated`/`updates` bookkeeping is untouched, so the **evaluated** key is byte-identical to the old literal form | `pagination-variables.test.ts` (5 tests): the e2e test drives the compiled artifact through the real `cursorHandlers` with a fake transport and asserts request 2 sends the same document text with `after: 'cursor-1'`; IR/plan unit tests cover no-args, literal-default and user-variable fields; `branches.test.ts` updated for the new keyRaw |
| 3. Bare list frame is an object while `$result` types `T[]` | fixed compiler-side (runtime already correct) | §7.2: `@loading(count:)` "makes a list field produce `n` placeholder entries … instead of a single `Pending`", so a list field under a cascade **without** `count` is `kind: 'value'` — one `Pending` — not `kind: 'continue'`. `loadingSpec` now decides this from the field's list depth (the `isFrameList` special case is gone) and `renderField` renders any `kind: 'value'` frame field as `LoadingType`, selection or not (§7.1 "every `kind: 'value'` field is `LoadingType`"). The runtime already returns `PendingValue` for `kind: 'value'`, so no runtime change is needed. No spec edit was needed: §7.3's "gains all four cursor args in canonical order" was wrong before this fix and is true now, so the flatly-wrong literal-`null` wording lives in **§6.8's table row**, which I was told not to edit (see Unresolved) | `loading-frame.test.ts` (IR kind, emitted `$result` frame branch, and a real `loading: true` cache read returning one non-array `Pending` whose `isPending` is true); type pin `loading-frame.test-d.ts` (3 tests, including `@ts-expect-error` for the old array-of-frames shape); goldens `Info.ts.golden` and `Favorites.ts.golden` |
| 4. No ` $fragments` reference on an embedded composite | fixed as diagnosable + documented (markers deliberately NOT re-enabled) | new **HV1023 warning** in `validate.ts` when a fragment spread lands where every concrete type is embedded; it says the data is inlined and no reference is generated, with a hint to give the type a key. Keyed types and interfaces with a keyed implementation are not reported; a non-composite parent (HV1007) is not reported | `validate.test.ts`: the PoC project now yields exactly one HV1023 (for `...MoveDisplay` on `SpeciesMove`) and a new test covers keyed type, keyed interface, embedded interface and non-composite parent; `generate.test.ts` pins the PoC's single warning |

Extra hardening found while implementing item 2: a document that already declares one of the four
cursor names with an incompatible type (`query A($after: Int) { species(id: $after) { moves @paginate … } }`)
would have made the emitted `raw` invalid, so it is now **HV1024** (error).

## Item 1: `Info` raw before → after

Fixture: `packages/core/test/fixtures.ts` `INFO_QUERY` with `...MoveDisplay @mask_enable` (the
operator's repro; `MoveDisplay`'s real defect used `@mask_disable`).

Before (`/tmp/before-info.raw`, captured before the fix; note the directive and the frozen cursors):

```graphql
query Info($id: Int! = 1) {
    species(id: $id, delay: 500) {
        __typename
        evolution_chain {
            __typename
            id
            ...SpeciesPreview
        }
        favorite
        flavor_text
        id
        moves(first: 1, after: null, last: null, before: null) {
            __typename
            edges {
                __typename
                cursor
                node {
                    __typename
                    ...MoveDisplay @mask_enable
                }
            }
            pageInfo {
                __typename
                endCursor
                hasNextPage
                hasPreviousPage
                startCursor
            }
        }
        name
        pokedexNumber
        ...SpriteInfo
    }
}
```

After (`packages/core/test/golden/info.raw.txt`, byte-identical to the emitted `Raw`):

```graphql
query Info($id: Int! = 1, $first: Int = 1, $after: String, $last: Int, $before: String) {
    species(id: $id, delay: 500) {
        __typename
        evolution_chain {
            __typename
            id
            ...SpeciesPreview
        }
        favorite
        flavor_text
        id
        moves(first: $first, after: $after, last: $last, before: $before) {
            __typename
            edges {
                __typename
                cursor
                node {
                    __typename
                    ...MoveDisplay
                }
            }
            pageInfo {
                __typename
                endCursor
                hasNextPage
                hasPreviousPage
                startCursor
            }
        }
        name
        pokedexNumber
        ...SpriteInfo
    }
}
```

A real server now accepts both: no unknown directive, and a second page request sends
`{"first":1,"after":"cursor-1","last":null,"before":null}` against the same document text.

## Item 2: compiled paginated document before → after

Before (whole `moves` field, the paginated document):

```graphql
moves(first: 1, after: null, last: null, before: null) {
```

with `keyRaw = "moves(first: 1, after: null, last: null, before: null)"` and `input.fields = { id: "Int!" }`:
every page request repeated `after: null`.

After:

```graphql
query Info($id: Int! = 1, $first: Int = 1, $after: String, $last: Int, $before: String) {
    species(id: $id, delay: 500) {
        ...
        moves(first: $first, after: $after, last: $last, before: $before) {
```

with `keyRaw = "moves(first: $first, after: $after, last: $last, before: $before)"` and
`input = { fields: { after: "String", before: "String", first: "Int", id: "Int!", last: "Int" },
defaults: { first: 1, id: 1 } }`. `evaluateKey(keyRaw, { id: 1, first: 1 })` still yields
`moves(first: 1, after: null, last: null, before: null)`, so the §6.8 page cache keys and
`cursorHandlers`' `rewriteCursorArgs` behave exactly as before.

## Directive classification (spec §7 intro, each directive's "wire" statement)

| directive | class | in `raw`? | where it is visible |
|---|---|---|---|
| `@loading` | compiler-only | no (was: leaked on spreads) | `enableLoadingState`, `FieldSpec.loading`, `FragmentSpec.loading` |
| `@paginate` | compiler-only | no (never leaked: the printer already dropped field-level directives) | `pagination`, `refetch`, `updates`, `keyRaw`, `directives: [{paginate}]` |
| `@list` | compiler-only | no (never leaked: field-level directive) | `FieldSpec.list`, `filters`, `operations` |
| `@key` | schema-only (a document `@key` is HV1008) | no (never leaked) | `keyFields`, injected key fields |
| `@mask_enable` / `@mask_disable` | compiler-only | no (was: leaked on spreads) | `visible` flags and the ` $fragments` entry |
| `@cache` | compiler-only | no (never leaked: operation header is printed without directives) | `policy`, `partial` |
| `@dedupe` | compiler-only | no (never leaked: operation header is printed without directives) | `pluginData.dedupe` |
| `@prepend` / `@append` | compiler-only | no (was: leaked on spreads) | `operations[].position` |
| `@include` / `@skip` | **wire** (real GraphQL) | **yes** (was: dropped on fields/inline fragments, kept on spreads) | `directives` for read-time evaluation |

## Golden changes (regenerated with `UPDATE_GOLDENS=1` from the emitter, never hand-edited)

| golden | why |
|---|---|
| `tree/artifacts/Info.ts.golden` | item 2: `raw`, `hash`, `keyRaw`, `input.fields`/`defaults`; item 3: frame branch `evolution_chain: LoadingType` (was `ReadonlyArray<{… " $loadingFrame": true}>`); item 1: `...MoveDisplay` has no directive |
| `tree/artifacts/Favorites.ts.golden` | item 3: `favorites` is a bare list, so its frame is `LoadingType` and its element/`id` loading kinds become `value` |
| `tree/index.ts.golden`, `tree/manifest.json.golden` | the `Info`/`Favorites` hashes they embed |
| `test/golden/info.raw.txt` | rewritten from the emitted `raw` (its pinned sha256 in `golden.test.ts` is now `f540c359…`) |
| fixture/tests | `fixtures.ts` adds `@mask_enable` to the `Info` spread so the golden pins directive stripping; `branches.test.ts`, `generate.test.ts`, `validate.test.ts` updated for the new keyRaw/plan and the PoC's one HV1023 |

## Red → green (verified)

Stashing only `packages/core/src` and re-running the new suites shows them failing on the old
compiler and passing on the new one:

```
# with the old core/src (git stash push -- packages/core/src)
× strips @mask_disable on a spread from raw and keeps it in the IR
× strips @mask_enable on a spread from raw and keeps it in the IR
× strips @loading on a spread from raw and keeps it in the IR
× keeps @include and @skip in raw, on fields, spreads and inline fragments
× compiles the cursor arguments as variables with the literals as their defaults
× leaves a user-written cursor variable alone and binds the missing arguments
× sends page two with a non-null `after` through cursorHandlers
× records kind `value` for the list and `continue` for the counted list
× delivers a single Pending the generated type describes, and frames for the counted list
Tests  9 failed | 11 passed (20)   # the three .test.ts suites; loading-frame.test-d.ts stays green (it pins the decision)
```

The five directive cases that pass on the old compiler are the ones that never leaked
(field-level directives and operation headers were already printed without them); the four
spread-wire cases, the pagination cases and both item-3 cases are the regressions this work fixes.
`validate.test.ts`'s HV1023/HV1024 tests fail on the old compiler with "no HV1023 diagnostic".

## Gates (pasted)

```
$ moon run core:lint core:typecheck core:test core:build --force
 core:lint | Found 0 warnings and 0 errors.
 core:lint | Finished in 433ms on 37 files with 229 rules using 22 threads.
 core:build (150ms)
     core:test |  Test Files  20 passed (20)
     core:test |       Tests  200 passed (200)
     core:test | Type Errors  no errors
     core:test |  All files       |   93.72 |    85.85 |   94.86 |   93.71 |
     core:test |  paginate.ts    |     100 |      100 |     100 |     100 |
Tasks: 5 completed
```

Repo-wide `moon run :lint :typecheck :test :build --force`: every project passed except
`vite:lint`, which reports two `typescript(no-unsafe-type-assertion)` errors on lines **added by the
other agent's uncommitted diff** in `packages/vite/test/vize.test.ts:445,482`
(`expect((error as VizeSeamError).message)…`). That file is untouched by this work; `core`,
`runtime`, `vue`, `router`, `cli`, `vite:test/typecheck/build` and `pokedex:*` all pass.
`pokedex:codegen` now prints exactly the HV1023 warning for
`src/pages/SpeciesPage.vue:26:7  HV1023  Fragment "MoveDisplay" is spread on "SpeciesMove" …` and
still exits 0.

## What a user sees for item 4

```
src/routes/[[id]]/+page.gql:16:6 warning HV1023: Fragment "MoveDisplay" is spread on "SpeciesMove", which has no key fields; fragment data on an embedded type is not addressable, so its fields are inlined into the parent's read instead and no " $fragments" reference is generated for it.
  hint: give "SpeciesMove" a key field (schema @key or types: { SpeciesMove: { keys: ["id"] } }) to make the fragment addressable, or keep selecting its fields in the parent
```

The fields are still readable (masked reads inline the spread, unmasked reads show them); only the
fragment-component slot is unavailable, and the warning now says so at the spread.

## Unresolved / for routing

1. **Spec wording.** No §7.3 sentence was flatly wrong (its "gains all four cursor args in canonical
   order" was wrong before this fix — the compiler injected only three, as `null` — and is true
   now), so the spec was **not edited**. Still stale and worth a spec-owner pass: §6.8's SinglePage
   table row ("missing ones as `null`") and the §4.4/§6.10 examples (`"keyRaw": "moves(first: 1,
   after: null, …)"`) describe the frozen-literal form and should say the cursor args are bound to
   the page variables (`$first`/`$after`/`$last`/`$before`, literals as their defaults). The
   *evaluated* key strings in those examples remain correct.
2. **Runtime half of item 3** needs no change: `placeholder()` already returns `PendingValue` for
   `kind: 'value'`, which is exactly what the corrected type promises (verified by a real
   `cache.read({ loading: true })` in `loading-frame.test.ts`).
3. **User-bound cursor variables.** A document that writes `moves(first: $limit)` keeps its own
   binding, so the runtime's `first`/`last` values cannot vary that argument (forward paging still
   works through the injected `after`; a backward page would keep the user's `first`). Renaming to
   the canonical names is the workaround; making it an error would break valid documents, so it is
   documented rather than diagnosed.
4. **`IrDocument.lists` is always empty** (a pre-existing gap: nothing pushes to `state.lists`), so
   `manifest.json`'s `lists` never reflects `@list`. Unrelated to these four defects; tests assert
   `selection.list` instead. Worth a follow-up.
5. **Frames of a bare list lose per-element `FragmentRef`s.** With item 3 a bare list frame is one
   `Pending`, so a child `$key` cannot be handed a not-yet-loaded list element (there is no element
   to hand it). `@loading(count: n)` remains the way to get renderable list frames.
