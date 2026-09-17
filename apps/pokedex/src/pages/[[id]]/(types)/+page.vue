<script setup lang="ts">
/**
 * The species **types** section, as a route group: `src/pages/[[id]]/(types)/+page.vue`.
 *
 * `(types)` contributes no URL segment, so this component renders inside the `[[id]]` page, at the
 * `<RouterView />` the page puts where the section goes. Its document is the colocated
 * `(types)/+page.gql` (`SpeciesTypes`), which the generator compiles like any page document: the
 * `[[id]]` segment is coerced from the URL's string to the document's `$id: Int!` by name, and the
 * request is issued during the navigation by the group record's own loader.
 *
 * `useScreenQuery()` takes **no argument**: it is the same read, and it registers this group's
 * handle with the **ready gate** the page provides (`src/screen-gate.ts`). The parent page cannot
 * read this document and this component cannot read the parent's, which is what makes the two
 * documents independent; the gate is how the screen still paints both in one frame.
 *
 * The chips are drawn from the same global `[data-type]` palette `TypeBadge` uses, so a species'
 * types read identically wherever they appear.
 *
 * While the document is in flight the row is **still there**: the same `<ul class="species-types">`
 * with the same chip boxes, empty. The row used to render nothing until the data arrived, and the
 * insertion moved the flavour readout under it down by the chips' own height — a layout shift on a
 * navigation whose shell never moved. The empty row is also what the gate paints: the chips are held
 * with the rest of the screen rather than appearing on their own frame.
 */
import { computed } from 'vue';

import { isLoaded } from '@flamme/vue';

import { useScreenQuery, useScreenReady } from '../../../screen-gate.js';
import type { SpeciesTypes$result } from '$flamme';

// `SpeciesTypes$result` is this record's own document: the generated registry holds every record's
// data, so a group names its own. The runtime needs no argument at all, and `useScreenQuery` is that
// same read registered with the screen's ready gate.
const { data } = useScreenQuery<SpeciesTypes$result>();

/** `true` once every read the screen paints from has settled, this group's included. */
const ready = useScreenReady();

/**
 * The types to render, or `[]` while the gate is closed or the document is still a loading frame.
 * `isLoaded` is the same narrowing the page's primary read uses: a loading frame is not a readable
 * species.
 */
const types = computed<readonly string[]>(() => {
  if (!ready.value) {
    return [];
  }
  const value = data.value?.species ?? null;
  return value !== null && isLoaded(value) ? value.types : [];
});

</script>

<template>
  <ul class="species-types" data-testid="species-types">
    <li v-for="type in types" :key="type" class="type-badge" :data-type="type.toLowerCase()">
      {{ type }}
    </li>
  </ul>
</template>

<style scoped>
.species-types {
  display: flex;
  gap: 0.4rem;
  padding: 0;
  margin: 0.4rem 0 0;
  list-style: none;
  /*
   * The row's height while the document is in flight: the chips' own box height, stated here as the
   * same sum the badge computes (a 1rem line at line-height 1.3, its padding, its border). The row
   * used to be empty *and* zero-height, and the chips appearing moved the flavour readout below it
   * down by 27px.
   *
   * Nothing is rendered in the reserved row, deliberately: pending chips of an arbitrary width would
   * move each other sideways when the real names replaced them, and an element that is *inserted*
   * where space was already reserved moves nothing at all.
   */
  min-height: calc(1.3em + 0.28rem + 2px);
}
/* The same badge `TypeBadge` renders; the colours come from the global palette in `styles.css`.
 * The fallback lives in the `var()` reference, not in a `--type-color` declaration: a scoped
 * declaration here is specificity 0,2,0 and would beat `[data-type='fire']` (0,1,0), which is how
 * this chip rendered `#a8a878` for every type. */
.type-badge {
  display: inline-flex;
  align-items: center;
  padding: 0.14rem 0.5rem;
  border: 1px solid color-mix(in srgb, var(--type-color, #a8a878) 70%, black);
  border-radius: 0.25rem;
  background: var(--type-color, #a8a878);
  color: white;
  font-family: var(--readout);
  font-size: 1rem;
  line-height: 1.3;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  text-shadow: 0 1px 0 rgb(0 0 0 / 25%);
}
</style>
