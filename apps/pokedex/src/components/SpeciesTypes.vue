<script setup lang="ts">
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
import { isPending, useFragment } from '@flamme/vue';
import { graphql } from '$flamme';
import type { SpeciesTypes$key } from '$flamme';
import { computed } from 'vue';

const props = defineProps<{
  /**
   * The species the page paints, or `null` while the screen is pending. It is the page's own masked
   * `Info.species`, which carries this fragment's reference because the page spread it.
   */
  readonly species: SpeciesTypes$key | null;
}>();

/**
 * The document, colocated with the component that renders it. `id` is the record's key and `types`
 * is the whole of what this row paints; nothing else on the species screen reads `types`, so the
 * page's own document selects it through this spread and nowhere else.
 */
const document = graphql(`
	fragment SpeciesTypes on Species @loading {
		id
		types
	}
`);

const { data, pending } = useFragment(() => props.species, document);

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
   * The row's height while the species is absent: the chips' own box height, stated here as the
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
