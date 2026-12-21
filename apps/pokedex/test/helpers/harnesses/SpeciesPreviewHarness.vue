<script setup vapor lang="ts">
import { computed } from 'vue';

import SpeciesPreview from '../../../src/components/SpeciesPreview/SpeciesPreview.vue';
import type { EvolutionForm } from '../../../src/species-types.js';
import { useSpecies } from '../use-species.js';

const props = defineProps<{ readonly id: number }>();
const species = useSpecies(() => props.id);
const form = computed<EvolutionForm | null>(() => species.value?.evolution_chain?.[0] ?? null);
</script>

<template>
  <div v-if="form === null" data-testid="no-form" />
  <SpeciesPreview v-else :species="form" :number="1" />
</template>
