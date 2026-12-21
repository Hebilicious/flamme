<script setup vapor lang="ts">
import EvolutionChain from '../../../src/components/EvolutionChain.vue';
import { useSpecies } from '../use-species.js';

const props = defineProps<{ readonly id: number }>();
const species = useSpecies(() => props.id);
</script>

<template>
  <EvolutionChain :species="species" />
</template>
