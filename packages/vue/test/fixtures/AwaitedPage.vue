<script setup lang="ts">
/**
 * The page component of a document with no route loader: it awaits the query during `setup` on the
 * server, so `renderToString` has the data before it renders. On the client the same call returns
 * the handle from the hydrated cache and issues no request.
 */
import { computed } from 'vue';

import { isLoaded, useAwaitedQuery } from '../../src/index.js';
import { awaitedArtifact } from './awaited-query.js';

const props = defineProps<{ id: number }>();

const { data, fetching } = await useAwaitedQuery(awaitedArtifact(), () => ({ id: props.id }));

const species = computed(() => {
  const value = data.value?.species ?? null;
  return value && isLoaded(value) ? value : null;
});
</script>

<template>
  <div data-testid="awaited">
    <span data-testid="awaited-name">{{ species?.name ?? '-' }}</span>
    <span data-testid="awaited-fetching">{{ String(fetching) }}</span>
  </div>
</template>
