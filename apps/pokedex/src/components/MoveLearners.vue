<script setup vapor lang="ts">
import { computed } from 'vue';
import { createFragmentRef, useFragment } from '@flamme-graphql/vue';
import MoveLearners from './MoveLearners.gql';
import SpeciesRoster from './SpeciesRoster.vue';

const props = defineProps<{ readonly slug: string; readonly count: number }>();
const { data, pending, refetch } = useFragment(
  () => createFragmentRef(MoveLearners, props.slug),
  MoveLearners,
  { fetchMissing: true },
);
const groups = computed(() =>
  data.value ? [{ label: 'Learners', members: data.value.learners }] : null,
);
</script>

<template>
  <SpeciesRoster
    :count="count"
    :noun="count === 1 ? 'learner' : 'learners'"
    :groups="groups"
    :loading="pending"
    :to="(id) => ({ path: '/' + id, query: { move: slug }, hash: '#moves' })"
    @retry="refetch()"
  />
</template>
