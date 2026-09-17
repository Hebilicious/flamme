<script setup lang="ts">
/**
 * One row of the dex list. It declares its own fragment (`DexRow`), which spreads `SpriteInfo`, so
 * the row renders from a masked object and the page it belongs to never reads the row's fields. The
 * row's sprite carries the app's one `view-transition-name` when the list says this is the row the
 * reader is leaving (`src/sprite-slot.ts`), and the star carries the pop class only while that row's
 * favourite write is in flight (`src/favorite-feedback.ts`).
 *
 * The row is deliberately **one line per field** and a fixed height: the list is windowed by
 * arithmetic (`src/use-virtual-window.ts`) that assumes a constant row height, and a two-line name
 * would break the scroll geometry as well as one-handed scanning.
 *
 * Visually it is the original's list language: a green readout band, the dex number on an LCD chip,
 * the sprite in a framed `.sprite-panel` slot, the name in VT323, the types as the games' own badges,
 * and a stripe down the left edge in the species' primary type colour (the one thing this app takes
 * from pokedex.org, whose tiles are painted by type).
 */
import { computed, watch } from 'vue';

import { isPending, useFragment } from '@flamme/vue';
import { graphql, type DexRow$key } from '$flamme';

import { formatDexNumber } from '../../shared/dex-search.js';
import { FAVORITE_POP_CLASS } from '../favorite-feedback.js';
import { favoriteValue, reconcileFavorite } from '../favorite-machine.js';
import { useSpeciesPrefetch } from '../prefetch.js';
import { speciesLocation } from '../species-path.js';
import { prepareSpriteMorph } from '../sprite-slot.js';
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
  /**
   * The sprite's `view-transition-name`, or `undefined` for a row that is not the one leaving.
   *
   * The list gives this to exactly one row, the row the reader activated (`src/sprite-slot.ts`
   * decides which). The name is what the species screen's sprite slot also carries, so the browser
   * pairs the two boxes and the app's measured morph can grow the row's sprite into the hero.
   */
  readonly transitionName?: string | undefined;
  /**
   * `true` when the row intersects the scroll viewport (plus the list's small margin): its `<img>` is
   * rendered in this frame rather than waiting for an `IntersectionObserver` callback
   * (`Sprite.vue` — a continuous scroll does not deliver one in time, and the row would show a
   * checkerboard while it is on screen).
   */
  readonly eager?: boolean | undefined;
  /** `true` while this row's star is popping (its own feedback, `src/favorite-feedback.ts`). */
  readonly favoritePopping?: boolean | undefined;
  /**
   * The generation the list is filtered to, which the row's link carries on to the species screen
   * (`src/species-path.ts`): the choice is URL state, so a link that dropped it would silently reset
   * the learnset to the species' newest generation.
   */
  readonly speciesGeneration?: number | null | undefined;
}>();

const emit = defineEmits<{
  readonly toggle: [id: number, favorite: boolean];
  /** Right-click on a filled star removes that favourite (same write as a toggle, one direction). */
  readonly remove: [id: number];
}>();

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

/**
 * The link's `prepare`: names this row's sprite slot and measures it, so the transition that follows
 * has a source box to travel from (`src/sprite-slot.ts`). It runs before `startViewTransition`, and
 * `NavLink` flushes the DOM write it causes before the browser captures the old screen. A function
 * for the same reason as {@link prefetchRow}: the narrowing of `row` has to survive into the closure.
 */
function prepareRowMorph(): void {
  const value = row.value;
  if (value !== null) {
    prepareSpriteMorph(value.id);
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

/**
 * The star's value, from the favourite **state machine** (`src/favorite-machine.ts`) rather than from
 * the fragment's `favorite` leaf: the machine holds the reader's intent while a write is in flight,
 * queued or parked, and the drawer's membership is derived from the same object. The leaf is only a
 * **reconcile** input, watched below.
 */
const favorite = computed(() =>
  row.value === null ? false : favoriteValue(row.value.id, row.value.favorite),
);

/** Every answer a row reads seeds the machine; the machine's own opinion is never overwritten by it. */
watch(
  row,
  (value) => {
    if (value !== null) {
      reconcileFavorite(value.id, value.favorite);
    }
  },
  { immediate: true },
);

/**
 * The species' primary type, which is the row's stripe colour. The palette itself stays in
 * `styles.css` (`[data-type]`), so this only publishes the attribute.
 */
const primaryType = computed(() => row.value?.typeNames[0]?.toLowerCase());

/**
 * Right-click on a filled star removes the favourite, through the same local-first write as the
 * click. An empty star has nothing to remove, so there the browser's menu is the reader's.
 */
function onContextMenu(event: MouseEvent): void {
  const value = row.value;
  if (value === null || !favorite.value) {
    return;
  }
  event.preventDefault();
  emit('remove', value.id);
}
</script>

<template>
  <!-- The root element always renders: the window positions it absolutely, so an unloaded frame has
       to keep the row's box rather than collapse into a comment node. -->
  <li
    class="dex-row"
    :class="{ 'is-active': props.active === true }"
    :data-type="primaryType"
    :data-id="row?.id"
    :data-active="props.active === true ? 'true' : undefined"
    :aria-current="props.active === true ? 'true' : undefined"
  >
    <span v-if="!row" class="dex-row-loading"><Shimmer width="60%" height="1.5rem" /></span>
    <NavLink
      v-else
      class="dex-row-link"
      :to="speciesLocation(row.id, props.speciesGeneration ?? null)"
      :prefetch="prefetchRow"
      :prepare="prepareRowMorph"
    >
      <span class="dex-row-number">{{ formatDexNumber(row.pokedexNumber) }}</span>
      <Sprite
        class="dex-row-sprite sprite-panel"
        :species="row.masked"
        :transition-name="props.transitionName"
        :eager="props.eager"
      />
      <span class="dex-row-name">{{ row.name }}</span>
      <span class="dex-row-leader" aria-hidden="true"></span>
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
      :class="{ 'is-filled': favorite, [FAVORITE_POP_CLASS]: props.favoritePopping === true }"
      :aria-pressed="favorite"
      :aria-label="`${favorite ? 'Remove' : 'Add'} ${row.name} ${favorite ? 'from' : 'to'} favourites`"
      :data-testid="`dex-favorite-${row.id}`"
      :data-favorite-state="favorite"
      @click="emit('toggle', row.id, favorite)"
      @contextmenu="onContextMenu"
    >
      <Icon name="star" :filled="favorite" />
    </button>
  </li>
</template>

<style scoped>
.dex-row {
  position: relative;
  display: flex;
  align-items: center;
  border-bottom: 2px solid rgb(0 0 0 / 18%);
  contain: layout paint;
}
/* the species' primary type, painted down the left edge. The fallback lives in the `var()`
   reference: a `--type-color` declaration here would be a scoped rule (specificity 0,2,0) and would
   beat the global `[data-type]` palette (0,1,0), leaving the stripe invisible for every species. */
.dex-row::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 0.4rem;
  background: var(--type-color, transparent);
}
/* The row's band lights under the pointer, and the name comes forward with it: the row is one
   control even though it holds a link and a star. */
.dex-row:hover {
  background: rgb(255 255 255 / 45%);
}
.dex-row:hover .dex-row-name {
  text-shadow: var(--shell-light) -1px 1px;
}
.dex-row.is-active {
  background: var(--lcd-dim);
  box-shadow: inset 0 0 0 2px rgb(0 0 0 / 55%);
}
.dex-row-link {
  display: grid;
  grid-template-columns: 5.25rem 3.25rem auto 1fr auto;
  grid-template-areas: 'number sprite name leader types';
  align-items: center;
  gap: 0.5rem;
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  padding: 0 0.4rem 0 0.75rem;
  color: inherit;
}
.dex-row-number {
  grid-area: number;
  justify-self: start;
  padding: 0.05rem 0.4rem;
  border: inset var(--lcd-border) 2px;
  border-radius: 2px;
  background: rgb(255 255 255 / 45%);
  font-family: var(--readout);
  font-size: 1.15rem;
  line-height: 1.3;
  letter-spacing: 0.02em;
}
.dex-row-sprite {
  grid-area: sprite;
  width: 3.25rem;
  height: 3.25rem;
  min-height: 0;
  margin: 0.25rem 0;
}
.dex-row-name {
  grid-area: name;
  overflow: hidden;
  font-family: var(--readout);
  font-size: 1.5rem;
  line-height: 1.2;
  letter-spacing: 0.04em;
  text-overflow: ellipsis;
  text-transform: capitalize;
  white-space: nowrap;
}
.dex-row-types {
  grid-area: types;
  display: flex;
  gap: 0.3rem;
}
/* the dot leader the original uses in its readouts, filling the row's empty middle */
.dex-row-leader {
  grid-area: leader;
  align-self: center;
  margin: 0 0.5rem;
  border-bottom: 2px dotted rgb(0 0 0 / 35%);
}
.dex-row-favorite {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 3.25rem;
  height: 100%;
  min-height: 2.75rem;
  border: none;
  background: none;
  color: inherit;
  cursor: pointer;
}
.dex-row-favorite.is-filled {
  color: #b8860b;
}
/* The star gets the plate the app's other icon buttons get, and shrinks on the press. */
.dex-row-favorite:hover {
  background: var(--control-plate);
  border-radius: 3px;
  color: #8a6508;
}
.dex-row-favorite:active {
  background: var(--lcd-dim);
  transform: scale(0.92);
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
    grid-template-columns: 2.6rem 1fr auto;
    grid-template-areas:
      'sprite name types'
      'sprite number types';
    column-gap: 0.5rem;
    row-gap: 0;
    align-content: center;
    padding-left: 0.6rem;
  }
  .dex-row-number {
    align-self: start;
    font-size: 0.9rem;
  }
  .dex-row-sprite {
    width: 2.4rem;
    height: 2.4rem;
    justify-self: start;
    margin: 0;
  }
  .dex-row-name {
    align-self: end;
    font-size: 1.25rem;
  }
  .dex-row-leader {
    display: none;
  }
  .dex-row-types {
    align-self: center;
    max-width: 6.5rem;
    overflow: hidden;
  }
  .dex-row-favorite {
    width: 3rem;
  }
}
</style>
