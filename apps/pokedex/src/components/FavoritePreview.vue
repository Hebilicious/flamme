<script setup lang="ts">
/**
 * One element of the favourites drawer (`FavoritePreview.tsx`). Its fragment is spread by the
 * `favorites @list(name: "FavoriteSpecies")` field, and the generated `FavoriteSpecies_insert` /
 * `_remove` spreads in the favourite write (`src/favorite-write.ts`) carry exactly this selection,
 * which is what makes the drawer update from the mutation response with no refetch (PoC behaviour 5).
 * Its **membership** is the state machine's (`src/favorite-machine.ts`), so the drawer and the stars
 * cannot disagree.
 *
 * The entry is the target of the drawer's **removal**: a right-click removes this one favourite.
 * The id travels up as an event because the drawer's own component cannot read it: the list's
 * elements are this fragment's masked keys (`@flamme` fragment masking), so the container that owns
 * the mutation never looks inside one.
 */
import { isPending, useFragment } from '@flamme/vue';
import { graphql } from '$flamme';
import type { FavoritePreview$key } from '$flamme';
import { computed } from 'vue';
import { useRoute } from 'vue-router';

import { generationFromQuery, GENERATION_QUERY_KEY } from '../generation-filter.js';
import { speciesLocation } from '../species-path.js';
import NavLink from './NavLink.vue';

const props = defineProps<{ readonly species: FavoritePreview$key }>();

const emit = defineEmits<{ readonly remove: [id: number] }>();

/**
 * The generation the reader has chosen, which the link carries on to the favourite's screen: the
 * choice is URL state (`src/species-path.ts`), so opening a favourite keeps the learnset the reader
 * was reading rather than resetting it to that species' newest games.
 */
const route = useRoute();
const chosenGeneration = computed(() => generationFromQuery(route.query[GENERATION_QUERY_KEY]));

const document = graphql(`
	fragment FavoritePreview on Species @loading {
		id
		pokedexNumber
		name
		sprites {
			front
		}
	}
`);

const { data, pending } = useFragment(() => props.species, document);

/** The loaded leaves, or `null` while the entry is a placeholder. */
const preview = computed(() => {
  const value = data.value;
  if (value === null || pending.value) {
    return null;
  }
  const id = value.id;
  const name = value.name;
  const pokedexNumber = value.pokedexNumber;
  const front = value.sprites.front;
  if (isPending(id) || isPending(name) || isPending(pokedexNumber) || isPending(front)) {
    return null;
  }
  return { id, name, pokedexNumber, front };
});

/**
 * Right-click on the entry removes it. The browser's own menu is suppressed for this target only:
 * the reader asked for the favourite, not for the menu.
 */
function onContextMenu(event: MouseEvent): void {
  const value = preview.value;
  if (value === null) {
    return;
  }
  event.preventDefault();
  emit('remove', value.id);
}
</script>

<template>
  <span v-if="preview" class="favorite-entry" @contextmenu="onContextMenu">
    <NavLink
      class="favorite-preview"
      :to="speciesLocation(preview.pokedexNumber, chosenGeneration)"
    >
      <img
        class="favorite-sprite"
        :src="preview.front"
        :alt="`${preview.name} sprite`"
        width="96"
        height="96"
        decoding="async"
      />
    </NavLink>
  </span>
</template>

<style scoped>
.favorite-entry {
  display: block;
  width: 100%;
  height: 100%;
}
.favorite-preview {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
}
.favorite-sprite {
  width: 2.75rem;
  height: 2.75rem;
  image-rendering: pixelated;
}
/* A drawer entry is a link: the plate behind the sprite lights on hover, and the sprite itself
   brightens, so the whole slot reads as pressable. */
.favorite-preview {
  border-radius: 0.3rem;
}
.favorite-preview:hover {
  background: var(--control-plate-light);
}
.favorite-preview:hover .favorite-sprite {
  transform: scale(1.08);
}
.favorite-preview:active .favorite-sprite {
  transform: scale(0.94);
}
/*
 * The phone's drawer slot is 2.3rem (36.8px) square, so the desktop sprite would stick 4px out of it
 * on every side: the slot is a scroll container, and the overflow was six pixels of a favourite
 * clipped behind a scrollbar the drawer does not draw (`test/browser-checks.ts` measures every
 * container in the shell). The sprite is sized to the slot it actually has.
 */
@media (max-width: 48rem) {
  .favorite-sprite {
    width: 2rem;
    height: 2rem;
  }
}
</style>
