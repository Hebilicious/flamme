<script setup lang="ts">
/** The dex: the page's query is `index.gql` beside it, and its loader runs in the navigation. */
import type { Dex$result } from '$flamme';

const { data } = usePageQuery<Dex$result>();
</script>

<template>
  <ul data-test="dex">
    <li v-for="species in data?.speciesList ?? []" :key="species.id">
      <NuxtLink :to="`/species/${species.id}`"
        >#{{ species.pokedexNumber }} {{ species.name }}</NuxtLink
      >
    </li>
  </ul>
</template>
