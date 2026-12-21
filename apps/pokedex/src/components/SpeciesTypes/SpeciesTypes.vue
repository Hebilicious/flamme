<script setup vapor lang="ts">
/**
 * The species' **types** row: the chips under the sprite, in `SpeciesPanel`'s `types` slot.
 *
 * It was a route group (`src/pages/[[id]]/(types)/+page.vue` with its own `+page.gql`). A
 * parenthesised directory shares a layout and declares **no page**: a `+page.*` directly inside one is
 * `FLM1050`, because a pathless second record on the page's own URL is a fake child record, not a
 * section. The page's `Info` selected `types` and the group's `SpeciesTypes` selected them again, in
 * the same composed request, so the field was resolved twice for one screen. The data a component
 * renders is a **fragment**, which is the concept the compiler already has: the row is now a fragment
 * on `Species` declared next to the component that paints it, spread by the page's document
 * (`...SpeciesTypes` in `src/pages/[[id]]/+page.gql`), and read here with `useFragment`.
 *
 * The row therefore arrives **with** the page's payload, in the same payload and the same frame, and
 * the page passes it the same gate-held species the rest of the screen paints from
 * (`src/pages/[[id]]/+page.vue`): the chips cannot land on a frame of their own, and the ready gate no
 * longer has to count a second read.
 *
 * While the species is absent (the pending screen, or the gate still held for the sprite bitmaps) the
 * row is **still there**: the same `<ul class="species-types">` with the same chip boxes, empty. The
 * row used to render nothing until the data arrived, and the insertion moved the flavour readout
 * under it down by the chips' own height, a layout shift on a navigation whose shell never moved.
 *
 * The chips are drawn from the same global `[data-type]` palette `TypeBadge` uses, so a species'
 * types read identically wherever they appear.
 */
import { fragmentProp, isPending, useFragment } from '@flamme-graphql/vue';
import { computed, watch } from 'vue';
import { setActiveSpecimenTypes } from '../../telemetry.js';

import SpeciesTypes from './SpeciesTypes.gql';
import TypeBadge from '../TypeBadge.vue';

const props = defineProps({
  species: fragmentProp(SpeciesTypes, { nullable: true }),
});

const { data, pending } = useFragment(() => props.species, SpeciesTypes);

/**
 * The types to render, or `[]` while the species is absent or the fragment is still a loading frame.
 * A placeholder leaf inside the list (a partial read) is dropped too: it is not a type name, and the
 * chips are text.
 */
const types = computed<readonly string[]>(() => {
  const value = data.value;
  if (value === null || pending.value) {
    return [];
  }
  return value.types.flatMap((type) => (isPending(type) ? [] : [type]));
});

watch(
  types,
  ([primary, secondary]) => {
    if (primary) setActiveSpecimenTypes(primary, secondary ?? null);
  },
  { immediate: true, flush: 'sync' },
);
</script>

<template>
  <ul class="species-types" data-testid="species-types">
    <li v-for="type in types" :key="type">
      <TypeBadge :type="type" size="md" />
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
  min-height: 1.875rem;
}
</style>
