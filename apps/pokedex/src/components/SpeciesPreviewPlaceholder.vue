<script setup lang="ts">
/**
 * The evolution-chain slot shown when the chain has fewer than three forms, or while the chain is
 * still pending. It is the same box as `SpeciesPreview` — numeral, framed sprite panel — with an
 * empty panel, so the row keeps its height and the layout does not jump (PoC behaviour 3 and 6).
 */
import { computed } from 'vue';

import Shimmer from './Shimmer.vue';

const props = withDefaults(
  defineProps<{ readonly number: number; readonly loading?: boolean }>(),
  {
    loading: false,
  },
);

/** The slot's roman numeral, the same literals `SpeciesPreview` renders. */
const ROMAN = ['I', 'II', 'III'] as const;
const numeral = computed(() => ROMAN[props.number - 1] ?? String(props.number));
</script>

<template>
  <div class="preview-placeholder" data-testid="species-preview-placeholder">
    <span class="preview-number" data-testid="preview-number">{{ numeral }}</span>
    <span class="preview-slot">
      <Shimmer width="100%" height="100%" radius="4px" background="transparent" />
    </span>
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
