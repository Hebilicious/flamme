<script setup lang="ts">
import { computed } from 'vue';

import { isLoaded, useQuery } from '../../src/index.js';
import { Info } from '../fakes/artifacts.js';
import SpriteLeaf from './SpriteLeaf.vue';

/**
 * The SSR tree: a query the cache can already answer, plus a nested fragment read one level down.
 * Every value comes from the cache during `setup`, so the server's synchronous render and the
 * client's first render after hydration walk the same path (§8.11).
 */
const props = defineProps<{ id: number }>();

const { data } = useQuery(Info, () => ({ id: props.id }));

const species = computed(() => {
  const value = data.value?.species ?? null;
  return value && isLoaded(value) ? value : null;
});

defineExpose({ species });
</script>

<template>
  <div data-testid="tree">
    <span data-testid="ssr-name">{{ species?.name ?? '-' }}</span>
    <span data-testid="ssr-dex">{{ species ? String(species.pokedexNumber) : '-' }}</span>
    <SpriteLeaf :sprite="species" />
  </div>
</template>
