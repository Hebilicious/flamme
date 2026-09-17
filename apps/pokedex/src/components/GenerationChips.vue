<script setup lang="ts">
/**
 * The generation chips, on the **species** screen: the same control the dex list's filter bar has,
 * over the same URL key (`src/generation-filter.ts`).
 *
 * The learnset is per generation (`Species.moves(generation: Int)`): Bulbasaur learns 23 moves in
 * Red/Blue and 48 in Scarlet/Violet, and the moves panel pages one partition. The chips pick it. The
 * key is **shared** with the list's chips rather than owned here, so the two screens agree: press
 * Gen 1 on the list, open a species, and its learnset is Gen 1 too (the links between the screens
 * carry the choice, `src/species-path.ts`).
 *
 * The chips are the generations the **species** appears in, not the generations the dex covers, and
 * the active one is the generation whose learnset is on screen — the choice, or the species' newest
 * when the choice is `null` or names a generation this species has none in (248 of the 1025 species
 * were last printed before Gen 9, and a learnset panel that shows nothing is not a learnset). That
 * fallback is why the active chip is passed in rather than derived here: the page owns the fallback
 * rule, and the chips only render it.
 *
 * A press is **emitted**, not applied: the choice is the route's query, and the page is what writes it
 * (`router.push`, so Back steps between the learnsets the reader looked at).
 *
 * The control **reserves its height** whether or not it has chips: a species screen shows it while
 * its read is in flight, and the row must not appear and push the readout down when the learnset
 * lands.
 */
import { generationLabel, generationRegion } from '../../shared/dex-search.js';

const props = defineProps<{
  /** The generations this species has a learnset in, in order. */
  readonly generations: readonly number[];
  /** The generation whose learnset is on screen: the page's choice, or the species' newest. */
  readonly active: number | null;
}>();

const emit = defineEmits<{ readonly select: [generation: number] }>();
</script>

<template>
  <div
    class="move-generations"
    role="group"
    aria-label="Learnset generation"
    data-testid="species-generations"
  >
    <button
      v-for="generation in props.generations"
      :key="generation"
      type="button"
      class="gen-chip"
      :class="{ 'is-on': generation === props.active }"
      :aria-pressed="generation === props.active"
      :title="`${generationRegion(generation)} learnset`"
      :data-testid="`species-gen-${generation}`"
      @click="emit('select', generation)"
    >
      {{ generationLabel(generation) }}
    </button>
  </div>
</template>

<style scoped>
/*
 * The same small slabs the dex list's filter bar uses, in their own row.
 *
 * The reserved height is the chip's own box, written as the sum rather than as a round number: a 1rem
 * line at `line-height: 1.35` (1.35rem), its 0.1rem padding on two sides (1.55rem) and two 2px
 * borders. The measured layout shift is zero because an empty row is exactly as tall as a row holding
 * nine chips — the first version reserved 1.65rem and the loaded row grew by 2.39px, which moved the
 * move readout and its arrows under it.
 */
.move-generations {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem;
  min-height: calc(1.55rem + 4px);
  margin-top: 0.4rem;
}
.gen-chip {
  flex: 0 0 auto;
  padding: 0.1rem 0.5rem;
  border: 2px solid var(--outline);
  border-top-color: var(--ink-soft);
  border-right-color: var(--ink-soft);
  border-radius: 3px;
  background: var(--outline);
  color: white;
  font-family: var(--readout);
  font-size: 1rem;
  line-height: 1.35;
  cursor: pointer;
}
/* the active learnset, in the same lit-LCD material as the lid's current tab */
.gen-chip.is-on {
  border-color: var(--lcd-border);
  background: linear-gradient(14deg, var(--lcd) 60%, var(--lcd-light) 65%);
  color: var(--ink);
}
.gen-chip:hover {
  background: var(--ink-soft);
  border-top-color: var(--shell-light);
  border-right-color: var(--shell-light);
}
.gen-chip.is-on:hover {
  background: linear-gradient(14deg, var(--lcd-dim) 60%, #fff 65%);
}
.gen-chip:active {
  background: var(--shell-deep);
  transform: translateY(1px);
}
.gen-chip.is-on:active {
  background: linear-gradient(14deg, var(--lcd) 60%, var(--lcd-light) 65%);
}
</style>
