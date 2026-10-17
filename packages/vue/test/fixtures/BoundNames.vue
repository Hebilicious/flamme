<script setup lang="ts">
import { computed } from 'vue';

import { isLoaded, useQuery } from '../../src/index.js';
import { Names } from '../fakes/bound.js';
import BoundName from './BoundName.vue';

/**
 * One record, one fragment, three bindings: two aliased spreads (`english`, `japanese`) and the
 * species object itself for the conditional French spread.
 */
const props = defineProps<{ id: number; withFrench: boolean }>();

const { data } = useQuery(Names, () => ({ id: props.id, withFrench: props.withFrench }));

const species = computed(() => {
  const value = data.value?.species ?? null;
  return value && isLoaded(value) ? value : null;
});
</script>

<template>
  <div data-testid="names">
    <BoundName ref="english" :name="species?.english" />
    <BoundName ref="japanese" :name="species?.japanese" />
    <BoundName ref="french" :name="species" />
  </div>
</template>
