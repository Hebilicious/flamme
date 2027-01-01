---
title: "Fragments"
group: "Core concepts"
order: 2
slug: "fragments"
---

# Fragments

A fragment declares the exact GraphQL fields one Vue component or TypeScript composable reads, either inside a `<fragment lang="graphql">` block in the `.vue` file or in a colocated `.gql` file owned by that component or composable. Parents spread the fragment by name in their own `.gql` file and pass down an opaque `$key` reference without gaining access to the child's fields.

When you edit a fragment, TypeScript updates the component's types immediately in memory, and every query spreading that fragment recompiles automatically.

## Co-locate each fragment with its component

Flamme enforces one rule strictly: **a fragment is a component's data contract, never a shared text-reuse library.** You can author fragments in either of two interchangeable styles and mix both in the same app.

### Option A: `<fragment lang="graphql">` inside the `.vue` file

Keep the fragment right next to `<script setup>` and `<template>` in one file. Ownership is structural, `oxfmt` formats GraphQL inside both `lang="graphql"` and `lang="gql"`, and `flamme-lsp` serves completions and diagnostics right inside the block:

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

`@flamme-graphql/content-mapper/vue-plugin` declares `SpriteInfo`, `SpriteInfo$data`, and `SpriteInfo$key` inside TypeScript through `@vue/content-mapper`, while `@flamme-graphql/vite` strips `<fragment>` and injects the compiled artifact binding at build time. Operations inside `<fragment>` fail with `FLM1027`; keep operations in `.gql` files such as `+page.gql`.

### Option B: Separate colocated `.gql` file

If you prefer keeping GraphQL in separate files, pair each component or composable with its fragment in a component folder, as matching flat siblings (`Sprite.vue` + `Sprite.gql`, `useRelevantRun.ts` + `UseRelevantRun.gql`), or using a case-insensitive `<Owner>_*.gql` prefix (`ProjectCard.vue` + `ProjectCard_Details.gql`, `useRelevantRun.ts` + `UseRelevantRun_Foo.gql`):

```text
src/components/
  Sprite/
    Sprite.vue
    SpriteInfo.gql
```

For standalone `.gql` fragments, the compiler enforces 1:1 ownership (helper fragments co-located in an operation `.gql` file are exempt):

| Rule                   | Diagnostic | Behavior                                                                                                      |
| ---------------------- | ---------- | ------------------------------------------------------------------------------------------------------------- |
| Owning module required | `FLM1075`  | Every standalone fragment `.gql` needs an owning `.vue` or `.ts` composable unless `fragmentOwnership: 'off'` |
| Owner-only imports     | `FLM1076`  | Other components cannot import `./Sprite/SpriteInfo.gql`; reuse `<Sprite />`                                  |
| Known spreads          | `FLM1001`  | Spreading an undefined fragment fails validation                                                              |
| Reachable fragments    | `FLM1002`  | Warns when a fragment is not reached by any operation (still emits artifacts)                                 |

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

Parents spread fragments by name in their `.gql` query with no imports:

```graphql:src/pages/species/[id]/+page.gql
query Info($id: Int!) {
  species(id: $id) {
    id
    ...SpriteInfo
  }
}
```

At build time, the compiler merges `SpriteInfo`'s fields into `Info`'s compiled selection (hidden from `Info`) and appends the fragment definition to the wire query. At runtime, `Info` receives its own fields plus a ` $fragments` reference carrying `{ parent, variables }`:

```ts
const species = {
  id: 1,
  " $fragments": {
    SpriteInfo: { parent: "Species:1", variables: {} },
  },
};
```

No matter how many fragments a page spreads, the whole tree fetches in **one HTTP request**:

| Stage          | What happens                                                           |
| -------------- | ---------------------------------------------------------------------- |
| Source         | `+page.gql` spreads `...SpriteInfo`; `Sprite.vue` owns `SpriteInfo`    |
| Wire request   | One GraphQL operation carrying the query and every transitive fragment |
| Cache write    | `Species:1` stores all fetched fields in one normalized record         |
| Component read | Page sees `id` + `$fragments`; `Sprite.vue` reads `name` and `sprites` |

::: diagram One operation, three spreads, one request
one-operation
:::

## Reactive cache updates

Every `useFragment` call subscribes directly to its record in the cache. When a mutation writes to `Species:1`, `Sprite.vue` updates in place with zero network requests and without re-rendering its parent.

```proof
id: fragment-sees-cache-write
claim: A mounted fragment component updates from a cache write with zero network requests.
check: fragment-sees-cache-write
expected: The mounted child displays the updated name after the cache write and the transport records 0 requests.
```

## How masking protects component boundaries

Fields selected directly by a document carry `visible: true`; fields from masked spreads carry `visible: false`. Masked reads omit every non-visible field, so `data.species.sprites` fails `tsc --runExternalCode` in the parent and evaluates to `undefined` at runtime, while passing `data.species` straight into `<Sprite :species="data.species" />` typechecks cleanly.

::: diagram The fragment masking boundary
fragment-masking
:::

```vue:src/pages/species/[id]/+page.vue
<script setup vapor lang="ts">
import { usePageQuery } from '@flamme-graphql/router/auto';
import Sprite from '../../../components/Sprite.vue';
import Info from './+page.gql';

const { data } = usePageQuery(Info);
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

| Property   | Type                                                   | Description                                                                        |
| ---------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `data`     | `ComputedRef<TData \| null>`                           | Masked fields, or `null` when incomplete (without `@partial`) or spread is missing |
| `pending`  | `ComputedRef<boolean>`                                 | `true` while an active request covers this fragment, recovery runs, or loading     |
| `partial`  | `ComputedRef<boolean>`                                 | `true` when fields are missing (such as on a `@partial` fragment before arrival)   |
| `errors`   | `ComputedRef<readonly GraphQLResponseError[] \| null>` | Settled GraphQL, transport, recovery, or deferred occurrence errors                |
| `deferred` | `ComputedRef<DeferredState>`                           | Per-occurrence `'pending' \| 'ready' \| 'failed'` map for `@defer` inside fragment |
| `hasNext`  | `ComputedRef<boolean>`                                 | `true` while any `@defer` spread inside this fragment is still streaming/fetching  |

`useFragment` reads synchronously during `setup()` so SSR and hydration finish in one pass. Pass a getter `() => props.species` so prop swaps update subscriptions automatically. Passing `null`/`undefined` returns `{ data: null, pending: false }`; passing an object whose parent forgot to spread the fragment logs `FLM4002` once per fragment name. Outside a component lifecycle, subscriptions stay owned by the client until disposal and log a one-time `detached-use` warning.

## `useFragments` API (lists of fragment references)

When a parent needs reactive masked reads across an array of fragment references (for example, searching or filtering a list of favorite items without creating wrapper components or falling back to imperative `client.readFragment()`), use `useFragments`:

```ts
import type { ComputedRef, MaybeRefOrGetter } from "vue";
import type {
  Artifact,
  ArtifactData,
  ArtifactKey,
  GraphQLResponseError,
} from "@flamme-graphql/runtime";
import type { UseFragmentOptions } from "@flamme-graphql/vue";

export interface FragmentsHandle<TData> {
  readonly data: ComputedRef<readonly (TData | null)[]>;
  readonly pending: ComputedRef<boolean>;
  readonly partial: ComputedRef<boolean>;
  readonly errors: ComputedRef<readonly GraphQLResponseError[] | null>;
  refetch(): Promise<void>;
}

declare function useFragments<A extends Artifact<"fragment">>(
  references: MaybeRefOrGetter<readonly (ArtifactKey<A> | null | undefined)[] | null | undefined>,
  artifact: A,
  options?: UseFragmentOptions,
): FragmentsHandle<ArtifactData<A>>;
```

```vue:src/components/FavoritesContainer.vue
<script setup vapor lang="ts">
import { computed } from 'vue';
import { useFragments } from '@flamme-graphql/vue';
import FavoriteFragment from './FavoritePreview/FavoritePreview.gql';

const { data: favoritePreviews } = useFragments(favorites, FavoriteFragment);
const entries = computed(() =>
  favorites.value.map((favorite, index) => ({
    id: favorite.id,
    name: favoritePreviews.value[index]?.name ?? `#${favorite.id}`,
  })),
);
</script>
```

- **1:1 alignment and empty stability:** `data` matches the input array's length and positions (`null` for `null`/`undefined`, `@include`/`@skip`-excluded spreads, or malformed items, with a single `FLM4002` warning for malformed non-null objects and never on `@loading` frames). Passing `null`, `undefined`, or `[]` returns the same frozen `[]`.
- **Deduplicated subscriptions and zero-churn reorder:** Subscriptions are keyed by `(parent, artifact.hash, variables, deferredOccurrence, clientDefer)`. Duplicate references (including `@loading(count: n)` frames) share one subscription and return the same `===` object at each index; reordering items or re-creating `createFragmentRef` wrappers causes zero subscription churn, and unchanged slots plus unchanged outer arrays preserve `===` identity.
- **Batched `fetchMissing` and `refetch()`:** With `{ fetchMissing: true }`, missing fields across all partial items enqueue in one microtask tick and propagate attributed GraphQL errors onto `errors`. Calling `refetch()` deduplicates active `(parent, variables)` targets and executes one batched `NetworkOnly` request (`nodes(ids:)`, `resolveQuery.batchField`, or aliased root fields); under `persistedQueries`, it executes parallel compiled `<Fragment>_Refetch_Query` companion requests so persisted hashes are never mutated. Superseded or disposed refetches cancel via `AbortController`.

## Pagination

A component can own connection pagination inside its fragment with `@paginate` and `usePaginatedFragment`:

```vue:src/components/Friends.vue
<fragment lang="graphql">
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
</fragment>

<script setup vapor lang="ts">
import { fragmentProp, usePaginatedFragment } from '@flamme-graphql/vue';

const props = defineProps({
  user: fragmentProp(UserFriends),
});
const { data, pageInfo, hasNextPage, loadNextPage, loadingNextPage, partial } =
  usePaginatedFragment(() => props.user, UserFriends);
</script>
```

| Property                                 | Role                                                             |
| ---------------------------------------- | ---------------------------------------------------------------- |
| `data`, `pending`, `partial`             | Masked fragment state with accumulated pages included            |
| `pageInfo`                               | Connection `pageInfo` (`null` for offset-paginated lists)        |
| `hasNextPage`, `hasPreviousPage`         | Guarded booleans (false if cursor is `null`)                     |
| `loadNextPage()`, `loadPreviousPage()`   | Fetches next or previous page (`loadNextPage()` only for offset) |
| `loadingNextPage`, `loadingPreviousPage` | `true` while the corresponding page fetch is in flight           |

Under the hood, `@paginate` generates a companion `<FragmentName>_Pagination_Query` attached as `paginationArtifact`. Calling `loadNextPage()` writes new edges onto the owner record's `::paginated` cache slot, so both the child and parent views update together.

```proof
id: fragment-page-joins-the-read
claim: Loading the next page of a paginated fragment appends into the same masked read.
check: fragment-page-joins-the-read
expected: Initial read shows 2 edges, the page request sends the fragment's cursor variables, and after resolving the same read holds 4 edges across 2 total requests.
```

Paginated fragments require a re-resolvable owner (`Node` with `Query.node(id:)` or `types.<Type>.resolveQuery`, otherwise `FLM1047`) and cannot nest inside `@list` (`FLM1046`).

## Refetching fragments (`@refetchable` and `useRefetchableFragment`)

Add `@refetchable(queryName: "...")` on a fragment to drive filter, sort, or tab refetches with `useRefetchableFragment`:

```vue:src/components/UserPosts.vue
<fragment lang="graphql">
fragment UserPosts($filter: PostFilter = ALL) on User
@refetchable(queryName: "UserPostsRefetchQuery") {
  id
  posts(filter: $filter) {
    id
    title
  }
}
</fragment>

<script setup vapor lang="ts">
import { fragmentProp, useRefetchableFragment } from '@flamme-graphql/vue';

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

Calling `refetch(variables, { policy })` merges new variables with bound arguments, aborts any prior in-flight refetch on that handle, runs `UserPostsRefetchQuery` (`NetworkOnly` by default), writes into the cache, and switches the subscription once the response arrives.

## Non-`Node` schemas (`resolveQuery`)

Schemas without Relay's `Query.node(id: ID!)` can point `@paginate`, `@refetchable`, `fetchMissing`, and client-mode `@defer` at type-specific root fields via `types.<Type>.resolveQuery`:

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
      resolveQuery: {
        field: 'product',
        arg: 'handle',
        key: 'slug',
        batchField: 'products',
        batchArg: 'handles',
      },
    },
  },
});
```

Set `batchField` and `batchArg` (defaults to `'ids'`) when your schema exposes a list-returning bulk root field such as `products(handles: [String!]!): [Product!]!`. Missing-field recovery and batched `refetch()` send a single list query instead of aliased root fields and match returned rows by normalized entity key so reordered or omitted rows never misassign fields.

## Fragment props: `fragmentProp()` and runtime validation

Use `fragmentProp(FragmentDoc)` in `defineProps(...)` to combine compile-time `$key` typing with runtime `Object` + `hasFragment` validation:

```vue:src/components/MoveDisplay.vue
<script setup vapor lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';
import MoveDisplay from './MoveDisplay.gql';

const props = defineProps({
  move: fragmentProp(MoveDisplay, { nullable: true }),
});
const { data } = useFragment(() => props.move, MoveDisplay);
</script>
```

| Goal                         | Syntax                                                                    |
| ---------------------------- | ------------------------------------------------------------------------- |
| Required fragment prop       | `defineProps({ species: fragmentProp(SpriteInfo) })`                      |
| Nullable fragment prop       | `defineProps({ move: fragmentProp(MoveDisplay, { nullable: true }) })`    |
| Optional fragment prop       | `defineProps({ species: fragmentProp(SpriteInfo, { required: false }) })` |
| Type-only prop (`.d.gql.ts`) | `defineProps<{ readonly species: SpriteInfo$key }>()`                     |

`fragmentProp()` delegates validation to `hasFragment(value, name)` from `@flamme-graphql/runtime`, accepting valid ` $fragments[name]` references (plus loading frames and `@when`/`@when_not` spreads) and rejecting lookalikes, arrays, and wrong fragments.

::: warning When `$key` props do not apply
`@mask_disable` spreads and fragments on unkeyed embedded types (`FLM1023`) omit ` $fragments`. Pass the parent's field type instead.
:::

## Opting out of masking (`@mask_disable`)

Masking is enabled globally by default (`defaultFragmentMasking: 'enable'`). Opt out per spread with `@mask_disable`, or opt back in with `@mask_enable` (combining both fails with `FLM1014`):

```gql
query Info($id: Int!) {
  species(id: $id) {
    id
    ...SpriteInfo @mask_disable
  }
}
```

`@mask_disable` exposes the fragment's fields directly on the parent and omits the ` $fragments` entry (calling `useFragment` on it returns `null` with `FLM4002`).

## Missing-field recovery and client-side `@defer`

Resolvable fragments (`Node` or `resolveQuery`) receive a compiled refetch companion powering two features (`@refetchable` fragments statically import `refetchArtifact`, while implicit `Node`/`resolveQuery` fragments emit a lazy `loadRefetchArtifact` dynamic import so unused `*_Refetch_Query` companions stay out of initial bundles):

- **Missing-field recovery (`fetchMissing`) and `refetch()`:** When a fragment reads `partial: true` (after HMR, eviction, a partial snapshot, or a key constructed via `createFragmentRef(Artifact, key)`), `useFragment(ref, UserCard, { fetchMissing: true })` batches missing fields for mounted records into one request per tick (`nodes(ids:)` or aliased `node()`), propagates attributed GraphQL errors onto `errors`, and only defers recovery for records currently touched by an open optimistic layer. `fetchMissing` defaults to `false` in both development and production (opt in per client or per composable), supports `<Suspense>` via `await useFragment(...)`, and stops after one attempt if the server omits a field. When `persistedQueries` is enabled on the client, recovery executes the compiled `<Fragment>_Refetch_Query` companion artifact with its build-time SHA-256 hash so strict allowlisted servers work without dynamic query strings. Call the handle's `refetch()` method to retry or force a fresh `NetworkOnly` fetch of the current record.
- **Client-side `@defer` (`defer: 'client'`) and targeted per-label retry:** Under `defer: 'client'`, `@defer` spreads are stripped transitively from the wire query (including inside fragments) and fetched via refetch companions when the owning query or fragment mounts, so `<Deferred>` (VDOM / Vapor-interop), `useDeferred` (pure Vapor and SSR), and `useFragment` work against GraphQL servers without incremental delivery. Inline `@defer` inside a fragment is rejected with `FLM1008` in client mode. In both streaming and client modes, `useDeferred` and `<Deferred #fallback="{ pending, failed, canRetry, retry }">` expose `canRetry` and `retry()` for failed keyed deferred fragment spreads so a single occurrence can be retried without refetching the parent query or clearing sibling errors.

## Composing nested fragments

If `SpeciesPreview` spreads `...SpriteInfo`, `SpeciesPreview$key` carries both keys so the middle component passes its prop down to `<Sprite>` unchanged without seeing leaf fields.

::: diagram Nested fragments hand off one level at a time
nested-fragments
:::

Conditional spreads (`@include`/`@skip`) type the `$fragments` entry as `FragmentRef | undefined` so inactive children subscribe to nothing. Sibling fragments selecting overlapping fields merge into one request and share the same cache record. Mutations update cached lists declaratively via `...X_insert`, `...X_toggle`, `...X_remove`, and `...X_upsert` ([Cache](/cache#list-membership)).

## Fragment arguments

Fragments can declare typed variables with defaults using the GraphQL fragment-arguments RFC syntax ([graphql-spec PR #1224](https://github.com/graphql/graphql-spec/pull/1224)):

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

Fragment variables shadow operation variables of the same name. Omitting an argument with a default uses the default; omitting a nullable argument without a default leaves it unbound on the wire so the server's default applies; passing `null` sends `null`. Each unique binding travels inside `$fragments` so `useFragment` subscribes to the exact arguments passed.

Because most servers do not implement the RFC yet, Flamme compiles fragment arguments away on the wire by cloning each unique binding into `<Name>_<hash>`:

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

Spreading the same fragment twice with different arguments in one selection fails with `FLM1056`. Alias each binding with `@as(name:)`:

```graphql
fragment Names on Species {
  ...LocalizedName(locale: "en") @as(name: "english")
  ...LocalizedName(locale: "ja") @as(name: "japanese")
}
```

`Names$data` exposes `english` and `japanese` as distinct `LocalizedName$key` properties, and Flamme aliases argument-dependent wire fields so responses never collide.

### Fragment-argument rules and diagnostics

Conditional directives (`@include`/`@skip`) inside a fragment must reference literals or that fragment's own variables (`FLM1058`), nested variables inside list/object arguments are disallowed (`FLM1054`), and paginated `first`/`last` sizes cannot read fragment variables (`FLM1034`).

| Error     | Cause                                                     |
| --------- | --------------------------------------------------------- |
| `FLM1051` | Non-input or duplicate fragment variable                  |
| `FLM1052` | Default value mismatches variable type                    |
| `FLM1053` | Unknown or duplicate spread argument                      |
| `FLM1054` | Argument type mismatch or nested variable in list/object  |
| `FLM1055` | Missing required fragment argument                        |
| `FLM1056` | Duplicate spread with different arguments without `@as`   |
| `FLM1057` | Invalid `@as` usage                                       |
| `FLM1058` | `@include`/`@skip` in fragment uses undeclared variable   |
| `FLM1059` | Paginated fragment variable collides with companion query |
| `FLM1060` | Unused fragment variable                                  |
| `FLM1061` | Deprecated `@arguments` or `@with` used instead of RFC    |
| `FLM1034` | Paginated `first`/`last` reads a fragment variable        |

## Smaller requests

Set `inlineLeafFragments: true` in `flamme.config.ts` to inline eligible leaf fragments directly into printed wire queries (`author { __typename id name }`), cutting server parse overhead while preserving runtime masking. Inlining skips spreads with directives, fragment arguments, or pagination.

::: warning Changing `inlineLeafFragments` changes operation hashes
Turning this on alters printed text and SHA-256 hashes, so regenerate and deploy your persisted query manifest alongside the client.
:::

## Next steps

- [Types](/types) for mapped `$key`, `$data`, and `$unmasked` shapes.
- [Cache](/cache) for record IDs, fine-grained subscriptions, and structural sharing.
- [Directives](/directives) for `@mask_enable`, `@mask_disable`, `@loading`, and `@paginate`.
