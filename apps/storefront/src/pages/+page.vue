<script setup vapor lang="ts">
/**
 * The index page: the catalogue, at `/`.
 *
 * It declares **no document**, so it belongs to no client and `flamme.config.ts` does not have to own
 * it. What it does own is the layout: a page at the pages root is what makes `+layout.vue` a route
 * record of its own, and therefore what makes `+layout.gql` (the cms document) part of every
 * navigation's chain. Without a page here the layout is only a component wrapper, and the product
 * page's navigation would compose the shop's document alone.
 */
import { RouterLink } from 'vue-router/experimental/vapor';
</script>

<template>
  <nav>
    <h2>Catalogue</h2>
    <ul>
      <li><RouterLink to="/product/1">Desk lamp</RouterLink></li>
      <li><RouterLink to="/product/2">Desk chair</RouterLink></li>
      <li><RouterLink to="/product/3">Wall clock</RouterLink></li>
    </ul>
  </nav>
</template>
