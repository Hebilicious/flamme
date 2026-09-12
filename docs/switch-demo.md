---
title: "Syntax switch"
---

# Syntax switch

This page exists to prove one component: the same example, written in the three styles the
documentation teaches, behind a control that shows one at a time. It is a demonstration of the
mechanism, not a guide.

## The same query, three ways

The three fences below are adjacent and each is tagged with the style it shows. Adjacency is the
whole syntax: the build groups a run of tagged fences and inserts the control above them, so there
is no container to open or close. The choice is remembered across pages and reloads.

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

::: note What a reader with JavaScript off sees
Nothing is hidden from them. All three variants are in the built HTML, the first carries no `hidden`
attribute and the other two do, so the page reads as the document-file version with the control
still there. The script only moves `hidden` and remembers the choice; it never adds a variant.
:::

The markup a variant group is built from, with the highlighted blocks abbreviated:

```html
<div class="flamme-switch" data-flamme-switch="flamme-switch-1">
  <div class="flamme-switch-tabs" role="tablist" aria-label="The same query, three ways">
    <button class="flamme-switch-tab" type="button" role="tab" aria-selected="true" data-style="gql">Document file</button>
    <button class="flamme-switch-tab" type="button" role="tab" aria-selected="false" tabindex="-1" data-style="ts">TypeScript module</button>
    <button class="flamme-switch-tab" type="button" role="tab" aria-selected="false" tabindex="-1" data-style="inline">Inline</button>
  </div>
  <div class="flamme-switch-panels">
    <div class="flamme-switch-panel" role="tabpanel" data-style="gql">the highlighted Document file block</div>
    <div class="flamme-switch-panel" role="tabpanel" data-style="ts" hidden>the highlighted TypeScript module block</div>
    <div class="flamme-switch-panel" role="tabpanel" data-style="inline" hidden>the highlighted Inline block</div>
  </div>
</div>
```

## With a keyboard

The control is a `role="tablist"`. <kbd>Tab</kbd> reaches it, the arrow keys move between the
styles, <kbd>Home</kbd> and <kbd>End</kbd> jump to the ends, and <kbd>Enter</kbd> or <kbd>Space</kbd>
selects the style under the focus. `aria-selected` follows the selection, so a screen reader
announces the style a reader is looking at rather than the one they started on.
