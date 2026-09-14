---
title: "Directives"
group: "Core concepts"
order: 6
slug: "directives"
---

# Directives

A directive changes what a read returns, what a write stores or what the compiler emits for the
selection it sits on.

| Group | Directives | What happens to them |
| --- | --- | --- |
| Compiler directives | `@loading`, `@paginate`, `@list`, `@mask_enable`, `@mask_disable`, `@cache`, `@dedupe`, `@prepend`, `@append`, `@listTarget`, `@optimisticKey`, `@required`, `@when`, `@when_not` | Consumed and stripped from the artifact's `raw`. |
| Pass-through directives | `@include`, `@skip`, `@defer`, `@stream` | Stay in `raw` and are evaluated at read time, or by the server. |
| Reserved directives | `@plural`, `@refetch`, `@refetchable`, `@arguments`, `@with`, `@listID`, `@parentID`, `@includeListID`, `@allLists`, `@endpoint`, `@session`, `@componentField`, `@__runtimeScalar` | Always rejected with `FLM1008`. |
| Schema directive | `@key` | Read from the schema index; rejected on a document or a definition with `FLM1008`. |

A directive in none of these groups is unknown, and `graphql.validate` reports it as `FLM1007`. The
compiler adds a declaration for each supported directive to the generated `schema.graphql` when your SDL
does not declare one, with the enums `PaginateMode { SinglePage Infinite }`, `CachePolicy
{ CacheOrNetwork NetworkOnly CacheAndNetwork CacheOnly }` and `DedupeMatchMode { variables all }`.

## Reference

| Directive | Arguments | Locations | What the reader gets | Codes |
| --- | --- | --- | --- | --- |
| `@loading` | `count: Int`, `cascade: Boolean` | query, mutation, subscription, field, fragment definition, fragment spread | Placeholders where a value is not known yet; `isPending`/`isLoaded` narrow them. | `FLM1011`, `FLM1013` |
| `@paginate` | `mode: PaginateMode = SinglePage` | field | `pageInfo`, `hasNextPage`, `hasPreviousPage`, `loadNextPage()` and `loadPreviousPage()` on the handle. | `FLM1009`, `FLM1008`, `FLM1007` |
| `@list` | `name: String!`, `connection: Boolean` | field | A named ordered list plus the generated `<name>_insert`, `<name>_remove` and `<name>_toggle` fragments. | `FLM1007`, `FLM1012`, `FLM1016` |
| `@mask_enable` | none | fragment spread | A masked spread in a project whose default is `disable`. | `FLM1014` |
| `@mask_disable` | none | fragment spread | The spread's fields on the parent's own read, with no `$fragments` entry. | `FLM1014` |
| `@cache` | `policy: CachePolicy`, `partial: Boolean` | query, mutation, subscription | The policy and the `partial` flag baked into the query artifact. | `FLM1011` (warning), `FLM1008` |
| `@dedupe` | `cancelFirst: Boolean`, `match: DedupeMatchMode` | query, mutation | Callers for one key share a request; `cancelFirst` replaces the request in flight instead. | `FLM1007` |
| `@prepend` | none | fragment spread | The inserted record goes to the top of the list. | none |
| `@append` | none | fragment spread | The inserted record goes to the bottom of the list. | none |
| `@listTarget` | `name: String!` | list-operation fragment spread | The operation updates the named list rather than the one its own name implies. | `FLM1011`, `FLM1016`, `FLM1008` |
| `@optimisticKey` | none | field | A record written before the request under a generated id, remapped on confirmation. | `FLM1008` |
| `@required` | none | field, fragment spread | A non-null field in the generated types, with the null landing on the nearest nullable parent. | `FLM1011` (warning), `FLM1008`, `FLM1007` |
| `@when` | `argument: String!` | fragment spread (operations only) | The spread's fields when the named boolean variable is `true`, and absent rather than null when it is not. | `FLM1011`, `FLM1008`, `FLM1007` |
| `@when_not` | `argument: String!` | fragment spread (operations only) | The inverse: the fields are present when the variable is not `true`. | `FLM1011`, `FLM1008`, `FLM1007` |
| `@include` | `if: Boolean!` | field, fragment spread, inline fragment | A field skipped when `if` is false, on the client and on the server. | `FLM1007` |
| `@skip` | `if: Boolean!` | field, fragment spread, inline fragment | The inverse of `@include`. | `FLM1007` |
| `@defer` | `if: Boolean = true`, `label: String` | fragment spread, inline fragment | The target's fields arrive in a patch, and a fallback renders until then. | `FLM1008`, `FLM1007`, `FLM1026` |
| `@stream` | `if: Boolean = true`, `label: String`, `initialCount: Int = 0` | field | A list arrives in pieces: `initialCount` items first, the rest in patches. | `FLM1008`, `FLM1007`, `FLM1026` |
| `@key` | `fields: [String!]!` | object, interface (schema) | The key fields the cache derives the type's record ids from. | `FLM1015`, `FLM1008` |

## `@mask_enable` and `@mask_disable`

Masking is on by default, so a masked spread hands the parent a reference and a child the fields it named for itself:

```graphql
fragment SpriteInfo on Species {
  name
  sprites { front }
}

query Info($id: Int!) {
  species(id: $id) {
    id
    flavor_text       # the page's own field
    ...SpriteInfo     # the child sees name and sprites.front only
  }
}
```

`@mask_disable` inlines the spread's fields as the parent's own and writes no `$fragments` entry, so the
parent reads them and `useFragment` has no reference to read. `@mask_enable` forces a masked spread in a
project whose `defaultFragmentMasking` is `'disable'`; both directives on one spread is `FLM1014`.

::: note Route-level chrome
A sidebar, a favourites bar, a modal or a wizard step is better served by a route-level document: a
layout's `+layout.gql` read through a fragment by the component that needs it, a route group whose own
document loads before the route renders, or a nested route. `useRouteQuery` is the explicit-API escape
hatch for an app that builds its own loaders.
:::

## `@required`

`@required` is for the field the schema allows to be null and the component cannot work without: a
move's `power`, a sprite URL, anything the template would otherwise guard with `v-if`. It removes
`| null` from the generated type and makes the runtime loud when the server breaks that promise.

```graphql:MoveStats.gql
query MoveStats($id: Int!) {
  species(id: $id) {
    moves(first: 1) {
      edges { node { move { name power @required accuracy @required } } }
    }
  }
}
```

`Move.power` and `Move.accuracy` are nullable `Int` in the schema and `Move.name` is `String!`. The
generated result types the first two non-null:

```ts:.flamme/artifacts/MoveStats.ts (excerpt)
/** This file is automatically generated by Flamme. Do not edit. */
readonly name: string;
readonly power: number;      // was `number | null`; @required removed it
readonly accuracy: number;   // the same
```

The null a missing value produces has to land somewhere, so the compiler makes the field whose
selection directly holds the required fields nullable: here `readonly move: { ... } | null` in place of
the schema's `Move!`. A null bubbles up to the nearest nullable ancestor, and the compiler makes the
direct parent that ancestor. The directive does not reach list elements (`[T] @required` makes the list
non-null, not its elements), and on a spread every field it contributes is marked.

When the value is missing, `move` reads as `null` and the read reports `partial: true` on the handle,
which is the signal to branch on. In development a warning names the field and the record:
`@required field "power" is null or missing on "Move:1", so the value the type promises is not there; the read reports partial: true.`
On an abstract parent the value is not nulled: it reads as `{ __typename: "@required field missing;
don't match this" }` (`REQUIRED_MISSING_TYPENAME` from `@flamme/runtime`), which matches no generated
union branch, so a `switch` falls through to its `default`. `@cache(partial: true)` still suppresses the
`partial` flag, as it does for a cache miss.

| Situation | What the compiler reports |
| --- | --- |
| `name @required` where the schema already says `String!` | `FLM1011` warning: `@required has no effect on "name": Species.name is already non-null.` |
| `...FavoriteSpecies_insert @required` | `FLM1008`: a list pseudo-fragment is an operation, not a selection with fields to make non-null. |
| `@required` on an operation, a fragment definition or an inline fragment | `FLM1007`, because the declared locations are `FIELD | FRAGMENT_SPREAD`. |

## `@include` and `@skip`

With `$withSprites` true, `sprites @include(if: $withSprites) { front }` is in the result and
`base_stats @skip(if: $withSprites)` is not; with it false the reverse. A skipped field is absent rather
than null and optional (`?`) in the generated types, so `'sprites' in species` is the test and
`species.sprites === null` never is. Both are built-ins: the compiler declares nothing, the server fetches
exactly what the client keeps, and a misuse is `FLM1007`.

A gated field is absent from the result rather than null, and the read that omits it fetches nothing:

```proof
id: direct-selection-drops-optional-field
claim: A field gated on a false variable is absent from the result and costs no second request.
check: direct-selection-drops-optional-field
expected: With the variable false the gated field is not in the data; with it true it is there, and the second read costs no request.
```

## `@when` and `@when_not`

`@when(argument: "isLoggedIn")` keeps the spread's fields when `$isLoggedIn` is `true`; `@when_not`
keeps them when it is not `true`, and an omitted variable counts as false. The argument is a string
naming a variable, not a variable reference.

```graphql:TrainerNotes.gql
fragment TrainerNotes on Species { favorite }
```

```graphql:Info.gql
query Info($id: Int!, $isLoggedIn: Boolean!) {
  species(id: $id) {
    id
    name
    ...TrainerNotes @when(argument: "isLoggedIn")
  }
}
```

An excluded field is absent, not null: the included read answers
`{ id: 1, name: 'Bulbasaur', favorite: true }`, the excluded one `{ id: 1, name: 'Bulbasaur' }`, and
`'favorite' in species` is what tells them apart (`species.favorite` is `undefined` in an excluded read
and in a missing one). The generated type says the same with `?` rather than `boolean | null`:

```ts:.flamme/artifacts/Info.ts (excerpt)
/** This file is automatically generated by Flamme. Do not edit. */
readonly name: string;
readonly favorite?: boolean;   // `?`, not `boolean | null`
```

- The condition is evaluated at read time against the read's variables, so one artifact serves every
  variable set, and the writer applies the same gate, so a payload that still carries them cannot store them.
- The condition rides on a masked spread: `@mask_disable` writes no `fragments` entry, so a conditional
  spread that is also unmasked has nothing the read can gate.
- The `$fragments` marker stays unconditional, so a child read through an excluded spread reports
  `partial: true`, and an excluded field is not subscribed to, so a later write to it does not notify.
- The variable is part of the request key, so flipping it refetches, and the two shapes never mix in one cache entry.

GraphQL does not know `@when`, so the printed document carries the standard condition
(`...TrainerNotes @include(if: $isLoggedIn)`, and `@skip(if: $x)` for `@when_not`), which is why the server
fetches exactly what the client keeps.

| Situation | What the compiler reports |
| --- | --- |
| `argument:` missing, not a string literal, or naming a variable the operation does not declare | `FLM1011`, with the `@when(argument: "isLoggedIn")` form in the message and the hint to declare `$isLoggedIn: Boolean!`. |
| `argument: "userId"` where `$userId` is `Int!` | `FLM1011`: the named variable must be a `Boolean`. |
| `@when` and `@when_not` on one spread | `FLM1008`: `Conflicting "@when" and "@when_not" on the spread of "X"; a spread is included under one condition.` |
| `@when` inside a fragment definition | `FLM1008`: a fragment's own read has no operation variables, so the condition could not be evaluated. Put the spread in the operation. |
| `...FavoriteSpecies_insert @when(argument: "x")` | `FLM1008`: conditional list operations are reserved. |
| `name @when(argument: "x")` | `FLM1007`: the declared location is `FRAGMENT_SPREAD` only. |

## `@cache`

```graphql
query Info($id: Int!) @cache(policy: NetworkOnly) {
  species(id: $id) { name }
}
```

`policy` sets the artifact's policy (one of `CacheOrNetwork`, `NetworkOnly`, `CacheAndNetwork` or
`CacheOnly`) and `partial: true` declares that missing selected fields are acceptable instead of making
the result `partial`. Both are written for queries only: on a mutation or a subscription `@cache` is
`FLM1011` at warning severity and does nothing, and on a fragment it is `FLM1008`.

## `@dedupe`

`@dedupe(match: all, cancelFirst: true)` on a query tunes deduplication, which is on by default: a
second caller for the same request key joins the request in flight. `match: 'variables'` (the default)
keys a request by hash plus stable variables, so different variable sets are different requests, while
`match: 'all'` keys it by hash alone, so every call for that document shares one request.
`cancelFirst: true` aborts a matching request in flight and starts a new one, so a new call replaces
the one before it instead of waiting behind it.

## `@loading`

```graphql
query Info($id: Int!) @loading {
  species(id: $id) {
    name
    sprites @loading { front }
    evolution_chain @loading(count: 3) { id }
  }
}
```

- A read of a loading-aware selection returns a frame: a value that is not known yet reads as a
  `PendingValue`, `isPending(value)` is true for a placeholder at any depth, `isLoaded(value)` is true
  for anything that is not a frame, and the `' $loadingFrame'` discriminant makes `isLoaded` narrow the
  type. A `Pending` leaf is not a frame, and a fragment read can mix a loaded field with a pending one,
  which is why a component narrows each leaf with `isPending` before it renders.
- `count: n` on a list field makes the frame produce `n` placeholders at the field's list depth, which is
  what a list of shimmers renders. `@loading(count:)` on a non-list field is `FLM1013`, a non-integer
  literal is `FLM1011`, and `cascade: true` applies the loading state to every descendant, so a composite
  gets `kind: 'continue'` and a leaf gets `kind: 'value'`.
- The directive on the operation or a fragment definition sets `enableLoadingState: 'global'`, a
  directive anywhere in the selection sets `'local'`, and a document with neither has no loading state.

## `@defer`

```graphql
query Info($id: Int!) @loading {
  species(id: $id) {
    name
    ... @defer(label: "evolutionChain") {
      evolution_chain @loading(count: 3) { id ...SpeciesPreview }
    }
  }
}
```

- The target's fields are not in the initial payload. The response is `multipart/mixed`: an initial payload
  plus one patch per target, and the runtime attributes each patch by label, then by path, from the
  `DeferredSpec` the compiler recorded (label, response-key path, kind `fragment`, `if`).
- The handle's `hasNext` is true while patches are still on the way, and `deferred` maps each label to
  `'pending'` or `'ready'`, which is what a `<Deferred :result label="evolutionChain">` boundary reads
  to render its fallback slot and then its default slot.
- A child reading a deferred fragment before its patch arrives reports `partial: true`, because the
  initial read writes the spread's `$fragments` entry while its fields are still absent.
- `label` is optional: an unlabelled target gets a deterministic label from the fragment name or the
  path, with a numeric suffix on a collision, and a repeated explicit label is `FLM1026`. `@defer` goes
  on a fragment spread or an inline fragment; inside a fragment definition it is `FLM1008`, because a
  fragment has no request of its own.

The fallback is what a reader sees first:

```proof
id: defer-renders-fallback-first
claim: A deferred fragment renders nothing until its patch arrives, and the patch does not refetch.
check: defer-renders-fallback-first
expected: The first payload reports the label `pending` and the fallback is what renders; after the patch the label is `ready`, the fields are present and the transport answered once.
```

## `@stream`

An `edges @stream(initialCount: 1)` field delivers its first `initialCount` items in the initial payload
and the rest in patches, so the list grows in place; `initialCount` defaults to `0`. It must be a
non-negative integer literal, `@stream` on a non-list field is `FLM1026`, and inside a fragment definition
it is `FLM1008` (a fragment has no request of its own). Like `@defer`, it stays in the printed document.

## `@list`

```graphql
query Favorites {
  favorites @list(name: "FavoriteSpecies") { id ...FavoritePreview }
}
```

The field must be a list or a connection (`FLM1007`), and the name must have one element type across
the project (`FLM1012`). A field with both `@list` and arguments records those arguments as the field's
`filters`, and a connection field records `connection: true`. The compiler generates `<name>_insert`,
`<name>_remove` and `<name>_toggle`, so spreading `_toggle` in a mutation payload toggles membership and
the list re-renders from the cache with no refetch; an unregistered list name is `FLM1016`, and
`cache.list("<name>")` for one is `FLM4003`.

## `@paginate`

```graphql
query Info($id: Int!) {
  species(id: $id) {
    moves(first: 1) @paginate(mode: SinglePage) {
      edges { node { ...MoveDisplay } }
      pageInfo { hasNextPage hasPreviousPage }
    }
  }
}
```

The handle gains `pageInfo`, `hasNextPage`, `hasPreviousPage`, `loadNextPage()` and
`loadPreviousPage()` (with `loadingNextPage` and `loadingPreviousPage`), so the component tracks no
cursor of its own. The connection must have `edges` or be a list, otherwise `FLM1007`; `pageSize` comes
from the field's `first` argument and defaults to `10`; the method is `'offset'` when the type has
`offset`/`limit` fields, otherwise `'cursor'`.

`mode` defaults to `defaultPaginateMode` (`SinglePage`). `SinglePage` builds the artifact-level
`refetch` and replaces the page, so moving back to a cached window adopts it with no request, while
`Infinite` merges pages, appending forward and prepending backward. The compiler injects `pageInfo` and
the cursor fields marked `visible: false`, so masking hides them, at most one field per document may be
paginated (`FLM1009`), and `@paginate` in a fragment definition is `FLM1008`.

## `@optimisticKey`

```graphql
mutation AddSpecies($name: String!) {
  createSpecies(name: $name) {
    species { id @optimisticKey name }
  }
}
```

The optimistic payload is written before the request, so the record, its list membership and every link
to it exist immediately. When the payload leaves the marked field absent, `null` or `''`, the record is
written under a generated id (`Species:@@optimistic:1`); on confirmation the temporary record's fields
move to the real id and every reference in the optimistic layer is rewritten, and values the
confirmation already wrote under the real id win. A rollback removes the temporary record and every
reference to it. A confirmation that leaves the key unresolved keeps the temporary record and warns in
DEV (deleting data a user can see would be worse), and the rewrite still runs, so no generated id
survives in the cache; a multi-field key (`keys: ['a', 'b']`) cannot be completed by stamping one
field, so the confirmation reports the unresolved key. `isOptimisticId(value)` and
`OPTIMISTIC_ID_PREFIX` from `@flamme/runtime` let a row render its pending state. Only a field may carry
the directive: on a spread, an inline fragment or a definition it is `FLM1008`.

## `@listTarget`

```graphql
mutation AddToBox($id: Int!) {
  addToBox(id: $id) {
    species { id ...FavoriteSpecies_insert @listTarget(name: "BoxSpecies") }
  }
}
```

Only a list-operation spread (`...<List>_insert`, `...<List>_remove`, `...<List>_toggle`) may carry it;
anywhere else it is `FLM1008`. `name` is required and must be a string literal (`FLM1011`), and some
document must declare that list with `@list(name: "…")`, otherwise it is `FLM1016`. The operation then
updates the named list rather than the one its own `<List>_` name implies. Its target is `'single'`: the
cache keeps one membership array per list name, so there is no second instance, and `@allLists` stays
reserved for that reason as a design decision rather than a gap.

## `@append` and `@prepend`

```graphql
mutation AddFavorite($id: Int!) {
  addFavorite(id: $id) {
    species { id ...FavoriteSpecies_insert @prepend }
  }
}
```

`@prepend` puts the inserted record at the top of the list and `@append` at the bottom, each overriding
`defaultListPosition` (`'last'` by default) for that operation; a spread with neither keeps the
configured default. Both are meaningful only on a list pseudo-fragment spread.

## `@key`

```graphql
type Species @key(fields: ["id"]) {
  id: Int!
  name: String!
}
```

- The argument may be a list, or a whitespace- or comma-separated string of scalar field names. Resolution
  order is the schema `@key`, then `types: { <Type>: { keys } }` in the config, then `defaultKeys`, then
  `['id']`; the merged result is `cacheKeys`, which the runtime computes record ids from.
- More than one `@key` on a type, or one naming a non-scalar field, is `FLM1015`; on a document or a
  definition it is rejected as reserved (`FLM1008`).

## Reserved directives

`@arguments` and `@with` are the reserved directives a reader is most likely to reach for: they would
define what a fragment is handed or fetches, which changes both the request and the stored record. A
document that uses either is rejected with `FLM1008` rather than compiled into a selection that silently
ignores it, and that refusal is the design: ignoring one would return data the reader did not ask for.

The reserved set is `@plural`, `@refetch`, `@refetchable`, `@arguments`, `@with`, `@listID`, `@parentID`,
`@includeListID`, `@allLists`, `@endpoint`, `@session`, `@componentField` and `@__runtimeScalar`; each is
rejected on a field directive, a fragment-spread directive and a definition directive, and `@key` joins
the definition-level check.
