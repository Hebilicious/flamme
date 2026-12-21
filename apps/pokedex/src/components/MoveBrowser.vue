<script setup vapor lang="ts">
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

import { useSpeciesWarm } from '../prefetch.js';
import { speciesLocation } from '../species-path.js';
import type { MoveEntry } from '../species-types.js';
import DownButton from './DownButton.vue';
import GenerationChips from './GenerationChips.vue';
import MoveDisplay from './MoveDisplay/MoveDisplay.vue';
import NavLink from './NavLink.vue';
import Panel from './Panel.vue';
import UpButton from './UpButton.vue';

const props = defineProps<{
  /** The move on display, or `null` while the screen's documents are in flight. */
  readonly move: MoveEntry | null;
  /** The 1-based position of {@link move} in the species' learnset, for the counter. */
  readonly position: number;
  /** How many moves the species has, for the counter and for the arrows' ends. */
  readonly total: number;
  /** `true` while the route's documents are in flight: the readout is a skeleton. */
  readonly loading: boolean;
  readonly id: number;
  /** The generations this species has a learnset in, for the chips. */
  readonly generations?: readonly number[] | undefined;
  /** The generation whose learnset is on screen: the URL's choice, or the species' newest. */
  readonly generation?: number | null | undefined;
  /**
   * The generation the **URL** asks for, before the fallback, which the prev/next links carry on to
   * the species either side: the choice is URL state (`src/species-path.ts`), so a move that dropped
   * it would silently reset the learnset to the next species' newest generation.
   */
  readonly speciesGeneration?: number | null | undefined;
}>();

const emit = defineEmits<{
  readonly next: [];
  readonly previous: [];
  /** A generation chip was pressed: the page writes it to the URL. */
  readonly selectGeneration: [generation: number];
}>();

/**
 * Hovering a species link warms that species' page **and its sprite**: the destination hero paints its
 * own `<img>` the frame the route commits, so the bitmap has to be decoded before the press rather
 * than fetched after it (`useSpeciesWarm`, `src/prefetch.ts`).
 */
const warmSpecies = useSpeciesWarm();

/**
 * The counter's text, `3 / 48`. The dash pair is the pending readout: the species has not answered, so
 * the panel shows the box it will fill rather than a number it does not have. The box itself is a
 * fixed `10ch` (`min-width`), so the panel's geometry is the same before and after the payload lands,
 * and the same across generations: the learnset partitions differ in length (Bulbasaur's 23 in
 * Red/Blue, 48 in Scarlet/Violet) and the box is sized for the largest of them, not for the one on
 * screen.
 */
const counter = computed(() =>
  props.total === 0 ? '- / -' : `${String(props.position)} / ${String(props.total)}`,
);

const previousDisabled = computed(() => props.loading || props.position <= 1);
const nextDisabled = computed(() => props.loading || props.position >= props.total);
</script>

<template>
  <Panel side="right" id="move-panel" title="Moves">
    <slot name="chain" />

    <GenerationChips
      :generations="props.generations ?? []"
      :active="props.generation ?? null"
      @select="(generation) => emit('selectGeneration', generation)"
    />

    <div class="move-summary">
      <MoveDisplay :move="props.move" />
      <span id="move-controls" class="move-controls">
        <UpButton :disabled="previousDisabled" @click="emit('previous')" />
        <DownButton :disabled="nextDisabled" @click="emit('next')" />
        <span class="move-counter" data-testid="move-counter">{{ counter }}</span>
      </span>
    </div>

    <nav class="species-nav">
      <NavLink
        :to="speciesLocation(props.id - 1, props.speciesGeneration ?? null)"
        :disabled="props.id <= 1"
        direction="back"
        :prefetch="() => warmSpecies(props.id - 1)"
      >
        previous
      </NavLink>
      <NavLink
        :to="speciesLocation(props.id + 1, props.speciesGeneration ?? null)"
        :prefetch="() => warmSpecies(props.id + 1)"
      >
        next
      </NavLink>
    </nav>
  </Panel>
</template>

<style scoped>
.move-summary {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.5rem;
  margin-top: 0.5rem;
}
.move-controls {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
}
.move-counter {
  min-width: 10ch;
  text-align: right;
  font-family: var(--readout);
  font-size: 1.15rem;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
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
.species-nav :deep(a:hover) {
  background: var(--ink-soft);
  border-top-color: var(--shell-light);
  border-right-color: var(--shell-light);
}
.species-nav :deep(a:active) {
  background: var(--shell-deep);
}
</style>
