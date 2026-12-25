<script setup vapor lang="ts">
import { computed } from 'vue';
import { useDeferred, useFragment, useQuery } from '@flamme-graphql/vue';

import { protoChainArtifact, protoPageArtifact } from './stream-protocol.js';

const emit = defineEmits<{
  ready: [store: ReturnType<typeof useQuery<typeof protoPageArtifact>>['store']];
}>();

const query = useQuery(protoPageArtifact, {}, { fetchOnMount: false });
emit('ready', query.store);
const chainBoundary = useDeferred(query, 'chain');
const chainFrag = useFragment(() => query.data.value?.species ?? null, protoChainArtifact, {
  fetchMissing: false,
});

const speciesName = computed(() => query.data.value?.species?.name ?? '');
const chainLabel = computed(() => {
  if (!chainBoundary.ready.value) {
    return 'fallback:loading-chain';
  }
  const names = (chainFrag.data.value?.evolution_chain ?? []).map((entry) => entry.name).join(',');
  return `ready:${names}`;
});
</script>

<template>
  <main>
    <h1>{{ speciesName }}</h1>
    <div class="boundary" data-flm-boundary="chain">{{ chainLabel }}</div>
  </main>
</template>
