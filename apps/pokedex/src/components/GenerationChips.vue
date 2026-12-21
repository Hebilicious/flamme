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
        Gen {{ generation }}
      </button>
      <button v-else type="button" disabled :title="generationRegion(generation) + ' unavailable'">
        Gen {{ generation }}
      </button>
    </template>
  </div>
</template>
<style scoped>
.move-generations.segments {
  display: grid;
  grid-template-columns: repeat(9, minmax(44px, 1fr));
  margin-bottom: 12px;
}
.move-generations.segments button {
  padding-inline: 2px;
}
@media (max-width: 40rem) {
  .move-generations.segments {
    grid-template-columns: repeat(5, minmax(44px, 1fr));
  }
  .move-generations.segments button {
    font-size: 0.75rem;
  }
}
</style>
