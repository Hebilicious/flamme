<script setup lang="ts">
/**
 * One species. `[id].gql` beside the page is its query; the generated loader reads `$id` from the
 * route's `id` param, coerced to the document's `Int!`, and the page renders the loader's read.
 */
import type { Species$result } from '$flamme';

const { data, errors } = usePageQuery<Species$result>();
</script>

<template>
  <article data-test="species">
    <p v-if="errors">{{ errors[0]?.message }}</p>
    <template v-else-if="data?.species">
      <h2 data-test="species-name">{{ data.species.name }}</h2>
      <p>#{{ data.species.pokedexNumber }}</p>
      <p data-test="flavor">{{ data.species.flavor_text }}</p>
    </template>
  </article>
</template>
