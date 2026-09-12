# Fragments

A fragment is a named set of fields on one GraphQL type, declared next to the component that reads
those fields. It is the only mechanism in Flamme for a component to get data, and almost everything
else in the library exists to make fragments work: the compiler spreads them into the operations
that reach them, and the runtime hands each component a reference that can read that component's
fields and nothing else.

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

Declare the fragment in the same file as the component that reads it:

```graphql:Sprite.gql
fragment SpriteInfo on Species {
  name
  sprites {
    front
  }
}
```

Spread it from any operation that renders that component:

```graphql:Info.gql
query Info($id: Int!) {
  species(id: $id) {
    id
    ...SpriteInfo
  }
}
```

The spread is a dependency, not an include. `Info`'s artifact carries `SpriteInfo`'s fields in its
selection, marked so the parent cannot read them, and the generated `Info$result` type carries a
` $fragments` marker entry for `SpriteInfo`. Nothing is imported: fragments are spread by
project-wide name.

The payoff is that adding a field to a component is a one-file change. `SpriteInfo` grows
`sprites { back }` and every operation that spreads it widens on the next codegen run, with no edit
to the parent and no chance of forgetting one.

```graphql:Info.gql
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

## Masking: what the parent can and cannot read

Masking is the part that changes how you write components. A field the parent selected directly is
marked `visible: true` in the artifact. A field contributed by a masked spread is marked
`visible: false` at every depth. A masked read skips every field whose `visible` is not `true`.

::: diagram The fragment masking boundary
  Info.gql (parent)                      Sprite.vue (child)
  ----------------------------------     ----------------------------------
  query Info { species(id: $id) {        fragment SpriteInfo on Species {
    id            <- visible: true         name            <- visible: true
    name          <- visible: true         sprites { front } <- visible: true
    ...SpriteInfo <- masked                  }
  } }                                    }

  data.species, from the parent's read:
  {
    id: 1,
    name: "Bulbasaur",
    ' $fragments': {                     <-- a reference, not data
      SpriteInfo: { parent: 'Species:1', variables: {} }
    }
    ---------------------------------
    sprites: undefined                   <-- the mask removed it
  }

  typed:   Info$result['species']  =  { id, name } & SpriteInfo$key
  runtime: reading .sprites        =  undefined  (FLM4007 is reserved for this)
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

Here is the pair of components that makes it concrete. The child declares the prop with the
generated `$key` alias:

```vue:Sprite.vue
<script setup lang="ts">
import { isPending, useFragment } from '@flamme/vue';
import { graphql } from '$flamme';
import type { SpriteInfo$key } from '$flamme';
import { computed } from 'vue';

const document = graphql(`
  fragment SpriteInfo on Species @loading {
    name
    sprites {
      front
    }
  }
`);

const props = defineProps<{ readonly species: SpriteInfo$key | null }>();
const { data, pending } = useFragment(() => props.species, document);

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

The parent passes its own masked object through, and cannot do anything else with it:

```vue:SpeciesPanel.vue
<script setup lang="ts">
import { useQuery } from '@flamme/vue';
import { Info } from '$flamme';
import Sprite from './Sprite.vue';

const props = defineProps<{ readonly id: number }>();
const { data } = useQuery(Info, () => ({ id: props.id }));

// data.value.species.sprites  <-- type error: the mask does not expose it
</script>

<template>
  <Sprite v-if="data?.species" :species="data.species" />
</template>
```

::: warning `defineProps<{ species: SpriteInfo$key }>()` compiles to `{ type: Object }`
The plain SFC compiler cannot evaluate the generated type, so the runtime prop check is only "is an
object". The template handoff works for exactly that reason, and the type checking happens in
`vue-tsc`, not in the compiled component. This is why `$key` is a plain object shape rather than a
conditional type: a top-level conditional there either hard-fails or degrades to `{ type: null }`.
:::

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
  Info (query)
    |
    |  selects id, name
    |  spreads SpeciesPreview  ->  SpeciesPreview$key = { SpeciesPreview, SpriteInfo }
    v
  SpeciesPreview.vue        reads name, pokedexNumber
    |                       passes its own data down unchanged
    v
  Sprite.vue                reads sprites.front
    |
    ' $fragments on SpeciesPreview's data:
        { SpeciesPreview: { parent: 'Species:1', variables: {} },
          SpriteInfo:     { parent: 'Species:1', variables: {} } }
:::

Because the key carries the transitive set, the middle component never has to know which fields the
leaf needs. It declares its own prop type, and the object it received satisfies both entries.

## The `$key` prop contract

For a fragment `SpriteInfo`, the generated artifact module exports five things:

```ts:generated .flamme/artifacts/SpriteInfo.ts
import type { Artifact, FragmentRef } from '@flamme/runtime';

export type SpriteInfo$key = {
  readonly ' $fragments': {
    readonly SpriteInfo: FragmentRef;
  };
};

export type SpriteInfo$data = {
  readonly name: string;
  readonly sprites: { readonly front: string };
};

export type SpriteInfo$unmasked = { /* the full selection, for tests and devtools */ };

export type SpriteInfo$input = { /* the fragment's variables; `{}` when it has none */ };

export type SpriteInfo = Artifact<'fragment', SpriteInfo$data, SpriteInfo$input, SpriteInfo$key>;
```

`FragmentRef` is `{ readonly parent: RecordId; readonly variables: Variables }`. The brand is
required, so `{}` and a raw unmasked object are both rejected by the checker: a component cannot be
handed data that did not come from the cache.

`$unmasked` is the escape hatch for tests and devtools. Do not pass it to a component; the point of
the exercise is that components read through the mask.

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
| A mutation payload spreading a generated list fragment | The list operation runs against the cache, which is how a list updates with no refetch. See [cache.md](cache.md). |
| A fragment on an embedded type | There is no record id to use as `parent`, so a spread on an embedded selection cannot produce a marker. |
| `@paginate` inside a fragment definition | Rejected with `FLM1008`; see [limitations.md](limitations.md). |
| Fragment arguments | Not implemented in v1. `@arguments` and `@with` are reserved (`FLM1008`), and `FragmentSpec.arguments` is always `{}`. |

## Related pages

- [api-reference.md](api-reference.md) for the exact signatures of `useFragment`, `isFragmentRef`
  and `fragmentKey`.
- [cache.md](cache.md) for record ids, subscription granularity and structural sharing.
- [directives.md](directives.md) for `@mask_enable`, `@mask_disable` and `@loading` on a spread.
- [route-loading-and-fragments.md](route-loading-and-fragments.md) for a route loader warming
  several fragments with one request.
