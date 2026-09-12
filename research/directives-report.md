# `@required`, `@when` and `@when_not` — implementation report

Scope: `packages/core/src/{schema,validate,ir,emit}.ts`, `packages/runtime/src/{artifact,directives,required,reader}.ts`,
`packages/runtime/src/cache/{read,write}.ts`, tests and goldens. Commit `c912471`
(`feat(core,runtime): implement @required, @when and @when_not`). No `docs/**` or `spec/**` file was touched.

Gate (orchestrator run): `moon run :lint :typecheck :test :build --concurrency 2 --force` → 30/30 tasks,
core 271 tests, runtime 430 tests. My own runs of the same tasks before hand-off were equally green;
the counts below are from those runs.

`SUPPORTED_DIRECTIVES` is now
`loading, paginate, list, mask_enable, mask_disable, cache, dedupe, prepend, append, required, when, when_not`.
`RESERVED_DIRECTIVES` lost exactly `required`, `when`, `when_not` and keeps the other 15 names.

---

## 1. `@required`

### Where it may appear

`FIELD` and `FRAGMENT_SPREAD`. Declared in the generated schema as
`directive @required on FIELD | FRAGMENT_SPREAD` (Houdini's SDL is `FIELD` only; the spread form is ours),
so a bad location (`QUERY`, inline fragment, …) is `FLM1007` from `graphql.validate` with no hand-written rule.

### Artifact / IR

- A field with `@required`: `FieldSpec.required = true`, and `nullable` is **omitted** even when the schema
  type is nullable. Same for every field a `@required` spread contributes: `inlineFragment` marks each
  contributed top-level field through `asRequired` (`{ ...spec, required: true }`, `nullable` dropped), and
  `mergeFieldSpec` lets the claim win over a nullable occurrence of the same response key.
- Bubbling ("nullability bubbles up to the nearest nullable ancestor"), one level, on the field whose
  selection **directly** contains a required field: that field gets `nullable: true` forced, even when the
  schema type is non-null (`selectionHasRequiredChild`). Example from the test fixture:
  `edges: [SpeciesEdge!]!` whose `cursor`/`node` are `@required` becomes `ReadonlyArray<…> | null`, while
  `pokemon: SpeciesConnection!` (no required direct child) stays non-null.
- Abstract parent: the same field additionally gets `abstract == true` … `abstractHasRequired: true`
  when its selection (own fields or an `abstractFields` branch) has a required direct child.
- No new `FieldSpec` member was invented; the two reserved members are now populated.

### Generated types (`packages/core/src/emit.ts`)

- `renderFieldType` computes `outermostNullability(field)`: `non-null` for `required: true`, `nullable` for
  `nullable: true`, otherwise the schema type string. `applyWrappers` applies the override at depth 0 only,
  so list-element positions keep the schema modifiers. Result: a required `cursor: String` renders
  `readonly cursor: string;`; its parent renders `… | null`.
- A `@required` field inside a masked spread is `visible: false`, so the strongest visible effect of the
  spread form is that parent's forced `| null` (and the non-null field in `$unmasked`, which inlines the
  spread).

### Runtime (`packages/runtime/src/cache/read.ts` and `required.ts`)

- A record read carries a `cascaded` flag. When one of the record's own `required` fields is **missing or
  null**, `state.partial = true`, `warnRequiredMissing(recordId, name)` runs through `dev.ts`'s `devWarn`
  (DEV-only, never throws, no dedupe), and the record's value becomes null.
- The null then stops or climbs per the enclosing spec: a nullable position stores `null`; a non-null
  position sets the parent's `cascaded` flag and climbs again. In practice the compiler has already made
  the direct parent nullable, so the null normally lands there.
- List/list-of-records/inlined composites: one cascading element nulls the whole field value (never a lone
  `null` inside a non-null element type); an abstract field with `abstractHasRequired` keeps its slot but
  reads as the poison object `{ __typename: REQUIRED_MISSING_TYPENAME }` with
  `REQUIRED_MISSING_TYPENAME = "@required field missing; don't match this"` exported from `@flamme/runtime`.
- A **masked** read skips invisible required fields (`visible !== true`), so no cascade and no `partial`
  from a field the reader cannot see; an unmasked read of the same selection does cascade.
- `partial` is the machine-readable signal; the DEV warning is the human one. `@cache(partial: true)` /
  `config.partial` still suppresses the flag through `reportPartial`, as before.

### Misuse diagnostics

| Situation | Code |
|---|---|
| `@required` on a field whose schema type is already non-null | `FLM1011` **warning**, message `@required has no effect on "x": T.x is already non-null.` |
| `@required` on a generated list pseudo-fragment spread (`...Fav_insert @required`) | `FLM1008`, message says list operations are reserved and the spread's fields are not selected |
| `@required` on a query/mutation/definition or a field-less location | `FLM1007` (SDL locations) |

## 2. `@when` / `@when_not`

### Where they may appear

`FRAGMENT_SPREAD` only, and only in an **operation** document. Schema declarations:
`directive @when(argument: String!) on FRAGMENT_SPREAD` and the same for `@when_not`
(each also excludes `FIELD`, so `name @when(argument: "x")` is `FLM1007`).
`@when(argument: "isLoggedIn")` means "include when `$isLoggedIn` is `true`"; `@when_not` inverts it
(anything that is not the boolean `true` satisfies `@when_not`, including a variable the caller omitted).

### Artifact / IR

- Spread metadata: the spread's `fragments` entry (masked spreads only, because `@mask_disable` writes no
  entry by design) gains `when: readonly WhenCondition[]` with `WhenCondition = { variable: string; polarity: boolean }`.
  `polarity: true` is `@when`, `false` is `@when_not`; several entries on one entry are a disjunction, and an
  unconditional occurrence of the same fragment clears `when`.
- Field metadata: every field the spread contributes gets a `directives` entry
  `{ name: 'when' | 'when_not', arguments: { argument: { kind: 'StringValue', value: <variable> } } }`
  (the existing `DirectiveSpec` shape; no new member). Two conditional spreads contributing the same
  response key merge to the union of their conditions; a field that is also selected without a condition
  keeps no `when` at all. `@include`/`@skip` stay conjunctive filters; `when` entries are the disjunction.
- `raw`: the directive name and its string argument never reach the wire, but the variable must be *used* by
  the document (GraphQL's "all variables used" rule rejects a declaration the document never mentions, and
  `graphql.validate` cannot see a string argument as a use). The printer therefore emits the equivalent
  standard condition: `...F @when(argument: "x")` prints as `...F @include(if: $x)`,
  `@when_not(argument: "x")` as `...F @skip(if: $x)`. This also means the server fetches exactly the
  selection the client keeps. `collectConditionalVariables` drops the resulting false-positive
  "Variable is never used" `FLM1007` for those names.
- ` $fragments` and the `fragments` map: the marker entry stays **unconditional**; only the spread's fields
  are gated. The reference points at the parent record, which exists either way, and the child's `$key` is a
  required-property shape, so making the entry optional would break `useFragment(Child, parent)` even when
  the condition holds. A child read of an excluded spread therefore reports `partial: true` with the fields
  absent.

### Generated types

A field that carries a `when`/`when_not` directive is emitted optional (`?`), exactly like
`@include`/`@skip`. For a default masked spread that is only visible in `$unmasked`; with `@mask_disable`
it is visible in `$result`. The marker shape is unchanged.

### Runtime

- Read: `isIncluded(spec, variables)` (now in `packages/runtime/src/directives.ts`, shared with the writer)
  treats `when`/`when_not` like `include`/`skip`: an excluded field is skipped before the value walk, so it
  is **absent, not null**, and it contributes no subscription ref.
- Write (`cache/write.ts`): the same `isIncluded` gate on `selection.fields`, plus `whenSatisfied` on the
  `fragments` map entry, so a payload that still carries the fields (a different variable set, an optimistic
  layer, or a server that ignores the printed condition) cannot store them. `reader.ts`'s
  `writeNestedRecords` pass applies the same gate so nested records cannot reappear through the back door.
- A fragment read through an excluded spread's reference reads the record's own selection and reports
  `partial: true` with the fields absent.

### Misuse diagnostics

| Situation | Code |
|---|---|
| `argument:` missing or not a string literal | `FLM1011` |
| `argument:` names a variable the operation does not declare | `FLM1011` |
| `argument:` names a variable declared as anything but `Boolean`/`Boolean!` | `FLM1011` |
| `@when` and `@when_not` on one spread | `FLM1008`, message starts `Conflicting …` |
| `@when`/`@when_not` on a generated list pseudo-fragment spread | `FLM1008`, message mentions the list operation |
| `@when`/`@when_not` inside a fragment definition | `FLM1008`, because a fragment's own read has no operation variables (see open risks) |
| `@when` on a field or operation | `FLM1007` (SDL locations) |

## 3. Item 3 of the brief: nothing else was implemented

`@parentID`, `@listID`, `@includeListID` and `@endpoint` stay reserved, with concrete reasons:

- `@parentID`/`@listID`: `ListOperation` has no `parentID`/`listID` member and `ListManager` has no opaque
  list ids, so recording the directive would be metadata nothing honours.
- `@includeListID`: `ListSpec.includeListID` exists but nothing reads it; Houdini's behaviour (attach
  `__id` to the list value, key `listsByOpaqueID`) has no counterpart here.
- `@endpoint`: needs the progressive-enhancement runtime (form id, redirect parsing, multipart, field
  allowlist); no runtime consumer exists.
- Also untouched, per the brief: `@defer`, `@stream`, `@arguments`/`@with`, `@plural`, `@refetch`,
  `@refetchable`, plus `@optimisticKey`, `@session`, `@componentField`, `@allLists`, `@listTarget`,
  `@__runtimeScalar`.

## 4. Docs contract (ready to paste)

### 4a. `docs/directives.md` — replace the compiler-directive bullet (lines 5–7)

```markdown
- **Compiler directives**, which it consumes and strips from the artifact's `raw`:
  `@loading`, `@paginate`, `@list`, `@mask_enable`, `@mask_disable`, `@cache`, `@dedupe`, `@prepend`,
  `@append`, `@required`, `@when`, `@when_not`.
```

### 4b. `docs/directives.md` — append to the declared-definitions block (after line 32, `directive @append`)

```graphql
directive @required on FIELD | FRAGMENT_SPREAD
directive @when(argument: String!) on FRAGMENT_SPREAD
directive @when_not(argument: String!) on FRAGMENT_SPREAD
```

### 4c. `docs/directives.md` — three new rows for the Reference table (insert after the `@append` row)

```markdown
| `@required` | none | field, fragment spread | Makes a nullable field non-null in the generated types and writes `FieldSpec.required: true`. The field whose selection directly holds a required field is written `nullable: true` (plus `abstractHasRequired: true` when it is abstract), so the null a missing value produces lands on a nullable parent instead of inside a non-null type. On a spread, every field the spread contributes is marked. At read time a null or missing required field nulls that parent, reports `partial: true` and warns in DEV. | `FLM1011` (warning), `FLM1008`, `FLM1007` |
| `@when` | `argument: String!` | fragment spread (operations only) | The spread's fields are in the selection only when the named boolean variable is `true`. Recorded as `when: [{ variable, polarity: true }]` on the spread's `fragments` entry and as a `when` directive on every field it contributes; those fields are emitted optional (`?`). The writer stores them only when the condition holds and the reader returns them absent rather than null. `raw` prints the equivalent `@include(if: $<variable>)`, so the server fetches the same selection. | `FLM1011`, `FLM1008`, `FLM1007` |
| `@when_not` | `argument: String!` | fragment spread (operations only) | The inverse of `@when`: the fields are in the selection when the variable is not `true` (an omitted variable counts as false). `raw` prints `@skip(if: $<variable>)`. | `FLM1011`, `FLM1008`, `FLM1007` |
```

Optional details-section additions (place after the `@prepend`/`@append` details, before `@include`):

````markdown
### `@required`

```graphql
query Info($id: Int!) {
  pokemon(first: 1) {
    edges {
      cursor @required
      node @required {
        id
      }
    }
  }
}
```

- The directive only removes nullability, so on a field the schema already types non-null it is a warning
  (`FLM1011`) and does nothing. It does not reach list elements: `[T] @required` makes the list non-null,
  not its elements.
- The compiler marks the field that holds the selection nullable, because that is where the runtime puts the
  null. The generated type therefore reads `edges: ReadonlyArray<{ cursor: string; node: { id: number } }> | null`.
- At runtime a null or missing required field makes that parent null, sets `partial: true` and logs a
  DEV warning naming the field and record. An abstract parent with `abstractHasRequired` reads as
  `{ __typename: "@required field missing; don't match this" }` (`REQUIRED_MISSING_TYPENAME`) instead of
  being nulled, so one branch cannot discard the others' data.

### `@when` and `@when_not`

```graphql
query Info($id: Int!, $isLoggedIn: Boolean!) {
  pokemon(first: 1) {
    edges {
      ...EdgeCursor @when(argument: "isLoggedIn")
      ...EdgeNode @when_not(argument: "isLoggedIn")
    }
  }
}
```

- The argument is a **string naming a variable**, not a variable reference, so the variable may be declared
  and otherwise unused; the compiler still rejects a name the operation does not declare, or one that is not
  a `Boolean`.
- The directive is stripped from `raw`, but `raw` prints `@include(if: $isLoggedIn)` / `@skip(if: $isLoggedIn)`
  in its place so the wire document stays valid and the server applies the same condition.
- The condition is re-evaluated at read time against the read's variables, which is what makes one artifact
  serve several variable sets: an excluded field is absent (not null) and is not subscribed to. A conditional
  spread still writes its ` $fragments` entry, so a child fragment read of an excluded spread reports
  `partial: true` with its fields absent.
- A spread inside a fragment definition is rejected (`FLM1008`): a fragment's own read has no operation
  variables to evaluate the condition with. Put the conditional spread in the operation.
````

### 4d. `docs/directives.md` — replace the reserved list (lines 240–242)

```markdown
`@plural`, `@refetch`, `@refetchable`, `@arguments`, `@with`, `@optimisticKey`, `@listID`,
`@parentID`, `@includeListID`, `@allLists`, `@listTarget`, `@endpoint`, `@session`,
`@componentField`, `@__runtimeScalar`.
```

(`@required`, `@when` and `@when_not` are removed from it.)

### 4e. `docs/limitations.md` — rows to remove / rewrite

- **Remove** the row at line 16 (`| @required and @when | Reserved. Both are FLM1008, … |`). It is now stale.
  If the page wants a replacement, use a "Landed" row such as:

```markdown
| `@required`, `@when` / `@when_not` | Implemented. | `@required` is a type-level non-null assertion whose
  null bubbles to the marked nullable parent; `@when`/`@when_not` gate a spread's fields on a boolean
  variable at read time. See [directives.md](directives.md). |
```

- **Rewrite** the row at line 51 (`| FieldSpec.required, FieldSpec.abstractHasRequired, FieldSpec.optimisticKey, ListSpec.includeListID | …`) to:

```markdown
| `FieldSpec.optimisticKey`, `ListSpec.includeListID` | Declared and documented as reserved for `@optimisticKey` and `@includeListID`, both of which are `FLM1008`. They are never `true` in v1. `FieldSpec.required` and `FieldSpec.abstractHasRequired` are now written by `@required`. |
```

- Line 18 (`| Reserved directives | The set in directives.md is rejected with FLM1008. |`) stays true for the
  remaining set and needs no edit.
- `docs/api-reference.md` and the generated `docs/site/dist/*` are regenerated from the pages above; no
  hand edit should be needed beyond rebuilding the site.

## 5. RED → GREEN evidence

### `@required` and `@when` — core (`moon run core:test --concurrency 2`)

RED, before the implementation existed (directives still reserved, `FragmentSpec.when` absent):

```text
core:test |  Test Files  3 failed | 26 passed (29)
core:test |       Tests  22 failed | 244 passed (266)
core:test | Type Errors  no errors
core:test |      Errors  2 errors
core:test | TypeCheckError: Property 'when' does not exist on type 'FragmentSpec'.
 ❯ packages/core/test/when-directive.test.ts:146:49
```

and, from the same RED loop, the diagnostic that proves the directives were rejected:

```text
core:test | AssertionError: expected 'Directive "@when" is not supported by…' to contain 'list operation'
core:test | Expected: "Conflicting"
core:test | Received: "Directive "@when" is not supported by flamme 0.x; it is reserved (see spec/spec.md §7.11). Directive "@when_not" is not supported by flamme 0.x; it is reserved (see spec/spec.md §7.11)."
```

(The same RED loop also surfaced fixture mistakes of mine — `power` is not a `Species` field, two fragments in
one document, an unused `$id` — which I fixed while iterating; the final test files are the ones listed below.)

GREEN after the implementation:

```text
core:test |  Test Files  29 passed (29)
core:test |       Tests  271 passed (271)
core:test | Type Errors  no errors
```

### `@required` and `@when` — runtime (`moon run runtime:test --concurrency 2`)

RED, before the runtime changes:

```text
     Test Files  3 failed | 34 passed (37)
          Tests  14 failed | 416 passed (430)
     Type Errors  no errors
         Errors  6 errors
TypeCheckError: Object literal may only specify known properties, and 'when' does not exist in type 'FragmentSpec'.
 ❯ packages/runtime/test/when.test.ts:154:55
FAIL  |runtime| packages/runtime/test/required.test.ts > @required — a missing or null field nulls the enclosing object > is observable, partial, and warned about in DEV
AssertionError: expected undefined to be null
```

GREEN after:

```text
runtime:test |  Test Files  37 passed (37)
runtime:test |       Tests  430 passed (430)
```

## 6. Goldens (`UPDATE_GOLDENS=1 moon run core:test --concurrency 2`)

Two files changed, both because the compiler's merged SDL gained the three declarations:

- `packages/core/test/golden/tree/schema.graphql.golden` (+3 lines):
  `directive @required on FIELD | FRAGMENT_SPREAD`,
  `directive @when(argument: String!) on FRAGMENT_SPREAD`,
  `directive @when_not(argument: String!) on FRAGMENT_SPREAD`.
- `packages/core/test/golden/tree/manifest.json.golden`: `schemaHash`
  `f02adcc8bdd0784d12992de37507b0c61669616ab785ccb4851d6ae582ee2d92` →
  `2b1667822bbdc77cca28c96c8d1f8deb8d5479bb44399855f0e6b1a228bdc6c6`.

No artifact golden changed: the PoC documents do not use the new directives, so their `selection` and `raw`
hashes are untouched. (The update run itself reported a vitest worker-start timeout for `extract.test.ts`;
that is this host's known parallel-worker flake, and the immediately following non-update run was green.)

## 7. Type-level proof

- `packages/core/test/required.test-d.ts` — tests `a @required field is non-null, so a null check can never be
  true`, `the direct parent of a required field is nullable, because the runtime nulls it`,
  `a field without @required keeps its schema nullability`. TypeScript permits `x === null` even for a
  non-null type, so "rejects a null check" is asserted as the narrowing: inside `if (field === null)` the
  value is `never` for a required field and `null` for its marked parent, plus `expectTypeOf` equality and a
  `@ts-expect-error` that the parent is *not* assignable to the non-null list type (an unused suppression is
  itself a compile error).
- `packages/core/test/when.test-d.ts` — test `a conditional field is optional in the generated type`.
- `packages/core/test/required-directive.test.ts` — test `compiles an emitted tree where a required field
  narrows to never and its parent to null` runs the real `tsc` over the **emitted** tree and a check file with
  those same assertions, so the generated artifact module itself is what proves the types.
- Supporting compiler/runtime test names: `@required — compiler > records required: true and drops the field
  nullability`, `… > makes the direct parent nullable so the null has somewhere to land`, `… > marks every
  field a @required spread contributes`, `… > emits abstractHasRequired for an abstract parent with a required
  child`, `… > nulls the enclosing list, reports partial and warns when the field is missing`,
  `… > poisons an abstract parent instead of nulling it`; `@when / @when_not — compiler > records the variable
  and polarity on the spread and on the fields it contributes`, `… > renders a conditional field optional,
  because it may be absent`, `… > keeps a field unconditional when it is also selected without a condition`;
  runtime `@required — … > is observable, partial, and warned about in DEV`, `… > is skipped by a masked read
  of an invisible required field`, `… > nulls the nullable list whose non-null element holds the required
  field`; `@when — the write path stores the spread only when the variable says so` (4 tests),
  `@when — the read path returns the fields absent, not null` (3 tests),
  `@when — writeDocument honours the same gate`.
- The `directive-stripping.test.ts` cases `@required on a field`, `@required on a spread`, `@when on a spread`,
  `@when_not on a spread` extend the existing strip-from-`raw` test to the new directives.

## 8. Left reserved, and what I am not confident about

Reserved and untouched: `@plural`, `@refetch`, `@refetchable`, `@arguments`, `@with`, `@optimisticKey`,
`@listID`, `@parentID`, `@includeListID`, `@allLists`, `@listTarget`, `@endpoint`, `@session`,
`@componentField`, `@__runtimeScalar` (reasons in §3).

Open risks, in the order I would want them reviewed:

1. **`@when` inside a fragment definition is rejected (`FLM1008`).** A fragment's own read evaluates
   conditions against the reference's `variables`, which are the spread's fragment arguments (today always
   `{}`), so the child read cannot see the operation's variable and would drop the fields even when the
   condition holds. Supporting it needs the reference to carry the condition values, i.e. a
   `FragmentReference` shape change; rejecting it keeps the runtime honest in the meantime.
2. **The ` $fragments` marker is not conditional.** The entry is still promised when the condition is false,
   so a child read reports `partial: true` with the fields absent rather than a missing reference. The
   alternative (an optional marker entry, `readonly Name?: FragmentRef`) would make
   `useFragment(Child, parent)` a type error even when the condition holds, because `$key` is a
   required-property shape. This is a deliberate trade-off and the one place a reviewer might choose
   differently.
3. **Bubbling is one level.** Only the field whose selection directly holds a required field is marked
   nullable; nothing walks further up, because the null stops at the first nullable position the compiler
   created (matching the runtime rule). A required field inside a list element nulls the whole list field
   value rather than one element: coarse, but always consistent with the emitted type; if the list field is
   non-null the null climbs to its parent.
4. **A child fragment cannot see a spread-level `@required`.** The fragment artifact is shared, so its own
   `$data` keeps the schema's nullability; only the parent's selection carries the claim (visible in
   `$unmasked` and in the parent's forced `| null`). Same boundary as (1).
5. **The DEV warning has no dedupe.** Every read (including every subscription re-read) that hits a null or
   missing required field logs again. `partial: true` is the stable signal.
6. **`partial` can be suppressed.** `@cache(partial: true)` / `config.partial` still wins through
   `reportPartial`, so a document that opts into partial data sees neither the flag nor an error; only the
   DEV warning remains.
