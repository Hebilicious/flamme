---
title: "Syntax switch"
---

# Syntax switch

A page query has two spellings: a **document file** (`+page.gql`, `+layout.gql`) and a **TypeScript
module** (`+page.ts`, `+layout.ts` exporting `Page`). The documentation shows both, one at a time,
and the control that chooses between them sits in the navigation bar rather than on a page: it is a
reading preference for the whole site, not a property of one example.

A fragment has one spelling. It is declared inline in the component that reads it, with a
`graphql()` tag in `<script setup>`, so a fragment example carries no style tag and the switch never
hides one.

## One example, two panels

The fences below are adjacent and each is tagged with the style it shows. Adjacency is the whole
syntax: a run of tagged fences becomes one example, a run ends at the first token that is not a
tagged fence (prose, a heading, an untagged fence), and a fence tagged with the style of the fence
above it continues that panel. That last rule is how one variant can hold two files.

```graphql:src/pages/species/[id]/+page.gql {style=gql}
query Species($id: Int!) {
  species(id: $id) {
    id
    name
    sprite
  }
}
```

```ts:src/pages/species/[id]/+page.ts {style=ts}
import { graphql } from '$flamme';

export const Page = graphql(`
  query Species($id: Int!) {
    species(id: $id) {
      id
      name
      sprite
    }
  }
`);
```

## A fragment has no variants

This block is untagged on purpose. A fragment is declared in the component that reads it, and that
is the only form it takes, so there is nothing for the switch to choose and the block is in no
group. Choosing a style never hides it.

```vue:src/components/Sprite.vue
<script setup lang="ts">
import { useFragment } from '@flamme/vue';
import { graphql } from '$flamme';
import type { SpriteInfo$key } from '$flamme';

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

## Without JavaScript

::: note What a reader with JavaScript off sees
Nothing is hidden from them. Every panel of every example is in the built HTML, the first carries no
`hidden` attribute and the others do, so the page reads as the document-file version throughout. The
control is hidden by a `<noscript>` rule in the head, because a button that cannot do anything is
worse than no button. The script only moves `hidden` and remembers the choice; it never adds a
variant, and the switch never gates content.
:::

The markup a page with one group is built from, with the highlighted blocks abbreviated. The control
is rendered once, in the nav bar of every page; a group is panels only.

```html
<nav class="VPNavBar">
  <!-- title, search, menu, appearance switch -->
  <div class="flamme-navswitch" data-flamme-navswitch role="group" aria-label="Example style">
    <button class="flamme-switch-tab" type="button" data-style="gql" aria-pressed="true"
      title="Document file (+page.gql or +layout.gql)"
      aria-label="Document file (+page.gql or +layout.gql)">Document file</button>
    <button class="flamme-switch-tab" type="button" data-style="ts" aria-pressed="false"
      title="TypeScript module (+page.ts exporting Page)"
      aria-label="TypeScript module (+page.ts exporting Page)">TypeScript module</button>
  </div>
</nav>

<h2 id="one-example-two-panels">One example, two panels</h2>

<div class="flamme-switch" data-flamme-switch="flamme-switch-1" role="group"
  aria-label="One example, two panels">
  <div class="flamme-switch-panels">
    <div class="flamme-switch-panel" id="flamme-switch-1-gql" data-style="gql">the highlighted
      Document file block</div>
    <div class="flamme-switch-panel" id="flamme-switch-1-ts" data-style="ts" hidden>the highlighted
      TypeScript block</div>
  </div>
</div>

<pre v-pre>the untagged fragment block, visible in every style and in no group</pre>
```

## With a keyboard

The control is a `role="group"` of two toggle buttons in the nav bar. <kbd>Tab</kbd> reaches them,
and <kbd>Enter</kbd> or <kbd>Space</kbd> selects the style under the focus, which is what a button
does. `aria-pressed` follows the selection, so a screen reader announces the style a reader is
looking at rather than the one they started on. There is no arrow-key behaviour to learn, because
the control chooses a preference rather than walking a tab strip.

The choice is stored in `localStorage` under `flamme-doc-style` and applied to every page. The head
script reads it before the first paint and mirrors it onto `<html data-flamme-style>`, which is what
selects the panel; the Vue component then moves `hidden` and the pressed state to match. A reader
who chose the module spelling never sees the document-file variant flash on the next page.
