---
title: "Fragments"
---

# Fragments

A fragment describes one component's data requirements. The page's query spreads the fragments of
the components it renders, and nothing else decides the field set.

> Rather than leaving it up to coincidence that the right fields happen to be in the route's query,
> give each component its own fragment and let the parent query spread them in. As a component
> library grows, this keeps the coupling loose: adding a field to UserAvatar means updating
> UserAvatar's fragment, not hunting down every query that renders it.
>
> Think of fragments as the primary way to describe component data requirements. A UserAvatar that
> starts out needing just initials can quietly grow to need an email and a favorite color without
> touching any of its callers.

Four consequences follow, and the rest of this page is the mechanics behind them.

- **The fragment is the component's contract.** A component that reads `name` and `sprites.front`
  declares exactly that, in its own file.
- **The parent query is a list of spreads.** It selects the key field and spreads the components it
  renders. It never names their fields.
- **Adding a field is a local edit.** `UserAvatar` grows `avatarUrl`; on the next compile every
  operation that spreads the fragment widens, with no edit to any caller and no chance of
  forgetting one.
- **A fragment is not shared between components.** Components are the unit of reuse, so a fragment
  is always colocated with the one component that reads it. Two components that need the same
  fields declare two fragments; the compiler merges the selections, and the record is read once.

A fragment is the only mechanism in Flamme for a component to get data, and almost everything else
in the library exists to make fragments work: the compiler spreads them into the operations that
reach them, and the runtime hands each component a reference that can read that component's fields
and nothing else.

If you read one page of this documentation, read this one.

## The problem: three bugs with one cause

A Vue app with GraphQL usually grows these three problems in this order.

**Over-fetching.** The list component fetches everything any of its children might need, because
the query is written where the data is fetched rather than where it is used. `SpeciesList` selects
`sprites { front }` for a thumbnail, and a year later it also selects `flavor_text`, `types` and
`base_stats` because a card deep inside the list grew a tooltip.

**Prop drilling.** The field is selected at the top, so it has to be passed down. `SpeciesList`
passes `species` to `SpeciesCard`, which passes it to `SpeciesHeader`, which finally reads
`species.name`. Two components in the middle now have props they only forward, and their tests have
to construct data they never look at.

**Stale props.** A mutation elsewhere updates the cache. The component at the bottom of that prop
chain holds a value that arrived with the last response, not a subscription, so the star stays
filled after the species was unfavourited.

All three are the same mistake: the query lives somewhere other than the component that needs the
data. Flamme's answer is to move the query into the component and let the compiler put it back
together.

## Colocation: the fragment lives with its component

A fragment is declared inline in the component, with a `graphql()` tag in `<script setup>`.

A **query** is not written this way. An inline query is `FLM1027`, because a query is a route
contract and the router has to be able to find it: a page's query lives in `+page.gql`, `+layout.gql`
or a page module, and a query no route owns lives in a `.gql` file or a module a component imports. A
**mutation or a subscription** joins the fragment instead: no route owns it, so declaring it in the
component that sends it is fine. The split follows ownership, and a fragment always belongs to the
component that reads it.

```vue:src/components/Sprite.vue
<script setup lang="ts">
import { isPending, useFragment } from '@flamme/vue';
import { graphql } from '$flamme';
import type { SpriteInfo$key } from '$flamme';
import { computed } from 'vue';

// This component's fields, in this component's file. A new field here widens the
// selection of whatever operation spreads the fragment, automatically.
const SpriteInfo = graphql(`
  fragment SpriteInfo on Species @loading {
    name
    sprites {
      front
    }
  }
`);

const props = defineProps<{ readonly species: SpriteInfo$key | null }>();
const { data, pending } = useFragment(() => props.species, SpriteInfo);

const info = computed(() => {
  const value = data.value;
  if (value === null || pending.value) {
    return null;
  }
  const name = value.name;
  const front = value.sprites.front;
  return isPending(name) || isPending(front) ? null : { name, front };
});
</script>

<template>
  <img v-if="info" :src="info.front" :alt="`${info.name} sprite`" />
</template>
```

Spread it from the operation that renders that component. The page query is the page's own
document, so it is the one document here that has a file of its own; the switch at the top of the
site shows the document file and the TypeScript module spellings of it.

```graphql:src/pages/species/[id]/+page.gql {style=gql}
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

The spread is a dependency, not an include. `Info`'s artifact carries `SpriteInfo`'s fields in its
selection, marked so the parent cannot read them, and the generated `Info$result` type carries a
` $fragments` marker entry for `SpriteInfo`. Nothing is imported: fragments are spread by
project-wide name.

The payoff is that adding a field to a component is a one-file change. `SpriteInfo` grows
`sprites { back }` and every operation that spreads it widens on the next codegen run, with no edit
to the parent and no chance of forgetting one.

```graphql
query Info($id: Int!) {
  species(id: $id) {
    id
    ...SpriteInfo   # name, sprites.front, sprites.back: none of it readable here
  }
}
```

::: note
Two compiler errors guard the wiring. A spread with no matching definition is `FLM1001`, and a
fragment no operation reaches is `FLM1002`. The second one matters: an unused fragment is invisible
at runtime, so the compiler refuses to let one sit in the project.
:::

## Composition: one operation, one request

Everything so far is a statement about which fields a component may read. This section is the one a
reader asks next, and it is what makes those statements affordable: **the page query and the
fragments it spreads compile to a single GraphQL operation, sent as a single request.**

::: diagram One operation, three spreads, one request
one-operation
:::

### What you write

Two files, in two directories, with no import between them. The page query spreads the component's
fragment by name:

```graphql:src/pages/user/[id]/+page.gql
query UserPage($id: ID!) {
  user(id: $id) {
    id
    ...UserAvatar
  }
}
```

```vue:src/components/UserAvatar.vue
<script setup lang="ts">
import { useFragment } from '@flamme/vue';
import { graphql } from '$flamme';
import type { UserAvatar$key } from '$flamme';

// This component's fields, in this component's file. The page below never names them.
const UserAvatarFragment = graphql(`
  fragment UserAvatar on User {
    initials
    avatarUrl
  }
`);

const props = defineProps<{ readonly user: UserAvatar$key }>();
const { data } = useFragment(() => props.user, UserAvatarFragment);
</script>

<template>
  <img v-if="data" :src="data.avatarUrl" :alt="data.initials" />
</template>
```

### What the compiler emits: one document

The compiler resolves the spread and emits **one artifact for the page operation**, `UserPage`. Its
`raw` is that operation with every transitively spread fragment definition appended, the definitions
joined by a blank line in name order with a trailing newline, so the string is a single valid
GraphQL document:

```ts:.flamme/artifacts/UserPage.ts (excerpt)
/** This file is automatically generated by Flamme. Do not edit. */
const artifact = {
    "name": "UserPage",
    "kind": "query",
    // …
    "raw": `query UserPage($id: ID!) {
    user(id: $id) {
        __typename
        id
        ...UserAvatar
    }
}

fragment UserAvatar on User {
    __typename
    avatarUrl
    initials
}
`,
    // …
};
```

Two details of that string are the compiler's own. An operation prints with `__typename` first, then
its fields in name order, then its spreads; a definition that is *appended* to an operation prints
the same way, which is why the fragment's fields are alphabetical above rather than in the order the
component wrote them. The document is printed once, at build time: `hash` is the sha256 of exactly
those bytes, and the browser never prints or hashes a document.

The same artifact also carries `selection`, and this is where the fragment's fields land: **inlined
at the spread position**, each one marked `visible: false`, with one ` $fragments` entry naming the
fragment the component can read them through.

```ts:.flamme/artifacts/UserPage.ts (excerpt)
/** This file is automatically generated by Flamme. Do not edit. */
"selection": {
    "fields": {
        "user": {
            "type": "User",
            "keyRaw": "user(id: $id)",
            "nullable": true,
            "selection": {
                "fields": {
                    "__typename": { "type": "String", "keyRaw": "__typename" },
                    "id": { "type": "ID", "keyRaw": "id", "visible": true },
                    "avatarUrl": { "type": "String", "keyRaw": "avatarUrl", "visible": false },
                    "initials": { "type": "String", "keyRaw": "initials", "visible": false }
                },
                "fragments": {
                    "UserAvatar": { "arguments": {} }
                }
            }
        }
    }
}
```

Read the two halves together and the whole mechanism is there. `id` is the page's own field, so it
stays `visible: true`; `initials` and `avatarUrl` were contributed by the spread, so they are in the
cache selection and invisible to a masked read of `UserPage`. The spread is a **compile-time
include**: the fields are fetched, and the parent is the one that cannot see them. There is no
second document for `UserAvatar` in the request, and no runtime step that resolves one.

### What happens at runtime

1. Navigation runs the page's generated loader, which is `client.query(UserPage, { id })`: **one
   HTTP request** for the page document, carrying the whole printed string above.
2. The response is written **once** into the normalized cache: the root record and `User:1`, holding
   every field the document selected, `avatarUrl` and `name` included.
3. The page's own `usePageQuery()` reads its masked projection from that record. Nothing is sent.
4. `UserAvatar.vue` calls `useFragment(() => props.user, UserAvatar)`. That is
   `client.readFragment(UserAvatar, { parent: 'User:1', variables })`: a **cache read** against the
   same record the page's request wrote, followed by a subscription for later writes. Nothing is
   sent.

A fragment is never fetched on its own, because there is nothing to fetch it with: `useFragment`
reads and subscribes, and the fragment plugin in the client pipeline has no request hook at all. A
page with five fragment children is still one request; the fragments reach the cache through the
document that spreads them. [Routing](/routing#what-it-costs-the-request-counts) has the measured
counts against a real client and a counting transport.

| | What is there |
| --- | --- |
| **What you write** | `+page.gql` with `...UserAvatar`, and `UserAvatar.vue` with `fragment UserAvatar on User { … }` in its own `<script setup>`. Two files, no import between them. |
| **What the wire document contains** | One operation: `query UserPage($id: ID!)`, then `fragment UserAvatar on User` appended, in name order. Everything the page and every spread fragment selected, in one POST. |
| **What the cache stores** | The root record and `User:1`, holding every field in the document's selection: the page's `id`, the fragment's `initials` and `avatarUrl`. Masking is not a storage decision. |
| **What each component reads** | The page reads `id` and the ` $fragments` marker for `UserAvatar`. The component reads `initials` and `avatarUrl` through that marker. Both are cache reads of `User:1`; neither sends anything. |

### A layout that owns a query

A layout can own a document too, as `+layout.gql` beside it. It is a **separate document**, so it is
a separate artifact, a separate loader and a separate request: a navigation that renders both issues
two requests in total, one per document, and the [request-count
table](/routing#what-it-costs-the-request-counts) measures exactly that. The fragments inside the
layout's document compose the same way and add nothing. The rule is per document, never per
fragment or per component:

- one document, one request;
- one response, one write into the normalized cache;
- any number of `useFragment` readers, at zero further requests.

A warm cache is zero requests rather than one, which is the same rule read the other way: the loader
finds the selection answerable and sends nothing. Two cases do add a request, and neither is a
fragment: a persisted-query miss retries the same document once with its full text, and a paginated
or prefetched document is its own request when it is asked for.

### The same shape Houdini and Relay use

The composition is the shape other fragment-first clients use: a masked spread's fields travel with
the operation that reaches it, marked so a masked read skips them, and the generated module holds the
printed document the client sends. Houdini's runtime mask reads the same `visible` flag, and Relay's
generated modules carry the printed operation alongside the reader AST, as [the comparison
page](/parity) describes. Colocation is cheap because the composition happens at build time: what
leaves the machine is one document, so a fragment costs nothing at runtime, and the parent's inability
to read it costs nothing either.

## Masking: what the parent can and cannot read

Masking is the part that changes how you write components. A field the parent selected directly is
marked `visible: true` in the artifact. A field contributed by a masked spread is marked
`visible: false` at every depth. A masked read skips every field whose `visible` is not `true`.

::: diagram The fragment masking boundary
fragment-masking
:::

The concrete consequences, in the order you will hit them:

- **The parent's object really does not have the child's fields.** `props.species.sprites` is
  `undefined` at runtime, and `vue-tsc` rejects it before that, because `Info$result` omits the
  field. This is not a lint rule.
- **The parent can read its own fields and the marker.** `data.species.id` and `data.species.name`
  are there because `Info` selected them. `data.species[' $fragments']` is there too, and its
  entries are `{ parent, variables }` references.
- **The parent cannot read through the marker.** A `FragmentRef` names a record; it is not the
  record's data. Reading `sprites` means being the component that declared `SpriteInfo`.
- **The cache still stores everything.** Masking is a read-time projection. The record for
  `Species:1` holds `sprites.front` because `Info`'s selection included it; the parent's read just
  does not project it.
- **`data.species` is typed as `SpriteInfo$key`.** Passing it to a child compiles, reading the
  fragment's fields in the parent does not. That asymmetry is the whole point.

The component above is the child that reads the fragment. It declares the prop with the generated
`$key` alias and hands the reference straight to `useFragment`, so it can read `name` and
`sprites.front` and nothing else. The page passes its own masked object through, and cannot do
anything else with it:

```vue:src/pages/species/[id]/[id].vue
<script setup lang="ts">
import { usePageQuery } from '@flamme/router/auto';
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

## Two ways to declare the prop

A type argument alone cannot carry a runtime validator. `defineProps<{ species: SpriteInfo$key }>()`
is compiled by `@vue/compiler-sfc` (or Vize) without the type being evaluated, so the component's only
runtime check is Vue's inferred `{ type: Object }`. That is a Vue compiler property, not a Flamme
limitation, and the same call is still type-checked by `vue-tsc`. It is also why `$key` is a plain
object shape rather than a conditional type: a top-level conditional in `defineProps` either
hard-fails or degrades to `{ type: null }`.

So the compiler emits a second path. `.flamme/props.ts` has one runtime declaration per fragment,
imported from `$flamme/props` (deliberately not re-exported from `$flamme`, so a project that never
uses it pulls no `vue` type dependency into the generated tree):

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

| You want | Write | What checks it |
| --- | --- | --- |
| type safety only, and a nullable prop | `defineProps<{ species: SpriteInfo$key \| null }>()` | `vue-tsc`, at build time; the runtime check stays `{ type: Object }` |
| a real runtime check | `defineProps(SpriteInfoProp)` | the `validator`, on every incoming value, plus `vue-tsc` through `PropType` |
| a different prop name | `defineProps({ sprite: SpriteInfoProp.species })` | same as above |
| the check in your own code | `isSpriteInfoKey(value)` | the same predicate, for a hand-written parent |

The prop key is the fragment's **root type** in lower camel (`Species` → `species`), and the
descriptor's prop is required and non-null: it is the strict form. A nullable prop keeps the type-only
form.

`hasFragment(value, name)` is the runtime helper behind every validator, and it is the same check
`useFragment` performs: `value` is a non-null object, its ` $fragments` marker is a non-array object,
and `marker[name]` is a `{ parent, variables }` reference.

| Value | Validator | Why |
| --- | --- | --- |
| a masked value read from the cache | accept | a real reference |
| a loading frame | accept | a frame keeps the references it was read with |
| a plain object with the right field names | reject | no marker, so `useFragment` would have no parent record |
| `null`, a primitive, an array | reject | |
| a marker for a different fragment only | reject | only the fragment's own entry is checked |
| an `@when`/`@when_not` spread whose condition is false | accept | the read writes the marker whether or not the condition holds; only the spread's *fields* are conditional |
| an `@mask_disable` spread | reject | the spread is inlined as the parent's own fields and writes **no** marker |

::: warning The two cases no validator can accept
A `@mask_disable` spread and a fragment on a non-addressable embedded type (`FLM1023`) write no
` $fragments` marker, so there is nothing for an honest validator to accept, and the generated `$key`
type rejects that shape too. A child of such a parent takes the field's type from the parent's own
selection (an operation's `$unmasked`, a fragment's `$data`), not a `$key`. This is a property of
masking, not a gap in the descriptors.
:::

Rejecting a plain object is the point. Before the descriptors existed the compiled check accepted any
object, so a parent could hand a child a hand-built lookalike and the child would render empty at
runtime instead of failing loudly.

## `useFragment`

```ts
import type { MaybeRefOrGetter } from 'vue';
import type { Artifact, ArtifactData, ArtifactKey } from '@flamme/runtime';
import type { FragmentHandle } from '@flamme/vue';

declare function useFragment<A extends Artifact<'fragment'>>(
  reference: MaybeRefOrGetter<ArtifactKey<A> | null | undefined>,
  artifact: A,
): FragmentHandle<ArtifactData<A>>;
```

| Member | Type | Meaning |
| --- | --- | --- |
| `data` | `ComputedRef<TData \| null>` | The fragment's masked selection, or `null` when the parent did not spread the fragment. |
| `pending` | `ComputedRef<boolean>` | The parent's frame for this fragment is a placeholder, or the read produced a loading frame. |
| `partial` | `ComputedRef<boolean>` | Some of the fragment's fields are absent from the cache. A `@defer`ed fragment reports this before its patch lands: the reference exists, the fields do not, and `data` is an object with them missing rather than `null`. |

Four behaviours are worth knowing before you rely on the handle:

- **The first read is synchronous at setup.** That is what makes server rendering and hydration a
  single pass with no second request.
- **The reference is watched.** A different record or different variables re-reads and
  re-registers, so `() => props.species` is the normal call shape.
- **Subscriptions are per fragment.** The read subscribes under `` `${parent}::${hash}` ``, so a
  mutation that touches only this fragment's records updates only this component.
- **A `null` or `undefined` reference is legal.** The handle returns `null` data and
  `pending: false`. When the parent never spread the fragment, the data is still `null` and a
  warning (`FLM4002`) fires once per fragment name, naming the missing spread.

`useFragment` also works outside a component scope, which is what a route loader or a test needs.
The subscription is then retained by the client and disposed with it, after one `detached-use`
warning.

## Nesting: fragments spreading fragments

Fragments compose. `SpeciesPreview` spreads `SpriteInfo`, and the generated `SpeciesPreview$key`
lists its own name plus every transitively spread name, sorted, so one masked object can be handed
down one level at a time.

::: diagram Nested fragments hand off one level at a time
nested-fragments
:::

Because the key carries the transitive set, the middle component never has to know which fields the
leaf needs. It declares its own prop type, and the object it received satisfies both entries.

## The `$key` prop contract

For a fragment `SpriteInfo`, the generated artifact module exports five names: `SpriteInfo$artifact`,
`SpriteInfo$key`, `SpriteInfo$data`, the `SpriteInfo` artifact type and the document as the default
export.

```ts:generated .flamme/artifacts/SpriteInfo.ts
/** This file is automatically generated by Flamme. Do not edit. */
import type { Artifact, FragmentRef } from '@flamme/runtime';

const artifact = { /* the fragment spec: name, kind, hash, raw, selection */ } as const;

export type SpriteInfo$artifact = typeof artifact;

export type SpriteInfo$key = {
  readonly ' $fragments': {
    readonly SpriteInfo: FragmentRef;
  };
};

export type SpriteInfo$data = {
  readonly name: string;
  readonly sprites: { readonly front: string };
};

export type SpriteInfo = Artifact<'fragment', SpriteInfo$data, never, SpriteInfo$key>;

const document: SpriteInfo = artifact as unknown as SpriteInfo;

export default document;
```

`FragmentRef` is `{ readonly parent: RecordId; readonly variables: Variables }`. The brand is
required, so `{}` and a raw unmasked object are both rejected by the checker: a component cannot be
handed data that did not come from the cache.

`$result`, `$input` and `$unmasked` exist on operations only. A fragment's own view is its `$data`:
the fields the component that declares the fragment may read.

The artifact module is not the only thing generated for a fragment. `.flamme/props.ts` carries the
runtime descriptor and validator for `$key` (see [Two ways to declare the prop](#two-ways-to-declare-the-prop)),
imported from `$flamme/props`.

## The ` $fragments` marker

A masked read writes fragment references under the literal string key `' $fragments'`, with a
leading space, so it can never collide with a GraphQL field name. The marker is a flat object:

```ts
const masked = {
  ' $fragments': {
    SpriteInfo: { parent: 'Species:1', variables: {} },
    FavoritePreview: { parent: 'Species:1', variables: {} },
  },
  // the fields the parent selected directly
};
```

Rules from the runtime:

- The marker is written only when masking is on and the selection declares fragment spreads. An
  unmasked read inlines the spread's fields and carries no marker.
- Each entry is `{ parent, variables }`, where `variables` are the evaluated arguments of the
  spread and `parent` is the record id the fragment is read through.
- An inlined object (an embedded composite) never gets a marker: a nested object has no record id
  to be the `parent`.
- The marker's identity is reused across reads when the names, parents and shallow variables are
  unchanged, which is part of structural sharing.

`isFragmentRef(value)` is the runtime guard for one entry and `fragmentKey` is the exported constant
holding `' $fragments'`. Both come from `@flamme/runtime` and are re-exported from `@flamme/vue`
for template use.

## Controlling masking

Masking is on by default. Turn it off per spread with `@mask_disable`, force it on with
`@mask_enable`, or change the project default with `defaultFragmentMasking`.

```graphql
query Info($id: Int!) {
  species(id: $id) {
    id
    ...SpriteInfo @mask_disable
  }
}
```

- `@mask_enable` forces a masked spread when the project default is `disable`.
- `@mask_disable` inlines the spread's fields as the parent's own and produces no ` $fragments`
  entry. The parent can read them, and a child that tries `useFragment` with that object gets
  `null` data plus an `FLM4002` warning.
- Both directives on one spread is `FLM1014`.

## Edge cases

| Situation | What happens |
| --- | --- |
| Two fragments on the same record with overlapping fields | The compiler merges the selections; the record is read once and both ` $fragments` entries point at the same parent id. |
| A fragment spread under `@include(if: false)` | The field is optional in the generated type, and the mask behaves the same: a field that was not selected reads as absent. |
| A mutation payload spreading a generated list fragment | The list operation runs against the cache, which is how a list updates with no refetch. See [cache.md](/cache). |
| A fragment on an embedded type | There is no record id to use as `parent`, so a spread on an embedded selection cannot produce a marker. |
| `@paginate` inside a fragment definition | Rejected with `FLM1008`; see [limitations.md](/limitations). |
| Fragment arguments | Not implemented in v1. `@arguments` and `@with` are reserved (`FLM1008`), and `FragmentSpec.arguments` is always `{}`. |

## Related pages

- [api-reference.md](/api-reference) for the exact signatures of `useFragment`, `isFragmentRef`
  and `fragmentKey`.
- [cache.md](/cache) for record ids, subscription granularity and structural sharing.
- [directives.md](/directives) for `@mask_enable`, `@mask_disable` and `@loading` on a spread.
- [routing.md](/routing) for a generated route loader warming several fragments with one request.
