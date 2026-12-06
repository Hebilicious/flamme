<script setup lang="ts">
/** One generation, nested in `generation.vue`: its own document is the page's read. */
import type { GenerationPage$result } from '$flamme';

const { data } = usePageQuery<GenerationPage$result>();
</script>

<template>
  <div>
    <p data-test="generation-count">{{ data?.speciesListCount ?? 0 }} species</p>
    <ul data-test="generation-list">
      <li v-for="species in data?.speciesList ?? []" :key="species.id">{{ species.name }}</li>
    </ul>
  </div>
</template>
