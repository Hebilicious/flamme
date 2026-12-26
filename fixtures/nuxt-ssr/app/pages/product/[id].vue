<script setup vapor lang="ts">
/**
 * One product. `[id].page.gql` beside the page is its query; the generated loader reads `$id` from the
 * route's `id` param, coerced to the document's `Int!`, and the page renders the loader's read.
 *
 * A failed or empty read is the page's own error state, and the page decides the status the server
 * answers it with: a product that does not exist (`/product/abc`, `/product/99999`) is a 404.
 */
import ProductPage from './[id].page.gql';

const { data, errors, fetching } = usePageQuery(ProductPage);
const event = useRequestEvent();
if (event !== undefined && (errors.value !== null || (data.value?.product ?? null) === null)) {
  setResponseStatus(event, 404);
}
</script>

<template>
  <article data-test="product">
    <p v-if="errors" data-test="product-error">{{ errors[0]?.message }}</p>
    <template v-else-if="data?.product">
      <h2 data-test="product-name">{{ data.product.name }}</h2>
      <p>{{ data.product.sku }}</p>
      <p data-test="description">{{ data.product.description }}</p>
      <p data-test="fetching">fetching={{ fetching }}</p>
    </template>
  </article>
</template>
