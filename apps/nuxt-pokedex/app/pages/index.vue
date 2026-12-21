<script setup vapor lang="ts">
/** The dex: the page's query is `index.gql` beside it, and its loader runs in the navigation. */
import Dex from './index.gql';

const { data } = usePageQuery(Dex);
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
