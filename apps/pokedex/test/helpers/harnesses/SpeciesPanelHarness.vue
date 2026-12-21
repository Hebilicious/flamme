<script setup vapor lang="ts">
import SpeciesPanel from '../../../src/components/SpeciesPanel.vue';
import { useSpecies } from '../use-species.js';

const props = withDefaults(
  defineProps<{
    readonly id: number;
    readonly favoriteBusy?: boolean;
    readonly favorite?: boolean;
  }>(),
  { favoriteBusy: false, favorite: false },
);
const species = useSpecies(() => props.id);
</script>

<template>
  <SpeciesPanel
    :species="species"
    :loading="species === null"
    :favorite="favorite"
    :favorite-busy="favoriteBusy"
  />
</template>
