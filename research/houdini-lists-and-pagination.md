# Houdini lists, connections and pagination: exact semantics for a Vue port

Revision studied: `HoudiniGraphql/houdini` @ `73f713c01192f5bdf60fc2a69868fa2a24dddae2` ("📦 Release latest versions (#1748)", 2026-09-12), shallow clone at `/tmp/houdini-src/hou`. Docs source is `/tmp/houdini-src/hou/docs`; published pages are `https://houdinigraphql.com/react/v2/...` and `https://houdinigraphql.com/svelte/v3/...`.

Every claim below carries a `path:line` relative to that clone, a repo path relative to `/home/heb/GitHub/houdini-vue`, or a URL. `Unverified` means the reachable evidence does not settle the claim, and the line says what would settle it.

Companion notes: `research/houdini-architecture.md` (the artifact format and cache, at revision `00402734`), `research/parity-matrix-facts.md` (the parity matrix), `research/pokedex-example-spec.md` (what the Pokedex exercises).

---

## 0. Five corrections to the existing notes, up front

The repository's notes are wrong or incomplete on five load-bearing points. The Houdini sources contradict them.

1. **There is no `List:<name>` record in Houdini, and no synthetic list record of any kind.** `research/parity-matrix-facts.md:227-231` describes `@list` as registering "the field's value as a named list in the cache", which is right, but the membership store is the list field's own cached value, not a separate record: `ListManager.lists` is `Map<listName, Map<parentID, ListCollection>>` (`packages/houdini/src/runtime/cache/lists.ts:28`) and a list instance is a `{recordID, key}` pair (`lists.ts:116-165`). Flamme's `List:<name>` record (`packages/runtime/src/cache/lists.ts:16-25`) is a different design, not a port of Houdini's.

2. **`@paginate` on an operation does NOT generate a `<Query>_Pagination_Query`.** That companion document exists only for fragments (`packages/houdini-core/plugin/lists/paginationDocuments.go:566-591`: `if list.DocumentType == "fragment"` then `processFragmentPagination`, else "for queries, process pagination in-place"). Operation-level pagination rewrites the original document in place and the artifact is its own refetch artifact. `packages/houdini-react/package/vite/transform.ts:62-80` says it outright: `<name>_Pagination_Query` is used only when `artifact.kind !== ArtifactKind.Query`; "query pagination uses itself as the refetch artifact". `research/parity-matrix-facts.md:242-243` states the companion `_Pagination_Query` document is generated (implying generally), and `docs/directives.md:133-134` in this repo ties the name to fragments only, which is the correct half.

3. **`@when` / `@when_not` take arbitrary key/value arguments compared against the `@list` field's own arguments.** They are not boolean-variable gates. SDL: `directive @when on FRAGMENT_SPREAD` with no declared arguments (`packages/houdini-core/plugin/schema/generateDefinitions_test.go:96-100`, writer `packages/houdini-core/plugin/schema/write.go:800-826`). A usage looks like `...All_Items_insert @when_not(completed: true)` (`docs/shared/_partials/list-operations.mdx:193`). The compiler turns each argument into a filter entry (`packages/houdini-core/plugin/documents/artifacts/selection.go:1572-1606`, serialized at `:1522-1528`), the runtime resolves variable references and compares with `deepEquals` against the list's stored `filters` (`packages/houdini/src/runtime/cache/index.ts:1821-1838`, `packages/houdini/src/runtime/cache/lists.ts:524-553`). Flamme's `@when(argument: String!)` (`docs/directives.md:41-42`) is a different feature that reuses the name. The Houdini docs partial at `docs/shared/_partials/list-operations.mdx:193` matches the compiler; the SDL in the same repo does not declare the argument, so the SDL is the odd one out.

Two more divergences worth naming before the feature list, because they change what a port must do:

4. **Houdini rejects `@list` and `@paginate` on the same field** (`packages/houdini-core/plugin/lists/validate.go:195-204`). `@paginate` carries a `name:` argument (`packages/houdini-core/plugin/schema/generateDefinitions_test.go:66`) that registers the connection for list operations. Flamme's `@paginate(mode: PaginateMode = SinglePage)` has no `name` (`docs/directives.md:29`).

5. **`defaultPaginateMode` defaults to `Infinite` in Houdini, not `SinglePage`.** `packages/houdini/src/lib/project.ts:29` and `packages/houdini/src/lib/database.ts:603` both default to `'Infinite'`, and the compiler falls back to it when `mode` is absent (`packages/houdini-core/plugin/lists/validate.go:817, 831-833`). Flamme defaults to `SinglePage` (`packages/core/src/config.ts:343`). Every bare `@paginate` in Houdini's own tests and e2e suite (`e2e/kit/src/routes/pagination/query/forward-cursor/+page.ts:6`, `e2e/kit/src/routes/pagination/fragment/forward-cursor/+page.svelte:15`) therefore means Infinite.

---

## 1. `@list(name:)` on a connection field

### What it does

Marks a list or connection field so that mutations can insert into, remove from, toggle, upsert or update records in it by name. The cache updates immediately on the client, without a refetch (`docs/shared/_partials/list-operations.mdx:72`).

### Exact syntax

SDL (`packages/houdini-core/plugin/schema/generateDefinitions_test.go:62-63`, writer `packages/houdini-core/plugin/schema/write.go`):

```graphql
"""@list is used to mark a field for the runtime as a place to add or remove entities in mutations"""
directive @list(connection: Boolean, name: String!) on FIELD
```

`name` is required by the SDL and has no default (`packages/houdini-core/plugin/schema/write.go:534-539`, `packages/houdini-core/plugin/schema/statements.go:114-124`). `connection` is declared and **ignored**: connection-ness is computed from the schema (`(b.type_modifiers NOT LIKE '%]%') AS connection`, `packages/houdini-core/plugin/lists/validate.go:744`) and no SQL reads a `connection` directive argument. `@list(connection: true)` is accepted and has no effect.

Directive locations are declared but **not enforced**: `directive_locations` rows are read only to print the SDL (`packages/houdini-core/plugin/schema/generateDefinitions.go:129-135`) and no rule validates a user document's directive locations. So `@list` works on a field in a query, mutation, subscription or fragment; a list inside a fragment is legal (`packages/houdini-core/plugin/validate_test.go:1488-1492`).

A `@list` with no `name` gets no diagnostic: only unknown arguments are checked (`packages/houdini-core/plugin/documents/validate.go:1373-1444`) and the missing-required-argument rule runs against field arguments, not directive arguments (`:965-1021`). An empty name is filtered out downstream (`insertOperations.go:229`, `selection.go:1336`), so the list is silently dropped. The comment at `packages/houdini-core/plugin/lists/validate.go:468` claims "name must be a static argument (it can't be a variable)", but nothing enforces it either; a variable is read as its raw text (`validate.go:502, 642`). `Unverified`: whether a real `houdini generate` run reports anything for `users @list { id }`; settled by running codegen on it.

```graphql
query AllItems {
	items @list(name: "All_Items") {
		id
	}
}
```

Config, both read from `projectConfig` (`plugins/config.go:18-19, 127-128`):

| Key | Type | Default | Source |
|---|---|---|---|
| `defaultListPosition` | `'append' \| 'prepend'` per the TS type; docs say `"first" \| "last"`; DB CHECK is `APPEND`/`PREPEND` | `null` (compiler then falls back to `"last"`) | `packages/houdini/src/lib/config.ts:88-90`, `packages/houdini/src/lib/database.ts:71`, `docs/shared/01-core/01-config.mdx:51`, `packages/houdini-core/plugin/documents/artifacts/selection.go:1642-1646` |
| `defaultListTarget` | `'all' \| null` per the TS type; docs say `"all"`; DB CHECK is `ALL`/`NULL` | `null` | `packages/houdini/src/lib/config.ts:95`, `packages/houdini/src/lib/database.ts:72`, `packages/houdini-core/plugin/lists/validate.go:488` |

`defaultListTarget: 'all'` makes every generated list operation behave as if `@allLists` were written on it (`packages/houdini/src/lib/config.ts:93-94`) and short-circuits the `@parentID` validation entirely (`packages/houdini-core/plugin/lists/validate.go:487-490`).

**Four sources disagree about these two values.** Docs say `"first"`/`"last"` and default `"first"` (`docs/shared/01-core/01-config.mdx:49-51`); the TS type says `'append'`/`'prepend'` with default `append` (`packages/houdini/src/lib/config.ts:88-95`); the SQLite column is `default_list_position TEXT CHECK (default_list_position IN ('APPEND', 'PREPEND'))` (`packages/houdini/src/lib/database.ts:71`, `plugins/tests/schema.sql:61`) and `default_list_target ... IN ('ALL','NULL')` (`database.ts:72`); and the writer copies the config value verbatim with no case normalization (`database.ts:601`). The compiler then does `position := config.DefaultListPosition; if position == "" { position = "last" }` (`selection.go:1642-1646`) and the runtime does `operation.position || 'last'` and `applyUpdates: [where === 'first' ? 'prepend' : 'append']` (`packages/houdini/src/runtime/cache/index.ts:1060, 1084, 1110`; `packages/houdini/src/runtime/cache/lists.ts:394`). Only `"last"` is proven by a golden test, which sets `config.DefaultListPosition = "last"` (`selection_operations_test.go:2157-2224`). Any value other than exactly `'first'` behaves as append. `Unverified`: which spelling a real project must use, and whether any of the four is enforced at the point it would matter; settled by running `houdini generate` with `defaultListPosition: 'append'` and reading the emitted `operations[].position`, and with `'first'` and reading whether the config write or the CHECK rejects it.

### The generated artifacts

The compiler generates **real internal fragment documents**, not just artifact metadata. `packages/houdini-core/plugin/lists/insertOperations.go:285-335` inserts one `documents` row per suffix, `kind='fragment'`, `type_condition` = the list's element type, `internal=true, visible=false, generated=true` (statement at `insertOperations.go:149-160`), copies the `@list` field's whole subselection into it, and records a dependency on the declaring document:

```
<List>_insert   on <ElementType>
<List>_toggle   on <ElementType>
<List>_upsert   on <ElementType>
<List>_update   on <ElementType>
```

They are printed into the project's `graphql/documents.gql` (`packages/houdini-core/plugin/schema/generateDefinitions.go:245-292`, SQL filter `internal = true AND visible = false` plus the name pattern at `:254-267`), golden `fragment Friends_insert on User { id }` and its siblings (`packages/houdini-core/plugin/schema/generateDefinitions_test.go:176-196`). They also appear in the artifact's `raw` text and as a `fragments` entry on the field (`packages/houdini-core/plugin/documents/artifacts/selection_operations_test.go:203-207, 254-258`).

`<List>_remove` is generated separately with **only the key fields plus `__typename`**, not the list field's selection (`insertOperations.go:470-499` selects the type's keys, defaulting to `projectConfig.DefaultKeys` at `:516`; the fragment is inserted at `:537-542` and one selection row per key at `:561-589`).

`<Type>_delete` is not a fragment at all: it is a generated internal **directive** named after the element type, inserted once per type that has any list (`insertOperations.go:519-532`, name `fmt.Sprintf("%s%s", typeName, graphql.ListOperationSuffixDelete)`, description `Delete the %s with the matching key`), used as `itemID @Item_delete` on a scalar field in a mutation (`docs/shared/_partials/list-operations.mdx:160-166`; golden artifact `"operations": [{ "action": "delete", "type": "User" }]` with `"directives": [{ "name": "User_delete", "arguments": {} }]` at `selection_operations_test.go:2493-2502`).

`_update` is generated as a document but **records no artifact operation**: `extractOperation`'s suffix switch has cases for `_insert`, `_delete`, `_remove`, `_toggle` and `_upsert` only, so a `...Foo_update` spread falls to `return nil` and no `{action, list, position, target}` entry exists (`packages/houdini-core/plugin/documents/artifacts/selection.go:1649-1669`). There is also no `update` action in the runtime's union (`packages/houdini/src/runtime/types.ts:216`: `action: 'insert' | 'remove' | 'delete' | 'toggle' | 'upsert'`). Spreading `<List>_update` therefore only inlines the fragment's fields so the ordinary mutation write updates the record, which is what `docs/shared/_partials/list-operations.mdx:130-140` describes, but without a list operation. `Unverified`: whether the omission is deliberate; the evidence is the generated document at `insertOperations.go:285-286` plus the missing switch case.

Suffix constants (`plugins/graphql/conventions.go:56-73`): `_insert`, `_remove`, `_toggle`, `_delete`, `_upsert`, `_update`.

### What the compiler requires of a spread

Only the spread **name** matters. `stringifyOperations` walks the children of the field the payload returns and calls `extractOperation` on each fragment child (`packages/houdini-core/plugin/documents/artifacts/selection.go:1487-1496`), and `extractOperation` matches `strings.Contains(selection.FieldName, suffix)` then `stripSuffix` cuts at the first occurrence (`:1648-1666`, `stripSuffix` at `:1713-1718`). There is **no check** that the parent field's type matches the list's element type, that the document is a mutation, or that the field carries `@list`. A fragment named `My_insert_thing` is read as an insert for list `My`.

The spread name must resolve, either to a real fragment document or to `<discoveredListName>_<insert|remove|toggle|upsert|update>` (`packages/houdini-core/plugin/lists/validate.go:1159-1216`); otherwise `Unknown fragment spread %q` (`:1199-1210`). `_delete` is validated as a directive name instead (`:1101-1106, 1138`), and an unknown one is `Unknown directive %q` (`:1140-1151`).

Two consequences:

- A spread whose element type does not match the list's element type can pass validation, because validation runs before the pseudo-fragments exist (`packages/houdini-core/plugin/afterValidate.go:13-19`), and `ValidateIncompatibleFragmentSpread` (`packages/houdini-core/plugin/documents/validate.go:423-529`, message `Fragment spread is incompatible: parent's type '%s' is not compatible with fragment type condition '%s'`) can only fire if the generated document already exists in the persisted DB. `Unverified`: whether two consecutive codegen runs report it; settled by running codegen twice on a mismatched spread.
- A user-authored fragment named `Foo_insert` is whitelisted as a real fragment (`lists/validate.go:1184-1188`) yet still produces an insert operation for list `Foo` wherever it is spread. At runtime a missing list is skipped silently (`packages/houdini/src/runtime/cache/index.ts:1029-1034`; test `list operations fail silently`, `packages/houdini/src/runtime/cache/tests/list.test.ts:5211`).

### What the mutation payload records

The operation is not carried by the pseudo-fragment. It is carried by the field the spread sits under, in that field's `operations` array in the artifact (`packages/houdini-core/plugin/documents/artifacts/selection.go:1477-1556`). Real golden output (`packages/houdini-core/plugin/documents/artifacts/selection_operations_test.go:230-262`):

```ts
"friend": {
    "type": "User",
    "keyRaw": "friend",

    "operations": [{
        "action": "insert",
        "list": "All_Users",
        "position": "last"
    }],

    "selection": { "fields": { ... }, "fragments": { "All_Users_insert": { "arguments": {} } } },
    "visible": true,
},
```

The emitted keys are exactly: `action`, `list`, `type`, `position`, `target`, `when`, `parentID`, `listID`, each omitted when empty (`selection.go:1501-1545`). `action` comes from the suffix; `list` from `stripSuffix`; `position` from `defaultListPosition` then overridden by `@prepend` -> `"first"` / `@append` -> `"last"`, and forced to `""` for `remove` ("there is no position for remove operations", `selection.go:1671-1674`); `target` from `defaultListTarget` then overridden to `"all"` by `@allLists` (`selection.go:1677-1686`); `type` only for the `_delete` field form (`selection.go:1624-1632`).

Where the operations array lands: `stringifyOperations` looks at the selection's direct children first, then at the selection itself (`selection.go:1486-1496`), so an operation is attached to whichever node the spread sits under.

`<List>_remove` and `<List>_delete` differ in who supplies the target: `_remove` spreads on an object whose key fields are selected and the runtime reads the record id off that object; `_delete` names the element type in the directive and takes the field's scalar value as the id.

### Runtime: a mutation payload insert into a connection vs a plain list

Entry point: `packages/houdini/src/runtime/cache/index.ts:990-1150`. For each operation the cache resolves `parentID` from `operation.parentID` (literal or variable, an error `'parentID value must be a string'` if a variable is not a string) and `opaqueListID` from `operation.listID` (same shape, error `'listID value must be a string'`), then looks the list instance up (`cache/index.ts:1012-1034`):

```ts
const exists = opaqueListID
    ? this.lists.getByOpaqueID(opaqueListID)
    : this.lists.get(operation.list, parentID, operation.target === 'all')
if (!exists) continue
```

Insert then goes through `insertList.when(resolveWhen(...)).addToList(fieldSelection, target, variables, operation.position || 'last', layer)` (`cache/index.ts:1040-1063`).

`List.addToList` (`packages/houdini/src/runtime/cache/lists.ts:285-397`) is the whole difference between the two shapes. Both branches build a **synthetic write** against the list's own record and field, `parent: this.recordID`, with `applyUpdates: [where === 'first' ? 'prepend' : 'append']`, into the current layer:

- **Connection** (`this.connection === true`, `lists.ts:310-362`): writes `newEntry: { edges: [{ __typename: "<ElementType>Edge", node: { ...data, __typename: "<ElementType>" } }] }` under a selection whose `edges` field carries `updates: ['append', 'prepend']`. The edge is a fresh, anonymous object with **no `cursor`**.
- **Plain list** (`lists.ts:363-386`): writes `newEntries: [{ ...data, __typename: listType }]` at the same field with `updates: ['append', 'prepend']`.

The record itself is written by the ordinary cache write, so the node's fields land on `Type:key` as usual; membership is the link array. Concretely, for a plain list the parent record's field holds `<Type>:<id>` strings (`lists.ts:247-249` for the `fieldRef`, `packages/houdini/src/runtime/cache/index.ts:1728-1749` for the id resolution and the node write). For a connection, the parent's field holds the **embedded connection record id** `` `${parent}.${key}` `` (`cache/index.ts:689-691`) and membership is that record's `edges` array of embedded edge ids such as `_ROOT_.friends.edges[3]`, each holding `{ __typename, node: '<Type>:<id>' }` (`cache/index.ts:1714-1717, 871-909`).

`remove` is the mirror and has to walk the extra hop: for a connection it reads the connection id off the parent record and then the `edges` array off the connection record to find the edge whose `node` matches (`lists.ts:413-440`); for a plain list it flattens the array (`lists.ts:630-641`). `toggleElement` is `remove()` then `addToList()` if remove returned false (`lists.ts:555-572`). `upsertInList` scans for presence (connection: edge walk, `lists.ts:590-611`; plain: array includes, `:612-615`) and then either writes the node's fields only (`:619`) or calls `addToList` (`:621`).

Two details a port must decide about:

1. **The cursor gap.** `addToList` synthesizes no `cursor` field at all, so an edge inserted locally reads `cursor: null` until the connection is refetched; the runtime test's expected appended edge has only `node` (`packages/houdini/src/runtime/cache/tests/list.test.ts:839-855`). Houdini does not invent a cursor. It does suppress the consequences: the read path deliberately skips the null cascade and the `partial` flag for a `cursor` field exactly one step inside a connection (`cache/index.ts:1313-1336, 1472`). `extractPageInfo` reads only `pageInfo`, so page cursors come from the server's `pageInfo.endCursor`/`startCursor`, not from the edge list.
2. **The synthesized edge `__typename` is the literal `` `${nodeType}Edge` ``** (`lists.ts:354`), which is wrong for a schema whose edge type is not named that way. Flamme writes no edge at all, so it avoids this but also does not show an inserted node in `edges`.

### Edge cases and errors

| Situation | Result | Source |
|---|---|---|
| Same list name on two fields anywhere in the project | `List %q is defined more than once`, global across the whole run, including a `@list(name: "X")` colliding with a `@paginate(name: "X")` | `packages/houdini-core/plugin/lists/validate.go:1330, 1347-1361`; test `packages/houdini-core/plugin/validate_test.go:1421-1447` |
| One discovered list field referenced from several documents | `encountered duplicate list name %s` | `validate.go:942-951` |
| Spread of a name that is neither a fragment nor a known list operation | `Unknown fragment spread %q` | `validate.go:1159-1210`; test `packages/houdini-core/plugin/validate_test.go:1661-1685` |
| `@Foo_delete` with no list on type `Foo` | `Unknown directive %q` | `validate.go:1140-1151`; test `validate_test.go:1776-1793` |
| Unknown argument, e.g. `@list(foo: "Friends")` | `Unknown argument '%s' used with directive '@%s'` | `packages/houdini-core/plugin/documents/validate.go:1427-1432`; test `validate_test.go:1318-1329` |
| `@prepend` and `@append` on one spread | `@prepend and @append cannot appear on the same fragment in document %q (found: %s)` | `validate.go:14-62`, message at `:49` |
| `@parentID` and `@allLists` on one spread | `@parentID cannot appear alongside @allLists in document %q (found: %s)` | `validate.go:115-163`, message at `:150` |
| `@list` on a non-list, non-connection field | `Looks like you are trying to use the "paginate" directive on a field but your field does not conform to the connection spec:\nthe connection type must have an edges field whose type has node as a field. For more information, visit this link: https://houdinigraphql.com/guides/pagination` (**the message hardcodes "paginate" even when the directive used was `@list`**, `invalidConnectionErr` rendered with the literal `graphql.PaginationDirective`) | `validate.go:1024-1031`, string at `:1089-1093` |
| Operation against a list constrained by a parent (nested inside a list field, or declared in a fragment) with no `@parentID`, `@listID` or `@allLists` | `operations on %q requires a parentID` | `validate.go:601-613` |
| Multiple list instances for one name and no `@parentID`/`@listID`/`@allLists` at runtime | console error `Found multiple instances of "<name>". Please provide one of @parentID, @listID, or @allLists directives to help identify which list you want modify. ...` and the operation is skipped | `packages/houdini/src/runtime/cache/lists.ts:98-104` |
| `@list` and `@paginate` on one field | `@list is unnecessary on a field annotated with @paginate, simply use the 'name' parameter on @paginate instead` | `validate.go:195-204` |
| A record in a list is deleted | `ListManager.removeIDFromAllLists(id, layer)` walks every list in `this.lists` and calls `removeID` | `lists.ts:167-178` |
| Runtime: parent id is a non-string variable | `parentID value must be a string` (thrown) | `packages/houdini/src/runtime/cache/index.ts:1005` |
| Runtime: list id is a non-string variable | `listID value must be a string` (thrown) | `cache/index.ts:1022` |
| Runtime: the list name is unknown | `Cannot find list with name: ${name}${parentID ? ` under parent ${parentID}` : ''}. Is it possible that the query is not mounted?` (thrown) | `cache/index.ts:146-151` |
| GC | Membership survives exactly as long as the parent record's list-field link: GC ticks per `(record, field)` and after `cacheBufferSize` (default 10) unsubscribed ticks deletes the field and calls `lists.deleteField(id, field)`, dropping the in-memory handler and the opaque-id entry. Writes and subscriptions reset the lifetime, so a mounted query keeps the list alive | `packages/houdini/src/runtime/cache/gc.ts:9-11, 57-76`; `lists.ts:180-197`; tests `packages/houdini/src/runtime/cache/tests/gc.test.ts:280-446` |
| A record in a list is deleted | `cache.delete(id)` calls `lists.removeIDFromAllLists(recordID, layer)` before deleting the record; that iterates every registered list. For a plain list the id leaves the parent's array; for a connection the owning edge is found by node id and removed from `edges` | `cache/index.ts:164-180`; `lists.ts:167-178, 413-490`; test `packages/houdini/src/runtime/cache/tests/list.test.ts:2820-2943` |
| Orphaned embedded edge records | Not removed by `removeID` itself; physically dropped the next time the list shrinks in a write | `cache/index.ts:937-951`, `cache/storage.ts:60-79`; test `list.test.ts:6767-6858` |

### Flamme today

Present and working, with a different storage model.

- `@list(name: String!, connection: Boolean)` is declared (`docs/directives.md:30`) and implemented (`packages/core/src/ir.ts:1272-1289`, `buildList`).
- The generated spread names are recognized by regex `/^(.+)_(insert|remove|toggle)$/` (`packages/core/src/validate.ts:988`). `_upsert`, `_update` and `_delete` are **not** recognized: they fall through to the normal fragment-spread path and would be reported as an unknown fragment. Houdini generates all six.
- No fragment documents are generated for the list operations. They are reserved names only; the operation is recorded as a `ListOperation` and applied at runtime (`packages/runtime/src/cache/lists.ts:208-231`).
- Membership lives in a synthetic `List:<name>` record under a single `ids` link array (`packages/runtime/src/cache/lists.ts:16-25, 155-158`), one per name, layer-scoped. Houdini has one membership per `(name, parent record)` pair.
- Connection inserts: Flamme writes membership ids only (`lists.ts:107-119`); it never synthesizes an edge. A consumer reading `connection.edges` after an insert therefore does not see the new node until a refetch. Houdini's insert is visible in `edges` immediately.

### What a Vue port would need

1. `_upsert`, `_update` and `_delete` recognition in the spread validator (`packages/core/src/validate.ts:988`) plus `action` values in `ListOperation` (`packages/runtime/src/artifact.ts:268` already has `upsert`, `update` is missing).
2. A real `<List>_insert` document, or the equivalent selection copy, so the inserted node's fields are written. Flamme's current model writes membership and relies on the mutation payload's own selection having written the node.
3. Decide on connection membership. Either keep `List:<name>` and additionally synthesize an edge (Houdini's behaviour, needs a cursor decision), or keep id-only membership and document that `edges` is stale after an insert.
4. Per-parent list instances if `@parentID` is to mean anything. Flamme reserves `@parentID` and `@listID` (`packages/core/src/validate.ts:91-93`) and has one array per name, so `@allLists` has nothing to select between (`docs/directives.md:233-235`).

---

## 2. `@paginate` at the document level

### What it does

Turns a list or connection field in a query into a pageable window. The document itself becomes pageable: no companion document is generated, the original document is rewritten in place with pagination variables and arguments (`packages/houdini-core/plugin/lists/paginationDocuments.go:566-591`, `:1265-1346`, `:1349`).

### Exact syntax

Field directive. SDL (`packages/houdini-core/plugin/schema/generateDefinitions_test.go:65-66`):

```graphql
"""@paginate is used to to mark a field for pagination."""
directive @paginate(mode: PaginateMode, name: String!) on FIELD
```

| Argument | Type | Behaviour |
|---|---|---|
| `mode` | `PaginateMode` (`Infinite` \| `SinglePage`), no default in the SDL | Absent means `projectConfig.DefaultPaginateMode` (`packages/houdini-core/plugin/lists/validate.go:817, 831-833`) |
| `name` | `String!` | Names the field so list operations can target it. **Declared non-null but not enforced**: directive-argument presence is not validated (`packages/houdini-core/plugin/documents/validate.go:965-1021`), bare `@paginate` goldens pass (`packages/houdini-core/plugin/documents/artifacts/selection_pagination_test.go:116-142`), and the `list` key is written only when the name is non-empty (`packages/houdini-core/plugin/documents/artifacts/selection.go:1336-1358`). All of Houdini's own e2e pagination fixtures omit it. |

`defaultPaginateMode` default: `'Infinite'` (`packages/houdini/src/lib/project.ts:29`, `packages/houdini/src/lib/database.ts:603`), documented at `docs/shared/01-core/01-config.mdx:50`. Flamme defaults to `SinglePage` (`packages/core/src/config.ts:343`).

### The `refetch` object it produces

Emitted by one template (`packages/houdini-core/plugin/documents/artifacts/selection.go:391-412`) with eight keys, in this order: `path`, `method`, `pageSize`, `embedded`, `targetType`, `paginated`, `direction`, `mode`. Golden, query level (`selection_pagination_test.go:1513-1527`):

```ts
"refetch": {
    "path": ["entitiesByCursor"],
    "method": "cursor",
    "pageSize": 10,
    "embedded": false,
    "targetType": "Query",
    "paginated": true,
    "direction": "both",
    "mode": "Infinite"
},
```

| Key | Value | Source |
|---|---|---|
| `path` | `pathBuilder.FieldPath(selection)`, the response-key path from the document root to the paginated field; nested example `["species","moves"]` | `selection.go:1091`; golden `:1834` |
| `method` | `cursor` when the field's value type is a connection, else `offset` | `selection.go:1100-1104` |
| `pageSize` | `discovered_lists.page_size` = `CAST(COALESCE(document_values.raw, page_argument.raw) AS INTEGER)`: the literal on `first`/`last`/`limit`, else the **default value of the variable** used there, else 0 | `packages/houdini-core/plugin/lists/validate.go:649, 663-671, 815`; `pageSize: 0` golden `selection_lists_test.go:136-144` |
| `embedded` | `documents.kind == 'fragment'` | `validate.go:650` |
| `targetType` | the document's `type_condition`, defaulted to `"Query"` | `validate.go:651, 1033-1035` |
| `paginated` | non-empty `discovered_lists.paginate` | `packages/houdini-core/plugin/documents/collected/collect.go:279` |
| `direction` | `both` / `backward` / `forward` from the **schema's** `first`/`after` and `last`/`before` support, not the applied arguments; empty defaults to `forward` | `selection.go:1106-1113, 362-364` |
| `mode` | from `discovered_lists.mode`, default `"Infinite"` | `collect.go:293-295`; `selection.go:1877-1882` |

`start` is in the TypeScript type (`packages/houdini/src/runtime/types.ts:150-160`) and is read once (`packages/houdini/src/runtime/pagination.ts:445`), but **no generated artifact contains it**: `RefetchSpec.Start` is declared at `selection.go:1869` and never assigned anywhere in the Go compiler, and `"start"` appears in no golden. `Unverified`: whether any first-party consumer sets it at runtime; settled by a grep of every `refetch.start` write outside `pagination.ts`, which finds none.

### Cursor vs offset detection

Two independent mechanisms, and they can disagree. This is the same pair of rules section 7 walks end to end, stated here because it applies to both levels.

1. **Artifact `method`** is connection-ness of the field's type: `(b.type_modifiers NOT LIKE '%]%') AS connection` (`packages/houdini-core/plugin/lists/validate.go:744`), then `selection.go:1099-1104`. A flat list type means `offset`.
2. **Which strategy is legal** comes from the schema's field argument definitions (`validate.go:1382-1388`):

```go
forwardPagination   := (fieldArgs["first"] == "Int" && hasAfter)
backwardsPagination := (fieldArgs["last"] == "Int" && hasBefore)
cursorPagination    := forwardPagination || backwardsPagination
offsetPagination    := (fieldArgs["offset"] == "Int" && fieldArgs["limit"] == "Int")
```

Offset requires **both** `offset: Int` and `limit: Int`. `hasAfter`/`hasBefore` are presence checks only. When both strategies are declared, cursor wins and the offset branch is never evaluated (`validate.go:1402, 1430`), with no diagnostic. Argument injection follows connection-ness, not the applied arguments: `determinePaginationArguments` adds `first`/`after` (plus `last`/`before` when backward) for a connection and `limit`/`offset` otherwise (`paginationDocuments.go:614-663`).

### Page variables and the rewritten document

For a connection in Infinite mode, the operation's `raw` gains variables and the field arguments become those variables, with the user's literal preserved as a variable default. Golden (`selection_pagination_test.go:706`):

```graphql
query ScalarPagination($after: Cursor, $before: Cursor, $first: Int = 10, $last: Int) {
    user {
        friendsByCursorScalar(after: $after, before: $before, filter: "hello", first: $first, last: $last) {
```

The paginated field then carries `@dedupe(match: Variables)` on the operation (`paginationDocuments.go:1352-1383`).

### `Infinite` vs `SinglePage`

| | `Infinite` | `SinglePage` |
|---|---|---|
| Cache key for the field (`keyRaw`) | pagination arguments **stripped**, `::paginated` appended: `entitiesByCursor::paginated`, `friendsByCursor(filter: "hello")::paginated` | arguments kept per cursor, normalized to `first, after, last, before` with missing ones added as `null`: `friendsByCursor(first: 10, after: null, last: null, before: null, filter: "hello")` |
| Golden | `selection_pagination_test.go:1561`, `:180` | `:401` |
| `updates` written | `append` when forward is supported, `prepend` when backward is supported | `[]`, never any |
| Source | `selection.go:954-982, 1024-1035, 1076-1085` | `selection.go:988-1021, 1077-1078` |
| Page request | `fetchUpdate` with `applyUpdates: [prepend \| append]` and `CachePolicy.NetworkOnly` | plain `fetch` with `artifact.policy` (default `CacheOrNetwork`) and no updates |
| Source | `packages/houdini/src/runtime/pagination.ts:96-108` | `pagination.ts:96-108` |

`updates` semantics: at write time the cache only merges the listed operations into array fields; `append` is `previous.concat(value)`, `prepend` is `value.concat(previous)` (`packages/houdini/src/runtime/cache/index.ts:609-632`), and for link arrays (edges) it also dedupes by node id through `filterIDs` (`cache/index.ts:826-909`). Which fields get them (`selection.go:1185-1194, 1373-1394`):

- the connection field itself: none (explicitly excluded, `:1374-1375`)
- `edges`: `["append","prepend"]` (golden `:199`, `:1589`)
- `pageInfo.endCursor` and `pageInfo.hasNextPage`: `["append"]`
- `pageInfo.startCursor` and `pageInfo.hasPreviousPage`: `["prepend"]`
- `cursor` and `node`: none; sub-updates are reset when descending (`:1187-1193`)
- an offset-paginated field: `["append"]` **on the field itself** (golden `:606`), children inherit nothing

The same rules are what Flamme implements in `updatesFor` (`packages/core/src/ir.ts:1426-1450`), with one difference: Flamme returns `undefined` unless the mode is `Infinite` and derives `edges`/`pageInfo` merges from the field name, while Houdini derives them from `supports_forward`/`supports_backward`.

### Runtime: how `loadNextPage` / `loadPreviousPage` fetch and merge

`cursorHandlers` (`packages/houdini/src/runtime/pagination.ts:16-414`) returns `{ loadNextPage, loadPreviousPage, fetch }` (`packages/houdini/src/runtime/types.ts:418-432`). It is framework-agnostic: its imports are `deepEquals`, `pageInfo`, `config`, `types` (`pagination.ts:1-14`) and it reaches the network only through the caller-supplied `fetch`/`fetchUpdate`.

Common page-load path (`pagination.ts:62-109`):

```ts
const loadVariables = {
    ...(artifact.input?.defaults ?? {}),
    ...getEntityVars(),
    ...getVariables(),
    ...input,
}
if (!loadVariables[pageSizeVar] && !artifact.refetch!.pageSize) throw missingPageSizeError(functionName)
const isSinglePage = artifact.refetch?.mode === 'SinglePage'
const policy = isSinglePage ? artifact.policy : CachePolicy.NetworkOnly
return (isSinglePage ? parentFetch : parentFetchUpdate)(
    { variables: loadVariables, fetch, metadata, policy, session: await getSession() },
    isSinglePage ? [] : [where === 'start' ? 'prepend' : 'append']
)
```

`getEntityVars()` is what makes fragment pagination work: for a `targetType` other than `Query` it reads `config.types[targetType].resolve.arguments(state)` or, failing that, `keyFieldsForType(config, targetType)` off the current data (`pagination.ts:48-59`). So a page request for a fragment is `node(id: "...") { ... }`.

`loadNextPage` (`pagination.ts:129-235`):

- In `SinglePage` with `direction` `backward` or `both` and a non-empty `nextCursors` stack, pops the stack and re-issues `{ before, last, first: null, after: null }` with `where: 'start'` (`:146-195`). This is back-navigation: the same forward query, served from the per-cursor cache key.
- Otherwise, if `!pageInfo.hasNextPage`, returns a cache-sourced no-op `QueryResult` without a request (`:198-210`).
- In `SinglePage` with `direction` `forward` or `both`, pushes the current `variables.after` onto `previousCursors` (`:214-216`).
- Sends `{ first: first ?? pageSize, after: after ?? pageInfo.endCursor, before: null, last: null }` with `where: 'end'` (`:219-234`), so Infinite appends.

`loadPreviousPage` (`pagination.ts:236-335`) is the mirror: `SinglePage` forward/both pops `previousCursors` and re-issues the forward query (`:256-275`); no-op when `!hasPreviousPage` (`:292-302`); sends `{ before: before ?? pageInfo.startCursor, last: last ?? pageSize, first: null, after: null }` with `where: 'start'` (`:319-324`), so Infinite prepends.

`fetch` (`pagination.ts:336-412`) is the store's own fetch. If the caller supplies different variables it delegates to the parent fetch; otherwise, when the loaded window is larger than `pageSize` (`count = countPage(path.concat('edges'))`, `:363-365`) it re-requests the whole window and warns `! Encountered a fetch() in the middle of the connection...` (`:380-382`).

`getLoading()` short-circuits every entry point with a cache no-op (`:117-126, 140-144, 246-250`), which is the fix for a fragment spread on a document still in its `@loading` state (issue #1408, comment `:36-39`): without it the handler would fire `node(id: PendingValue)`.

`fetch` versus `fetchUpdate` is the whole merge mechanism: `fetch` is the normal store fetch; `fetchUpdate` sends through a **separate observer** carrying `cacheParams.applyUpdates`, so the response merges into the existing connection rather than replacing the document's data (`pagination.ts:34-35`; Svelte `packages/houdini-svelte/runtime/stores/pagination/query.ts:49-68`; React `packages/houdini-react/runtime/hooks/useDocumentHandle.ts:144-155`).

Return and pending state differ by framework: cursor handlers return `Promise<QueryResult>`; Svelte swallows `AbortError` and returns the current observer value (`houdini-svelte/runtime/stores/pagination/query.ts:83-115`); React's `wrapLoad` toggles `loadNextPending`/`loadPreviousPending` and returns `result || observer.state` (`houdini-react/runtime/hooks/useDocumentHandle.ts:57-79, 162-165, 194-195`), and its pagination sends pass `stuff: { silenceLoading: true }` so `@loading` is not republished (`useDocumentHandle.ts:106-115`).

`extractPageInfo(data, path)` walks `path` through the data and returns `current?.pageInfo ?? nullPageInfo()` (`packages/houdini/src/runtime/pageInfo.ts:14-35`); `nullPageInfo()` is `{ startCursor: null, endCursor: null, hasNextPage: false, hasPreviousPage: false }` (`:4-6`). Its companions are `countPage(source, value)` (`:37-59`, throws `Could not count page size` at `:51`) and `missingPageSizeError(fnName)` (`` `${fnName} is missing the required page arguments. For more information, please visit this link: ${siteURL}/guides/pagination` ``, `:8-12`).

### Errors

| Situation | Exact message | Source |
|---|---|---|
| Two `@paginate` in one document | `@paginate can only appear once in a document; found %d occurrences in document %q` | `packages/houdini-core/plugin/lists/validate.go:453-462` |
| `@paginate` on a field whose type is not a connection | `Looks like you are trying to use the "paginate" directive on a field but your field does not conform to the connection spec:\nthe connection type must have an edges field whose type has node as a field. For more information, visit this link: https://houdinigraphql.com/guides/pagination` | `validate.go:1024-1030, 1089-1093` |
| No `pageInfo` selected | **No error.** The compiler injects `pageInfo` (`hasNextPage`, `hasPreviousPage`, `startCursor`, `endCursor`) and the edge `cursor` | `packages/houdini-core/plugin/documents/addFields.go:204-290`, `:292-318` |
| Cursor pagination with neither `first` nor `last` applied, mode not `SinglePage` | `Field %q in document %q with cursor-based pagination must have either a 'first' or a 'last' argument` | `validate.go:1403-1415` |
| Both `first` and `last` applied, mode not `SinglePage` | `Field %q in document %q with cursor-based pagination cannot have both 'first' and 'last' arguments in Infinite mode.` | `validate.go:1417-1429` |
| Offset pagination with no `limit` applied | `Field %q in document %q with offset-based pagination must have an 'limit' argument` (sic) | `validate.go:1430-1439` |
| Neither cursor nor offset arguments on the field | `Field %q in document %q does not support a valid pagination mode (cursor-based or offset-based)` | `validate.go:1440-1448` |
| `@list` and `@paginate` on one field | `@list is unnecessary on a field annotated with @paginate, simply use the 'name' parameter on @paginate instead` | `validate.go:195-204` |
| `@paginate` inside a list field | `Paginated fields cannot be inside of lists. Please move this field into a fragment` | `validate.go:1369-1379` |
| Unknown directive argument | `Unknown argument '%s' used with directive '@%s'` | `packages/houdini-core/plugin/documents/validate.go:1427-1432` |
| No page size at runtime | `missingPageSizeError` above | `pageInfo.ts:8-12`, thrown `pagination.ts:87-89, 487-489` |

`SinglePage` exempts the document from both cursor-argument requirements: the `paginateMode != "SinglePage"` guards at `validate.go:1403` and `:1417` are the only reason a bare `@paginate(mode: SinglePage)` on a `first`-less field is legal. Flamme's Pokedex does exactly that with `moves(first: 1) @paginate(mode: SinglePage)` (`research/pokedex-example-spec.md:137`), which is also legal in Houdini.

Caveat on the message strings: the failing-case golden tests assert only `Pass: false` plus the error kind (`packages/houdini-core/plugin/validate_test.go:1350-1362, 2021-2076, 2139-2250`), so the `fmt.Sprintf` templates above are the strongest available evidence rather than asserted output.

### Flamme today

- `@paginate(mode: PaginateMode = SinglePage)` (`docs/directives.md:29`), one per document with `FLM1009` (`packages/core/src/validate.ts:822-846`) matching Houdini's "only appear once" policy.
- `PaginationSpec` carries `path`, `method`, `mode`, `pageSize`, `embedded`, `targetType`, `paginated`, `direction`, `supportsForward`, `supportsBackward`, `cursorType` (`packages/runtime/src/artifact.ts:275-292`). The artifact-level `refetch` is a projection (`RefetchSpec`, `:294-304`).
- `refetchOf` **hardcodes `method: 'cursor'` and `direction: 'both'`** (`packages/core/src/ir.ts:1258-1270`), discarding the `method` computed in `registerPagination` (`:1245`) and the `direction` computed at `:1251`. So Flamme's offset detection never reaches the artifact.
- No `name` argument. A paginated connection therefore cannot be targeted by a list operation the way Houdini's `_insert` can.
- No companion document for operations, which matches Houdini.
- `pageSize` from `first` only, default 10 (`packages/core/src/ir.ts:1224-1225`). Houdini also reads `last` and `limit`, and falls back to a **variable's default**.
- `pageInfo` injection when absent, with `visible: false` (`packages/core/src/ir.ts:902-921`), matching Houdini's injection.
- Cursor arguments are bound to variables in the document's own `raw` with the user's literal kept as the variable default (`packages/core/src/paginate.ts:62-93`), which is the same outcome Houdini's in-place rewrite produces for operations.
- Runtime `cursorHandlers` in `packages/runtime/src/cache/pages.ts:275-362`, with `adoptPage` bookkeeping (`packages/runtime/src/cache/index.ts:473-...`) that Houdini does not have. `fetchPage` picks the policy and `applyUpdates` exactly as Houdini does (`packages/runtime/src/client.ts:634-649`).
- Vue surface `useQuery` returning `pageInfo`, `hasNextPage`, `hasPreviousPage`, `loadingNextPage`, `loadingPreviousPage`, `loadNextPage()`, `loadPreviousPage()`, `refetch()` (`packages/vue/src/query.ts:257-338`).

### What a Vue port would need

1. Emit the real `method` and `direction` in `RefetchSpec` (`packages/core/src/ir.ts:1258-1270`).
2. Accept `@paginate(name:)` and register the connection for list operations, then reject `@list` + `@paginate` on one field with Houdini's message.
3. Read `pageSize` from `last`/`limit` and from a variable's default (`packages/core/src/ir.ts:1224-1225`).
4. Add Houdini's four argument-shape diagnostics (`validate.ts` has `FLM1009` and a connection check but none of `first`/`last`/`limit`/mode agreement).
5. Decide the `defaultPaginateMode` default. Matching Houdini means `Infinite`; keeping `SinglePage` is defensible but must be documented as a divergence, because a bare `@paginate` behaves differently.

---

## 3. `@paginate` inside a fragment

### What it does

A fragment can own a connection and page it from the component that reads the fragment. The fragment itself stays a fragment and its spread is unchanged. The compiler generates an internal clone plus a **companion query** that re-resolves the fragment's owner record by key and re-selects the connection, and that companion query is the document a page load actually sends.

### Exact syntax

The directive goes on the **field inside the fragment**, not on the fragment definition:

```graphql
fragment UserWithFriends on User {
	friends(first: 10) @paginate {
		edges { node { name } }
	}
}
```

(`docs/svelte/03-loading-data/04-pagination.mdx:132-142`, `docs/react/03-loading-data/04-pagination.mdx:88-104`, e2e `e2e/kit/src/routes/pagination/fragment/forward-cursor/+page.svelte:15`.)

The published React API-reference page `docs/react/06-api-reference/11-useFragmentHandle.mdx:14-21` writes it on the **fragment definition** as well (`fragment ShowList_show on Show @paginate {`). The SDL declares `@paginate` on `FIELD` only (`packages/houdini-core/plugin/schema/generateDefinitions_test.go:66`), so that form is not valid per the schema; the same page's own Refetch section (`:38-55`) correctly puts `@refetchable` on the definition. Treat `@paginate` on a fragment definition as a **documentation error**. `Unverified`: whether the compiler in fact accepts it; settled by running `houdini generate` on `fragment X on Y @paginate { ... }`.

### The companion document

| Thing | Value | Source |
|---|---|---|
| Suffix constant | `PaginationQuerySuffix = "_Pagination_Query"` | `plugins/graphql/conventions.go:83` |
| Name builder | `FragmentPaginationQueryName(fragmentName) = fragmentName + PaginationQuerySuffix` | `plugins/graphql/conventions.go:85-87` |
| Companion kind | DB `'query'`, artifact `"kind": "HoudiniQuery"` | `packages/houdini-core/plugin/lists/paginationDocuments.go:857-864`; `packages/houdini-core/plugin/documents/artifacts/selection.go:103-113` |
| Companion `internal` flag | `internal=false, visible=false, generated=true` | `paginationDocuments.go:197-199` |
| Intermediate clone | `<FragmentName>_paginated`, a fragment document with `internal=true, visible=false, generated=true`; renamed to `<FragmentName>_paginated_<murmur>` when the fragment takes arguments | `paginationDocuments.go:204-205, 672`; `packages/houdini-core/plugin/fragmentArguments/transform.go:381-389, 429-436` |
| Generated when | `AfterValidate` -> `lists.PreparePaginationDocuments` | `packages/houdini-core/plugin/afterValidate.go:24-27` |
| Gate | skipped if a document `<fragment><suffix>` already exists, if `documents.processed` is set, or if the name matches `'*_paginated*'` | `paginationDocuments.go:173-181` |
| Generated for operations? | **No.** Only `if list.DocumentType == "fragment"` | `paginationDocuments.go:566-591` |

Real generated text, golden (`packages/houdini-core/plugin/lists/paginationDocuments_test.go:568-575`):

```graphql
query AllUsers_Pagination_Query($first: Int = 10, $after: String, $before: String, $last: Int ) @dedupe(match: Variables) {
    ...AllUsers_paginated_c9Zhk @with(first: $first, after: $after, before: $before, last: $last)
}
```

The `_c9Zhk` suffix is the fragment-arguments clone name (murmur over the resolved argument set, base62). For a non-operation type condition the spread is nested under the resolve field (`node(id: $id)` by default, the configured `resolve.queryField` otherwise) and carries `@mask_disable` (`paginationDocuments.go:888-930`); a fragment on `Query` gets no wrapper (`:878-887`). Golden examples: node wrapper `paginationDocuments_test.go:619-639`, custom resolver `legend(title: $title) { ...Believers_paginated_1uyQEt @mask_disable @with(...) }` `:855-868`, fragment on `Query` `:513-533`. `@dedupe(match: Variables)` is added unless `supressPaginationDeduplication` is set (`paginationDocuments.go:1115-1146`).

The companion's `refetch` block differs from the fragment's in two ways: `embedded` is `false` (`paginationDocuments.go:1206, 1226`) and `targetType` is `"Node"` unless the type condition has a configured `resolve_query`, in which case it is the type condition itself (`:1183-1190`). `direction` there is `list.Paginate` with a `"forward"` fallback (`:1179-1182`).

**User visibility.** The companion is a real artifact at `.houdini/artifacts/<Name>_Pagination_Query.ts` (artifacts are skipped only for `doc.Internal`, `packages/houdini-core/plugin/documents/artifacts/artifacts.go:72-76`, and `plugins/conventions.go:36-40` sets the path), and the framework codegen imports it: `import _PaginationArtifact from '$houdini/artifacts/TestFragment_Pagination_Query.js'` with `paginationArtifact: _PaginationArtifact` (`packages/houdini-svelte/plugin/generate/stores.go:346-374`; golden `packages/houdini-svelte/plugin/generate/stores_test.go:513-538`; React `packages/houdini-react/plugin/runtime.go:704-733`). The intermediate `<Name>_paginated` fragment is `internal=true`, so it gets **no artifact of its own**: its printed text is folded into the companion's `raw` (`selection.go:528-578`, `packages/houdini-core/plugin/documents/artifacts/print.go:443-456`). `documents.gql` filters `d.internal = true AND d.visible = false` plus the list-operation fragments (`packages/houdini-core/plugin/schema/generateDefinitions.go:253-265`), so it never contains the companion; the companion does appear in the persisted-query map (`packages/houdini-core/plugin/documents/persistentQueries.go:48-66, 113-126`).

**The companion's `refetch.path` drops its first element.** `packages/houdini-core/plugin/documents/artifacts/selection.go:366-375`:

```go
// For fragment pagination queries, we need to strip the first path entry
// because the pagination query artifact includes the "node" field (or custom resolve query)
// but the actual fragment data structure doesn't include this wrapper.
pathToUse := refetchSpec.Path
if strings.HasSuffix(name, graphql.PaginationQuerySuffix) && len(refetchSpec.Path) > 0 {
    pathToUse = refetchSpec.Path[1:]
}
```

So a companion generated from `node(id: $id) { friends(first: 10) }` reports `path: ["friends"]`, matching the fragment's own path, because the fragment has no `node` wrapper to begin with. The strip is **name-based, not kind-based**: a user-authored query literally named `Foo_Pagination_Query` would also lose its first path segment. Operation-level artifacts are not stripped (`"path": ["entitiesByCursor"]`, `selection_pagination_test.go:1518-1519`). This is the mechanism behind the note in `research/houdini-architecture.md:260` ("for fragments named `*$PaginationQuery` the refetch path drops its first element"), confirmed, with the caveat that the suffix matched is `_Pagination_Query` (`PaginationQuerySuffix`), not `$PaginationQuery`.

One consequence worth flagging: for a fragment on an operation type the companion has no wrapper, so stripping is a no-op risk rather than a fix. `fragment F on Query { connection @paginate }` yields the companion path `[]` while the connection sits at `["connection"]` (`selection.go:373-374` strips unconditionally, and `paginationDocuments.go:878-887` adds no wrapper), which would make `extractPageInfo` return `nullPageInfo()` (`packages/houdini/src/runtime/pageInfo.ts:14-35`). `Unverified`: whether that path is reachable in practice; no test covers a paginated fragment on `Query`, and settling it needs an e2e run of one.

### How the fragment stores its connection

The fragment's own artifact carries a full `refetch` block with `embedded: true` and `targetType` set to the fragment's type condition. Golden (`packages/houdini-core/plugin/documents/artifacts/selection_pagination_test.go:128-142`):

```ts
"refetch": {
    "path": ["friendsByCursor"],
    "method": "cursor",
    "pageSize": 10,
    "embedded": true,
    "targetType": "User",
    "paginated": true,
    "direction": "both",
    "mode": "Infinite"
},
```

and the field key (`:180`):

```ts
"friendsByCursor": {
    "type": "UserConnection",
    "keyRaw": "friendsByCursor(filter: \"hello\")::paginated",
    "nullable": true,
    "directives": [{ "name": "paginate", "arguments": {} }],
```

Pagination arguments are **stripped from `keyRaw`** in Infinite mode and `::paginated` is appended, so every page of the fragment's connection merges into one cache slot on the parent record. Test name: `pagination arguments stripped from key` (`selection_pagination_test.go:118`). In SinglePage mode the arguments are kept and normalized (`:346`, test name `pagination arguments included in key for SinglePage Mode (per-cursor keys, no ::paginated)`).

### How the component pages its own list

**Which document goes over the wire.** The companion query, not the fragment's own field. The framework's `graphql()` Vite transform attaches it to the document object as `refetchArtifact` (`packages/houdini-react/package/vite/transform.ts:58-82`): for a non-query artifact it imports `<Name>_Pagination_Query` when the document is paginated, else `<Name>_Refetch_Query`; for a query it points `refetchArtifact` at the artifact itself. React's `useFragmentHandle` then creates a **second observer over `refetchArtifact`** (`packages/houdini-react/runtime/hooks/useFragmentHandle.ts:48-54`) and routes page loads through `paginationObserver.send(...)` (`:144-157`). `DocumentStore.send` puts `text: this.artifact.raw, hash: this.artifact.hash` on the request (`packages/houdini/src/runtime/documentStore.ts:186-188`).

The **cache writes still land under the fragment's own key**, because the companion artifact's flattened selection inlines the `_paginated` clone's fields (`packages/houdini-core/plugin/documents/artifacts/merge.go:245-290`), so the connection node carries the same `keyRaw` in both artifacts (`"friendsByCursor(filter: \"hello\")::paginated"`, `selection_pagination_test.go:180`) and both are resolved at runtime by `evaluateKey(keyRaw, variables)` (`packages/houdini/src/runtime/cache/index.ts:566`). The display value comes from the cache read of the user's fragment, not from the companion's response (`packages/houdini-svelte/runtime/stores/fragment.ts:143-149`).

**Svelte surface.** `paginatedFragment(reference, document)` is `fragment()` (`packages/houdini-svelte/runtime/fragments.ts:77-104`) and validates: `paginatedFragment() must be passed a fragment document: ${store.kind}` (`:93`) and `paginatedFragment() must be passed a fragment with @paginate` (`:97`). The generated class is `<Name>Store extends FragmentStoreCursor|FragmentStoreOffset` carrying `paginationArtifact` (`packages/houdini-svelte/plugin/generate/stores.go:346-374`). The cursor store's `get()` returns exactly `{ kind, subscribe, fetch, loadNextPage, loadPreviousPage }` (`packages/houdini-svelte/runtime/stores/pagination/fragment.ts:211-217`) and the subscribed value is `{...$pagination, data, pageInfo}` (`:193-206`) where `$pagination` is a `DocumentStore` value `{data, errors, fetching, partial, stale, source, variables}` (`packages/houdini/src/runtime/types.ts:352-363`). So the published fields are `data`, `pageInfo`, `fetching`, `partial`, `errors`, `variables`. The offset store's `get()` returns `{ kind, data, subscribe, fetch, loadNextPage, fetching }` with no `pageInfo` (`fragment.ts:366-374`).

Three doc/source disagreements here:

1. The docs say the store exposes `loading` (`docs/svelte/03-loading-data/04-pagination.mdx:157`); the runtime emits `fetching`. Source wins.
2. The docs and the declared type say `loadNextPage(pageSize?)` / `loadNextPage(pageCount?, after?, houdiniContext?)` (`fragment.ts:378-395`); the real handler takes one object, `args?: { first?, after?, fetch?, metadata? }` (`packages/houdini/src/runtime/pagination.ts:129-139`, `packages/houdini/src/runtime/types.ts:419-430`). Because the handler destructures properties off the argument, `store.loadNextPage(10)` **silently ignores the number** and falls back to `artifact.refetch.pageSize` (`pagination.ts:220`). Source wins.
3. `paginatedFragment()` pipes the result through `fragment()`, which replaces `data` with `{ subscribe: fragmentStore.subscribe }` (`packages/houdini-svelte/runtime/fragments.ts:70-74`), which would put the connection at `$store.data.data.friends`. Both the docs (`docs/svelte/03-loading-data/04-pagination.mdx:145`, `$friendList.data.friends.edges`) and the e2e page (`e2e/kit/src/routes/pagination/fragment/bidirectional-cursor/+page.svelte:28`, `$fragmentResult.data?.usersConnection.edges`) access one level less. `Unverified`: which path actually resolves; settled by running that spec.

**React surface.** `useFragmentHandle(reference, { artifact, refetchArtifact? })` (`packages/houdini-react/runtime/hooks/useFragmentHandle.ts:23-37`). The cursor branch returns `{ loadNext, loadNextPending, loadPrevious, loadPreviousPending, pageInfo }` (`:187-195`), the offset branch only `{ loadNext, loadNextPending }` (`:213-216`), and the function returns `{ ...handle, variables, data, refetch }` (`:268-273`), so there is no `fetching`, `partial`, `errors` or `fetch` on a fragment handle. `pageInfo` can be `null` when the companion's path is empty (`:192-194`). The generated overloads type the helper as returning `DocumentHandle<...$artifact, ...$data, ...$input>` (`packages/houdini-react/plugin/runtime.go:523-553`; golden `packages/houdini-react/plugin/runtime_test.go:490-498`), which over-promises `data`/`partial`/`fetching`/`errors`/`fetch` relative to the implementation. The docs' `loadNext(10)` (`docs/react/06-api-reference/11-useFragmentHandle.mdx:27`) is ignored for the same reason as the Svelte case.

The query path is the contrast: `useDocumentHandle` returns `baseFields = { artifact, data, variables, partial, fetching, errors }` plus the same cursor or offset page methods (`packages/houdini-react/runtime/hooks/useDocumentHandle.ts:118-167, 191-196`), and a query-level `@paginate` sends the document itself rather than a companion (`:46-53`; Svelte `packages/houdini-svelte/runtime/stores/pagination/query.ts:44-46`).

### Limitations and errors

| Situation | Result | Source |
|---|---|---|
| Fragment on a type that is not `Node` and has no `resolve_query` | `Document %q uses @%s but its type condition %q is invalid. It must either implement Node or have a type_configs entry with a valid resolve_query` | `packages/houdini-core/plugin/lists/validate.go:244-261` (paginate), `:310-331` (refetchable) |
| `@refetchable` and `@paginate` in one document | `Document %q cannot use both @%s and @%s. A paginated fragment is already refetchable on its own, so @%s is redundant` | `validate.go:339-389`, comment `:334-338` |
| A paginated field inside a `@list` field | `Paginated fields cannot be inside of lists. Please move this field into a fragment` | `validate.go:1369-1379` |
| `@list` on the paginated field itself | `@list is unnecessary on a field annotated with @paginate, simply use the 'name' parameter on @paginate instead` | `validate.go:195-204` |
| Two `@paginate` in one document | `@paginate can only appear once in a document; found %d occurrences in document %q` | `validate.go:453-462` |
| `@plural` and `@paginate` on one fragment | `fragment %q cannot use both @plural and @paginate` | `packages/houdini-core/plugin/documents/validate.go:2150-2159` |
| Fragment spread while the parent is in a `@loading` frame | No error; the page handler returns a cache no-op instead of requesting `node(id: PendingValue)` | `packages/houdini/src/runtime/pagination.ts:36-39, 117-126, 140-144` |

The type requirement is the load-bearing one: a paginated fragment needs its owner record to be re-resolvable from key fields alone. `ValidatePaginateTypeCondition` (`packages/houdini-core/plugin/lists/validate.go:210-266`) accepts the condition when it is a possible type of `Node` (`LEFT JOIN possible_types pt ON pt.type = 'Node' AND d.type_condition = pt.member`, `:231`) or has a `type_configs` row with a non-null `resolve_query` (`:233`). Operation types are exempt (`AND (types.operation is null AND types.name IS NOT NULL)`, `:237`) and get a wrapper-less companion (`paginationDocuments.go:133-138`). A **union can never pass** without an explicit `resolve_query`; whether an interface that implements `Node` passes depends on gqlparser reporting it as a possible type of `Node`, which is `Unverified` here because that module is not in the checkout, settled by compiling a paginated fragment on such an interface. A union-member inline fragment cannot host a paginated field at all, since a union selection allows only inline fragments.

Config keys involved: `types: { X: { keys?: string[], resolve?: { queryField: string, arguments?: (data) => vars } } }` (`packages/houdini/src/lib/config.ts:258-270`). They persist to `type_configs(name, keys, resolve_query)` with **only `resolve.queryField` stored** (`packages/houdini/src/lib/database.ts:677-686`), load back at `plugins/config.go:161-187`, and drive the compiler's wrapper field (`paginationDocuments.go:133-138`) and resolve arguments (`:169-172`, one non-null `$key` per configured key, `:933-967`). The built-in `Node` entry (`keys: ['id']`, `resolve.queryField: 'node'`) is **runtime-only** (`packages/houdini/src/runtime/config.ts:52-61`); the compiler relies on the schema's `Node` interface plus a literal `'node'` fallback (`paginationDocuments.go:136`) and never validates that `node(id: ID!): Node` exists. Two consequences:

- Because `resolve.arguments` is never persisted, a runtime `arguments` function returning names other than the configured `keys` makes the runtime send variables the generated document does not declare (runtime readers `packages/houdini-svelte/runtime/stores/pagination/fragment.ts:72-77`, `packages/houdini/src/runtime/pagination.ts:54-58`).
- The Svelte store requires a `config.types[targetType]` entry and throws `Missing type refetch configuration for ${targetType}. For more information, see ${siteURL}/guides/pagination#paginated-fragments` otherwise (`fragment.ts:60-66`), while React does not (`pagination.ts:50-58`). The companion's `targetType` is `"Node"` for a plain Node-implementing type (`paginationDocuments.go:1183-1190`), which is why that throw does not fire by default even though the fragment's own artifact says `"targetType": "User"` (`selection_pagination_test.go:138`).

**No spread is required.** Generation is driven only by `discovered_lists` (`paginationDocuments.go:104-183`) and the rule list has no spread requirement (`packages/houdini-core/plugin/validate.go:19-64`), so an unspread paginated fragment still gets its companion, its store and its hook overload. **Several spreads share one companion**, because the name depends only on the fragment name (`paginationDocuments.go:858`), and `ValidateSinglePaginateDirective` counts directives per document, so two different paginated fragments in one query are fine while two `@paginate` in one fragment are not. `Unverified`: what happens when two spreads of one paginated fragment sit on two different entities; the entity variables come from each reference (`packages/houdini-svelte/runtime/stores/pagination/fragment.ts:57-83`, `packages/houdini/src/runtime/pagination.ts:48-59`) and no test or doc covers it.

`Unverified`: the exact emitted text of a `<Name>_Pagination_Query` artifact (its `refetch` values and selection tree). No golden test asserts a companion artifact anywhere in the repo; the values above are derived from `selection.go:391-412` plus `paginationDocuments.go:1179-1231`. Settled by adding an artifact assertion to `TestPaginationDocumentGeneration`.

### Flamme today

**Not implemented.** `@paginate` inside a fragment definition is rejected with `FLM1008` and a message that names the companion document:

```
Directive "@paginate" is not supported inside a fragment definition; it would generate the companion document "<FragmentName>_Pagination_Query".
```

(`packages/core/src/validate.ts:836-845`; documented at `docs/directives.md:133-134` and `docs/limitations.md:20`.) The naming is reserved so that enabling it later changes no generated path or type name. The generated component that would exist at runtime is absent: no companion artifact, no fragment-owned page store, no per-slot subscription.

Note the wording: the message says "inside a fragment definition" but the check fires for any `@paginate` in a document whose `kind === 'fragment'` (`validate.ts:836`), i.e. on a field inside a fragment, which is exactly Houdini's supported form. A port must move the check.

### What a Vue port would need

1. Compiler: generate `<FragmentName>_Pagination_Query` (plus, if faithful, the intermediate `<FragmentName>_paginated` clone), give the fragment artifact `embedded: true` and `targetType` = the fragment's type condition, and strip the first element of the companion's `refetch.path`.
2. Compiler: key the fragment's connection with `::paginated` in Infinite mode and with normalized cursor arguments in SinglePage mode, as in section 2.
3. Compiler: validate that the fragment's type condition is re-resolvable (`Node`, a schema-implemented interface, or a configured resolve), and reject `@refetchable` + `@paginate` on one fragment.
4. Runtime: a second observer over the companion artifact, a `useFragment`-like composable that exposes `data`, `pageInfo`, `hasNextPage`/`hasPreviousPage`, `loadNextPage()`/`loadPreviousPage()` and an in-flight flag, and `getEntityVars()`-equivalent key derivation so the page request can be rooted at the owner record.
5. Remove the `FLM1008` for the fragment-field case; keep it (or replace it) for `@paginate` on the fragment definition.

---

## 4. `@allLists`

### What it does

Marks a list-operation spread so the operation applies to **every** cached instance of that list name rather than the single instance the name and parent resolve to. SDL (`packages/houdini-core/plugin/schema/generateDefinitions_test.go:84-85`):

```graphql
"""@allLists is used to tell the runtime to add the result to all lists in the cache."""
directive @allLists on FRAGMENT_SPREAD
```

Usage (`docs/shared/_partials/list-operations.mdx:172-182`):

```graphql
mutation RemoveItem($input: RemoveItemInput!) {
	removeItem(input: $input) {
		item {
			...All_Items_remove @allLists
		}
	}
}
```

`@allLists` cannot be combined with `@parentID`, and this one **is** enforced: `ValidateConflictingParentIDAllLists` reports `@parentID cannot appear alongside @allLists in document %q (found: %s)` (`packages/houdini-core/plugin/lists/validate.go:115-163`, message at `:150`; registered at `packages/houdini-core/plugin/validate.go:54`). The published statement is `docs/shared/_partials/list-operations.mdx:182`. There is no compile-time rule for `@allLists` with `@listID`; at runtime `@listID` wins because every ternary tests `opaqueListID` first (`packages/houdini/src/runtime/cache/index.ts:1030-1032, 1046-1047, 1072-1073, 1096-1097, 1122-1123, 1154-1155`), so `@allLists` is silently ignored when both are present. `Unverified`: whether a document carrying both compiles cleanly; settled by running the plugin on `...Foo_insert @allLists @listID(value: $id)`.

### What it changes

Exactly one thing in the artifact: the operation's `target` becomes `"all"`, overriding `defaultListTarget` (`packages/houdini-core/plugin/documents/artifacts/selection.go:1677-1686`):

```go
for _, dir := range selection.Directives {
    switch dir.Name {
    case graphql.PrependDirective:
        position = "first"
    case graphql.AppendDirective:
        position = "last"
    case graphql.AllListsDirective:
        target = "all"
    }
}
```

`target` is written only when non-empty (`selection.go:1507-1511`), so a document without `@allLists` and with the default `defaultListTarget: null` emits no `target` key at all. Real golden output with `target` (`packages/houdini-core/plugin/documents/artifacts/selection_operations_test.go:1186-1191`, source document `...All_Users_insert @with(filter: "Hello World") @allLists` at `:1131`):

```json
"operations": [{
    "action": "insert",
    "list": "All_Users",
    "position": "last",
    "target": "all"
}],
```

A remove with `@allLists` emits no `position` (remove never has one) but keeps the target (`selection_operations_test.go:1616-1620`); a toggle with `@allLists @prepend` emits `{"action": "toggle", "list": "All_Users", "position": "first", "target": "all"}` (`:1751-1759`).

`@allLists` is read on the same spread that carries `_insert`, `_remove`, `_toggle` or `_upsert`, and changes all of them identically. It never reaches the `_delete` form, which takes the `kind == "field"` path and sets no `Target` (`selection.go:1619-1634`), nor `_update`, which records no operation at all (see section 1).

### Runtime

The target only affects lookup. `packages/houdini/src/runtime/cache/index.ts:1029-1034`:

```ts
const exists = opaqueListID
    ? this.lists.getByOpaqueID(opaqueListID)
    : this.lists.get(operation.list, parentID, operation.target === 'all')
```

`ListManager.get(listName, id, allLists)` (`packages/houdini/src/runtime/cache/lists.ts:35-48`) delegates to `getLists` (`:62-108`), which for `allLists === true` flattens every parent's collection into one:

```ts
if (allLists) {
    return new ListCollection(
        Array.from(matches, ([_key, value]) => [...value.lists]).flat()
    )
}
```

`ListCollection` fans every method out across its members (`lists.ts:649-714`: `append`, `prepend`, `addToList`, `removeID`, `remove`, `toggleElement`, `upsertInList`). Each member list carries its own `recordID`, so a connection insert against each list walks that list's own parent and connection records. The per-list parent identity is fixed at registration (`lists.ts:135`: `const parentID = list.recordID || this.rootID`), sourced from the id of the record whose selection owns the list field (`packages/houdini/src/runtime/cache/subscription.ts:225-239`); root-level lists use `rootID`.

Nothing else differs: `parentID` is still resolved (it is simply unused for the lookup), and the `when` condition is still applied per list by `ListCollection.when` filtering on `validateWhen` (`lists.ts:707-713`).

### Edge cases

- `defaultListTarget: 'all'` is equivalent to `@allLists` on every operation and short-circuits `@parentID` validation (`packages/houdini-core/plugin/lists/validate.go:487-490`).
- `@allLists` on a spread whose name no document declares still fails: the lookup returns `null` and the cache `continue`s (`cache/index.ts:1033`).
- With `opaqueListID` (`@listID`) present, `target` is irrelevant: the opaque lookup wins (`cache/index.ts:1030-1032`).
- With `skipMatches`, `get`/`getByOpaqueID` filter out already-processed list instances so the same operation is not applied twice to one list when two payload fields select the same list (`cache/index.ts:988-1052`, `lists.ts:42-47, 54-58`).
- The public imperative cache API accepts the same flag: `cache.list('User_Friends', { allLists: true })` (`docs/shared/01-core/06-cache.mdx:272`, implementation `packages/houdini-core/runtime/public/cache.ts:48-58`).
- Houdini's own docs contradict themselves here. `docs/shared/_partials/list-operations.mdx:33` says that without `@parentID` "Houdini will update every instance of that list in the cache", but the runtime logs `Found multiple instances of "<name>". Please provide one of @parentID, @listID, or @allLists directives to help identify which list you want modify. ...` and returns `null` (`lists.ts:98-104`). The runtime wins: `@allLists` is required for the fan-out.

### Flamme today

**Reserved.** `@allLists` is in `RESERVED_DIRECTIVES` (`packages/core/src/validate.ts:94`) and every use is `FLM1008` (`docs/directives.md:577-579`). `ListOperation.target` exists and its type is `'all' | 'single'` (`packages/runtime/src/artifact.ts:271`), and `ListSpec`/`ListManager` have no fan-out: there is one membership array per name (`packages/runtime/src/cache/lists.ts:155-158`), so `target: 'all'` currently has nothing to select between. `docs/directives.md:233-235` says so explicitly.

### What a Vue port would need

1. Recognise `@allLists` on a list-operation spread and set `target: 'all'` (`packages/core/src/ir.ts`, next to the `@prepend`/`@append` position logic at `:1410-1419`).
2. Per-parent list instances before `@allLists` can mean anything: `ListManager` must key membership by `(name, parentRecordId)` and keep a collection per key, or `@allLists` is a no-op with a different name.
3. Reject `@allLists` together with `@listTarget` and `@parentID`, and decide whether `defaultListTarget: 'all'` (already a supported config value at `packages/core/src/config.ts:345`) should also short-circuit the parent validation.

---

## 5. `@includeListID`

### What it does

Puts an opaque list identifier on the list value in the cache and in the generated type, so a component can hand it back to a mutation and let the cache find exactly that list instance without knowing the parent record's id.

### Exact syntax

SDL (`packages/houdini-core/plugin/schema/generateDefinitions_test.go:90-91`):

```graphql
"""@includeListID exposes an opaque __id value on the list that can be passed to @listID on a mutation to target a specific list instance."""
directive @includeListID on FIELD
```

CURRENT SPELLING: `@includeListID`, one word, capital `ID`. Constant `IncludeListIDDirective = "includeListID"` (`plugins/graphql/conventions.go:23`). There is no `@include_list_id`, `@includeListId` or `@list_id` anywhere in the tree. The paired mutation-side directive is `@listID(value: ID!)` (`packages/houdini-core/plugin/schema/generateDefinitions_test.go:93-94`, constant `ListIDDirective = "listID"` at `conventions.go:25`).

Usage (`docs/shared/_partials/list-operations.mdx:41-66`):

```graphql
query AllItems {
    userNodes {
        items @list(name: "All_Items") @includeListID {
            id
        }
    }
}
```

```graphql
mutation NewItem($input: AddItemInput!, $listId: ID!) {
    addItem(input: $input) {
        item {
            ...All_Items_insert @listID(value: $listId)
        }
    }
}
```

### What it adds to the payload and why

The compiler validates the combination first: `@includeListID` **requires** `@list` or `@paginate` on the same field, or `@includeListID can only be used on fields that also have @list or @paginate in document %q` (`packages/houdini-core/plugin/lists/validate.go:64-113`, message at `:101`; registered at `packages/houdini-core/plugin/validate.go:56`). Registration is `FIELD`, no arguments (`packages/houdini-core/plugin/schema/write.go:757-772`).

The compiler then sets `includeListID` on the field's `list` object in the artifact (`packages/houdini-core/plugin/documents/artifacts/selection.go:1129-1135`, written in the `list` block at `:1337-1358`; the artifact type has `includeListID?: boolean` at `packages/houdini/src/runtime/types.ts:284`). Real golden (`packages/houdini-core/plugin/documents/artifacts/selection_lists_test.go:2122-2154`):

```ts
"list": {
    "name": "All_Users",
    "connection": false,
    "type": "User",
    "includeListID": true
},
```

It adds nothing to the GraphQL document: `@includeListID` is stripped from `raw` like the other compiler directives (`selection_lists_test.go:2115-2118`).

At read time the cache attaches the value to the hydrated list object (`packages/houdini/src/runtime/cache/index.ts:1453-1458`):

```ts
if (list?.includeListID && fieldTarget[attributeName] != null) {
    ;(fieldTarget[attributeName] as any).__id = opaqueListID(parent, list.name)
}
```

with `opaqueListID(parentID, listName) = \`${parentID}::${listName}\`` (`packages/houdini/src/runtime/cache/lists.ts:14-16`), the same string `ListManager.add` registers under (`lists.ts:163-164`). The generated TypeScript reflects it: the field's type becomes `fieldType & { __id: string }` (`packages/houdini-core/plugin/documents/artifacts/typescript/documents.go:730-736`), documented as `const listId = items?.__id  // string | undefined, typed by codegen` (`docs/shared/_partials/list-operations.mdx:51-54`).

On the mutation side the runtime resolves the opaque id back into a list instance and **bypasses the `(name, parentID)` lookup entirely** (`packages/houdini/src/runtime/cache/index.ts:1012-1034`), so `@listID` works when the parent type has no `id` field and when the parent record is not otherwise in the document. That is the reason it exists: `@parentID` requires knowing the parent record's id at mutation time (`docs/shared/_partials/list-operations.mdx:37`). The value carried in the operation's `"listID"` key is the **opaque `${parentID}::${listName}` string** (the `__id`), not the raw parent record id (`packages/houdini/src/runtime/cache/index.ts:1012-1026`, type `listID?: ValueNode` at `packages/houdini/src/runtime/types.ts:220`; runtime test `packages/houdini/src/runtime/cache/tests/list.test.ts:6581-6660`, which asserts `__id === opaqueListID(id('User','1'), 'All_Users')` at `:6637-6638` and then feeds it back as `listID: { kind: 'String', value: opaqueID }` at `:6652`).

Because the opaque key encodes the parent, two lists on one parent get distinct `__id`s, which is what the runtime test `@includeListID generates distinct keys for two lists on the same parent` pins (`packages/houdini/src/runtime/cache/tests/list.test.ts:6502-6562`); the plain-list and connection cases are pinned at `:6339-6398` and `:6398-6463`.

### Flamme today

**Reserved.** `includeListID` is in `RESERVED_DIRECTIVES` (`packages/core/src/validate.ts:93`) and rejected with `FLM1008`. The artifact type keeps the member as an explicit reservation: `ListSpec.includeListID?: boolean` with the comment "Reserved: `@includeListID` is rejected with FLM1008" (`packages/runtime/src/artifact.ts:262-263`).

### What a Vue port would need

1. Stop rejecting `@includeListID`; set `ListSpec.includeListID` in `buildList` (`packages/core/src/ir.ts:1272-1289`).
2. Runtime: stamp `__id = "<parentRecordId>::<listName>"` on the read value (`packages/runtime/src/cache/read.ts`), and emit `__id: string` in the generated field type.
3. Runtime: accept `@listID(value:)` on a list-operation spread, carry it into `ListOperation` (the type has no `listID` member today, `packages/runtime/src/artifact.ts:266-273`), and resolve it through a `(parentId, name)` index instead of the name-only lookup.
4. Rejecting `@listID` without `@includeListID` on the declaring document would be honest but Houdini does not check it; a miss is simply a skipped operation.

---

## 6. `@refetchable`, `@refetch`, and the `@prepend` / `@append` positions

### `@refetchable`

SDL (`packages/houdini-core/plugin/schema/generateDefinitions_test.go:129-130`):

```graphql
"""@refetchable marks a fragment so it can be refetched on its own with new argument values"""
directive @refetchable on FRAGMENT_DEFINITION
```

No arguments. It generates an embedded query named `<Fragment>_Refetch_Query` (`RefetchQuerySuffix = "_Refetch_Query"`, `plugins/graphql/conventions.go:89-93`; `FragmentRefetchQueryName`, `:91-93`). The generator's own comment describes it (`packages/houdini-core/plugin/lists/refetchableDocuments.go:32-40`). Verbatim text has been transposed to ASCII:

```
// PrepareRefetchableDocuments looks for every fragment tagged with @refetchable and
// generates an embedded query (named <Fragment>_Refetch_Query) that re-fetches the
// fragment by id. This is the same wrapper @paginate generates for paginated
// fragments (node(id:) { ...Fragment @with(...) }) but without any list/pagination
// semantics. The generated query gets a refetch_meta row so the artifact picks up a
// "refetch" block with paginated: false.
```

`PrepareRefetchableDocuments` runs from `AfterValidate`, after the list-operation documents and the pagination documents (`packages/houdini-core/plugin/afterValidate.go:27-31`). It reuses the type's `resolve_query` or falls back to `node` (`refetchableDocuments.go:70`), spreads the original fragment with `@mask_disable` (`:352-355`), forwards the fragment's `@arguments` as query variables passed back through `@with` (`:393-449`), and writes a `refetch_meta` row with `paginated: false` (`:189-198, 459-470`).

Generated SDL, default `Node` resolution (`packages/houdini-core/plugin/lists/refetchableDocuments_test.go:52-68`):

```graphql
query UserInfo_Refetch_Query($id: ID!) {
    node(id: $id) {
        ...UserInfo @mask_disable
        __typename
        id
    }
}
```

with fragment arguments forwarded (`refetchableDocuments_test.go:83-92`):

```graphql
query UserInfo_Refetch_Query($filter: String, $id: ID!) {
    node(id: $id) {
        ...UserInfo_3Wbh3 @mask_disable @with(filter: $filter)
        __typename
        id
    }
}
```

and with a custom resolver (`refetchableDocuments_test.go:124-132`):

```graphql
query LegendInfo_Refetch_Query($title: String!) {
    legend(title: $title) { ...LegendInfo @mask_disable __typename title }
}
```

The companion's own artifact carries a **non-paginated** `refetch` block, golden (`packages/houdini-core/plugin/documents/artifacts/selection_refetchable_test.go:41-70`):

```ts
"refetch": {
    "path": [],
    "method": "offset",
    "pageSize": 0,
    "embedded": false,
    "targetType": "Node",
    "paginated": false,
    "direction": "forward",
    "mode": "Infinite"
},
```

`paginated: false` is exactly how the framework distinguishes a refetchable fragment from a paginated one: `const isRefetchable = !!refetchArtifact?.refetch && !refetchArtifact.refetch.paginated` (`packages/houdini-react/runtime/hooks/useFragmentHandle.ts:86`). The other five keys are meaningless here and are left at their defaults.

Both bindings derive the record id the same way: `entityRefetchVariables` (`packages/houdini/src/runtime/config.ts:76-91`) uses the type's custom resolve arguments, else its key fields (default `id`).

Type requirement and conflict with `@paginate`, both quoted in section 3.

Component surfaces:

- Svelte: `refetchableFragment(reference, document)` returns a store with `data`, `variables` and `refetch(values)`; the values are layered over what the fragment was last loaded with, and the record id is derived from the data on screen (`docs/svelte/03-loading-data/02-fragments.mdx:150-183`). The runtime guards are `refetchableFragment() must be passed a fragment document: ${store.kind}` and `refetchableFragment() must be passed a fragment with @refetchable` (`packages/houdini-svelte/runtime/fragments.ts:120-124`); the store observes the embedded query and sends `refetch` with `cacheParams: { disableSubscriptions: true, disablePartial: true }` (`packages/houdini-svelte/runtime/stores/refetchable.ts:80-87, 107-132`).
- React: `useFragmentHandle` returns `refetch` in the same handle (`docs/react/06-api-reference/11-useFragmentHandle.mdx:36-57`), sending with `stuff: { silenceLoading: true }` and the same two cache params (`packages/houdini-react/runtime/hooks/useFragmentHandle.ts:240-262`).

### `@refetch` (the field directive) is a different thing

SDL (`packages/houdini-core/plugin/schema/generateDefinitions_test.go:126-127`):

```graphql
"""@refetch marks a record in a mutation response so the cache refetches every document that depends on it"""
directive @refetch on FIELD
```

The compiler records a document-level root operation (`packages/houdini-core/plugin/documents/artifacts/selection.go:1055-1066`):

```go
for _, directive := range selection.Directives {
    if directive.Name == graphql.RefetchDirective {
        flags.RootOperations = append(flags.RootOperations, RootOperation{
            Action: "refetch",
            Type:   selection.FieldType,
            Path:   pathBuilder.FieldPath(selection),
        })
        break
    }
}
```

emitted as `"operations": [{ "action": "refetch", "type": ..., "path": [...] }]` at the artifact root (`selection.go:429-459`; the TypeScript shape is `RootOperation` at `packages/houdini/src/runtime/types.ts:167-171`, artifact field at `:161-163`). Golden (`packages/houdini-core/plugin/documents/artifacts/selection_operations_test.go:3030-3034`):

```json
"operations": [{
    "action": "refetch",
    "type": "User",
    "path": ["addFriend","friend"]
}],
```

The `path` is the alias chain from `PathBuilder.FieldPath` (`selection.go:618-624`), several entries keep document order (`selection_operations_test.go:3196-3204`), a field returning a list refreshes every record in it (`:3344-3348`, and `docs/shared/_partials/refetch.mdx`), and the directive also stays on the field's own artifact as `"directives": [{ "name": "refetch", "arguments": {} }]` (`selection_operations_test.go:2994-2997`).

At runtime the cache plugin handles it in `afterNetwork`, after the write (`packages/houdini-core/runtime/plugins/cache.ts:181-221`). It requires a mutation or subscription artifact with a non-empty `operations` and no `cacheParams.disableWrite` (`:193-198`), skips entries whose `action !== 'refetch'` (`:203`), collects `recordsAtPath(value.data, operation.path)` (`:207`; `recordsAtPath` walks the response and fans out over arrays, `cache.ts:12-33`), computes ids with `targetCache._internal_unstable.id(record.__typename ?? operation.type, record)` (`:208-211`) and calls `targetCache.refresh([...refreshIDs])` (`:219`). `Cache.refresh` (`packages/houdini/src/runtime/cache/index.ts:206-234`) resolves optimistic id maps, notifies every spec with `{ kind: 'refetch' }`, **skips specs whose kind is `Subscription`** ("subscriptions are a live stream from the server, so they are never asked to refetch", `:224-226`), and dedupes by `onMessage`. Consumers re-send the document with `policy: CachePolicy.NetworkOnly` (`packages/houdini-core/runtime/plugins/query.ts:77-86`).

`@refetch` has its own validation, all four messages from `ValidateRefetchDirective` (`packages/houdini-core/plugin/documents/validate.go:1767-1878`, registered `packages/houdini-core/plugin/validate.go:50`):

| Situation | Message |
|---|---|
| not a mutation or subscription | `@refetch can only be used in a mutation or subscription, but field %q appears in %s %q` (`:1827-1830`) |
| field does not return an object type | `@refetch can only be used on fields that return an object type, but field %q in document %q returns a %s` (`:1840-1843`) |
| combined with `@list` or `@paginate` | `@refetch cannot be combined with @list or @paginate (field %q in document %q)` (`:1853-1856`) |
| field returns a keyless type | `@refetch can only be used on types with keys, but field %q in document %q returns a keyless type` (`:1866-1869`) |

### Is there a Relay-style `@connection(key:, filters:)`?

**No.** There is no `@connection` directive: grep over `plugins/graphql/conventions.go` (the complete directive constant list, `:1-95`) and over `packages/houdini-core/plugin/schema/write.go` finds no `connection` directive. Connections in Houdini are a schema convention (`edges`/`node`/`pageInfo`), not a directive, and the cache key is derived from the field name plus its arguments (`computeKey`, `research/houdini-architecture.md:387-398`). The closest analogues are `@list(name:)` for membership and `@paginate(name:)` for a pageable connection, both of which name the field rather than re-key it.

### `@prepend` / `@append`

SDL (`packages/houdini-core/plugin/schema/generateDefinitions_test.go:68-72`):

```graphql
"""@prepend is used to tell the runtime to add the result to the end of the list"""
directive @prepend on FRAGMENT_SPREAD

"""@append is used to tell the runtime to add the result to the start of the list"""
directive @append on FRAGMENT_SPREAD
```

(The two descriptions are swapped relative to the names in the generated SDL; the compiler's behaviour is the sensible one.)

| Directive | Location | Arguments | Effect | Source |
|---|---|---|---|---|
| `@prepend` | `FRAGMENT_SPREAD` | none | sets the operation's `position` to `"first"` | `packages/houdini-core/plugin/schema/write.go:604-616`; `packages/houdini-core/plugin/documents/artifacts/selection.go:1679-1680` |
| `@append` | `FRAGMENT_SPREAD` | none | sets the operation's `position` to `"last"` | `packages/houdini-core/plugin/schema/write.go:618-636`; `selection.go:1681-1682` |
| neither | | | `projectConfig.DefaultListPosition`, defaulted to `"last"` when empty | `selection.go:1642-1646` |

Golden: `...All_Users_toggle @allLists @prepend` gives `"position": "first"` (`packages/houdini-core/plugin/documents/artifacts/selection_operations_test.go:1702, 1758`); the config path with `config.DefaultListPosition = "last"` gives `"position": "last"` (`:2157-2224`).

The two directives conflict with each other: `@prepend and @append cannot appear on the same fragment in document %q (found: %s)` (`packages/houdini-core/plugin/lists/validate.go:14-62`, message at `:49`; registered `packages/houdini-core/plugin/validate.go:55`). There is no rule restricting either to a list-operation spread: on any other fragment `extractOperation` returns `nil` (`selection.go:1666-1668`) and both are inert.

Note the generated SDL's descriptions are swapped relative to the behaviour: `@prepend` is documented as "add the result to the end of the list" and `@append` as "add the result to the start" (`packages/houdini-core/plugin/schema/write.go:607, 624`), while the compiler maps `@prepend` -> `"first"` and `@append` -> `"last"` (`selection.go:1679-1682`). The compiler wins, and the prose docs agree with the compiler (`docs/shared/_partials/list-operations.mdx:88-100`).

**These positions apply only to `@list` operations, never to pagination.** They are read inside `extractOperation`, in the fragment branch that has already established the spread's name ends in a list-operation suffix (`selection.go:1638-1696`). The pagination merge directions are computed independently from the schema's directional support and written on the *fields*, as `updates` (`selection.go:1076-1085`, `:1373-1394`), which no directive on a spread can influence. `position` reaches only `addToList` (`packages/houdini/src/runtime/cache/index.ts:1054-1062`), `toggleElement` (`:1080-1086`) and `upsertInList` (`:1104-1112`). So `...Friends_insert @prepend` splices an edge at the head of a `@list` connection, and there is no way to write `@prepend` on a spread to change which end a paginated page merges into: that is `mode` plus the schema's directional support, and `loadPreviousPage` versus `loadNextPage`.

Related directives in this area, for completeness:

- `@parentID(value: ID!)` on `FRAGMENT_SPREAD` resolves the parent record for the operation (`packages/houdini-core/plugin/schema/generateDefinitions_test.go:87-88`, `selection.go:1608-1610`; runtime `cache/index.ts:993-1010`; error `parentID value must be a string` at `:1005`).
- `@listID(value: ID!)` on `FRAGMENT_SPREAD` resolves the list by opaque id (`generateDefinitions_test.go:93-94`, `selection.go:1611-1613`; runtime `cache/index.ts:1012-1026`; error `listID value must be a string` at `:1022`).

### Flamme today

- `@refetchable` and `@refetch` are both reserved (`packages/core/src/validate.ts:87-88`) and rejected with `FLM1008`. There is no `<Fragment>_Refetch_Query` generation, no `refetch` on `useFragment`, and no `RootOperation` handling (`packages/runtime/src/artifact.ts:47` declares `operations?: readonly ListOperation[]` only, which is the list-operation array, not the root-operation array).
- `@prepend` and `@append` **work** and mean the same thing: they set a list operation's position to `'first'` / `'last'` (`packages/core/src/ir.ts:1410-1419`; `docs/directives.md:61-62, 196-214`). `defaultListPosition` defaults to `'last'` (`packages/core/src/config.ts:344`).
- Flamme's `@when` doubles as the conditional-list-operation feature that Houdini reserves; see section 0.3.

### What a Vue port would need

1. `@refetchable` is a self-contained addition: an emitter for `<Fragment>_Refetch_Query`, a validation rule for the type condition, a `refetch(values)` on the fragment handle, and the same second-observer pattern as fragment pagination. It shares all its machinery with section 3.
2. `@refetch` is small: a `RootOperation` array on the artifact plus a refresh call after a mutation write. The cache already has `refresh`-equivalent machinery in the dirty set (`packages/runtime/src/cache/lists.ts:53-58`).
3. `@parentID` and `@listID` need per-parent list instances (section 4) and an opaque-id index (section 5) respectively.
4. Nothing in this section is framework-specific.

---

## 7. Offset pagination end to end

### Config

`defaultPaginateMode` is the only pagination key (`packages/houdini/src/lib/config.ts:100`, default `'Infinite'` at `packages/houdini/src/lib/project.ts:29`). `supressPaginationDeduplication` (sic, one `p`) prevents the runtime from deduplicating pagination requests (`packages/houdini/src/lib/config.ts:103-105`; carried to Go at `packages/houdini/src/lib/database.ts:604` and `plugins/config.go:130`). There is no `defaultPageSize` and no `pagination` config block; page size comes from the document.

### Detection, and the document it produces

Two different questions, answered by two different mechanisms. Do not conflate them.

**`refetch.method` is decided by the field's value type, not by its arguments** (`packages/houdini-core/plugin/documents/artifacts/selection.go:1099-1104`):

```go
// track the pagination type
if selection.List.Connection {
    flags.Refetch.Method = RefetchMethodCursor
} else {
    flags.Refetch.Method = RefetchMethodOffset
}
```

`Connection` is `(b.type_modifiers NOT LIKE '%]%') AS connection` (`packages/houdini-core/plugin/lists/validate.go:744`), which is `true` for an object type and `false` for a list type. So a **list-typed** field gets `method: "offset"` even if it declares `first`/`after`, and a **connection-typed** field always gets `method: "cursor"`. The repo's note at `research/parity-matrix-facts.md:234-236` ("the strategy is detected from the field's arguments (`first`/`after` versus `limit`/`offset`)") is wrong on this point.

**Which strategies are legal** is a separate check on the schema's field argument definitions (`validate.go:1382-1388`):

```go
forwardPagination   := (fieldArgs["first"] == "Int" && hasAfter)
backwardsPagination := (fieldArgs["last"] == "Int" && hasBefore)
cursorPagination    := forwardPagination || backwardsPagination
offsetPagination    := (fieldArgs["offset"] == "Int" && fieldArgs["limit"] == "Int")
```

Offset requires **both** `offset: Int` and `limit: Int`; `hasAfter`/`hasBefore` are presence checks only. When both strategies are declared, the cursor branch is taken and the offset branch is skipped, with no diagnostic (`validate.go:1402, 1430`). Offset lists are forced forward-only: `paginate: "forward"` with `supports_forward: true` (`validate.go:1469-1475`), and `supports_backward` defaults false (`packages/houdini/src/lib/database.ts:384`).

Argument injection follows connection-ness, not the applied arguments: `determinePaginationArguments` adds `first`/`after` (plus `last`/`before` when backward) for a connection and `limit`/`offset` otherwise (`paginationDocuments.go:614-663`).

A second, unrelated path emits `method: "offset"`: a document with no list at all (a plain `@refetchable` fragment) defaults the method in `collect.go:808-810` (`if method == "" { method = "offset" }`), which is why `<Fragment>_Refetch_Query` carries `"method": "offset", "pageSize": 0, "paginated": false` (`packages/houdini-core/plugin/documents/artifacts/selection_refetchable_test.go:41-70`).

No companion document is generated for an offset query either: operation-level pagination is always in place (`paginationDocuments.go:566-591`, `:1348-1349`). Golden refetch block for an offset **fragment** field, input `fragment PaginatedFragment on User { friendsByOffset(limit:10, filter: "hello") @paginate { id } }` (`packages/houdini-core/plugin/documents/artifacts/selection_pagination_test.go:546-600`):

```ts
"refetch": {
    "path": ["friendsByOffset"],
    "method": "offset",
    "pageSize": 10,
    "embedded": true,
    "targetType": "User",
    "paginated": true,
    "direction": "forward",
    "mode": "Infinite"
},
```

`pageSize: 10` is the `limit: 10` literal (`validate.go:649`). The field carries the merge direction itself (golden `:606-607`):

```ts
"updates": ["append"],
```

Offset fields get `["append"]` **on the field**: the emit condition is `selection.List == nil || (selection.List != nil && !selection.List.Connection)` (`selection.go:1373-1394`), fed by `if selection.List.SupportsForward { updates = append(updates, "append") }` (`:1079-1081`). Their children inherit no updates (`subSelUpdates = []string{}`, `:1186-1189`). That is the mechanical reason offset pages merge into one array: the array field is the merge target, not `edges`.

For the fragment case, the companion pair is `<Name>_paginated` plus `<Name>_Pagination_Query` (`paginationDocuments.go:672, 856-864`), with `limit: Int` and `offset: Int` added as arguments (`:647-659`). Golden (`packages/houdini-core/plugin/lists/paginationDocuments_test.go:837-865`):

```graphql
fragment Believers_paginated_1uyQEt on Legend { ... believers(limit: $limit, offset: $offset) @paginate { ... } }
```
```graphql
query Believers_Pagination_Query($limit: Int = 10, $offset: Int, $title: String!) @dedupe(match: Variables) {
    legend(title: $title) { ...Believers_paginated_1uyQEt @mask_disable @with(limit: $limit, offset: $offset) ... }
}
```

### Variables a page request sends

`offsetHandlers` (`packages/houdini/src/runtime/pagination.ts:416-545`) returns `{ loadNextPage, fetch }` only; there is **no `loadPreviousPage`** for offset. `getOffset` (`:443-455`):

```ts
let offset =
    (artifact.refetch?.start as number) ||
    countPage(artifact.refetch!.path, getState()) ||
    artifact.refetch!.pageSize
if (isSinglePage) {
    offset += getVariables()?.offset ?? 0
}
return offset
```

`artifact.refetch.start` is never emitted (section 2), so the first offset is the current array length via `countPage` (`packages/houdini/src/runtime/pageInfo.ts:37-59`) or `pageSize`.

`loadNextPage` (`pagination.ts:460-504`), signature `{ limit, offset, fetch, metadata }` (`:460-470`) returning `Promise<void>` (`packages/houdini/src/runtime/types.ts:434-441`):

```ts
const queryVariables: Record<string, any> = {
    ...getVariables(),
    offset: offset ?? getOffset(),
}
if (limit || limit === 0) { queryVariables.limit = limit }
if (!queryVariables.limit && !artifact.refetch!.pageSize) throw missingPageSizeError('loadNextPage')
const targetFetch = isSinglePage ? parentFetch : parentFetchUpdate
await targetFetch({ variables: queryVariables, fetch, metadata,
    policy: isSinglePage ? artifact.policy : CachePolicy.NetworkOnly, session: await getSession() })
const pageSize = queryVariables.limit || artifact.refetch!.pageSize
currentOffset = offset + pageSize
```

The request is the **same document** with `offset` advanced and `limit` carried, and the merge direction is hardcoded by the framework wiring: Svelte passes `cacheParams: { applyUpdates: ['append'] }` (`packages/houdini-svelte/runtime/stores/pagination/query.ts:173-184`), React defaults `updates = ['append']` (`packages/houdini-react/runtime/hooks/useDocumentHandle.ts:177-187`). `currentOffset` is `NaN` when the caller omits `offset` (undefined plus pageSize), which is absorbed by `currentOffset || getOffset()` (`pagination.ts:528`).

Note `offsetHandlers` does **not** merge `artifact.input.defaults`, unlike `cursorHandlers.loadPage` (`pagination.ts:79-84` versus `:476-483`), so an offset page relies on the document's own variable defaults for `limit`. The e2e fixture proves the behaviour: `e2e/kit/src/routes/pagination/query/offset/+page.gql` uses `usersList(limit: 2, snapshot: ...) @paginate` and the second click loads items 3-4 (`e2e/kit/src/routes/pagination/query/offset/spec.ts:8-17`).

`offsetHandlers.fetch` (`pagination.ts:505-543`) is the refetch path: it counts `currentOffset || getOffset()` and sends `limit: count` when there is no page size or the count exceeds it, so a refetch after several pages reloads the whole window in one request.

### How the cache merges an offset page

There is **no per-offset cache key**: the field keeps one key (its own arguments minus the page arguments, since the artifact `keyRaw` for a paginated field strips them), and `applyUpdates: ['append']` concatenates the new page's array onto the old one at write time (`packages/houdini/src/runtime/cache/index.ts:609-632`). Deduplication by record id happens for link arrays through `filterIDs` (`cache/index.ts:826-909`), which is what keeps a re-fetched overlapping window from duplicating entries.

### `pageInfo` in offset mode

**Never computed, and not part of any offset surface.** `pageInfo` injection is gated on `connection = true`: `AddDocumentFields` walks discovered lists with `WHERE connection = true` (`packages/houdini-core/plugin/documents/addFields.go:191-206`), inserts the `pageInfo` selection (`:229-234`) with `hasNextPage`, `hasPreviousPage`, `startCursor`, `endCursor` (`:243-256`), links it (`:259-273`) and attaches it to the list field (`:275-289`). For a list-typed field none of that happens, and the golden offset artifact has no `pageInfo` (`selection_pagination_test.go:611-630`).

`offsetHandlers` never calls `extractPageInfo` (only `cursorHandlers` does, `pagination.ts:112, 198-210, 289-302, 352`), and the offset stores do not expose it: Svelte's `QueryStoreOffset` has no `subscribe` override, unlike `QueryStoreCursor` which merges `pageInfo: extractPageInfo(...)` (`packages/houdini-svelte/runtime/stores/pagination/query.ts:117-129` vs `:132-188`), and React's offset branch returns `loadNext`/`loadNextPending` with no `pageInfo` (`packages/houdini-react/runtime/hooks/useDocumentHandle.ts:170-197, 243-247`).

So an offset list has no `hasNextPage`: the Svelte docs say `pageInfo` is "Only valid for cursor-based pagination" (`docs/svelte/03-loading-data/04-pagination.mdx:158`), while the React docs claim "The handle still exposes `pageInfo` for tracking whether more pages exist" (`docs/react/03-loading-data/04-pagination.mdx:73-78`), which the code contradicts. The code wins.

### Errors

| Situation | Exact message | Source |
|---|---|---|
| Offset-paginated field with no `limit` applied | `Field %q in document %q with offset-based pagination must have an 'limit' argument` (sic) | `packages/houdini-core/plugin/lists/validate.go:1430-1439` |
| Field declares neither cursor nor offset arguments | `Field %q in document %q does not support a valid pagination mode (cursor-based or offset-based)` | `validate.go:1440-1448` |
| No `limit` and no `pageSize` at runtime | `loadNextPage is missing the required page arguments. For more information, please visit this link: https://houdinigraphql.com/guides/pagination` | `packages/houdini/src/runtime/pageInfo.ts:8-12`; thrown as a bare object, not an `Error`, at `pagination.ts:487-489` |
| Paginated fragment whose target type has no type config | `Missing type refetch configuration for %s. For more information, see https://houdinigraphql.com/guides/pagination#paginated-fragments` | `packages/houdini-svelte/runtime/stores/pagination/fragment.ts:63-65` |

Because the compiler injects `limit`/`offset` when it processes the field, the "must have an 'limit' argument" error fires on the **user's** document before injection, so a bare `@paginate` on an offset field is rejected and `users(limit: 10) @paginate` is the minimum legal form. "Applied" counts literals, variables with defaults, and non-null variable types (`validate.go:1247-1253`). A `limit`-only list with no `offset: Int` in the schema hits the "does not support a valid pagination mode" error instead, because the mode check requires both (`:1388`).

### Flamme today

**Not implemented, and the detection is currently thrown away.** `registerPagination` computes `method: has('offset') || has('limit') ? 'offset' : 'cursor'` (`packages/core/src/ir.ts:1245`) and stores it on `PaginationSpec`, but `refetchOf` hardcodes `method: 'cursor'` (`packages/core/src/ir.ts:1258-1270`), so the runtime never sees `'offset'`. There is no `offsetHandlers` equivalent, no `limit`/`offset` page-variable construction, no `pageSize` from `limit`, and the cursor-argument planner binds all four cursor names unconditionally (`packages/core/src/paginate.ts:84-91`). `RefetchSpec.method` accepts `'offset'` (`packages/runtime/src/artifact.ts:297`) but nothing produces it.

Flamme's detection predicate also differs from Houdini's in the opposite direction from what one might expect. Houdini's `method` is connection-ness of the **value type** (`selection.go:1099-1104`), and Flamme's `registerPagination` effectively approaches that with `has('offset') || has('limit')` on the paginated type (`packages/core/src/ir.ts:1231-1245`), so Flamme classifies a connection type that happens to declare an `offset` field as offset while Houdini would call it cursor; and Flamme never applies Houdini's rule that offset requires **both** `offset: Int` and `limit: Int` on the field itself (`validate.go:1388`).

### What a Vue port would need

1. `refetchOf` must carry the real `method` and `direction` (`packages/core/src/ir.ts:1258-1270`).
2. `method` must be derived from connection-ness, not from the presence of an `offset`/`limit` field: `PaginationSpec.paginated` already means "the value type is a connection" (`packages/core/src/ir.ts:1227-1230`), so `method = paginated ? 'cursor' : 'offset'` is the faithful rule.
3. The cursor-argument planner needs an offset sibling: bind `limit` and `offset` as variables (same `paginate.ts` pattern) instead of the four cursor names, and derive `pageSize` from `limit`/`last`.
4. Validation: require both `offset: Int` and `limit: Int` on the field for offset mode, and require an applied `limit` (Houdini's message text is in the table above).
5. A runtime `offsetHandlers` equivalent in `packages/runtime/src/cache/pages.ts`: `getOffset` (start, else current array length via a `countPage` equivalent, else pageSize), `loadNextPage`, and the `fetch` override that reloads the window with `limit: count`.
6. `updates: ['append']` on the offset field itself (`packages/core/src/ir.ts:1426-1450` currently only handles the Infinite connection case, and it also needs Houdini's emit condition, which is not "connection or not" but "SupportsForward").
7. Vue surface: `loadNextPage()` only, and no `pageInfo`. Flamme's `QueryHandle` currently always exposes `pageInfo`, `hasNextPage`, `hasPreviousPage`, `loadPreviousPage` (`packages/vue/src/query.ts:317-330`); for offset mode those must be typed as unavailable rather than reported as an all-false page that keeps an arrow live.

---

## 8. Key conflicts and unsupported combinations

### Two `@paginate` fields in one document

**Compile error.** `@paginate can only appear once in a document; found %d occurrences in document %q` (`packages/houdini-core/plugin/lists/validate.go:440-464`, validator registered at `packages/houdini-core/plugin/validate.go:60`). The check groups every `selection_directives` row with `directive = 'paginate'` by document and reports when a document has more than one, with a location per occurrence.

This is the same policy as Flamme's `FLM1009` (`packages/core/src/validate.ts:822-835`), and the reason is structural: there is a single artifact-level `refetch` block, assigned at `packages/houdini-core/plugin/documents/artifacts/selection.go:1087-1114` under `if flags.Refetch == nil || selection.List.Paginated`, so a second paginated field would overwrite the first. The counting is per document row through `selection_refs`, so two `@paginate` in two different fragments spread by one query do not trigger it, and two on the same field are already blocked by GraphQL's non-repeatable-directive rule.

`@paginate` and `@list` in the **same document** is a different case and is explicitly allowed, with `@paginate` winning: `// @paginate always wins over @list when both appear in the same document` (`selection.go:1087-1088`), covered by `TestPaginatePathWinsOverListPath` (`packages/houdini-core/plugin/documents/artifacts/selection_lists_test.go:2225-2320`), which asserts `"path": ["usersByCursor"]` rather than `["users"]` in both directive orders. Only the **same field** carrying both is an error (`packages/houdini-core/plugin/lists/validate.go:195-204`).

### A connection field with no cursor arguments

Depends on whether the schema declares any.

- **Schema declares cursor arguments, user applies neither `first` nor `last`, mode is not `SinglePage`**: `Field %q in document %q with cursor-based pagination must have either a 'first' or a 'last' argument` (`validate.go:1402-1415`).
- **Schema declares both `first` and `last`, user applies both, mode is not `SinglePage`**: `Field %q in document %q with cursor-based pagination cannot have both 'first' and 'last' arguments in Infinite mode.` (`validate.go:1417-1429`).
- **Mode is `SinglePage`**: both checks are skipped (`paginateMode != "SinglePage"` guards), so a bare `@paginate(mode: SinglePage)` with no page argument is legal.
- **Field's type is not a connection at all**: `Looks like you are trying to use the "paginate" directive on a field but your field does not conform to the connection spec:\nthe connection type must have an edges field whose type has node as a field. ...` (`validate.go:1024-1030, 1089-1093`).
- **Schema declares neither cursor nor offset arguments**: `Field %q in document %q does not support a valid pagination mode (cursor-based or offset-based)` (`validate.go:1440-1448`).

Flamme has none of these four checks. Its only `@paginate` shape check is `schema.fieldType(named3.name, 'edges') === undefined && !hasList(fieldType)` -> `FLM1007` with the message `@paginate requires a connection field; "<field>" is <T> and has no "pageInfo" field.` (`packages/core/src/validate.ts:928-940`), plus `FLM1024` for a cursor variable the document already declares with an incompatible type (`:941-959`).

### A fragment `@paginate` inside a `@list`

**Compile error**, and the paginated field does not even have to be in a fragment for the first form: `Paginated fields cannot be inside of lists. Please move this field into a fragment` (`packages/houdini-core/plugin/lists/validate.go:1369-1379`). The detection is the recursive `ValidateParentID` query, which walks up to two levels of parents from every `@paginate` or `@list` selection looking for a type modifier containing `]` (a list type) (`validate.go:476-617`, list-type test at `:520`). It also collects any `@paginate`/`@list` declared inside a **fragment** into the constrained set (`:542-555`), which is the "fragment `@paginate` sits inside a `@list`" case.

The related constraint is the `@parentID` requirement: an operation against a constrained list needs `@parentID`, `@listID` or `@allLists`, or it is `operations on %q requires a parentID` (`validate.go:601-613`). With `defaultListTarget: 'all'` the whole validation is skipped (`:487-490`).

Flamme has neither rule. `@paginate` inside a fragment is rejected outright (`packages/core/src/validate.ts:836-845`), and there is no list-ancestor walk: a `@list` field containing a `@paginate` field in a query is accepted today.

### `@paginate` on a field with no `pageInfo` in the selection

**No error.** The compiler injects it. `packages/houdini-core/plugin/documents/addFields.go:204-290` adds `pageInfo` with `hasNextPage`, `hasPreviousPage`, `startCursor`, `endCursor`, and `:292-318` adds `cursor` to the edge selection. Both appear in `raw`, so the server returns them (golden `selection_pagination_test.go:186-200`: `cursor`, `__typename`, `pageInfo { hasNextPage hasPreviousPage startCursor endCursor }`). The published docs say the same: "Houdini automatically includes the `pageInfo` fields, so you don't need to select them yourself" (`docs/svelte/03-loading-data/04-pagination.mdx:70`).

Flamme matches this: it injects `pageInfo` with the four fields plus `__typename` when absent, marked `visible: false` so masking hides it (`packages/core/src/ir.ts:902-921`).

### The `name` argument on `@paginate`

`@paginate(name: "All_Items")` registers the paginated connection under that name so list operations can target it, which is why `@list` is redundant on a paginated field (`validate.go:195-204`). The name is what appears in `discovered_lists.name` (`validate.go:805, 1041`) and from there in the generated `<name>_insert` / `_remove` / `_toggle` / `_upsert` / `_update` documents. It does **not** appear in the artifact's `refetch` block and does not change the cache key.

Duplicate names are an error globally: `encountered duplicate list name %s` (`validate.go:942-951`) and `List %q is defined more than once` (`:1349-1359`). A `@paginate(name:)` and a `@list(name:)` therefore share one namespace. Flamme's `@list` names are also global and checked (`FLM1012`, `packages/core/src/validate.ts:1475-1510`), but there is no `@paginate(name:)` to collide with.

### Edges versus nodes

There is no validation that a paginated connection returns edges; instead, a connection **without** `edges { node }` in the selection is repaired. Discovery first drills into a literal `edges { node }` selection, only when the field's type is not a list (`packages/houdini-core/plugin/lists/validate.go:691-725`); then it falls back to the schema with `LEFT JOIN type_fields schema_edges ON schema_edges.parent = b.base_list_type AND schema_edges.name = 'edges'` and `schema_node ... name = 'node'` (`:766-772`). When `list.NodeType == "" && list.Connection && list.SchemaNodeType != ""` it **inserts internal `edges`, `node` and `node.__typename` selections** so the rest of the pipeline has somewhere to hang `cursor` and `pageInfo` (`:953-1020`), with the comment "as long as the schema conforms to the connection spec".

Only if neither the selection nor the schema yields a node type is it an error: `list.NodeType == "" || list.SelectionID == 0` emits `invalidConnectionErr` (`:1022-1031`, string at `:1089-1093`). A connection type with no `edges` field in the schema lands there.

Non-connection paginated fields get no edges validation at all: `final_list_type` and `node_id` resolve to the list's element type and the field's own selection (`CASE WHEN b.type_modifiers LIKE '%]%' THEN b.base_list_type ELSE n.node_list_type END`, `:733-741`), which is also why they are classified `method: "offset"`.

The consequence worth noting: the compiler can emit a document selecting `pageInfo` on a connection type whose schema has no `pageInfo` field, because injection is unconditional for connections and the pipeline is single-pass (`Validate -> AfterValidate -> ... -> GenerateDocuments`, `packages/houdini/src/lib/codegen.ts:866-879`), with no re-validation after injection. `Unverified`: whether that fails at request time; settled by compiling a connection type without `pageInfo` and sending the document.

Flamme's behaviour is the reverse of the repair: it refuses a paginated field whose type has no `edges` and is not a list, `FLM1007` (`packages/core/src/validate.ts:928-940`), and does not synthesize `edges`. `packages/runtime/src/cache/pages.ts:379-419` reads a connection's edges by response key and tolerates a missing `edges` by returning `[]`.

---

## 9. What depends on Houdini's subscription / `@live` machinery, or on SvelteKit / React

**`@live` does not exist at this revision.** Grep over the whole tree finds no `LiveDirective`, no `"live"` directive constant, and no `live` entry in the SDL golden (`packages/houdini-core/plugin/schema/generateDefinitions_test.go:62-142` is the complete directive list). The only `live` token in the runtime is an unrelated comment (`packages/houdini/src/runtime/cache/index.ts:587`). `Unverified`: whether a `@live` directive existed in an earlier Houdini line; settled by a full-history search of `plugins/graphql/conventions.go`, which a shallow clone cannot answer.

**Nothing in the pagination or list machinery depends on subscriptions.** Every file that implements the features above is framework-free:

| Module | Imports | Framework coupling |
|---|---|---|
| `packages/houdini/src/runtime/pagination.ts` | `deepEquals`, `pageInfo`, `config`, `types` (`:1-14`) | none |
| `packages/houdini/src/runtime/pageInfo.ts` | `constants`, `types` (`:1-2`) | none |
| `packages/houdini/src/runtime/cache/lists.ts` | `deepEquals`, `flatten`, `types`, `cache/index`, `storage`, `stuff` (`:1-12`) | none |
| `packages/houdini/src/runtime/cache/index.ts` (list-operation and `includeListID` paths) | cache internals | none |

The one piece of ambient state is `getCurrentConfig()` inside `cursorHandlers.getEntityVars()` (`pagination.ts:50`, `packages/houdini/src/runtime/config.ts:106-120`): a module-level `_configFile` with a default fallback and a `getMockConfig()` test hook. It is a build-time-injected singleton, not a framework dependency. A Vue port must supply the same config (type `resolve.arguments` and `keyFieldsForType`) or fragment pagination cannot derive the owner's key variables.

Subscriptions touch lists and pagination only through two optional integration points, both of which are cache-level, not transport-level:

1. `@refetch` calls `cache.refresh([...ids])` after a subscription write as well as a mutation write (`research/houdini-architecture.md:446`, `:452`; `packages/houdini/src/runtime/cache/index.ts:206-234`). The subscription plugin is one of the callers; a Vue port needs the `refresh`-equivalent, not the transport.
2. Subscriptions skip the refresh notification path because "their data is pushed, not pulled" (`research/houdini-architecture.md:446`).

**Svelte-specific surface** (all thin wrappers over the shared handlers, none of it semantic):

- `QueryStoreCursor` / `QueryStoreOffset` (`packages/houdini-svelte/runtime/stores/pagination/query.ts`): create the second observer, bind `fetch`/`fetchUpdate`, re-export `pageInfo` through a `derived` store (`:117-129`), swallow `AbortError` (`:89-97, 106-114`).
- `paginatedFragment` / `refetchableFragment` stores (`packages/houdini-svelte/runtime/stores/pagination/fragment.ts`, `:378-395`).
- SvelteKit specifics that do **not** affect pagination: `load_<QueryName>` helpers, `loadAll`, `setClientStarted`, the Vite preprocessor.
- Cursor-stack state for `SinglePage` back/forward lives in `previousCursors`/`nextCursors` arrays, which the Svelte store passes in (`packages/houdini/src/runtime/pagination.ts:27-28, 40-41`). React keeps them in `React.useRef` (`packages/houdini-react/runtime/hooks/useFragmentHandle.ts:45-46`). A Vue port keeps them in a `shallowRef` or a plain closure variable.

**React-specific surface** (again thin):

- `useSyncExternalStore` bridging a second observer (`packages/houdini-react/runtime/hooks/useFragmentHandle.ts:58-81`), `React.useMemo`-keyed observers (`:51-54`), `wrapLoad`'s pending booleans (`:122-139`), and `stuff: { silenceLoading: true }` on pagination sends (`:144-157`).
- Suspense and the render-phase `initialState` write are query-loading concerns, not pagination ones.
- React's `DocumentHandle` naming is `loadNext`/`loadPrevious`/`loadNextPending`/`loadPreviousPending` (`docs/react/06-api-reference/11-useFragmentHandle.mdx:13, 27`), while the shared core function is `loadNextPage`/`loadPreviousPage` (`packages/houdini/src/runtime/pagination.ts:129, 236`), and Svelte exposes `loadNextPage`/`loadPreviousPage` (`docs/svelte/03-loading-data/04-pagination.mdx:163-164`). Flamme already uses the Svelte spelling (`packages/vue/src/query.ts:325-330`), which is the closer match to the core.

**Consequences for a Vue port.** The surface can be matched without any of the framework machinery:

1. Keep `loadNextPage`/`loadPreviousPage` from the core, expose them as plain functions on the handle, and add `loadingNextPage`/`loadingPreviousPage` refs (Flamme already has both, `packages/vue/src/query.ts:323-330`).
2. Add `fetching`-style pending state for a cursor page only if the surface needs it; Houdini's React handle adds it, its Svelte store does not for queries.
3. Implement a second observer with `disableSubscriptions: true` (and, for `SinglePage`, `disablePartial: true`, which React passes at `useFragmentHandle.ts:149-156`) so a page load does not re-render the whole document. Flamme's `client.fetchNextPage` already passes `disableSubscriptions: true` (`packages/runtime/src/client.ts:643-648`).
4. Nothing here needs SvelteKit, React, `@live`, or a WebSocket.

---

## 10. Parity table

Column meanings: **Houdini behaviour** is the source-verified semantics above; **Flamme today** is what exists at `packages/core`, `packages/runtime`, `packages/vue`; **the smallest honest implementation** names the artifacts, cache writes and composable surface; **cost** is rough implementer-days for one person familiar with both codebases, not including tests.

| # | Feature | Houdini behaviour | Flamme today | Smallest honest implementation | Cost |
|---|---|---|---|---|---|
| 1 | `@list(name:)` on a connection, membership | One membership per `(name, parent record)`, stored as the list field's own cached value: `<Type>:<id>` strings for a plain list, or the embedded connection record's `edges` array of embedded edge ids for a connection (`cache/lists.ts:28, 116-165, 630-641`; `cache/index.ts:689-691, 1714-1717`) | One `List:<name>` record with an `ids` link array per name, no parent dimension (`packages/runtime/src/cache/lists.ts:16-25, 155-158`) | Keep `List:<name>` for v1 and document the divergence, or add a parent dimension: `List:<name>@<parentId>` and a `Map<name, Map<parentId, ids>>` in `ListManager` | 0.5 (keep) / 2 (parent dimension) |
| 2 | `_insert` / `_remove` / `_toggle` payload fields | Real internal fragment documents generated per named list (`insertOperations.go:285-335, 470-499`), printed into `documents.gql` and the artifact `raw`; `_insert`/`_toggle`/`_upsert`/`_update` copy the whole field selection, `_remove` only key fields + `__typename`. Operation recorded on the **payload field**: `"operations": [{action, list, position, target, ...}]` (`selection.go:1477-1556`). Only the spread name is checked (`:1648-1666`) | Reserved spread names matched by regex; no documents generated; same `operations`-on-the-field shape (`packages/core/src/validate.ts:988`, `packages/core/src/ir.ts:927, 985`) | Nothing for the three; add `_upsert`/`_update` to the regex and `update` to `ListOperation.action` (`packages/core/src/validate.ts:988`, `packages/runtime/src/artifact.ts:268`) | 0.5 |
| 3 | `_upsert` / `_update` / `_delete` | `_upsert`/`_update` are fragments (`insertOperations.go:285-335`); `_delete` is a generated per-type **directive** `@<Type>_delete` on a scalar field (`insertOperations.go:519-532`). `_update` records **no** artifact operation, so it only writes fields | `upsert` exists in the artifact type and runtime switch but no spread can select it; `update` and `_delete` absent (`packages/runtime/src/artifact.ts:268`, `packages/runtime/src/cache/lists.ts:213-230`) | Extend the regex to `(insert\|remove\|toggle\|upsert)`, add `upsert` to the regex only, and add `@<Type>_delete` on a scalar field as an operation with `type` set. `_update` needs no operation, matching Houdini | 1 |
| 4 | Mutation insert into a **connection** | Synthesizes an edge object `{__typename: "<T>Edge", node}` under `edges` with `applyUpdates: ['append'\|'prepend']`; no `cursor` is synthesized, and the read path suppresses the missing-cursor partial flag (`cache/lists.ts:310-362`; `cache/index.ts:1313-1336, 1472`) | Writes membership ids only; `connection.edges` is unchanged until refetch (`packages/runtime/src/cache/lists.ts:107-119`) | Add an edge-synthesis branch to `ListManager` writing the same records `writeSelection` writes, with an explicit `cursor` policy (omit and suppress partial, as Houdini does) | 1.5 |
| 5 | Mutation insert into a **plain list** | Writes `newEntries: [node]` at the field with `applyUpdates` (`cache/lists.ts:363-386`) | Writes membership ids only | Same as above, array branch | (with 4) |
| 6 | `@allLists` | `target: "all"` on the operation; lookup flattens every parent's collection and fans the method across it (`selection.go:1683-1684`, `cache/lists.ts:71-75, 649-714`) | Reserved, `FLM1008` (`packages/core/src/validate.ts:94`) | Needs per-parent instances (row 1) plus a `ListCollection`-style fan-out and `target` on `ListOperation` (already typed, `packages/runtime/src/artifact.ts:271`) | 2 (after row 1) |
| 7 | `@includeListID` / `@listID` | `__id = "<parentRecordId>::<listName>"` stamped on the read value and typed `& { __id: string }`; `@listID(value:)` resolves the list by opaque id, bypassing `(name, parent)` (`cache/index.ts:1453-1458, 1012-1034`, `lists.ts:14-16`, `typescript/documents.go:730-736`) | Both reserved, `FLM1008` (`packages/core/src/validate.ts:93`); `ListSpec.includeListID` typed but unused (`packages/runtime/src/artifact.ts:262-263`) | Stamp `__id` in `read.ts`, emit `& { __id: string }` in the type emitter, add `listID` to `ListOperation` and an opaque-id index in `ListManager` | 1.5 |
| 8 | `@parentID` | Resolves the parent record for an operation, literal or variable; error `parentID value must be a string` (`selection.go:1608-1610`, `cache/index.ts:993-1010`) | Reserved, `FLM1008` (`packages/core/src/validate.ts:91`) | Per-parent instances (row 1) + `parentID` on `ListOperation` + resolve at apply time | 1 (after row 1) |
| 9 | `@when` / `@when_not` | Arbitrary key/value args matched against the `@list` field's own arguments; compiled to `when: {must\|must_not: {k: {kind, value}}}` and compared with `deepEquals` (`selection.go:1572-1606`, `cache/index.ts:1821-1838`, `lists.ts:524-553`) | Different feature under the same name: `@when(argument: String!)` gates a spread's fields on a boolean variable, evaluated at read time and printed as `@include`/`@skip` (`docs/directives.md:41-42, 361-491`) | Rename or extend: keep the existing variable gate and add the argument-matching form on list-operation spreads, recording `filters` (already on `FieldSpec`) and a `when` on `ListOperation` | 2 (a second directive's worth of semantics) |
| 10 | `@prepend` / `@append` | `FRAGMENT_SPREAD` only, no args; set the list operation's `position` to `"first"`/`"last"`. **Never** affect pagination merge direction (`selection.go:1642-1686`, `schema/generateDefinitions_test.go:68-72`) | Implemented identically (`packages/core/src/ir.ts:1410-1419`) | Nothing | 0 |
| 11 | `@paginate` at operation level, cursor | Field directive; artifact gets an 8-key `refetch` block; no companion document; the document is rewritten in place with cursor variables and `@dedupe(match: Variables)` (`selection.go:391-412, 1091-1113`; `paginationDocuments.go:566-591, 1265-1383`) | Implemented, `SinglePage` default, no `name`, `method` hardcoded to `'cursor'` (`packages/core/src/ir.ts:1214-1270`) | Emit the real `method`/`direction`; add `@paginate(name:)`; read `pageSize` from `last`/`limit` and variable defaults | 1 |
| 12 | Infinite vs SinglePage, cache keys | Infinite strips page args and appends `::paginated`, mode-agnostic single slot; SinglePage keeps normalized `first, after, last, before` per cursor (`selection.go:954-982, 988-1021`), and `updates` is `[]` for SinglePage, `['append'/'prepend']` for Infinite (`:1076-1085`) | Same key shapes (`packages/core/src/ir.ts:1460-1479`) and the same `updatesFor` rules but derived from field names and only for Infinite (`:1426-1450`) | Derive `updates` from the schema's forward/backward support as Houdini does, not from field names | 0.5 |
| 13 | `loadNextPage` / `loadPreviousPage`, cursor | `cursorHandlers`: variable layering defaults < entity vars < caller vars < page input; `SinglePage` uses `previousCursors`/`nextCursors` stacks to re-issue the same query for back navigation; Infinite always fetches `NetworkOnly` and merges by `applyUpdates` (`pagination.ts:62-109, 129-335`) | `cursorHandlers` in `packages/runtime/src/cache/pages.ts:275-362` plus `adoptPage` page bookkeeping (`packages/runtime/src/cache/index.ts:473+`); `fetchPage` picks policy and `applyUpdates` the same way (`packages/runtime/src/client.ts:634-649`) | Align the no-op rules (Houdini returns a cache `QueryResult` when `!hasNextPage`; Flamme silently returns) and add the entity-variable layer for fragment pagination later | 0.5 |
| 14 | `@paginate` inside a fragment | Supported. Generates `<Fragment>_Pagination_Query` (a query cloning `<Fragment>_paginated`) and gives the fragment `embedded: true`, `targetType` = type condition. Page loads send the **companion query**, attached as `refetchArtifact` (`conventions.go:83-87`, `paginationDocuments.go:566-591, 672-713, 857-860`, `transform.ts:58-82`) | Rejected: `FLM1008` with the message naming `<FragmentName>_Pagination_Query` (`packages/core/src/validate.ts:836-845`) | Emitter for the companion query + `_paginated` clone; `embedded`/`targetType` on the fragment's `refetch`; `refetchArtifact` on the document handle; `useFragment` gains `pageInfo`, `hasNextPage`, `hasPreviousPage`, `loadNextPage`, `loadPreviousPage`, `loadingNextPage`, `loadingPreviousPage`; a second observer with `disableSubscriptions` | 4-6 |
| 15 | Fragment pagination limitations | Type condition must be `Node`-implementing or have a `resolve_query`; `@refetchable` + `@paginate` on one fragment is an error; a paginated field inside a `@list` is an error; a spread inside an `@loading` frame must no-op (`validate.go:244-261, 339-389, 1369-1379`; `pagination.ts:36-39`) | Only the blanket fragment rejection | Add the three validation rules when 14 lands; the `@loading` no-op becomes necessary only because Flamme's `@loading` frames exist | 1.5 (with 14) |
| 16 | `@refetchable` / `@refetch` | `@refetchable` generates `<Fragment>_Refetch_Query` with `paginated: false`; `@refetch` records a root operation `{action: "refetch", type, path}` refreshed after a write (`refetchableDocuments.go:32-40, 229-299`; `selection.go:1055-1066`, `docs/shared/_partials/refetch.mdx`) | Both reserved, `FLM1008` (`packages/core/src/validate.ts:87-88`) | `<Fragment>_Refetch_Query` emitter sharing row 14's machinery; `refetch(values)` on the fragment handle; `RootOperation` array on the artifact + a refresh call in the mutation plugin | 3 (shares 14) |
| 17 | Relay-style `@connection(key:, filters:)` | Does not exist. Connections are a schema convention and cache keys come from the field name plus arguments (`plugins/graphql/conventions.go:1-95` has no connection constant) | n/a | Nothing to match | 0 |
| 18 | Offset pagination | `refetch.method = "offset"` iff the field's **value type is a list, not a connection** (`selection.go:1099-1104`, `validate.go:744`); legality needs `offset: Int` **and** `limit: Int` on the field (`validate.go:1382-1388`); `offsetHandlers.getOffset` = `refetch.start` (never emitted) else current array length else `pageSize`; request is the same document with `offset` advanced and `limit` carried; merge is `applyUpdates: ['append']` on the field; no `pageInfo`, **no `loadPreviousPage`** (`pagination.ts:416-545`; `addFields.go:191-206`) | Detection computed then discarded: `refetchOf` hardcodes `'cursor'` (`packages/core/src/ir.ts:1245, 1258-1270`). No offset handler, no `limit`/`offset` variables, `pageSize` never from `limit` | Emit the real `method`, derived as `paginated ? 'cursor' : 'offset'`; offset sibling to `cursorArgumentPlan` binding `limit`/`offset`; `offsetHandlers` in `pages.ts` (`getOffset`, `loadNextPage`, the window-reloading `fetch`) with `updates: ['append']` on the field; `QueryHandle` reports `loadPreviousPage`/`pageInfo` as unavailable for offset | 2.5 |
| 19 | Two `@paginate` in one document | Compile error: `@paginate can only appear once in a document; found %d occurrences in document %q` (`validate.go:453-462`). Per document row, so two fragments each with one `@paginate` are fine | `FLM1009`, same policy, different wording (`packages/core/src/validate.ts:822-835`) | Optional: align the message text | 0.1 |
| 20 | Cursor field with no usable page arguments | Four distinct errors: no `first`/`last` in a non-SinglePage mode, both `first` and `last` in a non-SinglePage mode, no `limit` in offset mode, neither strategy declared (`validate.go:1402-1448`) | None of the four; only `FLM1007` for a non-connection and `FLM1024` for a cursor-variable type clash (`packages/core/src/validate.ts:928-959`) | Add the four checks to `validate.ts`, each keyed off `schema.fieldType` argument inspection, with Houdini's message text | 1 |
| 21 | `pageInfo` injection | Injected into `raw` and the selection when absent, for `connection = true` only (`addFields.go:191-289`) | Injected as `visible: false` when absent (`packages/core/src/ir.ts:902-921`) | Nothing | 0 |
| 22 | `@list` + `@paginate` on one field | Rejected: `@list is unnecessary on a field annotated with @paginate, simply use the 'name' parameter on @paginate instead` (`validate.go:195-204`). Both in one **document** on different fields is fine, and `@paginate` wins the `refetch` block (`selection.go:1087-1088`, test `selection_lists_test.go:2225-2320`) | Allowed on one field; no `@paginate(name:)` to make `@list` redundant | Add the rejection once `@paginate(name:)` exists (row 11), and register a paginated connection as a list name | 0.5 (with 11) |
| 23 | Framework coupling | None in the list/pagination core; `@live` does not exist; the only ambient state is the build-injected config singleton (`pagination.ts:1-14, 48-59`) | Core is framework-free; the Vue layer wraps `cursorHandlers` directly (`packages/vue/src/query.ts:257-330`) | Nothing | 0 |
| 24 | Vue composable surface | Svelte: `loadNextPage(pageSize?)` / `loadPreviousPage(pageSize?)`, `pageInfo`, `data`, `loading`, `partial`; offset has `loadNextPage` only and no `pageInfo`. React: `loadNext` / `loadPrevious` / `loadNextPending` / `loadPreviousPending`, `pageInfo`, minus `loadPrevious`/`pageInfo` in offset mode (`docs/svelte/03-loading-data/04-pagination.mdx:154-164`; `docs/react/06-api-reference/11-useFragmentHandle.mdx:13, 27`; `houdini-react/runtime/hooks/useDocumentHandle.ts:170-197`) | `useQuery` returns `pageInfo`, `hasNextPage`, `hasPreviousPage`, `loadingNextPage`, `loadingPreviousPage`, `loadNextPage()`, `loadPreviousPage()`, `refetch()` (`packages/vue/src/query.ts:317-338`) | Add a `useFragment`-shaped handle for rows 14 and 16 with the same names; keep the Svelte spelling (it matches the core function names); narrow the handle by `method` so offset does not advertise cursors | 1 (with 14) |

**Suggested order.** Rows 2, 3, 4, 5, 11, 12, 19, 20, 21 are independent of each other and of the fragment work; row 1 gates rows 6, 8 and 18's parent semantics; rows 14 and 16 share one emitter and one composable and should land together.

**Two rows are cheap and high-value for a Pokedex-shaped app**: row 11's `method`/`direction` fix (a three-line change that unblocks row 18 later) and row 2's `upsert` regex fix.

---

## Appendix: doc-versus-source conflicts found

| Claim | Where | Verdict |
|---|---|---|
| Paginated fragment store field is `loading` | `docs/svelte/03-loading-data/04-pagination.mdx:157` | The runtime publishes `fetching` (`packages/houdini-svelte/runtime/stores/pagination/fragment.ts:193-206`, `packages/houdini/src/runtime/types.ts:352-363`). Source wins |
| `loadNextPage(pageCount?: number, after?: string \| number)` and `loadNextPage(limit?: number, offset?: number)` | `docs/svelte/03-loading-data/04-pagination.mdx:73-77, 115-119`; declared type `packages/houdini-svelte/runtime/stores/pagination/fragment.ts:378-395` | The handler takes one object (`{first, after}` / `{limit, offset}`, `packages/houdini/src/runtime/pagination.ts:129-139, 460-470`, `packages/houdini/src/runtime/types.ts:418-441`) and the argument is destructured, so a positional number is silently ignored. Source wins |
| `loadNext(10)` | `docs/react/06-api-reference/11-useFragmentHandle.mdx:27` | Same as above: the React handle forwards to the same object-taking handler (`packages/houdini-react/runtime/hooks/useFragmentHandle.ts:188`) |
| `@paginate` on a fragment definition | `docs/react/06-api-reference/11-useFragmentHandle.mdx:14` | The SDL declares `@paginate on FIELD` (`packages/houdini-core/plugin/schema/generateDefinitions_test.go:66`, `packages/houdini-core/plugin/schema/write.go:570-583`), and nothing validates directive locations (`packages/houdini-core/plugin/validate.go:19-64`), so the document compiles to nothing. Docs wrong |
| Whether `$paginatedFragment.data` is the connection or holds it | `docs/svelte/03-loading-data/04-pagination.mdx:145` and `e2e/kit/src/routes/pagination/fragment/bidirectional-cursor/+page.svelte:28` use one level; `packages/houdini-svelte/runtime/fragments.ts:70-74` replaces `data` with a subscribe wrapper, implying two | `Unverified`; settled by running that spec |
| Without `@parentID`, "Houdini will update every instance of that list in the cache" | `docs/shared/_partials/list-operations.mdx:33` | The runtime logs `Found multiple instances of "<name>". Please provide one of @parentID, @listID, or @allLists directives ...` and returns `null` (`packages/houdini/src/runtime/cache/lists.ts:98-104`). Runtime wins |
| `@append(parentID: $postId)` | `docs/react/03-loading-data/05-subscriptions.mdx:66` | `@append` declares no arguments and the generic rule rejects unknown ones: `Unknown argument 'parentID' used with directive '@append'` (`packages/houdini-core/plugin/documents/validate.go:1427-1432`). Example unusable as written |
| `defaultListPosition` default and values | `docs/shared/01-core/01-config.mdx:51` says `"first"`/`"last"`, default `"first"`; `packages/houdini/src/lib/config.ts:88-90` says `'append'`/`'prepend'`, default `append`; DB CHECK `APPEND`/`PREPEND` (`database.ts:71`); compiler defaults the empty string to `"last"` (`selection.go:1642-1646`) | Four-way disagreement, see section 1. Only `"last"` is golden-tested |
| `@when` / `@when_not` argument shape | SDL at `packages/houdini-core/plugin/schema/generateDefinitions_test.go:96-100` declares no arguments | The compiler reads arbitrary arguments (`packages/houdini-core/plugin/documents/artifacts/selection.go:1572-1606`) and the docs use them (`docs/shared/_partials/list-operations.mdx:193`). Compiler and docs win |
| `@includeListID` `__id` is "typed by codegen" and read as `items?.__id` | `docs/shared/_partials/list-operations.mdx:51-54` | Matches `packages/houdini-core/plugin/documents/artifacts/typescript/documents.go:730-736`; docs correct |
| `@prepend` / `@append` descriptions | `packages/houdini-core/plugin/schema/write.go:607, 624` | Swapped relative to the compiler's mapping (`selection.go:1679-1682`). Compiler wins |
| `@includeListID` registered location | comment at `packages/houdini-core/plugin/schema/write.go:757` says `FIELD_DEFINITION`; the registered location is `FIELD` (`:766-769`) | Registration wins |
| `_update` list fragments | `docs/shared/_partials/list-operations.mdx:130-140` presents `_update` as a list operation | The document is generated (`insertOperations.go:285-286`) but no artifact operation is recorded (`selection.go:1649-1669`) and there is no `update` action in the runtime type (`packages/houdini/src/runtime/types.ts:216`). Docs overstate it |
| React offset pagination "still exposes `pageInfo`" | `docs/react/03-loading-data/04-pagination.mdx:73-78` | No `pageInfo` is injected for a list-typed field (`addFields.go:191-206`), `offsetHandlers` never calls `extractPageInfo` (`pagination.ts:416-545`), and React's own offset handle omits it (`houdini-react/runtime/hooks/useDocumentHandle.ts:170-197, 243-247`). Source wins. The Svelte docs agree with the source (`docs/svelte/03-loading-data/04-pagination.mdx:158`) |
| "`@list` is unnecessary on a field annotated with `@paginate`, simply use the 'name' parameter" implies `name` is optional elsewhere | `packages/houdini-core/plugin/lists/validate.go:196-198` versus the SDL `directive @paginate(mode: PaginateMode, name: String!)` | `name` is declared non-null but never enforced (`packages/houdini-core/plugin/documents/validate.go:965-1021`), and all e2e fixtures omit it. Both statements are live; see section 2 |
| The connection-spec error says "paginate" for `@list` too | `packages/houdini-core/plugin/lists/validate.go:1089-1093`, raised from `:1024-1031` | Confirmed by reading the format string: `graphql.PaginationDirective` is hardcoded, so `@list` on a scalar field reports the paginate message. A Houdini bug, not a doc one |
| This repo's `research/parity-matrix-facts.md:234-236` says the pagination strategy is "detected from the field's arguments (`first`/`after` versus `limit`/`offset`)" | Wrong about `method` | `method` comes from the value type's connection-ness (`selection.go:1099-1104`); arguments only gate legality and supply `pageSize`. See section 7 |
| This repo's `research/parity-matrix-facts.md:242-243` implies a general `<FragmentName>_Pagination_Query` | Wrong for operations, right for fragments | See section 0.2 |
| This repo's `docs/directives.md:233-235` says `@allLists` stays reserved because there is no second list instance | Correct as a description of Flamme, and it names the missing piece exactly (per-parent instances) | See section 4 |
