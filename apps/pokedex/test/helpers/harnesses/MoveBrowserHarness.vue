<script setup vapor lang="ts">
import { computed, ref } from 'vue';

import { isLoaded, useQuery } from '@flamme-graphql/vue';
import Info from '../../../src/pages/[[id]]/+page.gql';

import { newestGeneration } from '../../../shared/learnset.js';
import MoveBrowser from '../../../src/components/MoveBrowser.vue';
import type { InfoSpecies } from '../../../src/species-types.js';

const props = defineProps<{ readonly id: number }>();
const handle = useQuery(Info, () => ({ id: props.id }));
const species = computed<InfoSpecies | null>(() => {
  const value = handle.data.value?.species ?? null;
  return value !== null && isLoaded(value) ? value : null;
});
const learnset = computed(() =>
  (species.value?.moves.edges ?? []).flatMap((edge) => (edge.node === null ? [] : [edge.node])),
);
const generation = computed(() => newestGeneration(learnset.value));
const moves = computed(() =>
  learnset.value.filter((entry) => entry.generation === generation.value),
);
const index = ref(0);
const currentMove = computed(() => moves.value[index.value] ?? null);
const position = computed(() => Math.min(index.value + 1, Math.max(1, moves.value.length)));

function onNext(): void {
  index.value = Math.min(index.value + 1, Math.max(0, moves.value.length - 1));
}

function onPrevious(): void {
  index.value = Math.max(0, index.value - 1);
}
</script>

<template>
  <MoveBrowser
    :id="id"
    :move="currentMove"
    :position="position"
    :total="moves.length"
    :loading="species === null && handle.fetching.value"
    @next="onNext"
    @previous="onPrevious"
  />
</template>
