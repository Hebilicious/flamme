<script setup lang="ts">
import { useQuery } from '../../src/index.js';
import { MovesQuery } from '../fakes/artifacts.js';

/** The paginated query of §8.3: the handle owns the whole pagination surface and nothing else. */
const props = defineProps<{ id: number }>();

const handle = useQuery(MovesQuery, () => ({ id: props.id }));

defineExpose({ handle });
</script>

<template>
  <div
    data-testid="moves"
    :data-next="String(handle.hasNextPage?.value ?? false)"
    :data-previous="String(handle.hasPreviousPage?.value ?? false)"
    :data-loading-next="String(handle.loadingNextPage.value)"
    :data-loading-previous="String(handle.loadingPreviousPage?.value ?? false)"
    :data-fetching="String(handle.fetching.value)"
  >
    <span data-testid="edges">{{ handle.data.value?.species?.moves.edges.length ?? 0 }}</span>
    <span data-testid="end">{{ handle.pageInfo?.value?.endCursor ?? '-' }}</span>
  </div>
</template>
