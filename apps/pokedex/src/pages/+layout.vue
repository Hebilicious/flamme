<script setup lang="ts">
/**
 * The layout: the shell above the routed page (`src/pages/+layout.vue`). The route generator turns it
 * into the layout every page renders, so the header, the favourites bar and the mobile tab bar are
 * not unmounted when the page navigates between species (REQ-1).
 *
 * Its `Favorites` query is a component-level read (`FavoritesContainer`), not a route loader: the
 * document belongs to the bar, which every route renders, so it has no route of its own to hang a
 * loader on. `+layout.gql` beside this file is the convention for a layout that *does* need one.
 *
 * The **mobile shell** lives here rather than in a second component tree: the tab bar is a CSS-hidden
 * `position: fixed` bar (`MobileTabBar`), the header shrinks to one line, and the shell becomes a
 * column so the list fills the viewport under it. One DOM means a resize cannot leave the app in a
 * half-switched state; `@media (max-width: 48rem)` is the only breakpoint strategy (see
 * `styles.css` for why the shell uses viewport queries rather than container queries).
 */
import { RouterView } from 'vue-router';

import FavoritesContainer from '../components/FavoritesContainer.vue';
import MobileTabBar from '../components/MobileTabBar.vue';
import NavLink from '../components/NavLink.vue';
</script>

<template>
  <main class="app">
    <header class="app-header">
      <h1 class="app-title"><NavLink to="/dex">Pokédex</NavLink></h1>
      <nav class="app-nav" aria-label="Sections">
        <NavLink class="app-nav-link" to="/dex">Dex</NavLink>
        <NavLink class="app-nav-link" to="/1">Species</NavLink>
      </nav>
    </header>
    <FavoritesContainer />
    <RouterView />
    <MobileTabBar />
  </main>
</template>

<style scoped>
.app {
  max-width: 60rem;
  margin: 0 auto;
  padding: 1rem;
}
.app-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 1rem;
}
.app-title {
  font-size: 2rem;
  margin: 0.5rem 0;
}
.app-nav {
  display: flex;
  gap: 1rem;
  text-transform: uppercase;
  font-size: 0.85em;
}
.app-nav-link {
  opacity: 0.75;
}
@media (max-width: 48rem) {
  .app {
    /* The mobile shell is a flex column of exactly `100dvh`: the header sticks to its top, the bottom
       bar is fixed, and the routed page takes the space between them. The **definite** height is what
       gives the list's scroll container a bounded height (a `min-height` alone would let the column
       grow to the list's 1025-row spacer, and the windowed list would render every row). A tall page
       (the species page) simply overflows the box, which the document scrolls. */
    display: flex;
    flex-direction: column;
    max-width: none;
    height: 100dvh;
    /* the bottom padding keeps content clear of the fixed bar *inside* the 100dvh box, so the shell
       is exactly one viewport tall and the document does not scroll behind it */
    box-sizing: border-box;
    padding: 0 0.75rem calc(3.5rem + env(safe-area-inset-bottom, 0px));
    gap: 0.25rem;
  }
  .app-header {
    /* "a compact header with search": one line, and the list's sticky search box follows it. */
    position: sticky;
    top: 0;
    z-index: 10;
    background: Canvas;
    padding-top: env(safe-area-inset-top, 0px);
    border-bottom: 1px solid rgb(0 0 0 / 10%);
  }
  .app-title {
    font-size: 1.15rem;
    padding: 0.5rem 0;
  }
  /* The bottom bar is the primary navigation on a phone; the header keeps the title only, so the
     shell stays compact. */
  .app-nav {
    display: none;
  }
}
</style>
