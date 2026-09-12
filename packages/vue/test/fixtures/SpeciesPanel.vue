<script setup lang="ts">
import { computed } from 'vue';

import { isLoaded, isPending, useQuery } from '../../src/index.js';
import { Info } from '../fakes/artifacts.js';

/**
 * The §8.3 panel: a query whose variables come from a prop, narrowed once with `isLoaded` so the
 * template never sees a loading frame, and exposed so a test can assert on the handle itself.
 */
const props = withDefaults(
  defineProps<{
    /** The species id the query is sent with. */
    id: number;
    /** Passed through to `useQuery`; `false` defers the first request to `refetch()`. */
    fetchOnMount?: boolean;
    /** Passed through to `useQuery`; `false` blanks the panel while the new request is in flight. */
    keepPreviousData?: boolean;
  }>(),
  // Vue casts an absent boolean prop to `false`, so the defaults have to be explicit here.
  { fetchOnMount: true, keepPreviousData: true },
);

const handle = useQuery(
  Info,
  () => ({ id: props.id }),
  {
    fetchOnMount: props.fetchOnMount ?? true,
    keepPreviousData: props.keepPreviousData ?? true,
  },
);

/** Loaded, or `null` while the frame is in place: the loaded branch only (§8.3). */
const species = computed(() => {
  const value = handle.data.value?.species ?? null;
  return value && isLoaded(value) ? value : null;
});
const loading = computed(() => !species.value || isPending(species.value));

defineExpose({ handle });
</script>

<template>
  <div
    data-testid="panel"
    :data-fetching="String(handle.fetching.value)"
    :data-loading="String(loading)"
    :data-partial="String(handle.partial.value)"
  >
    <span data-testid="name">{{ species?.name ?? '-' }}</span>
    <span data-testid="pokedex">{{ species ? String(species.pokedexNumber) : '-' }}</span>
  </div>
</template>
