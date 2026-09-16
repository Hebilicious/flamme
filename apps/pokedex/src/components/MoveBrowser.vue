<script setup lang="ts">
/**
 * The moves panel: the move readout with its up/down paging arrows, and the prev/next species
 * navigation (black slabs, the original's `nav`).
 *
 * `NavLink` carries the swipe gesture's keyboard equivalent: `previous` travels back, `next` travels
 * forward.
 */
import { computed } from 'vue';

import { useSpeciesPrefetch } from '../prefetch.js';
import { speciesPath } from '../species-path.js';
import type { InfoSpecies, MoveEntry } from '../species-types.js';
import DownButton from './DownButton.vue';
import MoveDisplay from './MoveDisplay.vue';
import NavLink from './NavLink.vue';
import Panel from './Panel.vue';
import Shimmer from './Shimmer.vue';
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
 * previous page's stats are replaced by a shimmer rather than by a layout jump.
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
      <MoveDisplay v-if="firstMove" :move="firstMove" />
      <Shimmer v-else width="100%" height="8em" />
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
.move-summary {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
  margin-top: 0.5rem;
}
.move-summary > :first-child {
  flex: 1 1 auto;
  min-width: 0;
}
.move-controls {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  align-self: stretch;
  /* The arrows are 40px circles drawn rotated 60deg, so each one's **painted box** is
     40 * (cos 60 + sin 60) = 54.6px wide: a 40px column made the rotated corners stick 7.3px out on
     each side, which is the horizontal overflow (`scrollWidth` 47 against `clientWidth` 40) that put
     a scrollbar under the prev/next slabs. 3.6rem holds the painted box with a margin to spare. */
  width: 3.6rem;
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
