---
title: "Directives"
group: "Core concepts"
order: 6
slug: "directives"
---

# Directives

Flamme uses GraphQL directives to control masking, nullability, caching, loading skeletons, incremental delivery, pagination, and declarative list updates. Hover any `@directive` badge below to inspect its exact GraphQL signature.

| Group        | Directives                                                                                                                                                                                                                                                     | Wire behavior                                      |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Compiler     | `@loading`, `@paginate`, `@list`, `@mask_enable`, `@mask_disable`, `@cache`, `@partial`, `@dedupe`, `@prepend`, `@append`, `@listTarget`, `@optimisticKey`, `@required`, `@when`, `@when_not`, `@allLists`, `@listID`, `@includeListID`, `@as`, `@refetchable` | Processed at build time; stripped from wire text   |
| Pass-through | `@include`, `@skip`, `@defer`, `@stream`                                                                                                                                                                                                                       | Sent to server and evaluated by client runtime     |
| Reserved     | `@plural`, `@refetch`, `@parentID`, `@endpoint`, `@session`, `@componentField`, `@__runtimeScalar`                                                                                                                                                             | Always rejected with `FLM1008`                     |
| Schema       | `@key`                                                                                                                                                                                                                                                         | Schema SDL only; rejected on documents (`FLM1008`) |

`@arguments` and `@with` are retired (`FLM1061`); fragment variables use the standard GraphQL fragment-arguments RFC syntax ([Fragments](/fragments#fragment-arguments)). Unknown directives fail with `FLM1007`. The compiler injects Flamme's directive definitions into its internal schema automatically, so you do not need to declare them in `schema.graphql`.

## Quick reference

| Directive        | Arguments                     | Locations                      | Summary                                            | Diagnostics                                                     |
| ---------------- | ----------------------------- | ------------------------------ | -------------------------------------------------- | --------------------------------------------------------------- |
| `@loading`       | `count`, `cascade`            | op, field, fragment def/spread | Synthesizes typed loading frames                   | `FLM1013`, `FLM1073`                                            |
| `@paginate`      | `mode`, `name`                | field                          | Cursor or offset paging helpers                    | `FLM1009`, `FLM1024`, `FLM1032`–`FLM1037`, `FLM1046`, `FLM1063` |
| `@list`          | `name!`, `connection`         | field                          | Registers named list for mutation spreads          | `FLM1012`, `FLM1016`, `FLM1033`, `FLM1062`                      |
| `@mask_enable`   | none                          | fragment spread                | Forces masking on this spread                      | `FLM1014`                                                       |
| `@mask_disable`  | none                          | fragment spread                | Exposes fragment fields on parent read             | `FLM1014`                                                       |
| `@cache`         | `policy`                      | query                          | Sets query cache policy                            | `FLM1008`, `FLM1071`, `FLM1077`                                 |
| `@partial`       | none                          | query, fragment def            | Opts into deep-optional partial cache reads        | `FLM1008`, `FLM1078`                                            |
| `@dedupe`        | `cancelFirst`, `match`        | query, mutation                | Controls dedupe matching and cancellation          | `FLM1007`                                                       |
| `@prepend`       | none                          | list spread                    | Inserts new records at list start                  | none                                                            |
| `@append`        | none                          | list spread                    | Inserts new records at list end                    | none                                                            |
| `@listTarget`    | `name!`                       | list spread                    | Redirects list mutation to another list name       | `FLM1008`, `FLM1016`, `FLM1042`, `FLM1074`                      |
| `@when`          | filter key/value pairs        | list spread                    | Applies only when stored list args match           | `FLM1038`, `FLM1039`, `FLM1040`                                 |
| `@when_not`      | filter key/value pairs        | list spread                    | Applies only when stored list args differ          | `FLM1038`, `FLM1039`, `FLM1040`                                 |
| `@allLists`      | none                          | list spread                    | Applies across every cached list instance          | `FLM1041`, `FLM1042`                                            |
| `@includeListID` | none                          | `@list` / `@paginate` field    | Projects opaque `__id` for `@listID`               | `FLM1043`                                                       |
| `@listID`        | `value!`                      | list spread                    | Targets exact list instance by `__id`              | `FLM1044`, `FLM1045`                                            |
| `@optimisticKey` | none                          | field                          | Assigns temp optimistic ID until server replies    | `FLM1008`                                                       |
| `@required`      | none                          | field, fragment spread         | Tightens nullable field; bubbles null to parent    | `FLM1007`, `FLM1008`, `FLM1072`                                 |
| `@as`            | `name!`                       | fragment spread                | Aliases spread ref for multi-arg bindings          | `FLM1057`                                                       |
| `@refetchable`   | `queryName!`                  | fragment definition            | Names companion query for `useRefetchableFragment` | `FLM1004`, `FLM1008`, `FLM1047`, `FLM1059`                      |
| `@include`       | `if!`                         | field, fragment spread, inline | Omits field / sets ref `undefined` when false      | `FLM1007`                                                       |
| `@skip`          | `if!`                         | field, fragment spread, inline | Inverse of `@include`                              | `FLM1007`                                                       |
| `@defer`         | `if`, `label`                 | fragment spread, inline        | Streams fragment in follow-up patch                | `FLM1007`, `FLM1008`, `FLM1026`                                 |
| `@stream`        | `if`, `label`, `initialCount` | field                          | Streams list items after `initialCount`            | `FLM1007`, `FLM1008`, `FLM1026`                                 |
| `@key`           | `fields!`                     | schema object, interface       | Declares cache identity key fields                 | `FLM1008`, `FLM1015`                                            |

## `@mask_enable` and `@mask_disable`

Fragment masking is enabled by default. Add `@mask_disable` on a spread to expose its fields directly on the parent (omitting `$fragments`), or `@mask_enable` to opt back in when `defaultFragmentMasking: 'disable'`. Combining both fails with `FLM1014`.

## `@required`

Strips `| null` from a nullable field's TypeScript type and bubbles missing runtime values to the direct parent (which becomes nullable):

```graphql:MoveStats.gql
query MoveStats($id: Int!) {
  species(id: $id) {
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

If `power` or `accuracy` arrives `null`, `move` reads as `null`, and dev mode logs a warning. On union/interface parents, a missing `@required` field reads as `REQUIRED_MISSING_TYPENAME` so exhaustive `switch` checks fall through safely. `[T] @required` tightens the list itself, not its elements. On non-null fields it warns (`FLM1072`); on list spreads (`FLM1008`) or invalid locations (`FLM1007`) it fails. On `@partial` documents, a missing `@required` field is simply absent while an explicit server `null` still bubbles up.

## `@include` and `@skip`

Conditional directives omit excluded fields (typed optional `?`, check `'sprites' in species`) and set excluded fragment spread references to `undefined` so `useFragment` subscribes to nothing without logging `FLM4002`:

```graphql
query SpeciesDetail($id: Int!, $withSprites: Boolean!) {
  species(id: $id) {
    id
    name
    sprites @include(if: $withSprites) {
      front
    }
    base_stats @skip(if: $withSprites)
  }
}
```

```proof
id: direct-selection-drops-optional-field
claim: Fields gated by a false variable are omitted from the result and switching them on costs no extra request when cached.
check: direct-selection-drops-optional-field
expected: The gated field is absent when the variable is false, present when true, and the second read issues zero requests.
```

## `@as`

Gives a parameterized fragment spread its own reference property so one record can spread the same fragment with multiple argument sets ([Fragments](/fragments#fragment-arguments); invalid usage fails with `FLM1057`):

```graphql
fragment Names on Species {
  ...LocalizedName(locale: "en") @as(name: "english")
  ...LocalizedName(locale: "ja") @as(name: "japanese")
}
```

## `@when` and `@when_not`

Filter list-operation spreads (`...<List>_insert`, `_remove`, `_toggle`, `_upsert`) by comparing mutation arguments against the arguments stored when the `@list` was queried:

```graphql:AddFavorite.gql
mutation AddFavorite($id: Int!, $status: String) {
  addFavorite(id: $id) {
    species {
      id
      ...FavoriteSpecies_insert @when(status: $status)
    }
  }
}
```

`@when` applies only when every pair deep-equals the list's stored arguments; `@when_not` applies only when none match. Skipped list updates still write the mutation's normal fields to the cache. Empty `@when` fails with `FLM1038`, boolean-gate misuse with `FLM1039`, and non-list spreads with `FLM1040`.

```proof
id: when-filter-mismatch-keeps-list
claim: A list mutation whose `@when` filter does not match the list's stored arguments leaves list membership unchanged.
check: when-filter-mismatch-keeps-list
expected: A list queried with `items(status: "active")` stays at two items when `$status` is `"archived"`, and grows to three when `$status` is `"active"`.
```

## `@cache` and `@dedupe`

```graphql
query Search($q: String!) @cache(policy: NetworkOnly) @dedupe(match: all, cancelFirst: true) {
  search(q: $q) {
    id
    name
  }
}
```

`@cache` sets `policy` (`CacheOrNetwork`, `NetworkOnly`, `CacheAndNetwork`, `CacheOnly`) on queries (`FLM1008` on fragments; `FLM1071` warning on mutations/subscriptions). `@cache(partial:)` was removed (`FLM1077`); use `@partial` instead. `@dedupe` sets `match` (`variables` default or `all`) and `cancelFirst` (aborts the prior in-flight request instead of joining it).

## `@partial`

By default, Flamme holds back incomplete cached data as `null` until every field the component selected is present. Place `@partial` on a query or fragment definition when a screen should render whatever is already cached (for example, offline):

```graphql
query SpeciesPage($id: Int!) @partial {
  species(id: $id) {
    name
    types
    champions {
      status
    }
  }
}
```

`@partial` emits deep-optional types (`PartialResult<..., Name$complete>`) so missing fields are represented honestly in TypeScript, keeps whatever is cached if a request fails, and still fetches missing fields from the network. Narrow a verified complete Flamme snapshot back to its exact complete type with `isComplete(data)` from `@flamme-graphql/vue` or `@flamme-graphql/runtime`. Combining `@partial` and `@loading` on the same document is a compile error (`FLM1078`).

## `@loading`

Synthesizes typed loading placeholder frames narrowed with `isPending()` (leaves) and `isLoaded()` (composites):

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

`@loading(count: n)` emits `n` placeholder items on lists (`FLM1013` on non-lists; `FLM1073` on non-integers). `@loading(cascade: true)` cascades placeholders through descendants.

## `@defer`

Streams slower fragments after initial paint over `multipart/mixed` (or via refetch companions when `defer: 'client'` in `flamme.config.ts`):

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
  }
}
```

Pass a query or fragment handle to `<Deferred :result="handle" label="evolutionChain">` to render `#fallback="{ pending, failed, canRetry, retry }"` until `deferred.evolutionChain === 'ready'`, or call `useDeferred(handle, 'evolutionChain')` directly in pure Vue 3.6 Vapor. When a deferred named fragment spread fails on a keyed record (`Node` or `types.<Type>.resolveQuery`), `canRetry` becomes `true` and calling `retry()` clears loop-prevention state for that occurrence, flips only that label back to `pending`, refetches only that fragment companion, and preserves sibling errors. Unresolvable targets (inline `@defer`, unkeyed embedded objects, `@stream`) expose `canRetry: false` and never silently refetch the parent query. `@defer` is also supported inside keyed fragment definitions (`useFragment` exposes `deferred`, `hasNext`, and per-occurrence `errors`); the compiler uniquifies colliding labels across fragments on the wire while keeping your authored label in Vue. Duplicate labels within the same document fail with `FLM1026`; `@defer` on an unkeyed fragment type or inline `@defer` under `defer: 'client'` fails with `FLM1008`.

```proof
id: defer-renders-fallback-first
claim: A deferred fragment renders its fallback until its patch arrives, without issuing a second request.
check: defer-renders-fallback-first
expected: The initial payload marks the label `pending` and renders the fallback; once the patch arrives the label becomes `ready`, fields populate, and total requests stay at one.
```

## `@stream`

Streams list items after delivering `initialCount` items upfront (default `0`; non-list fails `FLM1026`; fragment definition fails `FLM1008`):

```graphql
query Feed {
  posts @stream(initialCount: 2) {
    id
    title
  }
}
```

## `@list`, `@allLists`, `@includeListID`, `@listID`, `@listTarget`, `@append`, `@prepend`

Register a list with `@list(name: "BoxSpecies")` to unlock `...BoxSpecies_insert`, `_remove`, `_toggle`, and `_upsert` spreads in mutations (`FLM1062` on non-lists, `FLM1012` on element type mismatch, `FLM1016` for unknown names, `FLM1033` if paired with `@paginate`).

```graphql:Boxes.gql
query Boxes {
  viewer {
    id
    boxes @list(name: "BoxSpecies") @includeListID {
      id
      ...SpeciesPreview
    }
  }
}
```

```graphql:AddToBox.gql
mutation AddToBox($id: Int!, $boxId: ID!) {
  addSpeciesToBox(id: $id) {
    species {
      id
      ...BoxSpecies_insert @prepend @listID(value: $boxId)
    }
  }
}
```

| Directive              | Effect                                                             | Diagnostics                                |
| ---------------------- | ------------------------------------------------------------------ | ------------------------------------------ |
| `@prepend` / `@append` | Overrides `defaultListPosition` (`'last'`) for inserts             | none                                       |
| `@allLists`            | Updates every cached instance of the list                          | `FLM1041`, `FLM1042`                       |
| `@includeListID`       | Projects opaque `readonly __id: string` (`<parentId>::<listName>`) | `FLM1043`                                  |
| `@listID(value:)`      | Targets the exact list instance by `__id`                          | `FLM1044`, `FLM1045`                       |
| `@listTarget`          | Redirects a list spread to another named list                      | `FLM1008`, `FLM1016`, `FLM1042`, `FLM1074` |

On paginated connections, appends while `hasNextPage` is `true` and prepends while `hasPreviousPage` is `true` wait at the unloaded page boundary unless `insert: 'visible'` is set ([Cache](/cache#page-boundaries-for-paginated-inserts)).

## `@paginate`

Enables cursor or offset pagination on a connection or list field (`Infinite` accumulates pages in one slot; `SinglePage` caches each window separately for 0-request back navigation). Passing `name` registers the connection with `@list` (omitting emits warning `FLM1032`). For paginated fragments, see [Fragments](/fragments#pagination).

| Invalid usage                                       | Diagnostic |
| --------------------------------------------------- | ---------- |
| Non-connection, non-list field                      | `FLM1063`  |
| More than one `@paginate` in a document             | `FLM1009`  |
| Missing `first`/`last` (outside `SinglePage`)       | `FLM1034`  |
| Both `first` and `last` (outside `SinglePage`)      | `FLM1035`  |
| Offset list missing `limit`                         | `FLM1036`  |
| Field schema lacks cursor or offset arguments       | `FLM1037`  |
| Variable collides with cursor/offset variable names | `FLM1024`  |
| Nested inside a `@list` field                       | `FLM1046`  |

## `@optimisticKey`

Assigns a temporary cache ID (`Species:@@optimistic:1`) during optimistic creates and remaps references to the server's canonical ID on confirmation (`isOptimisticId()` detects pending rows; non-field locations fail with `FLM1008`):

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

## `@key`

Declares cache identity keys directly in `schema.graphql` (`FLM1015` on duplicate or non-scalar keys; `FLM1008` on client documents). Object types without their own `@key` or `types.<Type>.keys` override inherit `@key` from any implemented interface (and types implementing Relay's `Node` interface inherit its single `ID` field ahead of `defaultKeys`):

```graphql
type Species @key(fields: ["id"]) {
  id: Int!
  name: String!
}
```

## Reserved directives

`@plural`, `@refetch`, `@parentID`, `@endpoint`, `@session`, `@componentField`, and `@__runtimeScalar` always fail with `FLM1008`. Replace `@parentID` with `@listTarget(name:)` or `@listID(value:)`.
