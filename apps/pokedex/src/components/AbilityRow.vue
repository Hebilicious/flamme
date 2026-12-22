<fragment lang="graphql">
fragment AbilityRow on Ability {
  name
  generation
  speciesCount
}
</fragment>

<script setup vapor lang="ts">
import { useFragment } from '@flamme-graphql/vue';
import { generationLabel } from '../../shared/dex-search.js';
import InstrumentIcon from './InstrumentIcon.vue';

const props = defineProps<{ readonly ability: AbilityRow$key }>();
const { data: ability } = useFragment(() => props.ability, AbilityRow);
</script>

<template>
  <span v-if="ability" class="face">
    <span class="seal"><InstrumentIcon name="abilities" :size="25" /></span>
    <span class="summary">
      <strong>{{ ability.name }}</strong>
      <span class="line">Gen {{ generationLabel(ability.generation) }}</span>
    </span>
    <span class="count"
      ><InstrumentIcon name="species" :size="16" />{{ ability.speciesCount }}</span
    >
  </span>
</template>
