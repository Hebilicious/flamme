<script setup vapor lang="ts">
import { useQuery } from '@flamme-graphql/vue';
import Compendium from '../../components/Compendium.vue';
import AbilitiesIndex from '../../documents/AbilitiesIndex.gql';

const { data, errors, refetch } = useQuery(AbilitiesIndex);
</script>
<template>
  <Compendium
    kind="ability"
    :records="data?.abilities ?? null"
    :failed="!!errors?.length"
    @retry="refetch()"
  />
</template>
