# Fragments

Fragments are the unit of colocation in houdini-vue. A component declares the data it needs as a
fragment in its own file, and any parent operation that renders that component spreads the fragment.
The compiler wires the selection into the parent document, and the runtime hands the child a reference
that can only read the fragment's own fields.

## Defining and spreading

Declare the fragment next to the component that uses it:

```graphql
# src/components/Sprite.gql or a graphql() template
fragment SpriteInfo on Species {
  name
  sprites {
    front
  }
}
```

Spread it from an operation:

```graphql
query Info($id: Int!) {
  species(id: $id) {
    id
    ...SpriteInfo
  }
}
```

The compiler treats the spread as a dependency of the operation. `Info`'s selection includes
`SpriteInfo`'s fields under a `visible: false` mark, and the generated `Info$result` carries a
` $fragments` marker entry for it. Every fragment that no operation reaches is an error (`HV1002`), and
a spread with no matching definition is `HV1001`.

Fragments can spread other fragments. The generated `$key` alias lists the fragment's own name plus every
transitively spread name, sorted, so one masked object can be handed one level down at a time.

## The `$key` prop contract

For a fragment `SpriteInfo`, the generated artifact module exports:

```ts
import type { Artifact, FragmentRef } from '@houdini-vue/runtime';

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
```

`FragmentRef` is `{ readonly parent: RecordId; readonly variables: Variables }`. The `$key` shape is a
plain object type rather than a conditional or mapped type, because `defineProps<...>()` in
`@vue/compiler-sfc` resolves through a fixed set of nodes; a top-level conditional type there either
hard-fails or degrades. The brand is required, so `{}` and a raw unmasked object are both rejected.

A child component declares the prop with the `$key` alias:

```vue
<script setup lang="ts">
import { useFragment } from '@houdini-vue/vue';
import { SpriteInfo } from '$houdini-vue';
import type { SpriteInfo$key } from '$houdini-vue';

const props = defineProps<{ species: SpriteInfo$key }>();

const { data, pending } = useFragment(() => props.species, SpriteInfo);
</script>

<template>
  <span v-if="pending">Loading</span>
  <img v-else-if="data" :src="data.sprites.front" :alt="data.name" />
</template>
```

The parent passes its own masked object, not a copy:

```vue
<script setup lang="ts">
import { useQuery } from '@houdini-vue/vue';
import { Info } from '$houdini-vue';
import Sprite from './Sprite.vue';

const { data } = useQuery(Info, { id: 1 });
</script>

<template>
  <Sprite v-if="data" :species="data.species" />
</template>
```

`defineProps<{ species: SpriteInfo$key }>()` compiles to `{ type: Object }` in the plain SFC compiler,
which is why the handoff works from a template. Because `$key` is a top-level object shape and not a
conditional type, `vue-tsc` checks it precisely.

## `useFragment`

```ts
import type { MaybeRefOrGetter } from 'vue';
import type { Artifact, ArtifactData, ArtifactKey } from '@houdini-vue/runtime';
import type { FragmentHandle } from '@houdini-vue/vue';

declare function useFragment<A extends Artifact<'fragment'>>(
  reference: MaybeRefOrGetter<ArtifactKey<A> | null | undefined>,
  artifact: A,
): FragmentHandle<ArtifactData<A>>;
```

`FragmentHandle<TData>` is:

| Member | Type | Meaning |
| --- | --- | --- |
| `data` | `ComputedRef<TData \| null>` | The fragment's masked selection, or `null` when the parent did not spread the fragment. |
| `pending` | `ComputedRef<boolean>` | The parent's frame for this fragment is a placeholder, or the read produced a loading frame. |

The first read is synchronous at setup, which is what makes server rendering and hydration one pass.
The `reference` argument is watched, so a different record or different variables re-reads and
re-registers. The read subscribes at fragment granularity, keyed on
`` `${reference.parent}::${artifact.hash}` ``, so a mutation that touches only the fragment's records
updates just this component.

When the reference is `null` or `undefined` the handle returns `null` data and `pending: false`. When the
parent did not spread the fragment, the data is still `null` and a warning is emitted once per fragment
name (`HV4002`), naming the missing spread.

`useFragment` may be called outside a component scope (a test, a route loader). The subscription is then
retained by the client and disposed with it, and a `detached-use` warning is emitted once.

## The ` $fragments` marker

A masked read writes fragment references under the literal string key `' $fragments'` (leading space).
The marker is a flat object:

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

- The marker is written only when masking is on and the selection declares fragment spreads. An unmasked
  read inlines the spread's fields and carries no marker.
- Each entry is `{ parent, variables }`, where `variables` are the evaluated arguments of the spread and
  `parent` is the record id the fragment is read through.
- An inlined object (an embedded composite) never gets a marker, because it has no record id to be the
  `parent`.
- The marker identity is reused across reads when the names, parents and shallow variables are unchanged,
  which is part of structural sharing.

`isFragmentRef(value)` is the runtime guard for one entry. `fragmentKey` is the exported constant holding
`' $fragments'`. Both come from `@houdini-vue/runtime` and are re-exported from `@houdini-vue/vue` for
template use.

## What a parent can and cannot read

The compiler marks a field the user selected directly as `visible: true`. Fields contributed by a masked
fragment spread are marked `visible: false` at every depth. A masked read skips every field whose
`visible` is not `true`.

Consequences:

- The parent's object at runtime does not contain the fragment's fields. Reading `props.species.sprites`
  in a parent that only spread `...SpriteInfo` yields `undefined` at runtime, and the generated
  `Info$result` type omits the field, so `vue-tsc` rejects it first.
- The parent can read its own directly selected fields and the ` $fragments` marker. It cannot read
  through the marker: the entries are references, not data.
- `data.species` is typed as the child's `$key`, so passing it to a child compiles and reading the
  fragment's fields in the parent does not.
- The cache still stores the fragment's fields. Masking is a read-time projection, not a storage
  decision.

The `$unmasked` type from the same artifact module exposes the full selection, and is intended for tests
and devtools rather than components.

## Controlling masking

Masking is on by default. It is controlled per spread with `@mask_enable` and `@mask_disable`, or
project-wide with `defaultFragmentMasking` in the config.

```graphql
query Info($id: Int!) {
  species(id: $id) {
    id
    ...SpriteInfo @mask_disable
  }
}
```

- `@mask_enable` forces a masked spread when the project default is `disable`.
- `@mask_disable` inlines the spread's fields as the parent's own and produces no ` $fragments` entry.
  The parent can read them, but a child cannot call `useFragment` with that object: the data is `null`
  and `HV4002` warns.
- Both on one spread is `HV1014`.

See [directives.md](directives.md) for the full directive table.

## Fragment arguments

Fragment arguments are not implemented in v1. Standard GraphQL does not allow arguments on a fragment
spread, and the compiler rejects the directives that would carry them (`@arguments`, `@with`) with
`HV1008`. The artifact field `FragmentSpec.arguments` exists and is documented, but the compiler always
writes `{}` into it, and although `naming.ts` exports `cloneFragmentName(name, args)` and
`canonicalJson(value)` for a future clone-naming scheme, no compiler path calls them. See
[limitations.md](limitations.md).

## Related pages

- [directives.md](directives.md) for `@mask_enable`, `@mask_disable` and `@loading` on a spread.
- [cache.md](cache.md) for record ids, subscription granularity and structural sharing.
- [api-reference.md](api-reference.md) for the exact signatures.
