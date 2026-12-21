---
title: "Fragments"
group: "Core concepts"
order: 2
slug: "fragments"
---

# Fragments

A fragment declares the exact GraphQL fields one Vue component needs, either directly inside a `<fragment lang="graphql">` block in the `.vue` file or in a colocated `.gql` file owned by that component. Parents spread the fragment by name in their own `.gql` file and pass down an opaque reference (`$key`) without gaining access to the child's fields.

When you add or remove a field in a component's fragment, TypeScript 7.1 updates the component's types immediately (through `@flamme-graphql/content-mapper/vue-plugin` for `<fragment>` blocks and `@flamme-graphql/content-mapper` for `.gql` files), and every query that spreads that fragment updates automatically on compile.

## Co-locate each fragment with its component

Flamme enforces Houdini's core rule: **a fragment is a component's data contract, never a unit of GraphQL text reuse.**

You can author component fragments in two interchangeable ways, and mix both in the same app:

### Option A: `<fragment lang="graphql">` inside the `.vue` file

Put the fragment right next to `<script setup>` and `<template>` in a single file. Ownership is structural (no extra `.gql` file or import needed), `oxfmt` formats GraphQL inside both `lang="graphql"` and `lang="gql"`, and `flamme-lsp` serves completions and diagnostics directly inside the block:

```vue:src/components/Sprite.vue
<fragment lang="graphql">
fragment SpriteInfo on Species {
  name
  sprites {
    front
  }
}
</fragment>

<script setup vapor lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';

const props = defineProps({
  species: fragmentProp(SpriteInfo),
});
const { data } = useFragment(() => props.species, SpriteInfo);
</script>

<template>
  <img v-if="data" :src="data.sprites.front" :alt="data.name" />
</template>
```

`@flamme-graphql/content-mapper/vue-plugin` declares `SpriteInfo`, `SpriteInfo$data`, and `SpriteInfo$key` in TypeScript 7.1 via `@vue/content-mapper`, and `@flamme-graphql/vite` strips `<fragment>` and injects the compiled artifact binding at build and dev time. Operations (`query`, `mutation`, `subscription`) inside `<fragment>` are rejected with `FLM1027`; keep operations in `.gql` files such as `+page.gql`.

### Option B: Separate colocated `.gql` file

If you prefer separate `.gql` files (for GraphQL-only tooling or teams that keep GraphQL outside `.vue`), put each component and its fragment together in a **component subfolder**:

```text
src/components/
  Sprite/
    Sprite.vue
    SpriteInfo.gql
    sprite-url.ts        # optional component-internal helper
```

Flat sibling pairs with matching basenames (`src/components/Sprite.vue` + `src/components/Sprite.gql`) are equally accepted; choose whichever layout fits your codebase. For standalone `.gql` fragments, the compiler enforces 1:1 ownership:

- **Every fragment needs an owning `.vue` component (`FLM1075`):** A standalone fragment in `src/fragments/` or a folder with multiple unrelated `.vue` files fails validation unless `fragmentOwnership: 'off'` is set explicitly.
- **Only the owner can import its fragment (`FLM1076`):** Importing `./Sprite/SpriteInfo.gql` from another component or page fails the Vite build. Parents spread `...SpriteInfo` in GraphQL; they never import the child's `.gql` file. (Co-located `.ts` helpers inside a single-component subfolder and test files are allowed.)
- **Reuse components, not fragments:** If another component needs the same fields, give it its own fragment with its own name; the compiler merges overlapping fields into one request automatically.
- **Spreads are strictly checked:** Spreading an unknown fragment fails with `FLM1001`, and defining a fragment that no operation reaches fails with `FLM1002`.

```graphql:src/components/Sprite/SpriteInfo.gql
fragment SpriteInfo on Species {
  name
  sprites {
    front
  }
}
```

```vue:src/components/Sprite/Sprite.vue
<script setup vapor lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
import SpriteInfo from './SpriteInfo.gql';

const props = defineProps({
  species: fragmentProp(SpriteInfo),
});
const { data } = useFragment(() => props.species, SpriteInfo);
</script>

<template>
  <img v-if="data" :src="data.sprites.front" :alt="data.name" />
</template>
```

## Spread the fragment in a parent query

Parents spread fragments by name in their own `.gql` file with no imports:

```graphql:src/pages/species/[id]/+page.gql
query Info($id: Int!) {
  species(id: $id) {
    id
    ...SpriteInfo
  }
}
```

At build time, the compiler merges `SpriteInfo`'s fields into `Info`'s compiled selection (marked hidden from `Info`) and appends the fragment definition to `Info`'s wire query. At runtime, `Info` receives only its own fields plus a ` $fragments` reference:

```ts
const species = {
  id: 1,
  " $fragments": {
    SpriteInfo: { parent: "Species:1", variables: {} },
  },
  // `name` and `sprites` live in the Species:1 cache record, hidden from Info
};
```

Each entry under ` $fragments` holds `{ parent, variables }`: the cache record ID and any bound fragment arguments. Passing `species` to `<Sprite :species="data.species" />` gives `useFragment` everything it needs to read `Species:1` from the cache.

No matter how many fragments a page spreads, the entire tree fetches in **one HTTP request**:

| Stage           | What happens                                                                                                                                  |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Source files    | `+page.gql` spreads `...SpriteInfo`; `Sprite.vue` declares `fragment SpriteInfo`. No import connects them.                                    |
| Wire request    | One GraphQL operation containing the page query plus every transitively spread fragment definition.                                           |
| Cache write     | `Species:1` stores every field fetched by the page and its fragments.                                                                         |
| Component reads | The page reads `id` and the ` $fragments` marker; `Sprite.vue` reads `name` and `sprites.front` from cache. Neither triggers another request. |

::: diagram One operation, three spreads, one request
one-operation
:::

## Reactive cache updates

Every `useFragment` call subscribes directly to the cache records behind its reference. When a mutation writes to `Species:1`, `Sprite.vue` re-renders automatically without refetching and without the parent re-rendering.

```proof
id: fragment-sees-cache-write
claim: A mounted fragment component updates from a cache write with zero network requests.
check: fragment-sees-cache-write
expected: The mounted child displays the updated name after the cache write and the transport records 0 requests.
```

## How masking protects component boundaries

Fields selected directly by a document have `visible: true`. Fields brought in through a masked fragment spread have `visible: false`. When the cache performs a masked read, it omits every non-visible field.

::: diagram The fragment masking boundary
fragment-masking
:::

In practice, that gives you strict component isolation:

- **Parents cannot accidentally depend on child fields:** Accessing `data.species.sprites` in the parent fails `tsc --runExternalCode` (the property does not exist on `Info$result`) and evaluates to `undefined` at runtime.
- **Parents can pass the object straight down:** `data.species` satisfies `SpriteInfo$key`, so `<Sprite :species="data.species" />` compiles cleanly.
- **The cache still stores all fields:** Masking only filters what each reader sees.

```vue:src/pages/species/[id]/+page.vue
<script setup vapor lang="ts">
import { usePageQuery } from '@flamme-graphql/router/auto';
import Sprite from '../../../components/Sprite/Sprite.vue';
import Info from './+page.gql';

const { data } = usePageQuery(Info);

// Type error: `sprites` is masked inside SpriteInfo
// data.value?.species?.sprites
</script>

<template>
  <Sprite v-if="data?.species" :species="data.species" />
</template>
```

```proof
id: masked-read-hides-parent-fields
claim: A masked read hides fields that the fragment itself did not select.
check: masked-read-hides-parent-fields
expected: The child fragment reads `slug`, while `title` (selected only by the parent) is absent from the masked object.
```

## `useFragment` API

```ts
import type { MaybeRefOrGetter } from "vue";
import type { Artifact, ArtifactData, ArtifactKey } from "@flamme-graphql/runtime";
import type { FragmentHandle } from "@flamme-graphql/vue";

declare function useFragment<A extends Artifact<"fragment">>(
  reference: MaybeRefOrGetter<ArtifactKey<A> | null | undefined>,
  artifact: A,
): FragmentHandle<ArtifactData<A>>;
```

| Property  | Type                         | Description                                                                                             |
| --------- | ---------------------------- | ------------------------------------------------------------------------------------------------------- |
| `data`    | `ComputedRef<TData \| null>` | The fragment's masked fields, or `null` if the reference is nullish or missing the spread.              |
| `pending` | `ComputedRef<boolean>`       | `true` when reading a `@loading` placeholder frame.                                                     |
| `partial` | `ComputedRef<boolean>`       | `true` when some fragment fields are missing from cache (for example, before a `@defer` patch arrives). |

Key behaviors:

- **Synchronous initial read:** Reads immediately during `setup()`, so SSR and hydration complete in one pass with no second request.
- **Reactive getter support:** Pass `() => props.species` so swapping the record or arguments updates the subscription automatically.
- **Per-fragment subscriptions:** Subscribes under `` `${parent}::${hash}` `` so writes to unrelated fields never wake this component.
- **Nullable references:** Passing `null` or `undefined` returns `{ data: null, pending: false }`. Passing a non-null object whose parent forgot to spread the fragment returns `null` data and logs warning `FLM4002` once per fragment name.
- **Works outside components:** In loaders or tests, `useFragment` still works; the client owns the subscription until disposal and logs a `detached-use` warning once.

## Pagination

A component can own pagination for a connection inside its own `.gql` fragment using `@paginate` and `usePaginatedFragment`:

```graphql:src/components/Friends/UserFriends.gql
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
```

```vue:src/components/Friends/Friends.vue
<script setup vapor lang="ts">
import { fragmentProp, usePaginatedFragment } from '@flamme-graphql/vue';
import UserFriends from './UserFriends.gql';

const props = defineProps({
  user: fragmentProp(UserFriends),
});
const { data, pageInfo, hasNextPage, loadNextPage, loadingNextPage, partial } =
  usePaginatedFragment(() => props.user, UserFriends);
</script>
```

| Property                                 | Description                                                                                                                                          |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data`, `pending`, `partial`             | Same masked fragment state as `useFragment`, with accumulated pages included.                                                                        |
| `pageInfo`                               | The connection's `pageInfo` (`null` for offset-paginated lists).                                                                                     |
| `hasNextPage`, `hasPreviousPage`         | Guarded booleans: if the server returns `hasNextPage: true` with a `null` `endCursor`, this reads `false` so your UI never requests an empty cursor. |
| `loadNextPage()`, `loadPreviousPage()`   | Fetches the next or previous page (`loadNextPage()` only for offset lists).                                                                          |
| `loadingNextPage`, `loadingPreviousPage` | `true` while the corresponding page request is in flight.                                                                                            |

Under the hood, `@paginate` inside a fragment generates:

1. An `embedded: true` `refetch` spec on the fragment artifact.
2. An internal `<FragmentName>_paginated` clone binding the cursor/offset variables.
3. A companion query `<FragmentName>_Pagination_Query` exposed on the fragment module as `paginationArtifact`.

When you call `loadNextPage()`, `Client.fetchFragmentPage` builds variables from the companion defaults, the owner record's key fields, the fragment's bound arguments, and the cursor variables, then writes the response directly onto the owner record. Both the child's `usePaginatedFragment` and any parent query spreading that fragment share the same `::paginated` cache slot, so new pages appear in both automatically.

```proof
id: fragment-page-joins-the-read
claim: Loading the next page of a paginated fragment appends into the same masked read.
check: fragment-page-joins-the-read
expected: Initial read shows 2 edges, the page request sends the fragment's cursor variables, and after resolving the same read holds 4 edges across 2 total requests.
```

### Limits on paginated fragments

- **Re-resolvable owner required (`FLM1047`):** The fragment's type must either implement `Node` (single `id` key + `Query.node(id:)`) or declare `types.<Type>.resolveQuery` in `flamme.config.ts`.
- **No `@paginate` inside `@list` (`FLM1046`):** Paginated fields cannot sit inside a `@list` field directly or via a nested spread.

## Refetching fragments (`@refetchable` and `useRefetchableFragment`)

Add `@refetchable(queryName: "...")` on a fragment definition to give its refetch companion an explicit query name and drive filter, sort, or tab refetches with `useRefetchableFragment`:

```gql:UserPosts.gql
fragment UserPosts($filter: PostFilter = ALL) on User
@refetchable(queryName: "UserPostsRefetchQuery") {
  id
  posts(filter: $filter) {
    id
    title
  }
}
```

```vue:src/components/UserPosts/UserPosts.vue
<script setup vapor lang="ts">
import { fragmentProp, useRefetchableFragment } from '@flamme-graphql/vue';
import UserPosts from './UserPosts.gql';

const props = defineProps({
  user: fragmentProp(UserPosts),
});
const { data, pending, refetching, errors, refetch } = useRefetchableFragment(
  () => props.user,
  UserPosts,
);
</script>

<template>
  <button :disabled="refetching" @click="refetch({ filter: 'ARCHIVED' })">Archived</button>
  <p v-if="errors">{{ errors[0]?.message }}</p>
  <ul v-else-if="data">
    <li v-for="post in data.posts" :key="post.id">{{ post.title }}</li>
  </ul>
</template>
```

Calling `refetch(variables, { policy })` merges the new fragment variables with the current bound arguments, aborts any earlier in-flight refetch on the same handle, executes `UserPostsRefetchQuery` (defaulting to `NetworkOnly`), writes the result into the normalized cache, and switches the fragment's subscription to the updated arguments once the response lands.

## Non-`Node` schemas (`resolveQuery`)

Schemas that resolve entities via type-specific root fields (such as `Query.user(id: ID!)` or `Query.product(handle: String!)`) instead of Relay's `Query.node(id: ID!)` can configure `types.<Type>.resolveQuery` in `flamme.config.ts`:

```ts:flamme.config.ts
import { defineConfig } from '@flamme-graphql/core';

export default defineConfig({
  schemaPath: './schema.graphql',
  types: {
    Account: {
      resolveQuery: 'account',
    },
    Product: {
      keys: ['slug'],
      resolveQuery: { field: 'product', arg: 'handle', key: 'slug' },
    },
  },
});
```

With `resolveQuery` configured, `@paginate`, `@refetchable`, `fetchMissing`, and client-mode `@defer` all generate companions rooted at that field (`product(handle: $handle)` instead of `node(id: $id)`), with `arg` defaulting to `key` and `key` defaulting to the type's configured key field.

## Fragment props: `fragmentProp()` and runtime validation

Use `fragmentProp(FragmentDoc)` from `@flamme-graphql/vue` in `defineProps(...)` to combine compile-time `$key` typing with runtime `Object` + `hasFragment` prop validation, keeping `@vue/compiler-sfc` happy without needing generated `.d.gql.ts` sidecars:

```vue:src/components/MoveDisplay/MoveDisplay.vue
<script setup vapor lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
import MoveDisplay from './MoveDisplay.gql';

const props = defineProps({
  move: fragmentProp(MoveDisplay, { nullable: true }),
});
const { data } = useFragment(() => props.move, MoveDisplay);
</script>
```

| Goal                                      | What to write                                                             |
| ----------------------------------------- | ------------------------------------------------------------------------- |
| Required fragment prop (recommended)      | `defineProps({ species: fragmentProp(SpriteInfo) })`                      |
| Nullable fragment prop                    | `defineProps({ move: fragmentProp(MoveDisplay, { nullable: true }) })`    |
| Optional fragment prop                    | `defineProps({ species: fragmentProp(SpriteInfo, { required: false }) })` |
| Type-only prop (with `.d.gql.ts` sidecar) | `defineProps<{ readonly species: SpriteInfo$key }>()`                     |

Every `fragmentProp()` descriptor delegates its runtime validator to `hasFragment(value, name)` from `@flamme-graphql/runtime`, verifying that `value` is a non-null object whose ` $fragments[name]` entry is a valid `{ parent, variables }` reference (or `null` when `{ nullable: true }`). Loading frames and `@when`/`@when_not` spreads pass validation; plain lookalike objects, arrays, markers for other fragments, and `@mask_disable` spreads are rejected.

::: warning When `$key` props do not apply
`@mask_disable` spreads and fragments on unkeyed embedded types (`FLM1023`) do not emit a ` $fragments` marker. Pass the parent's field type (`$unmasked` or `$data`) instead of a `$key` prop.
:::

## Opting out of masking (`@mask_disable`)

Masking is enabled by default (`defaultFragmentMasking: 'enable'`). You can opt out per spread with `@mask_disable`, or opt back in with `@mask_enable` if your project disables masking globally:

```gql
query Info($id: Int!) {
  species(id: $id) {
    id
    ...SpriteInfo @mask_disable
  }
}
```

- `@mask_disable` exposes the fragment's fields directly on the parent and omits the ` $fragments` entry (calling `useFragment` on that object returns `null` with warning `FLM4002`).
- Combining `@mask_enable` and `@mask_disable` on the same spread fails with `FLM1014`.

## Missing-field recovery and client-side `@defer`

For every fragment whose type condition is resolvable (`Node` with `Query.node(id:)`, or configured with `types.<Type>.resolveQuery`), the compiler generates a refetch companion query (`<FragmentName>_Refetch_Query`, or the name passed to `@refetchable(queryName:)`) attached to `artifact.refetchArtifact`. Two additional capabilities build on that companion:

- **Missing-field recovery (`fetchMissing`):** When a fragment reads `partial: true` (after adding a field in HMR, GC eviction, or a partial snapshot), `useFragment(props.user, UserCard, { fetchMissing: true })` fetches only the missing fields for only the mounted records, batched into a single request per tick (`nodes(ids:)` when available, otherwise aliased `node()` fields). It defaults to `true` in development (`fetchMissing` on `createFlamme` / `createClient` overrides the default), supports `<Suspense>` via `await useFragment(...)`, and marks fields that remain absent after a fetch with a dev warning so it never loops.
- **Client-side `@defer` (`defer: 'client'`):** Set `defer: 'client'` in `flamme.config.ts` (globally or per endpoint) to use `@defer` against GraphQL servers that do not implement incremental delivery. The compiler strips `@defer` spreads and their unused variables from the wire operation and attaches the refetch companions so `<Deferred>`, `useDeferred`, and `useFragment` behave identically to server-mode `@defer`.

## Composing nested fragments

Fragments compose cleanly across multiple component layers. If `SpeciesPreview` spreads `...SpriteInfo`, the generated `SpeciesPreview$key` includes both `SpeciesPreview` and `SpriteInfo`. The middle component reads its own fields and passes its prop object down to `<Sprite>` unchanged, without ever knowing which fields the leaf component reads.

::: diagram Nested fragments hand off one level at a time
nested-fragments
:::

Other common situations:

- **Conditional spreads (`@include`/`@skip`):** When the directive evaluates to false, the spread's ` $fragments` entry is `undefined` (typed `FragmentRef | undefined`) even if the record is cached, so the child reads and subscribes to nothing.
- **Overlapping fragments:** Two sibling fragments selecting the same fields on `Species` merge into one selection and point at the same `Species:1` cache record.
- **List mutations:** Spreading generated list fragments (`...X_insert`, `...X_toggle`, `...X_remove`, `...X_upsert`) inside a mutation updates cached lists with no refetch ([Cache](/cache#list-membership)).

## Fragment arguments

Fragments can declare typed variables with defaults, and parents pass values at the spread site using the GraphQL fragment-arguments RFC syntax ([graphql-spec PR #1224](https://github.com/graphql/graphql-spec/pull/1224)):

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

### How scoping and defaults work

- **Local scope:** Fragment variables shadow operation variables of the same name. Variables not declared on the fragment resolve against the enclosing operation as usual.
- **Omitted vs `null`:** Omitting a variable with a default uses the default. Omitting a nullable variable with no default leaves it **unbound** (the field argument is omitted on the wire so the server's own default applies, and the operation's same-named variable never leaks in). Passing `null` explicitly sends `null`.
- **Fallback on unset operation variables:** If you pass a nullable operation variable (`...Name(format: $format)`) into a fragment variable with a default (`$format: NameFormat = Slug`), leaving `$format` unset applies the fragment default (`Slug`), while passing `null` sends `null`. Note that passing a nullable variable to a non-null fragment variable is still a type error (`FLM1054`).
- **Bound arguments travel with `$fragments`:** `useFragment` reads using the exact arguments the parent passed, and each distinct argument set gets its own cache subscription.

### Works with any GraphQL server

Because most GraphQL servers do not yet implement the fragment-arguments RFC, Flamme compiles fragment arguments away on the wire. Each unique binding becomes a cloned fragment (`<Name>_<6 base36 chars>`) with the bound arguments substituted in place:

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

### Multiple bindings on the same record (`@as`)

Spreading the same fragment twice with different arguments in one selection fails with `FLM1056` because a record only has one ` $fragments` slot per fragment name. Give each binding its own property using `@as(name:)`:

```graphql
fragment Names on Species {
  ...LocalizedName(locale: "en") @as(name: "english")
  ...LocalizedName(locale: "ja") @as(name: "japanese")
}
```

`Names$data` exposes `english` and `japanese`, both assignable to `LocalizedName$key`. On the wire, Flamme aliases argument-dependent fields (`name_<hash>: name(locale: "ja")`) so the two bindings never collide in the JSON response or cache. (Embedded fields whose own arguments do not depend on the fragment variable keep their field name, so differing bindings inside an embedded object conflict with `FLM1007`.) If an unmasked spread (`@mask_disable`) contains `@as`, the alias promotes onto the parent object.

### Rules stricter than the RFC

- **Conditional directives inside a fragment (`FLM1058`):** `@include`/`@skip` on a spread inside a fragment must reference a literal or one of that fragment's own variables (not an outer operation variable), because the fragment reference only carries its own variables. Declare the boolean on the fragment and pass it in.
- **No variables nested inside list/object arguments (`FLM1054`):** Pass either a literal or a direct variable (`...F(filter: $filter)`), not `...F(filter: { term: $term })`.
- **Paginated fragment variables:** Page sizes (`first`/`last`) cannot read a fragment variable (`FLM1034`), and fragment variables cannot collide with the companion query's key or cursor variables (`FLM1059`).

### Fragment-argument diagnostics

| Error     | Cause                                                                          |
| --------- | ------------------------------------------------------------------------------ |
| `FLM1051` | Variable type is not an input type, or variable declared twice.                |
| `FLM1052` | Default value does not match the variable's type.                              |
| `FLM1053` | Unknown argument name, or argument passed twice.                               |
| `FLM1054` | Argument type mismatch, or variable nested inside a list/object argument.      |
| `FLM1055` | Missing required (non-null, no default) fragment argument.                     |
| `FLM1056` | Same fragment spread twice with different arguments without `@as`.             |
| `FLM1057` | Invalid `@as` usage.                                                           |
| `FLM1058` | Spread `@include`/`@skip` inside a fragment references an undeclared variable. |
| `FLM1059` | Paginated fragment variable collides with companion query variables.           |
| `FLM1060` | Declared fragment variable is never used.                                      |
| `FLM1061` | Deprecated `@arguments` or `@with` directive used instead of RFC syntax.       |
| `FLM1034` | Paginated `first`/`last` argument references a fragment variable.              |

## Smaller requests

Set `inlineLeafFragments: true` in `flamme.config.ts` to inline eligible leaf fragments directly into the printed wire query. For example, `author { ...AuthorName }` (where `AuthorName` selects only `id` and `name`) sends `author { __typename id name }`, reducing server-side parsing and validation overhead while keeping runtime fragment masking intact.

Inlining applies only when the spread is the sole selection under a field of matching type and has no directives on the spread, fragment, or leaf fields. Paginated operations and fragments with arguments keep their normal spread form.

::: warning Changing `inlineLeafFragments` changes operation hashes
This option defaults to `false`. Turning it on alters the printed text and SHA-256 hash of affected operations, so regenerate and deploy your persisted query manifest alongside the client.
:::

## Next steps

- [Types](/types) for the exact shapes of `$key`, `$data`, `<Name>Prop`, and `is<Name>Key`.
- [Cache](/cache) for record IDs, fine-grained subscriptions, and structural sharing.
- [Directives](/directives) for `@mask_enable`, `@mask_disable`, `@loading`, and `@paginate`.
