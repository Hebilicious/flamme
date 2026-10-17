<script setup lang="ts">
/**
 * The parent page of `/generation/:gen`. Its document and its child's compose into one request: the
 * child's composed loader carries both, so the navigation sends one query.
 */
import type { GenerationChrome$result } from '$flamme';

const { data } = usePageQuery<GenerationChrome$result>();
</script>

<template>
  <section data-test="generation">
    <p data-test="types">
      {{ data?.types.length ?? 0 }} types across {{ data?.speciesCount ?? 0 }} species
    </p>
    <NuxtPage />
  </section>
</template>
