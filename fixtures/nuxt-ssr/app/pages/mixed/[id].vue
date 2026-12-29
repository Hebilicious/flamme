<script lang="ts">
import { useStockNote } from '~/loaders/stock';

export { useStockNote };
</script>

<script setup vapor lang="ts">
/**
 * A page with two loaders on one navigation: the Flamme loader generated from `[id].page.gql` (exported
 * by the build) and the `defineBasicLoader` loader exported above, the way the guide exports one.
 */
import MixedProduct from './[id].page.gql';

const { data } = usePageQuery(MixedProduct);
const { data: note } = useStockNote();
</script>

<template>
  <article data-test="mixed">
    <h2 data-test="mixed-name">{{ data?.product?.name }}</h2>
    <p data-test="stock-note">{{ note?.note }}</p>
  </article>
</template>
