<script setup vapor lang="ts">
import { useQuery } from '@flamme-graphql/vue';
import Compendium from '../../components/Compendium.vue';
import ItemsIndex from '../../documents/ItemsIndex.gql';

const { data, errors, refetch } = useQuery(ItemsIndex);
</script>
<template>
  <Compendium
    kind="item"
    :records="data?.items ?? null"
    :failed="!!errors?.length"
    @retry="refetch()"
  />
</template>
