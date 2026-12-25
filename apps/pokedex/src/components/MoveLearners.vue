<script setup vapor lang="ts">
import { computed } from 'vue';
import { useFragment } from '@flamme-graphql/vue';
import { learnersOf, useRecordSpecies } from '../record-species.js';
import MoveLearners from './MoveLearners.gql';
import SpeciesRoster from './SpeciesRoster.vue';

const props = defineProps<{ readonly slug: string; readonly count: number }>();
const { data, partial, pending } = useFragment(() => learnersOf(props.slug), MoveLearners, {
  fetchMissing: true,
});
const { retry } = useRecordSpecies('move');
const groups = computed(() =>
  data.value && !partial.value ? [{ label: 'Learners', members: data.value.learners }] : null,
);
</script>

<template>
  <SpeciesRoster
    :count="count"
    :noun="count === 1 ? 'learner' : 'learners'"
    :groups="groups"
    :loading="pending"
    :to="(id) => ({ path: '/' + id, query: { move: slug }, hash: '#moves' })"
    @retry="retry(slug)"
  />
</template>
