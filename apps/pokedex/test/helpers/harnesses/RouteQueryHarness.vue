<script setup vapor lang="ts">
import { computed } from 'vue';

import { usePageQuery } from '@flamme-graphql/router/auto';
import { Info } from '$flamme';

const props = withDefaults(defineProps<{ readonly fetchOnMount?: boolean }>(), {
  fetchOnMount: true,
});
const handle = usePageQuery(Info, { fetchOnMount: props.fetchOnMount });
const messages = computed(() => (handle.errors.value ?? []).map((error) => error.message));
const name = computed(() => {
  const value = handle.data.value?.species?.name;
  return typeof value === 'string' ? value : 'none';
});
const loaderErrors = computed(() =>
  (handle.loaderError.value?.errors ?? []).map((error) => error.message).join('|'),
);
const hasNextPage = computed(() => String(handle.pageInfo?.value?.hasNextPage ?? 'none'));
const source = computed(() => handle.source.value ?? 'none');
</script>

<template>
  <div data-testid="route-query">
    <span data-testid="rq-name">{{ name }}</span>
    <span data-testid="rq-fetching">{{ String(handle.fetching.value) }}</span>
    <span data-testid="rq-partial">{{ String(handle.partial.value) }}</span>
    <span data-testid="rq-stale">{{ String(handle.stale.value) }}</span>
    <span data-testid="rq-errors">{{ messages.join('|') }}</span>
    <span data-testid="rq-loader-errors">{{ loaderErrors }}</span>
    <span data-testid="rq-next">{{ hasNextPage }}</span>
    <span data-testid="rq-source">{{ source }}</span>
    <button data-testid="rq-refetch" @click="void handle.refetch()">refetch</button>
  </div>
</template>
