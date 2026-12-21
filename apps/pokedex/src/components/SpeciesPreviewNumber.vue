<script setup vapor lang="ts">
/** The dex number as its own readout (`SpeciesPreviewNumber` in the example). */
defineProps<{ readonly value: number | string }>();
</script>

<template>
  <span class="dex-number" data-testid="dex-number">{{ value }}</span>
</template>

<style scoped>
.dex-number {
  font-family: var(--readout);
  font-size: 1.5rem;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
</style>
