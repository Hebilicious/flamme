---
title: "Syntax switch"
---

# Syntax switch

The documentation teaches every document three ways: a **document file** (`+page.gql`), a
**TypeScript module** that declares it with `graphql()`, and the **inline** form in the `.vue` that
uses it. This page shows the control that switches between them: ONE control at the top of the page,
and every example below it follows.

The pages that teach documents use the same mechanism for real: [fragments.md](/fragments),
[routing.md](/routing) and [router.md](/router) each show their example in the three styles.

## The same query, three ways

The fences below are adjacent and each is tagged with the style it shows. Adjacency is the whole
syntax: a run of tagged fences becomes one example whose variants are the tabs, and the page control
chooses which variant the whole page shows. Prose, a heading or an untagged fence ends the run, so
there is never a container to open or close.

```graphql:src/documents/SpeciesDetail.gql {style=gql}
query SpeciesDetail($id: Int!) {
  species(id: $id) {
    id
    name
    sprite
  }
}
```

```ts:src/documents/species-detail.ts {style=ts}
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

```vue:src/components/SpeciesDetail.vue {style=inline}
<script setup lang="ts">
import { graphql } from '$flamme';

const SpeciesDetail = graphql(`
  query SpeciesDetail($id: Int!) {
    species(id: $id) {
      id
      name
      sprite
    }
  }
`);
</script>
```

## The component that reads it

The component is the same in all three styles apart from one line: where the document comes from.
Each variant shows that line as the reader would actually write it in their project.

```ts:src/components/SpeciesDetail.vue {style=gql}
import { useQuery } from '@flamme/vue';
import SpeciesDetail from '../documents/SpeciesDetail.gql';

// the document is the file above; the compiler generates its artifact
```

```ts:src/components/SpeciesDetail.vue {style=ts}
import { useQuery } from '@flamme/vue';
import { SpeciesDetail } from '../documents/species-detail.js';

// the document is the module above
```

```ts:src/components/SpeciesDetail.vue {style=inline}
import { useQuery } from '@flamme/vue';

// no document import: it is declared in this same file, above
```

## A fragment and the child that reads it

A variant can hold more than one file: a fence tagged with the style of the fence above it continues
that variant instead of starting a new one. That is how the fragment definition and the component
that consumes it stay together behind one tab.

```graphql:src/documents/Sprite.gql {style=gql}
fragment SpriteInfo on Species {
  name
  sprites {
    front
  }
}
```

```vue:src/components/Sprite.vue {style=gql}
<script setup lang="ts">
import { useFragment } from '@flamme/vue';
import SpriteInfo from '../documents/Sprite.gql';
import type { SpriteInfo$key } from '$flamme';

const props = defineProps<{ readonly species: SpriteInfo$key | null }>();
const { data } = useFragment(() => props.species, SpriteInfo);
</script>
```

```ts:src/documents/sprite.ts {style=ts}
import { graphql } from '$flamme';

export const SpriteInfo = graphql(`
  fragment SpriteInfo on Species {
    name
    sprites {
      front
    }
  }
`);
```

```vue:src/components/Sprite.vue {style=ts}
<script setup lang="ts">
import { useFragment } from '@flamme/vue';
import { SpriteInfo } from '../documents/sprite.js';
import type { SpriteInfo$key } from '$flamme';

const props = defineProps<{ readonly species: SpriteInfo$key | null }>();
const { data } = useFragment(() => props.species, SpriteInfo);
</script>
```

```vue:src/components/Sprite.vue {style=inline}
<script setup lang="ts">
import { useFragment } from '@flamme/vue';
import { graphql } from '$flamme';
import type { SpriteInfo$key } from '$flamme';

const document = graphql(`
  fragment SpriteInfo on Species {
    name
    sprites {
      front
    }
  }
`);

const props = defineProps<{ readonly species: SpriteInfo$key | null }>();
const { data } = useFragment(() => props.species, document);
</script>
```

## Without JavaScript

::: note What a reader with JavaScript off sees
Nothing is hidden from them. Every variant of every example is in the built HTML, the first carries
no `hidden` attribute and the others do, so the page reads as the document-file version throughout
with the control still there (and inert). The script only moves `hidden` and remembers the choice; it
never adds a variant, and the control never gates content.
:::

The markup a page with one group is built from, with the highlighted blocks abbreviated. The control
is emitted once, after the page heading and ahead of every group; a group is panels only:

```html
<h1 id="syntax-switch">Syntax switch</h1>

<div class="flamme-stylebar" data-flamme-stylebar>
  <span class="flamme-stylebar-label" id="flamme-stylebar-label">Example style</span>
  <div class="flamme-switch-tabs" role="tablist" aria-labelledby="flamme-stylebar-label">
    <button class="flamme-switch-tab" type="button" role="tab" id="flamme-style-tab-gql"
      aria-controls="flamme-switch-1-gql" aria-selected="true" tabindex="0" data-style="gql"
      title="Document file (+page.gql)" aria-label="Document file (+page.gql)">Document file</button>
    <button class="flamme-switch-tab" type="button" role="tab" id="flamme-style-tab-ts"
      aria-controls="flamme-switch-1-ts" aria-selected="false" tabindex="-1" data-style="ts"
      title="TypeScript module (graphql() in a .ts)">TypeScript module</button>
    <button class="flamme-switch-tab" type="button" role="tab" id="flamme-style-tab-inline"
      aria-controls="flamme-switch-1-inline" aria-selected="false" tabindex="-1" data-style="inline"
      title="Inline (<gql> block or graphql() in the .vue)">Inline</button>
  </div>
</div>

<div class="flamme-switch" data-flamme-switch="flamme-switch-1" role="group" aria-label="…">
  <div class="flamme-switch-panels">
    <div class="flamme-switch-panel" role="tabpanel" id="flamme-switch-1-gql"
      aria-labelledby="flamme-style-tab-gql" data-style="gql">the highlighted Document file block</div>
    <div class="flamme-switch-panel" role="tabpanel" id="flamme-switch-1-ts"
      aria-labelledby="flamme-style-tab-ts" data-style="ts" hidden>the highlighted TypeScript block</div>
    <div class="flamme-switch-panel" role="tabpanel" id="flamme-switch-1-inline"
      aria-labelledby="flamme-style-tab-inline" data-style="inline" hidden>the highlighted Inline block</div>
  </div>
</div>
```

## With a keyboard

The control is a `role="tablist"`. <kbd>Tab</kbd> reaches it, the arrow keys move between the
styles, <kbd>Home</kbd> and <kbd>End</kbd> jump to the ends, and <kbd>Enter</kbd> or <kbd>Space</kbd>
selects the style under the focus. `aria-selected` follows the selection, so a screen reader
announces the style a reader is looking at rather than the one they started on.

The choice is stored in `localStorage` under `flamme-doc-style` and applied to every page: the head
script reads it before the first paint, so a reader who chose the `graphql()` spelling never sees the
document-file variant flash on the next page.
