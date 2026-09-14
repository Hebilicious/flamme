---
title: "Directives"
---

# Directives

The compiler recognises three groups of directives:

- **Compiler directives**, which it consumes and strips from the artifact's `raw`:
  `@loading`, `@paginate`, `@list`, `@mask_enable`, `@mask_disable`, `@cache`, `@dedupe`, `@prepend`,
  `@append`, `@listTarget`, `@optimisticKey`, `@required`, `@when`, `@when_not`.
- **Pass-through directives**, which stay in `raw` and are evaluated at read time (or by the server):
  `@include`, `@skip`, `@defer`, `@stream`.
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
directive @listTarget(name: String!) on FRAGMENT_SPREAD
directive @optimisticKey on FIELD
directive @required on FIELD | FRAGMENT_SPREAD
directive @when(argument: String!) on FRAGMENT_SPREAD
directive @when_not(argument: String!) on FRAGMENT_SPREAD
directive @defer(if: Boolean = true, label: String) on FRAGMENT_SPREAD | INLINE_FRAGMENT
directive @stream(if: Boolean = true, label: String, initialCount: Int = 0) on FIELD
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
| `@cache` | `policy: CachePolicy`, `partial: Boolean` | query, mutation, subscription | Bakes the cache policy and the `partial` flag into the query artifact. Has no effect on a mutation or subscription. Rejected on a fragment. | `FLM1011` (warning), `FLM1008` |
| `@dedupe` | `cancelFirst: Boolean`, `match: DedupeMatchMode` | query, mutation | Writes `pluginData.dedupe`. `match: 'variables'` (the default) keys requests by hash plus stable variables; `match: 'all'` keys by hash alone. `cancelFirst: true` aborts an in-flight request instead of joining it. | `FLM1007` |
| `@prepend` | none | fragment spread | Sets the generated list operation's position to `'first'`, whatever `defaultListPosition` says. | none |
| `@append` | none | fragment spread | Sets the generated list operation's position to `'last'`, whatever `defaultListPosition` says. | none |
| `@listTarget` | `name: String!` | list-operation fragment spread | Pins the operation to the list the name declares instead of the list the spread's `<List>_insert` / `_remove` / `_toggle` name implies, and makes the operation's `target` `'single'` whatever `defaultListTarget` says. The name must be a string literal and must be declared by some document's `@list(name:)`. | `FLM1011`, `FLM1016`, `FLM1008` |
| `@optimisticKey` | none | field | Marks the field that will hold a created record's server id. An optimistic payload that leaves it absent, `null` or `''` is written under a generated id (`Species:@@optimistic:1`), and the confirmation remaps the record and every reference to the server id. | `FLM1008` |
| `@required` | none | field, fragment spread | Makes a nullable field non-null in the generated types and writes `FieldSpec.required: true`. The field whose selection directly holds a required field is written `nullable: true` (plus `abstractHasRequired: true` when it is abstract), so the null a missing value produces lands on a nullable parent instead of inside a non-null type. On a spread, every field the spread contributes is marked. At read time a null or missing required field nulls that parent, reports `partial: true` and warns in DEV. | `FLM1011` (warning), `FLM1008`, `FLM1007` |
| `@when` | `argument: String!` | fragment spread (operations only) | The spread's fields are in the selection only when the named boolean variable is `true`. Recorded as `when: [{ variable, polarity: true }]` on the spread's `fragments` entry and as a `when` directive on every field it contributes; those fields are emitted optional (`?`). The writer stores them only when the condition holds and the reader returns them absent rather than null. `raw` prints the equivalent `@include(if: $<variable>)`, so the server fetches the same selection. | `FLM1011`, `FLM1008`, `FLM1007` |
| `@when_not` | `argument: String!` | fragment spread (operations only) | The inverse of `@when`: the fields are in the selection when the variable is not `true` (an omitted variable counts as false). `raw` prints `@skip(if: $<variable>)`. | `FLM1011`, `FLM1008`, `FLM1007` |
| `@include` | `if: Boolean!` | field, fragment spread, inline fragment | Pass-through. Evaluated at read time against the read's variables; a field whose `if` is false is skipped. Recorded in `FieldSpec.directives`. | `FLM1007` |
| `@skip` | `if: Boolean!` | field, fragment spread, inline fragment | Pass-through. The inverse of `@include`: a field whose `if` is true is skipped. | `FLM1007` |
| `@defer` | `if: Boolean = true`, `label: String` | fragment spread, inline fragment | Pass-through. The target's fields are not part of the initial payload; they arrive in an incremental patch. The compiler records a `DeferredSpec` (label, response-key path, kind `fragment`, `if`) so the runtime can attribute a patch without re-parsing the document. | `FLM1008`, `FLM1007`, `FLM1026` |
| `@stream` | `if: Boolean = true`, `label: String`, `initialCount: Int = 0` | field | Pass-through. The field's list arrives incrementally: the first `initialCount` items in the initial payload, the rest in patches. The field must be a list and `initialCount` a non-negative integer literal. | `FLM1008`, `FLM1007`, `FLM1026` |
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

See [fragments.md](/fragments) for the full masking model.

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
- Both are written only for queries. `@cache` on a mutation or subscription is `FLM1011` with warning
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
- `@prepend` sets the operation's position to `'first'` and `@append` to `'last'`; each overrides
  `defaultListPosition` (`'last'` by default) for that operation. A spread with neither keeps the
  configured default.
- The operation's target comes from `defaultListTarget` (`'single'` by default) unless
  `@listTarget(name: "...")` pins the operation to a named list, which also makes the target `'single'`.

### `@listTarget`

```graphql
mutation AddToBox($id: Int!) {
  addToBox(id: $id) {
    species {
      id
      ...FavoriteSpecies_insert @listTarget(name: "BoxSpecies")
    }
  }
}
```

- Only meaningful on a list-operation spread (`...<List>_insert`, `...<List>_remove`,
  `...<List>_toggle`); anywhere else it is `FLM1008`.
- The `name` argument is required and must be a string literal (`FLM1011`), and some document in the
  project must declare that list with `@list(name: "…")`, or it is `FLM1016`.
- The operation's `target` becomes `'single'`, whatever `defaultListTarget` says. This cache keeps one
  membership array per list name, so `target: 'all'` has no second list instance to select between;
  `@allLists` stays reserved.

### `@optimisticKey`

```graphql
mutation AddSpecies($name: String!) {
  createSpecies(name: $name) {
    species {
      id @optimisticKey
      name
    }
  }
}
```

- Only supported on a field (`FLM1008` on a spread, an inline fragment or a definition).
- It marks the field that will hold the created record's server id. The optimistic payload is written
  before the request, so the record, its `@list` membership and every link to it exist immediately.
- When the payload leaves the marked field absent, `null` or `''`, the runtime writes the record under
  a generated id (`Species:@@optimistic:1`) and, on confirmation, moves the temporary record's fields
  to the real id and rewrites every reference in the optimistic layer. Values the confirmation already
  wrote under the real id win.
- A rollback removes the temporary record and every reference to it. A confirmation that leaves the
  key unresolved keeps the temporary record (deleting data a user can see would be worse) and warns in
  DEV; so does a confirmation whose temporary record was already deleted, and the reference rewrite
  still runs so no generated id survives in the cache.
- `isOptimisticId(value)` and `OPTIMISTIC_ID_PREFIX` (from `@flamme/runtime`) let a row render its
  pending state between the optimistic write and the confirmation.
- A key of a multi-field type (`keys: ['a', 'b']`) cannot be completed by stamping one field: the
  payload is written as before and the confirmation reports the unresolved key.

### `@required`

`@required` is the directive for the field the schema allows to be null and the component cannot
work without: a move's `power`, a species' sprite URL, anything the template would have to guard
with `v-if`. It removes the `| null` from the generated type, so the guard disappears, and it makes
the runtime loud when the server breaks that promise.

```graphql:MoveStats.gql
query MoveStats($id: Int!) {
  species(id: $id) {
    id
    name
    moves(first: 1) {
      edges {
        node {
          move {
            name
            power @required
            accuracy @required
          }
        }
      }
    }
  }
}
```

`Move.power` and `Move.accuracy` are `Int` (nullable) in the schema and `Move.name` is `String!`.
The generated result types the first two non-null, and because the null a missing value produces has
to land somewhere, the compiler marks the field whose selection directly holds them nullable:

```ts:.flamme/artifacts/MoveStats.ts (excerpt)
/** This file is automatically generated by Flamme. Do not edit. */
export type MoveStats$result = {
  readonly species: {
    readonly id: number;
    readonly name: string;
    readonly moves: {
      readonly edges: ReadonlyArray<{
        readonly node: {
          readonly move: {
            readonly name: string;
            readonly power: number;      // was `number | null`; @required removed it
            readonly accuracy: number;   // same
          } | null;                      // `Move!` in the schema, nullable because of the two above
        } | null;
      }>;
    };
  } | null;
};
```

So `move.power` needs no null check, and `move` is the value that can be null. That is the rule to
remember: **a null bubbles up to the nearest nullable ancestor, and the compiler makes the direct
parent that ancestor.** The directive does not reach list elements: `[T] @required` makes the list
non-null, not its elements.

What happens at read time when the value is missing:

- `move` reads as `null` (`move.power` is never a lone `null` inside a non-null type).
- The read reports **`partial: true`** on the handle's `partial` ref. That is the machine-readable
  signal, and it is the one to branch on.
- In development a warning names the field and the record:
  `@required field "power" is null or missing on "Move:1", so the value the type promises is not
  there; the read reports partial: true.` It is DEV-only, it never throws, and it does not dedupe.
- On an **abstract** parent with `abstractHasRequired`, the value is not nulled: it reads as
  `{ __typename: "@required field missing; don't match this" }` (`REQUIRED_MISSING_TYPENAME`, exported
  from `@flamme/runtime`). That `__typename` matches no generated union branch, so a `switch` on it
  falls through to its `default` instead of rendering a branch whose data is absent.
- `@cache(partial: true)` (or `config.defaultPartial`) still suppresses the `partial` flag, exactly
  as it does for a cache-miss read.

On a spread, every field the spread contributes is marked, which is how a fragment asserts its own
non-null requirements:

```graphql
query Q($id: Int!) {
  species(id: $id) {
    moves(first: 1) {
      edges {
        ...EdgeStats @required
      }
    }
  }
}
```

Misuse cases, all reported at codegen time:

| Situation | Result |
| --- | --- |
| `name @required` where the schema already says `String!` | `FLM1011` warning: `@required has no effect on "name": Species.name is already non-null.` The directive only ever removes nullability, so this is a no-op rather than a mistake worth failing a build over. |
| `...FavoriteSpecies_insert @required` | `FLM1008`. A generated list pseudo-fragment is a list operation, not a selection with fields to make non-null. |
| `@required` on an operation, a fragment definition or an inline fragment | `FLM1007` from `graphql.validate`: the declared locations are `FIELD | FRAGMENT_SPREAD`. |

### `@when` and `@when_not`

`@when` gates a fragment spread's fields on a boolean variable. It is the directive for data that is
part of the same document but only sometimes in the same shape: a favourite flag that only exists
once the user is signed in, an admin block, a per-plan field.

```graphql:TrainerNotes.gql
fragment TrainerNotes on Species {
  favorite
}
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

`argument` is a **string naming a variable**, not a variable reference:
`@when(argument: "isLoggedIn")` means "include when `$isLoggedIn` is `true`". The compiler checks
that the operation declares it and that it is a `Boolean`/`Boolean!` (`FLM1011` otherwise), and
`@when_not` inverts the test.

The subtle part is what "excluded" means. An excluded field is **absent, not null**:

```ts:.flamme/artifacts/Info.ts (excerpt)
/** This file is automatically generated by Flamme. Do not edit. */
export type Info$unmasked = {
  readonly species: {
    readonly __typename: "Species";
    readonly id: number;
    readonly name: string;
    readonly favorite?: boolean;   // `?`, not `boolean | null`
  } | null;
};
```

```ts
// $isLoggedIn: true                       // $isLoggedIn: false
{ id: 1, name: 'Bulbasaur', favorite: true }   { id: 1, name: 'Bulbasaur' }
//                                             //  'favorite' is not a key at all
//                                             //  'favorite' in data.species === false
```

That difference is visible in the generated types as well: the field carries `?` (like a field under
`@include`/`@skip`), and never `| null`. A `v-if="'favorite' in species"` distinguishes the two
cases; `species.favorite === null` never does, because it is `undefined` in both an excluded read
and a missing one.

The mechanism, which is worth knowing because it explains several behaviours at once:

- The condition is evaluated **at read time** against the read's variables, so one artifact serves
  every variable set. The writer applies the same gate, so a payload that still carries the fields
  (a different variable set, an optimistic layer, or a server that ignored the printed condition)
  cannot store them.
- `raw` cannot keep the directive: GraphQL does not know `@when`. The printer emits the equivalent
  standard condition, so the wire document is valid and the server fetches exactly the selection the
  client keeps:

  ```graphql:the wire document for the example above
  query Info($id: Int!, $isLoggedIn: Boolean!) {
    species(id: $id) {
      __typename
      id
      name
      ...TrainerNotes @include(if: $isLoggedIn)
    }
  }
  ```

  `@when_not(argument: "x")` prints as `@skip(if: $x)`.
- The condition is recorded on a **masked** spread. `@mask_disable` writes no `fragments` entry by
  design, so a conditional spread that is also unmasked has nothing the read can gate: put the
  condition on a masked spread, or select the fields conditionally with `@include`/`@skip`.
- The **` $fragments` marker stays unconditional** even when the spread's fields are excluded. The
  reference points at the parent record, which exists either way, and a child's `$key` is a
  required-property shape; making the entry optional would break
  `useFragment(Child, parent)` whenever the condition held. A child read through an excluded
  spread's reference therefore reports `partial: true` with its fields absent.
- Because the field is absent rather than null, an excluded field is also **not subscribed to**: the
  read adds no `(record, field)` pair for it, so a later write to that field does not notify.

A realistic use: the favourite star exists only for a signed-in user, and the same page must serve
both.

```vue:SpeciesPanel.vue
<script setup lang="ts">
import { computed } from 'vue';
import { isLoaded, useQuery } from '@flamme/vue';
import { Info } from '$flamme';

const props = defineProps<{ readonly id: number; readonly isLoggedIn: boolean }>();

const { data } = useQuery(Info, () => ({ id: props.id, isLoggedIn: props.isLoggedIn }));

const species = computed(() => {
  const value = data.value?.species ?? null;
  return value !== null && isLoaded(value) ? value : null;
});

/** `'favorite' in species` is the honest test: false means the spread was excluded, not null. */
const canFavourite = computed(() => species.value !== null && 'favorite' in species.value);
const isFavourite = computed(() =>
  species.value !== null && 'favorite' in species.value ? species.value.favorite === true : false,
);
</script>

<template>
  <button v-if="canFavourite" type="button" :aria-pressed="isFavourite">Favourite</button>
</template>
```

`isLoggedIn` participates in the request key, so the two variable sets are two documents' worth of
cache entries: flipping it refetches rather than re-reading, and the excluded shape is never mixed
with the included one.

Misuse cases:

| Situation | Result |
| --- | --- |
| `argument:` missing, or not a string literal | `FLM1011`: the message shows the `@when(argument: "isLoggedIn")` form. |
| `argument: "userId"` where `$userId` is `Int!` | `FLM1011`: the named variable must be a `Boolean`. |
| `argument: "isLoggedIn"` where the operation does not declare it | `FLM1011`, with the hint to declare `$isLoggedIn: Boolean!`. |
| `@when` and `@when_not` on one spread | `FLM1008`: `Conflicting "@when" and "@when_not" on the spread of "X"; a spread is included under one condition.` |
| `@when` inside a fragment definition | `FLM1008`: a fragment's own read has no operation variables, so the condition could not be evaluated. Put the spread in the operation. |
| `...FavoriteSpecies_insert @when(argument: "x")` | `FLM1008`: conditional list operations are reserved. |
| `name @when(argument: "x")` | `FLM1007`: the declared location is `FRAGMENT_SPREAD` only. |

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

### `@defer` and `@stream`

```graphql
query Info($id: Int!) @loading {
  species(id: $id) {
    name
    ... @defer(label: "evolutionChain") {
      evolution_chain @loading(count: 3) {
        id
        ...SpeciesPreview
      }
    }
    moves(first: 10) {
      edges @stream(initialCount: 1) {
        node {
          ...MoveDisplay
        }
      }
    }
  }
}
```

- Both are real GraphQL directives, so they stay in `raw` and the server applies them. The response
  arrives as `multipart/mixed`: an initial payload plus patches, one per target.
- The compiler records a `DeferredSpec` per target: the label, the response-key path (`[]` is the
  document root), the kind (`fragment` for `@defer`, `list` for `@stream`) and the `if` argument.
  The runtime attributes a patch by label, then by path, without re-parsing the document.
- `label:` is optional. An unlabelled target gets a deterministic label derived from the fragment
  name or the path, with a numeric suffix when two derived labels would collide. Two targets with
  the same explicit label in one document is `FLM1026`.
- `@defer` goes on a fragment spread or an inline fragment; `@stream` goes on a list field, where
  `initialCount` (default `0`) says how many items the initial payload carries. `initialCount` must
  be a non-negative integer literal, and `@stream` on a non-list field is `FLM1026`.
- Both are rejected inside a fragment definition (`FLM1008`): a fragment has no request of its own,
  so the compiler cannot know which response would carry the patch. Put the directive on the spread
  in the operation.
- The result's `hasNext` is `true` while patches are still on the way, and `deferred` maps each
  label to `'pending'` or `'ready'`. A child reading a deferred fragment before its patch arrives
  reports `partial: true`, because the spread's ` $fragments` entry is written by the initial read
  while its fields are still absent. See [ssr.md](/ssr) for what the store and a route loader each
  wait for.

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
  [cache.md](/cache).

## Reserved directives

These are parsed and rejected with `FLM1008`. Each would change what is fetched or written if it were
silently ignored.

`@plural`, `@refetch`, `@refetchable`, `@arguments`, `@with`, `@listID`,
`@parentID`, `@includeListID`, `@allLists`, `@endpoint`, `@session`,
`@componentField`, `@__runtimeScalar`.

The reserved set is checked on field directives, fragment-spread directives and definition directives.
`@key` is added to the definition-level check. It is exactly `RESERVED_DIRECTIVES` in
`packages/core/src/validate.ts`; [limitations.md](/limitations) records why each one is still
reserved.

## Related pages

- [fragments.md](/fragments) for masking and the ` $fragments` marker.
- [cache.md](/cache) for policies, lists and pagination at runtime.
- [errors.md](/errors) for every code in the table above.
- [limitations.md](/limitations) for the directives and behaviors that are declared but not wired.
