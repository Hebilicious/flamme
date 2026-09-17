<script setup lang="ts">
/**
 * The evolution-chain slot shown when the chain has fewer than three forms, or while the chain is
 * still pending. It is the same box as `SpeciesPreview` — numeral, framed sprite panel, name strip —
 * with an empty panel, so the row keeps its height and the layout does not jump (PoC behaviour 3 and
 * 6).
 *
 * The name strip is part of "the same box". It used to be missing here, and that was the layout
 * shift a list → detail navigation still recorded after the panels had been reserved: the deferred
 * chain's fallback is three of these slots, and the real chain that replaced it was 23px taller per
 * slot, so everything under the chain moved when the patch landed.
 *
 * A slot waiting for the **next** species' chain is not empty either: `sprite` is the form this index
 * held before the move, and the panel paints that form's bitmap until the new chain's own sprites are
 * decoded (`EvolutionChain.vue`). The box, the numeral and the empty name strip are the same in both
 * states, so nothing about the slot's geometry depends on what is painted in it.
 */
import { computed } from 'vue';

import type { SpriteInfo$key } from '$flamme';

import Display from './Display.vue';
import Shimmer from './Shimmer.vue';
import Sprite from './Sprite.vue';

const props = withDefaults(
  defineProps<{
    readonly number: number;
    readonly loading?: boolean;
    /**
     * The sprite the slot keeps painting while the chain it waits for is in flight: the previous
     * species' form at this index, or `null` for a slot that has nothing to show (a cold load, or a
     * chain shorter than three forms).
     */
    readonly sprite?: SpriteInfo$key | null | undefined;
  }>(),
  {
    loading: false,
    sprite: null,
  },
);

/** The slot's roman numeral, the same literals `SpeciesPreview` renders. */
const ROMAN = ['I', 'II', 'III'] as const;
const numeral = computed(() => ROMAN[props.number - 1] ?? String(props.number));
</script>

<template>
  <div class="preview-placeholder" data-testid="species-preview-placeholder">
    <span class="preview-number" data-testid="preview-number">{{ numeral }}</span>
    <!-- The previous chain's bitmap, painted in this box: a move never shows an empty chain. It is
         eager for the same reason the hero is: an `<img>` that waits for an observer callback is an
         empty panel in the frames the move is animating. -->
    <Sprite
      v-if="props.sprite !== null && props.sprite !== undefined"
      class="preview-sprite sprite-panel"
      :species="props.sprite"
      :eager="true"
    />
    <span v-else class="preview-slot">
      <Shimmer width="100%" height="100%" radius="4px" background="transparent" />
    </span>
    <!-- The name strip `SpeciesPreview` renders once the chain lands: the same `Display` line, with
         nothing in it. A stated height here measured 0.02px away from the line box the real name
         occupies, which moved the panel under the chain when the patch landed. -->
    <Display class="preview-name" message="&#160;" />
  </div>
</template>

<style scoped>
.preview-placeholder {
  display: flex;
  flex: 1 1 5rem;
  flex-direction: column;
  align-items: center;
  gap: 0.25rem;
  min-width: 0;
  padding: 0.25rem;
}
.preview-number {
  font-family: var(--readout);
  font-size: 1.3rem;
  line-height: 1;
  letter-spacing: 0.1em;
  color: var(--ink-faint);
}
.preview-name {
  /* the loaded strip's own box: `Display` at 1.1rem, padded the same way, with a hidden line in it */
  width: 100%;
  padding: 0 0.2rem;
  border-radius: 2px;
  background: rgb(255 255 255 / 25%);
  font-size: 1.1rem;
  color: transparent;
}
/* The sprite box, stated exactly as `SpeciesPreview` states its own: the two states of one slot are
   the same box, whether it holds a bitmap or a skeleton. */
.preview-sprite {
  width: 100%;
  height: 4.75rem;
  min-height: 3.5rem;
}
.preview-slot {
  display: block;
  width: 100%;
  height: 4.75rem;
  min-height: 3.5rem;
  border: inset var(--sprite-border) 3px;
  border-radius: 5px;
  background: linear-gradient(
    15deg,
    var(--sprite-panel) 64%,
    var(--sprite-panel-light) 70%,
    var(--sprite-panel-light) 81%,
    #fff 86%,
    var(--sprite-panel-light) 89%,
    var(--sprite-panel-light) 100%
  );
}
</style>
