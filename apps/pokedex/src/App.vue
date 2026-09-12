<script setup lang="ts">
/**
 * The layout: the favourites bar above the routed page. It owns the `Favorites` query (through
 * `FavoritesContainer`), so the bar is not unmounted when the page navigates between species
 * (`src/routes/[[id]]/+layout.tsx` in the example).
 */
import { RouterView } from 'vue-router';

import FavoritesContainer from './components/FavoritesContainer.vue';
</script>

<template>
  <main class="app">
    <h1 class="app-title">Pokédex</h1>
    <FavoritesContainer />
    <RouterView />
  </main>
</template>

<style scoped>
.app {
  max-width: 60rem;
  margin: 0 auto;
  padding: 1rem;
}
.app-title {
  font-size: 2rem;
}
</style>
