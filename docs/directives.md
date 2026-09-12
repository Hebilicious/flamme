# Directives

The compiler recognises three groups of directives:

- **Compiler directives**, which it consumes and strips from the artifact's `raw`:
  `@loading`, `@paginate`, `@list`, `@mask_enable`, `@mask_disable`, `@cache`, `@dedupe`, `@prepend`,
  `@append`.
- **Pass-through directives**, which stay in `raw` and are evaluated at read time: `@include`, `@skip`.
- **Reserved directives**, which are always rejected with `FLM1008`. Silently ignoring one would change
  what data is fetched or written.

`@key` is a schema directive rather than a document directive. It is rejected on a document and definition
with `FLM1008`; its effect is on the schema index.

An unknown directive that is in none of these groups is reported by `graphql.validate` as `FLM1007`.

## Declared directive definitions

The compiler adds these declarations to the generated `schema.graphql` when your SDL does not already
declare them:

```graphql
directive @loading(count: Int, cascade: Boolean) on QUERY | MUTATION | SUBSCRIPTION | FIELD | FRAGMENT_DEFINITION | FRAGMENT_SPREAD
directive @paginate(mode: PaginateMode = SinglePage) on FIELD
directive @list(name: String!, connection: Boolean) on FIELD
directive @key(fields: [String!]!) on OBJECT | INTERFACE
directive @mask_enable on FRAGMENT_SPREAD
directive @mask_disable on FRAGMENT_SPREAD
directive @cache(policy: CachePolicy, partial: Boolean) on QUERY | MUTATION | SUBSCRIPTION
directive @dedupe(cancelFirst: Boolean, match: DedupeMatchMode) on QUERY | MUTATION
directive @prepend on FRAGMENT_SPREAD
directive @append on FRAGMENT_SPREAD
enum PaginateMode { SinglePage Infinite }
enum CachePolicy { CacheOrNetwork NetworkOnly CacheAndNetwork CacheOnly }
enum DedupeMatchMode { variables all }
```

## Reference

| Directive | Arguments | Locations | What it does | Codes |
| --- | --- | --- | --- | --- |
| `@loading` | `count: Int`, `cascade: Boolean` | query, mutation, subscription, field, fragment definition, fragment spread | Marks a selection as loading-aware. A field gets a `LoadingSpec`: `kind: 'value'` replaces the value with the `Pending` sentinel, `kind: 'continue'` descends into a composite. A document or fragment with one gets `enableLoadingState`. `cascade: true` (or a definition-level directive) applies it to the whole subtree. | `FLM1011`, `FLM1013` |
| `@paginate` | `mode: PaginateMode = SinglePage` | field | Builds the field's `PaginationSpec` and, in `SinglePage` mode, the artifact-level `refetch` the runtime page handlers consume. At most one per document. | `FLM1009`, `FLM1008`, `FLM1007` |
| `@list` | `name: String!`, `connection: Boolean` | field | Registers a named ordered list and writes a `ListSpec` on the field. Generates the `<name>_insert`, `<name>_remove` and `<name>_toggle` pseudo-fragments. | `FLM1007`, `FLM1012`, `FLM1016` |
| `@mask_enable` | none | fragment spread | Forces a masked spread when the project default is `disable`. | `FLM1014` |
| `@mask_disable` | none | fragment spread | Inlines the spread's fields as the parent's own and writes no ` $fragments` entry. | `FLM1014` |
| `@cache` | `policy: CachePolicy`, `partial: Boolean` | query, mutation, subscription | Bakes the cache policy and the `partial` flag into the query artifact. Has no effect on a mutation or subscription. Rejected on a fragment. | `FLM1015` (warning), `FLM1008` |
| `@dedupe` | `cancelFirst: Boolean`, `match: DedupeMatchMode` | query, mutation | Writes `pluginData.dedupe`. `match: 'variables'` (the default) keys requests by hash plus stable variables; `match: 'all'` keys by hash alone. `cancelFirst: true` aborts an in-flight request instead of joining it. | `FLM1007` |
| `@prepend` | none | fragment spread | Sets the generated list operation's position to `'first'`. | none |
| `@append` | none | fragment spread | Declared, but the compiler has no distinct branch for it: the position falls back to `defaultListPosition` (default `'last'`), which `@prepend` overrides. | none |
| `@include` | `if: Boolean!` | field, fragment spread, inline fragment | Pass-through. Evaluated at read time against the read's variables; a field whose `if` is false is skipped. Recorded in `FieldSpec.directives`. | `FLM1007` |
| `@skip` | `if: Boolean!` | field, fragment spread, inline fragment | Pass-through. The inverse of `@include`: a field whose `if` is true is skipped. | `FLM1007` |
| `@key` | `fields: [String!]!` | object, interface (schema) | Declares a type's cache key fields. On a document or definition it is rejected. | `FLM1015`, `FLM1008` |

## Details

### `@loading`

```graphql
query Info($id: Int!) @loading {
  species(id: $id) {
    name
    sprites @loading {
      front
    }
    evolution_chain @loading(count: 3) {
      id
    }
  }
}
```

- `@loading` on the operation or a fragment definition sets `enableLoadingState: 'global'`; any directive
  in the selection sets `'local'`. A document without any gets no `enableLoadingState`.
- `count: n` on a list field makes the loading frame produce `n` placeholders at the field's list depth.
  `@loading(count:)` on a non-list field is `FLM1013`; a non-integer literal is `FLM1011`.
- `cascade: true` applies the loading state to every descendant, so a composite with a selection gets
  `kind: 'continue'` and a leaf gets `kind: 'value'`.
- At runtime a loading read returns a frame. A frame holds `PendingValue` where a value is not yet known,
  carries the ` $fragments` marker for spreads that are themselves loading, and is marked with a
  non-enumerable symbol. `isPending(value)` is true for a placeholder at any depth of a frame;
  `isLoaded(value)` is true for anything that is not a frame. A `Pending` leaf is not a frame.
- The generated composite carries the type-level discriminant `' $loadingFrame'`, `undefined` on the
  loaded branch and `true` on a frame, so `isLoaded` narrows the type.

### `@paginate`

```graphql
query Info($id: Int!) {
  species(id: $id) {
    moves(first: 1) @paginate(mode: SinglePage) {
      edges {
        node {
          ...MoveDisplay
        }
      }
      pageInfo {
        hasNextPage
        hasPreviousPage
      }
    }
  }
}
```

- The connection field must have `edges` or be a list, otherwise `FLM1007`.
- `mode` defaults to `defaultPaginateMode` (`SinglePage`).
- `pageSize` comes from the field's `first` argument and defaults to 10.
- The method is `'offset'` when the type has `offset`/`limit` fields, otherwise `'cursor'`.
- A `SinglePage` paginated field produces the artifact-level `refetch`. `Infinite` merges pages instead,
  with `updates: ['append']` on forward fields and `['prepend']` on backward fields.
- The compiler injects `pageInfo` and cursor fields as needed, marked `visible: false` so masking hides
  them from a component that did not select them.
- `@paginate` inside a fragment definition is `FLM1008`, naming the companion document
  `<FragmentName>_Pagination_Query` it would otherwise generate.

### `@list`

```graphql
query Favorites {
  favorites @list(name: "FavoriteSpecies") {
    id
    ...FavoritePreview
  }
}
```

- The field must be a list or a connection (`FLM1007`).
- The list name must have one element type across the project (`FLM1012`).
- A field with both `@list` and arguments records those arguments as the field's `filters`.
- Spreading `FavoriteSpecies_toggle` from a mutation payload makes the runtime toggle list membership.
  `_insert` and `_remove` do the same for one direction. A spread naming an unregistered list is
  `FLM1016`.
- If the field is a connection, `ListSpec.connection` is `true`.

### `@mask_enable` and `@mask_disable`

See [fragments.md](fragments.md) for the full masking model.

- Masking is on by default. `defaultFragmentMasking: 'disable'` inverts the default for unmarked spreads.
- A masked spread writes a ` $fragments` entry and its fields are `visible: false`, so a masked read
  omits them.
- An unmasked spread inlines its fields with `visible: true` and writes no entry.
- Both directives on one spread is `FLM1014`.

### `@cache`

```graphql
query Info($id: Int!) @cache(policy: NetworkOnly) {
  species(id: $id) {
    name
  }
}
```

- `policy` sets `artifact.policy`; `partial: true` sets `artifact.partial` and declares that missing
  selected fields are acceptable rather than making the result `partial`.
- Both are written only for queries. `@cache` on a mutation or subscription is `FLM1015` with warning
  severity and does nothing. `@cache` on a fragment is an error.

### `@dedupe`

```graphql
query Search($q: String!) @dedupe(match: all, cancelFirst: true) {
  search(q: $q) {
    id
  }
}
```

- `match: 'variables'` (the default) keys a request by `<hash>::<stable variables>`; `match: 'all'` keys
  it by hash alone, so every call for that document shares one request.
- `cancelFirst: true` aborts an in-flight matching request and starts a new one instead of joining it.
- Without the directive, a second caller for the same key joins the in-flight request. Dedupe is on by
  default; `@dedupe` only tunes it.

### `@prepend` and `@append`

```graphql
mutation AddFavorite($id: Int!) {
  addFavorite(id: $id) {
    species {
      id
      ...FavoriteSpecies_insert @prepend
    }
  }
}
```

- Both are only meaningful on a list pseudo-fragment spread.
- `@prepend` sets the operation's position to `'first'`.
- `@append` has no distinct compile-time branch. The position falls back to `defaultListPosition`, which
  is `'last'` by default, so `@append` matches the default behavior. Setting `defaultListPosition:
  'first'` makes `@append` behave like `@prepend`. This is a gap, not a documented equivalence; see
  [limitations.md](limitations.md).
- The operation's target comes from `defaultListTarget`, which is always `'single'` in v1 because
  `@listTarget` is reserved.

### `@include` and `@skip`

```graphql
query Info($id: Int!, $withSprites: Boolean!) {
  species(id: $id) {
    name
    sprites @include(if: $withSprites) {
      front
    }
    base_stats @skip(if: $withSprites)
  }
}
```

- Both are GraphQL built-ins, so the compiler adds no declaration.
- They stay in `raw` and are recorded in the field's `directives`, and the read walk evaluates them
  against the read's variables. They are not stripped from the request, so the server also honours them.
- A field carrying either directive is emitted optional (`?`) in the generated types.

### `@key`

```graphql
type Species @key(fields: ["id"]) {
  id: Int!
  name: String!
}
```

- The argument may be a list or a whitespace- or comma-separated string.
- Resolution order is schema `@key`, then `types: { <Type>: { keys } }` in the config, then
  `defaultKeys`, then `['id']`.
- More than one `@key` on a type, or a `@key` naming a non-scalar field, is `FLM1015`.
- On a document or definition it is rejected as reserved (`FLM1008`).
- The compiler emits the merged result as `cacheKeys`; the runtime never reads the schema. See
  [cache.md](cache.md).

## Reserved directives

These are parsed and rejected with `FLM1008`. Each would change what is fetched or written if it were
silently ignored.

`@required`, `@plural`, `@refetch`, `@refetchable`, `@arguments`, `@with`, `@optimisticKey`, `@listID`,
`@parentID`, `@includeListID`, `@when`, `@when_not`, `@allLists`, `@listTarget`, `@endpoint`, `@session`,
`@componentField`, `@__runtimeScalar`.

The reserved set is checked on field directives, fragment-spread directives and definition directives.
`@key` is added to the definition-level check.

## Related pages

- [fragments.md](fragments.md) for masking and the ` $fragments` marker.
- [cache.md](cache.md) for policies, lists and pagination at runtime.
- [errors.md](errors.md) for every code in the table above.
- [limitations.md](limitations.md) for the directives and behaviors that are declared but not wired.
