<script setup vapor lang="ts">
import { computed } from 'vue';

import MoveDisplay from '../../../src/components/MoveDisplay/MoveDisplay.vue';
import type { MoveEntry } from '../../../src/species-types.js';
import { useSpecies } from '../use-species.js';

const species = useSpecies(() => 1);
const move = computed<MoveEntry | null>(() => species.value?.moves.edges[0]?.node ?? null);
</script>

<template>
  <div v-if="move === null" data-testid="pending-move" />
  <MoveDisplay v-else :move="move" />
</template>
