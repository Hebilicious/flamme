<script setup lang="ts">
/**
 * One row of the dex list. It declares its own fragment (`DexRow`), which spreads `SpriteInfo`, so
 * the row renders from a masked object and the page it belongs to never reads the row's fields. The
 * sprite and the star carry `view-transition-name`s: the sprite's matches the detail page's (the
 * shared element of the list → detail animation) and the star's is registered only while that row's
 * favourite toggle is animating (`src/favorite-transition.ts`).
 *
 * The row is deliberately **one line per field** and a fixed height: the list is windowed by
 * arithmetic (`src/use-virtual-window.ts`) that assumes a constant row height, and a two-line name
 * would break the scroll geometry as well as one-handed scanning.
 */
import { computed } from 'vue';

import { isPending, useFragment } from '@flamme/vue';
import { graphql, type DexRow$key } from '$flamme';

import { formatDexNumber } from '../../shared/dex-search.js';
import { useSpeciesPrefetch } from '../prefetch.js';
import { speciesPath } from '../species-path.js';
import Icon from './Icon.vue';
import NavLink from './NavLink.vue';
import Shimmer from './Shimmer.vue';
import Sprite from './Sprite.vue';
import TypeBadge from './TypeBadge.vue';

const props = defineProps<{
  readonly species: DexRow$key;
  /** The row's position in the filtered list, rendered as the ARIA position. */
  readonly position: number;
  /** `true` for the row the keyboard is on. */
  readonly active?: boolean;
  /** The star's `view-transition-name` while this row's toggle animates. */
  readonly favoriteTransitionName?: string | undefined;
}>();

const emit = defineEmits<{ readonly toggle: [id: number, favorite: boolean] }>();

const document = graphql(`
	fragment DexRow on Species @loading {
		id
		pokedexNumber
		name
		types
		favorite
		...SpriteInfo
	}
`);

const { data, pending } = useFragment(() => props.species, document);

/** Hovering a row warms its page, exactly like the evolution-chain links do. */
const prefetchSpecies = useSpeciesPrefetch();

/** The link's hover handler; a function, so the narrowing of `row` survives into the closure. */
function prefetchRow(): void {
  const value = row.value;
  if (value !== null) {
    prefetchSpecies(value.id);
  }
}

/** The loaded leaves plus the masked object `Sprite` needs, or `null` while the row is a frame. */
const row = computed(() => {
  const value = data.value;
  if (value === null || pending.value) {
    return null;
  }
  const { id, pokedexNumber, name, favorite, types } = value;
  if (isPending(id) || isPending(pokedexNumber) || isPending(name) || isPending(types)) {
    return null;
  }
  return {
    id,
    pokedexNumber,
    name,
    favorite: isPending(favorite) ? false : favorite,
    // A list leaf can be pending element by element; a pending chip renders nothing.
    typeNames: types.flatMap((entry) => (isPending(entry) ? [] : [entry])),
    masked: value,
  };
});

const starStyle = computed(() =>
  props.favoriteTransitionName === undefined
    ? undefined
    : { viewTransitionName: props.favoriteTransitionName },
);
</script>

<template>
  <!-- The root element always renders: the window positions it absolutely, so an unloaded frame has
       to keep the row's box rather than collapse into a comment node. -->
  <li
    class="dex-row"
    :class="{ 'is-active': props.active === true }"
    :data-id="row?.id"
    :data-active="props.active === true ? 'true' : undefined"
    :aria-current="props.active === true ? 'true' : undefined"
  >
    <span v-if="!row" class="dex-row-loading"><Shimmer width="60%" height="1.5rem" /></span>
    <NavLink
      v-else
      class="dex-row-link"
      :to="speciesPath(row.id)"
      :prefetch="prefetchRow"
    >
      <span class="dex-row-number">{{ formatDexNumber(row.pokedexNumber) }}</span>
      <Sprite
        class="dex-row-sprite"
        :species="row.masked"
        :transition-name="`sprite-${row.id}`"
      />
      <span class="dex-row-name">{{ row.name }}</span>
      <span class="dex-row-types">
        <TypeBadge v-for="type in row.typeNames" :key="type" :type="type" />
      </span>
    </NavLink>

    <!-- A sibling of the link, not a child: interactive content inside an anchor is invalid, and
         the star has to be reachable by thumb without following the link. -->
    <button
      v-if="row"
      type="button"
      class="dex-row-favorite"
      :class="{ 'is-filled': row.favorite }"
      :style="starStyle"
      :aria-pressed="row.favorite"
      :aria-label="`${row.favorite ? 'Remove' : 'Add'} ${row.name} ${row.favorite ? 'from' : 'to'} favourites`"
      :data-testid="`dex-favorite-${row.id}`"
      @click="emit('toggle', row.id, row.favorite)"
    >
      <Icon name="star" :filled="row.favorite" />
    </button>
  </li>
</template>

<style scoped>
.dex-row {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  border-bottom: 1px solid rgb(0 0 0 / 8%);
  contain: layout paint;
}
.dex-row.is-active {
  background: color-mix(in srgb, currentColor 12%, transparent);
}
.dex-row-link {
  display: grid;
  grid-template-columns: 4.5rem 3rem 1fr auto;
  grid-template-areas: 'number sprite name types';
  align-items: center;
  gap: 0.5rem;
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  padding: 0 0.25rem;
}
.dex-row-number {
  grid-area: number;
}
.dex-row-sprite {
  grid-area: sprite;
}
.dex-row-name {
  grid-area: name;
}
.dex-row-types {
  grid-area: types;
}
.dex-row-number {
  font-variant-numeric: tabular-nums;
  opacity: 0.6;
  font-size: 0.85em;
}
.dex-row-sprite {
  width: 3rem;
  height: 3rem;
  min-height: 0;
}
.dex-row-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}
.dex-row-types {
  display: flex;
  gap: 0.25rem;
}
.dex-row-favorite {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 3rem;
  height: 100%;
  min-height: 2.75rem;
  border: none;
  background: none;
  color: inherit;
  cursor: pointer;
}
.dex-row-favorite.is-filled {
  color: goldenrod;
}
.dex-row-loading {
  display: flex;
  align-items: center;
  padding: 0 0.75rem;
  height: 100%;
}
@media (max-width: 48rem) {
  /* One-handed rows: the sprite stays on the left, the number moves under the name so the name gets
     the full remaining width instead of being truncated to three characters, and the star sits on the
     right edge where a thumb reaches it. */
  .dex-row-link {
    grid-template-columns: 3rem 1fr auto;
    grid-template-areas:
      'sprite name types'
      'sprite number types';
    column-gap: 0.5rem;
    row-gap: 0;
    align-content: center;
  }
  .dex-row-name {
    align-self: end;
    font-size: 0.95rem;
  }
  .dex-row-number {
    align-self: start;
    font-size: 0.72rem;
  }
  .dex-row-favorite {
    width: 3.5rem;
  }
}
</style>
