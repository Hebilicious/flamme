<script setup vapor lang="ts">
/**
 * Streaming SSR `@defer` page: renders the product's immediate fields (`name`, `sku`) during SSR
 * while `@defer(label: "details")` streams `description` in a post-hydration `<script>` chunk
 * before `</body>`.
 */
import { useDeferred } from '@flamme-graphql/vue';

import DeferredProductPage from './[id].page.gql';

const query = usePageQuery(DeferredProductPage);
const { data } = query;
const details = useDeferred(query, 'details');
</script>

<template>
  <article data-test="deferred-product">
    <template v-if="data?.product">
      <h2 data-test="product-name">{{ data.product.name }}</h2>
      <p data-test="product-sku">{{ data.product.sku }}</p>
      <p v-if="details.pending.value" data-test="defer-fallback">Loading description...</p>
      <p v-else data-test="description">{{ data.product.description }}</p>
    </template>
  </article>
</template>
