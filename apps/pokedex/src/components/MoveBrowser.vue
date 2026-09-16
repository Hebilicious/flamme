<script setup lang="ts">
/**
 * The moves panel: the move readout with its up/down paging arrows, and the prev/next species
 * navigation (black slabs, the original's `nav`).
 *
 * `NavLink` carries the swipe gesture's keyboard equivalent: `previous` travels back, `next` travels
 * forward.
 *
 * ## The switcher is a summary block and a right-hand arrow column
 *
 * The two arrows page through the species' move list: up is the previous move, down the next. They
 * are a **column flush with the panel's inner edge**, vertically centred on the readout beside them,
 * which is the relationship the reader has to be able to see — the arrows belong to the block they
 * page. The version before this one drew them as 40px circles `rotate(60deg)` (with the glyph
 * counter-rotated) at the panel's extreme right and spread them to the panel's full height: a
 * diagonal glyph that reads as a broken control, a hit target under 44px, and no visual tie to the
 * summary at all. The rotation is gone, the buttons are 44px squares, and the column is centred on
 * the readout it pages (`align-items: center` on the summary grid).
 *
 * The readout's own height is part of the panel's geometry: the pending screen renders the same box
 * with skeleton content (`MoveDisplay` with `move: null`), so the panel is exactly as tall while the
 * route's documents are in flight as it is once they land. That is what makes a list → detail
 * navigation contribute zero layout shift (`test/browser-checks.ts` measures it).
 *
 * ## The arrows' disabled state
 *
 * A disabled arrow is dimmed but still legible (`opacity: 0.5` on the glyph plus an inert border),
 * because the reader has to be able to read *that there is a control here* and that it is not
 * available, not guess at a ghost.
 */
import { computed } from 'vue';

import { useSpeciesPrefetch } from '../prefetch.js';
import { speciesPath } from '../species-path.js';
import type { InfoSpecies, MoveEntry } from '../species-types.js';
import DownButton from './DownButton.vue';
import MoveDisplay from './MoveDisplay.vue';
import NavLink from './NavLink.vue';
import Panel from './Panel.vue';
import UpButton from './UpButton.vue';

const props = defineProps<{
  readonly species: InfoSpecies | null;
  readonly loading: boolean;
  readonly id: number;
  readonly hasNextPage: boolean;
  readonly hasPreviousPage: boolean;
  readonly loadingNextPage: boolean;
  readonly loadingPreviousPage: boolean;
}>();

const emit = defineEmits<{ readonly next: []; readonly previous: [] }>();

/** Hovering a species link warms that species' page through its `SpeciesPreview` fragment. */
const prefetchSpecies = useSpeciesPrefetch();

/**
 * `moves(first: 1)` in `SinglePage` mode replaces the edge, so the first edge is the page. A page
 * request materializes an `@loading(count: 1)` placeholder list, which yields no node here, so the
 * previous page's stats are replaced by a skeleton rather than by a layout jump: `MoveDisplay`
 * renders the same rows either way.
 */
const firstMove = computed<MoveEntry | null>(() => props.species?.moves.edges[0]?.node ?? null);

const previousDisabled = computed(
  () => props.loading || props.loadingPreviousPage || !props.hasPreviousPage,
);
const nextDisabled = computed(() => props.loading || props.loadingNextPage || !props.hasNextPage);
</script>

<template>
  <Panel side="right" id="move-panel" title="Moves">
    <!-- The evolution chain, in the slot the page fills: the original's right panel is "what this
         species becomes, and what it learns", and the chain is what fills the panel's upper half. -->
    <slot name="chain" />

    <!-- The reference's move summary: the readout, and the two round paging arrows beside it. -->
    <div class="move-summary">
      <MoveDisplay :move="firstMove" />
      <span id="move-controls" class="move-controls">
        <UpButton :disabled="previousDisabled" @click="emit('previous')" />
        <DownButton :disabled="nextDisabled" @click="emit('next')" />
      </span>
    </div>

    <nav class="species-nav">
      <NavLink
        :to="speciesPath(props.id - 1)"
        :disabled="props.id <= 1"
        direction="back"
        :prefetch="() => prefetchSpecies(props.id - 1)"
      >
        previous
      </NavLink>
      <NavLink :to="speciesPath(props.id + 1)" :prefetch="() => prefetchSpecies(props.id + 1)">
        next
      </NavLink>
    </nav>
  </Panel>
</template>

<style scoped>
/*
 * The readout and the arrow column, side by side: the readout takes the width, the column is flush
 * with the panel's inner right edge (`justify-content: end` on the grid's second track would be
 * implicit; the column's own width is what makes it flush) and is centred on the readout's height.
 */
.move-summary {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.5rem;
  margin-top: 0.5rem;
}
/* The arrow column: two 44px buttons, centred on the readout, against the panel's inner edge. */
.move-controls {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
}
/* The original's two black slabs, pinned to the bottom of the panel. */
.species-nav {
  display: flex;
  justify-content: space-between;
  gap: 0.5rem;
  margin-top: auto;
  padding-top: 0.75rem;
}
.species-nav :deep(a),
.species-nav :deep([data-disabled='true']) {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 45%;
  height: 2.75rem;
  border-radius: 3px;
  border-top: 2px solid var(--ink-soft);
  border-right: 2px solid var(--ink-soft);
  background: var(--outline);
  color: white;
  font-family: var(--readout);
  font-size: 1.4rem;
  line-height: 1;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.species-nav :deep([data-disabled='true']) {
  border: none;
  background: var(--ink-soft);
  color: var(--ink-faint);
}
</style>
