<script setup vapor lang="ts">
/** The catalog: the page's query is `index.page.gql` beside it, and its loader runs in the navigation. */
import Catalog from './index.page.gql';

const { data } = usePageQuery(Catalog);
</script>

<template>
  <ul data-test="catalog">
    <li v-for="product in data?.products ?? []" :key="product.id">
      <NuxtLink :to="`/product/${product.id}`">{{ product.sku }} {{ product.name }}</NuxtLink>
    </li>
  </ul>
</template>
