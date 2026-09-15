<script setup lang="ts">
/**
 * The mobile primary navigation: a bottom bar, within thumb reach, with safe-area padding.
 *
 * It is hidden on wide screens by CSS (`@media (min-width: 48rem)`), not by JavaScript: the shell
 * stays one DOM tree, so a resize cannot leave the app in a half-switched state and the layout stays
 * testable without a viewport. The three destinations are the ones a dex is actually used for on a
 * phone: the list, the search box (which lives on the list), and a random species.
 *
 * The bar is `position: fixed` with `padding-bottom: env(safe-area-inset-bottom)`, so it clears the
 * home indicator on a notched device, and every target is at least 44px tall.
 */
import { computed } from 'vue';

import { useRoute } from 'vue-router';

import { DEX_SIZE } from '../../shared/dex-search.js';
import { useDexNavigation } from '../dex-navigation.js';
import NavLink from './NavLink.vue';

const route = useRoute();
const navigation = useDexNavigation();

/** `Dex` is the active tab on the list; a species page keeps the bar visible but no tab active. */
const onList = computed(() => route.name === 'dex');
/** The Search tab is the list with the search box focused. */
const onSearch = computed(() => onList.value && route.query['focus'] === 'search');

/**
 * A random species, the one-handed way to browse. `DEX_SIZE` is the shipped National Dex size, so
 * the pick is always inside the dataset (and the naive `Math.random` is deliberate: a dex is not
 * reproducible and a seeded pick would visit the same "random" species on every reload).
 */
function randomSpecies(): void {
  void navigation.openSpecies(1 + Math.floor(Math.random() * DEX_SIZE));
}
</script>

<template>
  <nav class="tab-bar" aria-label="Primary" data-testid="mobile-tab-bar">
    <NavLink class="tab" :class="{ 'is-on': onList && !onSearch }" to="/dex">
      <span class="tab-icon" aria-hidden="true">▦</span>
      <span class="tab-label">Dex</span>
    </NavLink>
    <NavLink
      class="tab"
      :class="{ 'is-on': onSearch }"
      :to="{ path: '/dex', query: { focus: 'search' } }"
    >
      <span class="tab-icon" aria-hidden="true">⌕</span>
      <span class="tab-label">Search</span>
    </NavLink>
    <button type="button" class="tab" data-testid="mobile-random" @click="randomSpecies()">
      <span class="tab-icon" aria-hidden="true">✦</span>
      <span class="tab-label">Random</span>
    </button>
  </nav>
</template>

<style scoped>
.tab-bar {
  display: none;
}
@media (max-width: 48rem) {
  .tab-bar {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 20;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    align-items: stretch;
    background: Canvas;
    border-top: 1px solid rgb(0 0 0 / 15%);
    padding-bottom: env(safe-area-inset-bottom, 0);
  }
  .tab {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.1rem;
    min-height: 3.25rem;
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    font-size: 0.7rem;
    cursor: pointer;
  }
  .tab.is-on {
    color: goldenrod;
  }
  .tab-icon {
    font-size: 1.1rem;
    line-height: 1;
  }
}
</style>
