<script setup lang="ts">
/**
 * The app's layout. A Nuxt layout is not a route record, so it has no loader: it reads its own data
 * with a component-owned query, awaited so the server renders it. `CatalogSize` (`app/documents/`) and
 * `useAwaitedQuery` are both auto-imported by `@flamme-graphql/nuxt`.
 */
const { data } = await useAwaitedQuery(CatalogSize);
</script>

<template>
  <div class="shell">
    <header>
      <h1>Nuxt SSR fixture</h1>
      <p data-test="catalog-size">{{ data?.catalogSize ?? '…' }} products</p>
      <nav>
        <NuxtLink to="/">Catalog</NuxtLink>
        <NuxtLink to="/product/5">Ruler</NuxtLink>
        <NuxtLink to="/mixed/1">Mixed</NuxtLink>
        <NuxtLink to="/category/1">Desk</NuxtLink>
      </nav>
    </header>
    <main>
      <slot />
    </main>
  </div>
</template>
