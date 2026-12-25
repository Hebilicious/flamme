<script setup vapor lang="ts">
import { fragmentProp, isPending, useFragment } from '@flamme-graphql/vue';
import { computed, watch } from 'vue';
import { useFlammeTelemetry } from '../../telemetry.js';

import SpeciesTypes from './SpeciesTypes.gql';
import TypeBadge from '../TypeBadge.vue';

const props = defineProps({
  species: fragmentProp(SpeciesTypes, { nullable: true }),
});

const { data, pending } = useFragment(() => props.species, SpeciesTypes);
const telemetry = useFlammeTelemetry();

/**
 * The types to render, or `[]` while the species is absent or the fragment is still a loading frame.
 * A placeholder leaf inside the list (a partial read) is dropped too: it is not a type name, and the
 * chips are text.
 */
const types = computed<readonly string[]>(() => {
  const value = data.value;
  if (value === null || pending.value) {
    return [];
  }
  return value.types.flatMap((type) => (isPending(type) ? [] : [type]));
});

watch(
  types,
  ([primary, secondary]) => {
    if (primary) telemetry.setActiveSpecimenTypes(primary, secondary ?? null);
  },
  { immediate: true, flush: 'sync' },
);
</script>

<template>
  <ul class="species-types" data-testid="species-types">
    <li v-for="type in types" :key="type">
      <TypeBadge :type="type" size="md" />
    </li>
  </ul>
</template>

<style scoped>
.species-types {
  display: flex;
  gap: 0.4rem;
  padding: 0;
  margin: 0.4rem 0 0;
  list-style: none;
  min-height: 1.875rem;
}
</style>
