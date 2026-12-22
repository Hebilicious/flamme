<script setup vapor lang="ts">
import { generationRegion } from '../../shared/dex-search.js';
const props = defineProps<{
  readonly generations: readonly number[];
  readonly active: number | null;
}>();
const emit = defineEmits<{ select: [generation: number] }>();
</script>
<template>
  <div
    class="move-generations segments"
    role="group"
    aria-label="Learnset generation"
    data-testid="species-generations"
  >
    <template v-for="generation in 9" :key="generation">
      <button
        v-if="props.generations.includes(generation)"
        type="button"
        class="gen-chip"
        :class="{ 'is-on': generation === props.active }"
        :aria-pressed="generation === props.active"
        :title="generationRegion(generation) + ' learnset'"
        :data-testid="'species-gen-' + generation"
        @click="emit('select', generation)"
      >
        <span>Gen </span>{{ generation }}
      </button>
      <button v-else type="button" disabled :title="generationRegion(generation) + ' unavailable'">
        <span>Gen </span>{{ generation }}
      </button>
    </template>
  </div>
</template>
<style scoped>
.move-generations.segments {
  display: grid;
  grid-template-columns: repeat(9, minmax(0, 1fr));
  background: var(--glass-face);
  box-shadow: var(--seam);
}
.move-generations.segments button {
  padding-inline: 0;
  gap: 4px;
  font-family: var(--digits);
}
@container scene (width >= 73rem) {
  .move-generations.segments {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px;
    padding: 4px;
  }
}
@container scene (width < 35rem) or (50rem <= width < 73rem) {
  .move-generations.segments button span {
    position: absolute;
    clip-path: inset(50%);
    width: 1px;
    height: 1px;
    overflow: hidden;
  }
}
</style>
