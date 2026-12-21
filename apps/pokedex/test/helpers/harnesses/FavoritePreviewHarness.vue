<script setup vapor lang="ts">
import { computed } from 'vue';

import { useQuery } from '@flamme-graphql/vue';
import { Favorites } from '$flamme';

import FavoritePreview from '../../../src/components/FavoritePreview/FavoritePreview.vue';

const { data } = useQuery(Favorites);
const favorite = computed(() => {
  const list = data.value?.favorites;
  return Array.isArray(list) ? (list[0] ?? null) : null;
});
</script>

<template>
  <div v-if="favorite === null" data-testid="no-favorite" />
  <FavoritePreview v-else :species="favorite" />
</template>
