<script setup vapor lang="ts">
/**
 * One product, read from the **shop** client while the page's chrome comes from the CMS.
 *
 * The route chain that reaches this component is `+layout.gql` (cms) plus this directory's
 * `+page.gql` (shop), so the navigation itself ran two composed requests, one per client, in
 * parallel. This component's own read is the shop document through the shop barrel, and it finds the
 * loader's payload in the shop cache: same document, same variables, so nothing is re-fetched.
 *
 * Importing `useQuery` and `Product` from the same barrel is what makes that true without a client
 * argument: `Product` carries `client: 'shop'`, and the bound composable is the one compiled for it.
 */
import { computed } from 'vue';
import { useRoute } from 'vue-router';

import { Product, useQuery } from '$flamme/shop';

const route = useRoute();
/** The route segment is a string, and so is the shop schema's `ID`: no coercion, no cast. */
const id = computed(() => String(route.params['id']));
const { data, fetching } = useQuery(Product, () => ({ id: id.value }));
</script>

<template>
  <article v-if="data?.product" data-testid="product">
    <h2 data-testid="product-name">{{ data.product.name }}</h2>
    <dl>
      <dt>Price</dt>
      <dd data-testid="product-price">{{ (data.product.price / 100).toFixed(2) }}</dd>
      <dt>Availability</dt>
      <dd data-testid="product-stock">{{ data.product.inStock ? 'In stock' : 'Sold out' }}</dd>
    </dl>
  </article>
  <p v-else-if="fetching" data-testid="product-pending">Loading…</p>
  <p v-else data-testid="product-missing">No such product.</p>
</template>
