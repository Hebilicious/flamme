<script setup vapor lang="ts">
/** One category, nested in `category.vue`: its own document is the page's read. */
import CategoryPage from './[category].page.gql';

const { data } = usePageQuery(CategoryPage);
</script>

<template>
  <div>
    <p data-test="category-count">{{ data?.productCount ?? 0 }} products</p>
    <ul data-test="category-list">
      <li v-for="product in data?.products ?? []" :key="product.id">{{ product.name }}</li>
    </ul>
  </div>
</template>
