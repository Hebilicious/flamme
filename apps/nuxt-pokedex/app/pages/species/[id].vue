<script setup lang="ts">
/**
 * One species. `[id].gql` beside the page is its query; the generated loader reads `$id` from the
 * route's `id` param, coerced to the document's `Int!`, and the page renders the loader's read.
 *
 * A failed or empty read is the page's own error state, and the page decides the status the server
 * answers it with: a species that does not exist (`/species/abc`, `/species/99999`) is a 404.
 */
import type { Species$result } from '$flamme';

const { data, errors, fetching } = usePageQuery<Species$result>();
const event = useRequestEvent();
if (event !== undefined && (errors.value !== null || (data.value?.species ?? null) === null)) {
  setResponseStatus(event, 404);
}
</script>

<template>
  <article data-test="species">
    <p v-if="errors" data-test="species-error">{{ errors[0]?.message }}</p>
    <template v-else-if="data?.species">
      <h2 data-test="species-name">{{ data.species.name }}</h2>
      <p>#{{ data.species.pokedexNumber }}</p>
      <p data-test="flavor">{{ data.species.flavor_text }}</p>
      <p data-test="fetching">fetching={{ fetching }}</p>
    </template>
  </article>
</template>
