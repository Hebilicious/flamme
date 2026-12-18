---
title: "Fragments"
group: "Core concepts"
order: 2
slug: "fragments"
---

# Fragments

A fragment is one component's data requirements, declared in that component's file. The component that renders the child spreads the fragment, and the parent receives a reference it can pass down but cannot read through. Adding a field to a component is then a one-file change: the fragment grows, every operation that spreads it widens on the next compile, and no caller needs an edit.

## Declare the fragment where it is read

```vue:src/components/Sprite.vue
<script setup lang="ts">
import { useFragment } from '@flamme-graphql/vue';
import { graphql } from '$flamme';
import type { SpriteInfo$key } from '$flamme';

// This component's fields, in this component's file. A new field here widens the
// selection of whatever operation spreads the fragment, automatically.
const SpriteInfo = graphql(`
  fragment SpriteInfo on Species {
    name
    sprites {
      front
    }
  }
`);

const props = defineProps<{ readonly species: SpriteInfo$key }>();
const { data } = useFragment(() => props.species, SpriteInfo);
</script>
```

- **A fragment is declared inline**, with a `graphql()` tag in `<script setup>`. That is the only form it takes: never in a `.gql` file, never shared between components.
- **Components are the unit of reuse.** A second component that needs the same fields declares its own fragment with its own name; the compiler merges the two selections into a single request.
- **A query cannot be declared this way.** An inline query is `FLM1027`, because a query is a route contract and the router has to find it ([Core concepts](/concepts#page-query)). A mutation or a subscription may be declared inline, because no route owns it.
- **A spread with no matching definition is `FLM1001`**, and a fragment no operation reaches is `FLM1002`, an error, because an unused fragment is invisible at runtime.

## The parent spreads it and receives a reference

```gql:src/pages/species/[id]/+page.gql {style=gql}
query Info($id: Int!) {
  species(id: $id) {
    id
    ...SpriteInfo
  }
}
```

```ts:src/pages/species/[id]/+page.ts {style=ts}
import { graphql } from '$flamme';

export const Page = graphql(`
  query Info($id: Int!) {
    species(id: $id) {
      id
      ...SpriteInfo
    }
  }
`);
```

Nothing is imported: fragments are spread by project-wide name. The spread is a **compile-time include**, so the operation's artifact carries `SpriteInfo`'s fields in its compiled selection, marked so the parent cannot read them, plus one `$fragments` entry under the record.

```ts
const species = {
  id: 1,
  " $fragments": {
    SpriteInfo: { parent: "Species:1", variables: {} },
  },
  // name and sprites are in the record, not in this projection
};
```

The reference is a real `{ parent, variables }` pair: a record id plus the arguments the spread bound. That is how the child's read finds the same record in the cache, and the prop the parent hands down is typed `<Name>$key`, the generated type of that reference. A fragment that declares variables, `fragment SpeciesName($format: NameFormat! = Display) on Species`, takes arguments at each spread, `...SpeciesName(format: Slug)`, and `variables` carries the bound values, so the child reads with the arguments its parent chose and never rebuilds them; see [Fragment arguments](#fragment-arguments).

One document, one request, however many spreads:

|                                     | What is there                                                                                                                                                                        |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **What you write**                  | `+page.gql` with `...SpriteInfo`, and `Sprite.vue` with `fragment SpriteInfo on Species { … }` in its own `<script setup>`. Two files, no import between them.                       |
| **What the wire document contains** | One operation, with every transitively spread fragment definition appended in name order. Every field the page and every spread fragment selected, in one request.                   |
| **What the cache stores**           | The root record and `Species:1`, holding every field in the operation's selection, the fragment's included. Masking is not a storage decision.                                       |
| **What each component reads**       | The page reads `id` and the ` $fragments` marker for `SpriteInfo`. The component reads `name` and `sprites.front` through that marker. Both are cache reads; neither sends anything. |

::: diagram One operation, three spreads, one request
one-operation
:::

A layout with its own `+layout.gql` is a separate document, so a navigation that renders both issues one request per document. A warm cache is zero rather than one: the loader finds the selection answerable and sends nothing. Two cases add a request, and neither is a fragment: a persisted-query miss retries the same document once with its full text, and a paginated or prefetched document is its own request when it is asked for.

## A cache write reaches the child

A fragment read is a subscription to the records behind its reference. A mutation that writes `Species:1` notifies every reader whose selected fields changed, coalesced per microtask, so the child re-renders with no refetch and no involvement from the parent.

```proof
id: fragment-sees-cache-write
claim: A fragment child re-renders from a cache write, with no request.
check: fragment-sees-cache-write
expected: The mounted child reports the new name after the cache write and the transport recorded 0 requests.
```

## Masking: what the parent can and cannot read

Masking is the part that changes how components are written. A field the parent selected directly is marked `visible: true` in the compiled selection. A field contributed by a masked spread is marked `visible: false` at every depth, and a masked read skips every field whose `visible` is not `true`.

::: diagram The fragment masking boundary
fragment-masking
:::

The consequences, in the order you hit them:

- **The parent's object does not have the child's fields.** `props.species.sprites` is `undefined` at runtime, and `vue-tsc` rejects it before that, because `Info$result` omits the field. No lint rule is involved.
- **The parent can read its own fields and the marker.** `data.species.id` and `data.species.name` are there because `Info` selected them. `data.species[' $fragments']` is there too, and its entries are `{ parent, variables }` references.
- **The parent cannot read through the marker.** A `FragmentRef` names a record; it is not the record's data. Reading `sprites` means being the component that declared `SpriteInfo`.
- **The cache still stores everything.** Masking is a read-time projection. The record for `Species:1` holds `sprites.front` because `Info`'s selection included it; the parent's read does not project it.
- **`data.species` is typed as `SpriteInfo$key`.** Passing it to a child compiles; reading the fragment's fields in the parent does not. That asymmetry is the point.

```vue:src/pages/species/[id]/[id].vue
<script setup lang="ts">
import { usePageQuery } from '@flamme-graphql/router/auto';
import Sprite from '../../../components/Sprite.vue';

// The page's loader ran during navigation, so this is a cache read of the page's
// own document, whose only job here is to spread SpriteInfo.
const { data } = usePageQuery();

// data.value.species.sprites  <-- type error: the mask does not expose it
</script>

<template>
  <Sprite v-if="data?.species" :species="data.species" />
</template>
```

The child reads its own fields and nothing else. Running the check prints both key sets: the parent's read carries every field the document selected, and the masked object the child received carries only the fragment's.

```proof
id: masked-read-hides-parent-fields
claim: A masked read cannot see the fields its fragment does not name.
check: masked-read-hides-parent-fields
expected: The child fragment reads `slug`, and `title`, which the parent document selected, is absent from the masked object.
```

## `useFragment`

```ts
import type { MaybeRefOrGetter } from "vue";
import type { Artifact, ArtifactData, ArtifactKey } from "@flamme-graphql/runtime";
import type { FragmentHandle } from "@flamme-graphql/vue";

declare function useFragment<A extends Artifact<"fragment">>(
  reference: MaybeRefOrGetter<ArtifactKey<A> | null | undefined>,
  artifact: A,
): FragmentHandle<ArtifactData<A>>;
```

| Member    | Type                         | Meaning                                                                                                                                                                                                                    |
| --------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data`    | `ComputedRef<TData \| null>` | The fragment's masked selection, or `null` when the parent did not spread the fragment.                                                                                                                                    |
| `pending` | `ComputedRef<boolean>`       | The parent's frame for this fragment is a placeholder, or the read produced a loading frame.                                                                                                                               |
| `partial` | `ComputedRef<boolean>`       | Some of the fragment's fields are absent from the cache. A `@defer`ed fragment reports this before its patch lands: the reference exists, the fields do not, and `data` is an object with them missing rather than `null`. |

Four behaviours shape the handle:

- **The first read is synchronous at setup.** That is what makes server rendering and hydration a single pass with no second request.
- **The reference is watched.** A different record or different variables re-reads and re-registers, so `() => props.species` is the normal call shape.
- **Subscriptions are per fragment.** The read subscribes under `` `${parent}::${hash}` ``, so a mutation that touches only this fragment's records updates only this component.
- **A `null` or `undefined` reference is legal.** The handle returns `null` data and `pending: false`. When the parent never spread the fragment, the data is still `null` and a warning (`FLM4002`) fires once per fragment name, naming the missing spread.

`useFragment` also works outside a component scope, which is what a route loader or a test needs. The client then owns the subscription and disposes it on its own teardown, after one `detached-use` warning.

## Pagination

A fragment can own the connection it pages. The parent document spreads the fragment as usual, and the
child calls `usePaginatedFragment` instead of `useFragment`: the page request is sent by the child's own
handle:

```vue:src/components/Friends.vue
<script setup lang="ts">
import { usePaginatedFragment } from '@flamme-graphql/vue';
import { graphql } from '$flamme';
import type { UserFriends$key } from '$flamme';

// The connection belongs to this component, so the button that loads the next page does too.
const UserFriends = graphql(`
  fragment UserFriends on User {
    friends(first: 10) @paginate(name: "User_Friends") {
      edges {
        node {
          id
          name
        }
      }
    }
  }
`);

const props = defineProps<{ readonly user: UserFriends$key }>();
const { data, pageInfo, hasNextPage, loadNextPage, loadingNextPage, partial } =
  usePaginatedFragment(() => props.user, UserFriends);
</script>
```

| Member                                   | What it is                                                                                                                                                                |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data`                                   | The fragment's masked selection, pages included.                                                                                                                          |
| `pending`                                | The parent's frame is a placeholder, or the read produced a loading frame.                                                                                                |
| `partial`                                | Some of the fragment's fields are absent from the cache.                                                                                                                  |
| `pageInfo`                               | The connection's `pageInfo`, read out of the fragment's own data. `null` for an offset list.                                                                              |
| `hasNextPage`, `hasPreviousPage`         | The flags under a cursor guard: a server that reports `hasNextPage: true` with a null `endCursor` reads as `false`, so an arrow is never enabled with nothing to ask for. |
| `loadNextPage()`, `loadPreviousPage()`   | One page request. An offset list has `loadNextPage()` only.                                                                                                               |
| `loadingNextPage`, `loadingPreviousPage` | True while that request is in flight.                                                                                                                                     |

The compiler turns the fragment's `@paginate` into three things:

- the fragment's own artifact, whose `refetch` spec carries the connection's path, the mode, the method,
  the page size and the type condition, marked `embedded: true` because the paginated field is inside the
  fragment rather than at the root of a request;
- an internal clone, `<FragmentName>_paginated`, which binds the page arguments to the canonical page
  variables. It is internal: it gets no artifact module of its own, and its text is folded into the
  document below;
- a companion query, `<FragmentName>_Pagination_Query`, which re-resolves the owner record by key and
  spreads the clone. The fragment's generated module imports it and exposes it as `paginationArtifact`.

Paging runs through `Client.fetchFragmentPage(companion, reference, direction, pageVariables)`. It builds
the request variables from four sources, each layer winning over the one before it: the companion's own
variable defaults, the owner record's key fields read off the record the reference points at, the
fragment's own variables, and the page's cursor variables. The response is then written to the **owner**
record, so the new edges arrive through the subscription `useFragment` already holds, and the handle
keeps no store of its own. The injected `pageInfo` is visible inside a fragment for the same reason:
`pageInfo` is what the page surface reads, and a visible flag of `false` would hide it from the masked
read.

The operation that spreads a paginated fragment carries the pagination spec too, with the path from the
operation's own root and `embedded: false`, so the parent document's own query handle exposes the same
page surface; both handles page the same `::paginated` record, and a page either one loads is visible in
both.

```proof
id: fragment-page-joins-the-read
claim: The second page of a paginated fragment appears in the same masked read the child already made.
check: fragment-page-joins-the-read
expected: The child read holds the parent's two edges, the page request carries the fragment's own cursor variables, and after it resolves the same read holds four edges with the transport answering two requests.
```

Four limits apply:

- **The type condition has to be re-resolvable.** The owner must be a type with a single `id` key field
  that implements an interface named `Node`, and the query root must have a `node` field. Anything else is
  `FLM1047`, and no companion is generated.
- **A paginated field cannot sit inside a `@list` field**, directly or through a fragment the list
  spreads: a page request needs one owner record, and a list element is not addressable that way. That is
  `FLM1046`, with Houdini's own wording.
- **The companion is per fragment name**, so several spreads of one fragment share one document, and the
  fragment's own module is where it lives.
- **Flamme names the companion itself.** There is no `@refetchable(queryName:)` to write; it stays
  reserved, and the name is always `<FragmentName>_Pagination_Query`.

## The prop: type-only or a runtime check

A type argument alone cannot carry a runtime validator. `defineProps<{ species: SpriteInfo$key }>()` is compiled by the SFC compiler without the type being evaluated, so the component's only runtime check is Vue's inferred `{ type: Object }`. The same call is still type-checked by `vue-tsc`. A top-level conditional in `defineProps` either hard-fails or degrades to `{ type: null }`, which is why `$key` is a plain object shape rather than a conditional type.

The compiler therefore emits a runtime path. `.flamme/props.ts` carries `<Name>Prop` and `is<Name>Key` per fragment, imported from `$flamme/props` (deliberately not re-exported from `$flamme`, so a project that never uses it pulls no `vue` type dependency into the generated tree):

```ts:.flamme/props.ts (excerpt)
/** This file is automatically generated by Flamme. Do not edit. */
export function isSpriteInfoKey(value: unknown): value is SpriteInfo$key {
  return hasFragment(value, 'SpriteInfo');
}

export const SpriteInfoProp = {
  species: {
    type: Object as PropType<SpriteInfo$key>,
    required: true,
    validator: isSpriteInfoKey,
  },
} as const;
```

| You want                              | Write                                                | What checks it                                                              |
| ------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------- |
| type safety only, and a nullable prop | `defineProps<{ species: SpriteInfo$key \| null }>()` | `vue-tsc`, at build time; the runtime check stays `{ type: Object }`        |
| a real runtime check                  | `defineProps(SpriteInfoProp)`                        | the `validator`, on every incoming value, plus `vue-tsc` through `PropType` |
| a different prop name                 | `defineProps({ sprite: SpriteInfoProp.species })`    | same as above                                                               |
| the check in your own code            | `isSpriteInfoKey(value)`                             | the same predicate, for a hand-written parent                               |

The prop key is the fragment's **root type** in lower camel (`Species` becomes `species`), and the descriptor's prop is required and non-null: it is the strict form. A nullable prop keeps the type-only form.

`hasFragment(value, name)` is the runtime helper behind every validator and the same check `useFragment` performs: `value` is a non-null object, its ` $fragments` marker is a non-array object, and `marker[name]` is a `{ parent, variables }` reference.

| Value                                                  | Validator | Why                                                                                                     |
| ------------------------------------------------------ | --------- | ------------------------------------------------------------------------------------------------------- |
| a masked value read from the cache                     | accept    | a real reference                                                                                        |
| a loading frame                                        | accept    | a frame keeps the references it was read with                                                           |
| a plain object with the right field names              | reject    | no marker, so `useFragment` would have no parent record                                                 |
| `null`, a primitive, an array                          | reject    | there is no reference to read                                                                           |
| a marker for a different fragment only                 | reject    | only the fragment's own entry is checked                                                                |
| an `@when`/`@when_not` spread whose condition is false | accept    | the read writes the marker whether or not the condition holds; only the spread's fields are conditional |
| an `@mask_disable` spread                              | reject    | the spread is inlined as the parent's own fields and writes no marker                                   |

::: warning The two cases no validator can accept
A `@mask_disable` spread and a fragment on a non-addressable embedded type (`FLM1023`) write no ` $fragments` marker, so there is nothing for an honest validator to accept, and the generated `$key` type rejects that shape too. A child of such a parent takes the field's type from the parent's own selection (an operation's `$unmasked`, a fragment's `$data`), not a `$key`. Masking works this way by design, not because the descriptors are incomplete.
:::

## Turning masking off for one spread

Masking is on by default. `@mask_disable` is the per-spread opt-out and `@mask_enable` forces a masked spread when the project's `defaultFragmentMasking` is `disable`:

```gql
query Info($id: Int!) {
  species(id: $id) {
    id
    ...SpriteInfo @mask_disable
  }
}
```

- `@mask_disable` inlines the spread's fields as the parent's own and produces no ` $fragments` entry. The parent can read them, and a child that tries `useFragment` with that object gets `null` data plus an `FLM4002` warning.
- `@mask_enable` restores the mask on a spread in a project whose default turns it off.
- Both directives on one spread is `FLM1014`.

## Patterns

**A child owns its data.** `Sprite.vue` declares the fields it reads and the prop it needs, and nothing outside it names either. A parent that renders it holds a reference, not a copy.

**One edit in one file.** `SpriteInfo` grows `sprites { back }`, and every operation that spreads it widens on the next compile:

```gql
query Info($id: Int!) {
  species(id: $id) {
    id
    ...SpriteInfo # name, sprites.front, sprites.back: none of it readable here
  }
}
```

No parent edit is needed and none can be forgotten. The same applies to a field a component stops reading: delete it from the fragment and every parent's selection narrows.

**Overlapping selections merge in the cache.** Two fragments on the same record with overlapping fields compile into one selection for the operation that spreads both. The record for `Species:1` is read once, and both ` $fragments` entries point at the same parent id, so a write to the record updates both children.

**Nested handoffs.** Fragments compose: `SpeciesPreview` spreads `SpriteInfo`, and the generated `SpeciesPreview$key` lists its own name plus every transitively spread name, sorted. Hand a masked object down one level at a time, and the middle component never has to know which fields the leaf needs. It declares its own prop type, and the object it received satisfies both entries.

::: diagram Nested fragments hand off one level at a time
nested-fragments
:::

| Situation                                     | What happens                                                                                                                                                                                                                                   |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A fragment spread under `@include(if: $x)`    | The server skips the fragment when `$x` is false, and the read writes the spread's ` $fragments` entry as `undefined`, even with the data cached, so the child reads and subscribes to nothing. The entry is typed `FragmentRef \| undefined`. |
| A mutation payload spreading a list fragment  | The list operation runs against the cache, which is how a list updates with no refetch.                                                                                                                                                        |
| A fragment on an embedded type                | There is no record id to use as `parent`, so a spread on an embedded selection cannot produce a marker.                                                                                                                                        |
| `@paginate` inside a fragment definition      | The fragment pages: the compiler generates its companion query and `usePaginatedFragment` drives it. See [Pagination](#pagination).                                                                                                            |
| `@paginate` on a field inside a `@list` field | `FLM1046`, directly or through a spread fragment.                                                                                                                                                                                              |
| A fragment that declares variables            | Every spread passes arguments (or takes the defaults) and is sent as a clone with the bound values; the reference carries them. See [Fragment arguments](#fragment-arguments).                                                                 |
| One fragment under two bindings on one record | `@as(name: "x")` on each extra spread: each alias is its own reference, its own cache key and its own subscription. Two unaliased bindings in one selection are `FLM1056`.                                                                     |

## Fragment arguments

A fragment can declare variables, and each spread passes arguments for them. The syntax is the GraphQL
fragment-arguments RFC's ([graphql-spec PR #1224](https://github.com/graphql/graphql-spec/pull/1224),
a draft at RFC stage 2 that continues #1081, and graphql-js 17's `experimentalFragmentArguments`):

```graphql
fragment LocalizedName($locale: String! = "en") on Species {
  name(locale: $locale)
}

query Info($id: Int!, $lang: String!) {
  species(id: $id) {
    id
    ...LocalizedName(locale: $lang)
  }
}
```

An argument is a literal, a variable of the operation, or, inside another fragment, one of that
fragment's own variables, which the outer spread resolves in turn. A fragment variable is scoped to
the fragment that declares it and shadows an operation variable of the same name; a variable the
fragment does not declare is the operation's, as before. A variable the spread does not pass takes
its default. A nullable variable with no default is **unbound**: the field that reads it is sent
without that argument, so the server applies its own default, and the reference carries no key for
it, so a page request leaves it out too. That is different from passing `null`, which sends an
explicit `null`. The cache writes an unbound variable as unset, so an operation variable that happens
to share the name never leaks into the fragment: `query Q($locale: String) { species(id: 1) { ...Loc
} }` caches `Loc`'s field as `locName(locale: null)`, not under the operation's `$locale`. Inside an input
object, an unbound variable leaves its field out, so the input field's own default applies.

A fragment variable's default also applies when the argument passes a variable the caller left unset,
as the RFC says. With `fragment Name($format: NameFormat = Slug)`, `...Name(format: $format)` in
`query Q($format: NameFormat)` reads `Slug` when the request leaves `$format` out, and `null` when it
passes `null`. The clone has no variables of its own, so the compiler declares a stand-in operation
variable with the fragment's type and default, `$format__or_Name_format: NameFormat = Slug`, and the
runtime copies `$format` into it whenever the caller provides it; the reference falls back to the same
default. An unbound variable of an enclosing fragment passed on to a spread takes that spread's
default the same way. As in graphql-js 17, the fragment's default does not let a nullable variable
into a non-null fragment variable: `...LocalizedName(locale: $lang)` with `$lang: String` is `FLM1054`.

**The binding travels with the reference.** The masked read writes the spread's ` $fragments` entry
as `{ parent, variables }` with the bound values in `variables`, so `useFragment(LocalizedName, ref)`
reads `name(locale: "ja")` for a parent that passed `"ja"`. The child never rebuilds the arguments,
and its cache subscription is keyed by them: two bindings of one fragment are two subscriptions, and
a write to `name(locale: "ja")` re-renders the `"ja"` reader only.

**The wire works with any server.** Few servers implement the RFC yet, so the compiler compiles the
fragment variables away: every spread of a fragment that declares variables is sent as a **clone**, a
fragment named `<Name>_<6 base36 chars>` hashed over the resolved arguments, with no variables and the
bound values in place of them. The artifact keeps the fragment's own name and records the binding on
the spread. A native mode that sends fragment variables as written to a server that supports the RFC
is possible later; it is not built.

```graphql:Info.gql (as sent)
query Info($id: Int!, $lang: String!) {
    species(id: $id) {
        __typename
        id
        ...LocalizedName_7yx5te
    }
}

fragment LocalizedName_7yx5te on Species {
    __typename
    name(locale: $lang)
}
```

Validation runs over that resolved document, so the RFC's own rules hold: every argument names a
declared variable, a required variable (non-null, no default) is passed, a value fits its variable's
type, every declared variable is used, and an operation variable used only inside fragments that
shadow it is unused. An enum value is cached the same way whether it is written as a literal, passed
as an argument or held by a variable: `name(format: Slug)` and `name(format: $format)` with `Slug`
both address `name(format: "Slug")`.

**Two bindings on one record.** The RFC requires two overlapping spreads of one fragment to pass
identical arguments, and a record has one ` $fragments` slot per fragment, so two spreads with
different arguments in one selection are `FLM1056`. Flamme goes beyond the RFC with `@as(name:)`,
which gives a spread its own property, a reference shaped like the fragment's `$key`:

```graphql
fragment Names on Species {
  ...LocalizedName(locale: "en") @as(name: "english")
  ...LocalizedName(locale: "ja") @as(name: "japanese")
}
```

`Names$data` then has `english` and `japanese`, each assignable to `LocalizedName$key`. On the wire an
aliased spread's clone aliases every field of the record whose arguments read a variable,
`name_<hash>: name(locale: "ja")`, so the two bindings never merge into one response field; each is
written under its own cache key. That includes a field whose value is stored inline (an embedded type
with no key fields) when its own arguments read the variable: `statsBy(format: $format) { label }` has
one cache key per binding. An inline field whose own arguments do not depend keeps its name, because
two response keys would write one inline slot, so two bindings that differ only _inside_ an embedded
value conflict on the wire (`FLM1007`). Renaming is never implicit: a parent that selects `name`
itself next to `...LocalizedName(locale: "ja")` is the RFC's field conflict (`FLM1007`), and its hint
says to give the spread its own reference with `@as(name: …)`.

An unmasked spread (`@mask_disable`) of a fragment that holds an aliased spread gives the alias to the
parent: the alias becomes the parent's own property, as the fragment's fields become its own fields.

**Where Flamme is stricter than the RFC.**

- A spread's `@include`/`@skip` inside a fragment, or the condition of an inline fragment around the
  spread, reads a literal or one of that fragment's own variables (`FLM1058`). The RFC lets it read an
  operation variable, but a reference carries only its fragment's variables, so the fragment's own
  masked read could not evaluate the condition. Declare the condition as a variable,
  `fragment Cond($show: Boolean!) on Species`, and pass it, `...Cond(show: $show)`. An unmasked spread
  is exempt: it has no reference.
- An argument that is a list or object containing a variable (`...F(filter: { term: $term })`) is
  `FLM1054`: the cache key the parent writes and the key the fragment's read evaluates would spell the
  value differently. Pass the variable itself, or a literal.
- A paginated field's page size (`first`/`last`) cannot read a fragment variable (`FLM1034`), and a
  paginated fragment's variable cannot share a name with its companion query's key or page variables
  (`FLM1059`), because the companion declares the fragment's variables as its own.

| Situation                                                                              | What the compiler reports          |
| -------------------------------------------------------------------------------------- | ---------------------------------- |
| A variable whose type is not an input type, or a variable declared twice               | `FLM1051`                          |
| A default that does not fit its variable's type                                        | `FLM1052`                          |
| An argument the fragment does not declare, or an argument passed twice                 | `FLM1053`                          |
| An argument that does not fit its variable's type, or a list/object holding a variable | `FLM1054`                          |
| A spread that does not pass a non-null variable with no default                        | `FLM1055`                          |
| `...F(locale: "en") ...F(locale: "ja")` in one selection                               | `FLM1056`; give one of them `@as`  |
| `@as` misuse                                                                           | `FLM1057`                          |
| A spread condition inside a fragment on a variable the fragment does not declare       | `FLM1058`                          |
| A paginated fragment's variable named like a companion variable                        | `FLM1059`                          |
| A declared variable the fragment never uses                                            | `FLM1060`                          |
| `@arguments` or `@with`                                                                | `FLM1061`, pointing to this syntax |
| `moves(first: $count) @paginate` with `$count` a fragment variable                     | `FLM1034`                          |

## Where to read next

- [Core concepts](/concepts) for the compiled artifact and the `visible` flag a mask reads.
- [Types](/types) for `$key`, `$data`, `<Name>Prop` and `is<Name>Key`.
- [Cache](/cache) for record ids, subscription granularity and structural sharing.
- [Directives](/directives) for `@mask_enable`, `@mask_disable` and `@loading` on a spread.

## Smaller requests

Set `inlineLeafFragments: true` in the compiler config to reduce parsing and validation work on servers that process each request from scratch. For example, if `author { ...AuthorName }` selects a fragment containing only `id` and `name`, Flamme can send `author { __typename id name }`. The component still reads its masked fragment.

The spread must be the only selection under the field and match its declared type. Directives on the spread, fragment or leaf fields prevent this optimization. Paginated operations and operations that require fragment argument resolution keep their usual form.

This option defaults to `false`. Enabling it changes the hashes of affected operations. Regenerate and deploy the persisted query manifest with the client.
