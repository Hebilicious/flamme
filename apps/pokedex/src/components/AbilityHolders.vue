<script setup vapor lang="ts">
import { computed } from 'vue';
import { useFragment } from '@flamme-graphql/vue';
import { holdersOf, useRecordSpecies } from '../record-species.js';
import AbilityHolders from './AbilityHolders.gql';
import SpeciesRoster from './SpeciesRoster.vue';

const props = defineProps<{ readonly slug: string; readonly count: number }>();
const { data, pending } = useFragment(() => holdersOf(props.slug), AbilityHolders, {
  fetchMissing: true,
});
const { retry } = useRecordSpecies('ability');
const groups = computed(() => {
  const ability = data.value;
  if (!ability) return null;
  return [false, true].map((hidden) => ({
    label: hidden ? 'Hidden' : 'Regular',
    heading: { icon: hidden ? ('shiny' as const) : ('species' as const) },
    members: ability.species.filter((species) =>
      species.abilities.some(
        (slot) => slot.ability.slug === ability.slug && slot.isHidden === hidden,
      ),
    ),
  }));
});
defineExpose({ ready: computed(() => !!groups.value) });
</script>

<template>
  <SpeciesRoster
    :count="count"
    noun="species"
    :groups="groups"
    :loading="pending"
    :to="(id) => '/' + id"
    @retry="retry(slug)"
  />
</template>
