<script setup vapor lang="ts">
import { useRoute } from 'vue-router';
import { DEX_SIZE } from '../../shared/dex-search.js';
import { useSpeciesWarm } from '../prefetch.js';
import { speciesLocation } from '../species-path.js';
import InstrumentIcon from './InstrumentIcon.vue';
import NavLink from './NavLink.vue';

const props = defineProps<{ readonly id: number; readonly generation: number | null }>();
const route = useRoute();
const warm = useSpeciesWarm();
</script>
<template>
  <nav class="species-nav" aria-label="Adjacent species">
    <NavLink
      :to="speciesLocation(props.id - 1, props.generation, route.query, route.hash)"
      :disabled="props.id <= 1"
      direction="back"
      :prefetch="() => warm(props.id - 1)"
      title="Previous species"
      ><InstrumentIcon name="chevron-left" :size="20" /><span>previous</span></NavLink
    >
    <NavLink
      :to="speciesLocation(props.id + 1, props.generation, route.query, route.hash)"
      :disabled="props.id >= DEX_SIZE"
      :prefetch="() => warm(props.id + 1)"
      title="Next species"
      ><span>next</span><InstrumentIcon name="chevron-right" :size="20"
    /></NavLink>
  </nav>
</template>
<style scoped>
.species-nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.species-nav :deep(.nav-link) {
  min-height: 44px;
  min-width: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  font: 600 0.875rem var(--body);
  text-transform: capitalize;
  gap: 4px;
  border-radius: var(--radius);
}
@media (hover: hover) and (pointer: fine) {
  .species-nav :deep(a:hover) {
    background: var(--inset);
  }
}
</style>
