<script setup vapor lang="ts">
/**
 * The parent page of `/category/:category`. Its document and its child's compose into one request: the
 * child's composed loader carries both, so the navigation sends one query.
 */
import CategoryChrome from './category.page.gql';

const { data } = usePageQuery(CategoryChrome);
</script>

<template>
  <section data-test="category">
    <p data-test="categories">
      {{ data?.categories.length ?? 0 }} categories across {{ data?.catalogSize ?? 0 }} products
    </p>
    <NuxtPage />
  </section>
</template>
