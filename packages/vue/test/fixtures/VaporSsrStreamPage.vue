<script setup vapor lang="ts">
import { computed } from 'vue';
import { useDeferred, useFragment, useQuery } from '../../src/index.js';
import { chainFragment, pageArtifact } from './ssr-stream-fixture.js';

const emit = defineEmits<{
  ready: [settled: () => Promise<void>];
}>();

const query = useQuery(pageArtifact, {});
emit('ready', async () => {
  await query.settled?.();
});
const chainBoundary = useDeferred(query, 'chain');
const chainFrag = useFragment(() => query.data.value?.species ?? null, chainFragment, {
  fetchMissing: false,
});

const speciesName = computed(() => query.data.value?.species?.name ?? '');
const chainLabel = computed(() => {
  if (chainBoundary.failed.value) {
    return 'failed:chain';
  }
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
    <div class="boundary">{{ chainLabel }}</div>
  </main>
</template>
