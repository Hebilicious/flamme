<script setup vapor lang="ts">
import { useQuery } from '@flamme-graphql/vue';
import Compendium from '../../components/Compendium.vue';
import MovesIndex from '../../documents/MovesIndex.gql';

const { data, errors, refetch } = useQuery(MovesIndex);
</script>
<template>
  <Compendium
    kind="move"
    :records="data?.moves ?? null"
    :failed="!!errors?.length"
    @retry="refetch()"
  />
</template>
