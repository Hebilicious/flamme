<script setup lang="ts">
/**
 * The app's layout. A Nuxt layout is not a route record, so it has no loader: it reads its own data
 * with a component-owned query, awaited so the server renders it. `DexSize` (`app/documents/`) and
 * `useAwaitedQuery` are both auto-imported by `@flamme-graphql/nuxt`.
 */
const { data } = await useAwaitedQuery(DexSize);
</script>

<template>
  <div class="shell">
    <header>
      <h1>Nuxt Pokédex</h1>
      <p data-test="dex-size">{{ data?.speciesCount ?? '…' }} species</p>
      <nav>
        <NuxtLink to="/">Dex</NuxtLink>
        <NuxtLink to="/species/25">Pikachu</NuxtLink>
        <NuxtLink to="/mixed/1">Mixed</NuxtLink>
        <NuxtLink to="/generation/1">Generation 1</NuxtLink>
      </nav>
    </header>
    <main>
      <slot />
    </main>
  </div>
</template>
