---
title: "Syntax switch"
---

---
title: "Syntax switch"
---

# Syntax switch

This page exists to prove one component: the same example, written in the three styles the
documentation teaches, behind a control that shows one at a time. It is a demonstration of the
mechanism, not a guide.

## The same query, three ways

All three variants below are one group. The control at the top of the group shows the style a
reader has chosen, and the choice is remembered across pages and reloads.

::: example One query, three styles

```graphql {style=gql}
query SpeciesDetail($id: Int!) {
  species(id: $id) {
    id
    name
    sprite
  }
}
```

```ts {style=ts}
import { graphql } from '$flamme';
import SpeciesDetail from './SpeciesDetail.gql';

export const speciesDocument = SpeciesDetail;
export const speciesVariables = (id: number) => ({ id });
```

```ts {style=inline}
import { graphql } from '$flamme';

export const SpeciesDetail = graphql(`
  query SpeciesDetail($id: Int!) {
    species(id: $id) {
      id
      name
      sprite
    }
  }
`);
```

:::

## A component that reads it

The component is the same whichever style the document is written in, which is the point of the
switch: a reader can pick the style their project uses and read the rest of the page unchanged.

```vue:src/SpeciesDetail.vue
<script setup lang="ts">
import { useQuery } from '@flamme/vue';
import { SpeciesDetail } from '$flamme';

const props = defineProps<{ id: number }>();
const { data, errors, fetching } = useQuery(SpeciesDetail, () => ({ id: props.id }));
</script>

<template>
  <p v-if="fetching">Loading</p>
  <p v-else-if="errors" class="error">{{ errors[0]?.message }}</p>
  <h2 v-else-if="data">{{ data.species?.name }}</h2>
</template>
```

## Without JavaScript

Every variant is in the built HTML. The first one carries no `hidden` attribute and the rest do,
so with JavaScript disabled a reader sees the first style and the page reads normally. The control
is a progressive enhancement over that: it moves the `hidden` attribute and remembers the choice
in `localStorage` under `flamme-doc-style`.

## With a keyboard

The control is a `role="tablist"`. <kbd>Tab</kbd> reaches it, the arrow keys move between the
styles, <kbd>Home</kbd> and <kbd>End</kbd> jump to the ends, and <kbd>Enter</kbd> or <kbd>Space</kbd>
selects the style under the focus. `aria-selected` follows the selection, so a screen reader
announces the style a reader is looking at rather than the one they started on.
