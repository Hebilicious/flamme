<script setup lang="ts">
/**
 * The mobile primary navigation: the bottom of the device on a phone, within thumb reach, with
 * safe-area padding. It is drawn as the original's navigation slabs — black, VT323, a bevel on two
 * edges — and the current destination is lit like an LCD readout.
 *
 * It is hidden on wide screens by CSS (`@media (min-width: 48rem)`), not by JavaScript: the shell
 * stays one DOM tree, so a resize cannot leave the app in a half-switched state and the layout stays
 * testable without a viewport. The three destinations are the ones a dex is actually used for on a
 * phone: the list, the search box (which lives on the list), and a random species.
 *
 * The bar sits in the shell's flow (`+layout.vue`) rather than being `position: fixed`: the shell is
 * exactly one viewport tall and never scrolls, so a fixed bar bought nothing and its `env()` padding
 * put it a safe-area away from the device it belongs to.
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
    flex: 0 0 auto;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 0.4rem;
    align-items: stretch;
    padding: 0.4rem 0.5rem calc(0.4rem + env(safe-area-inset-bottom, 0px));
    background: var(--pokedex-red);
    border-top: 3px solid var(--outline);
  }
  .tab {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.1rem;
    min-height: 3.25rem;
    border: 3px solid var(--outline);
    border-radius: 3px;
    border-top-color: var(--ink-soft);
    border-right-color: var(--ink-soft);
    background: var(--outline);
    color: white;
    font-family: var(--readout);
    font-size: 1.05rem;
    line-height: 1;
    cursor: pointer;
  }
  /* the current destination reads as an LCD, exactly like the device's other readouts */
  .tab.is-on {
    border-color: var(--lcd-border);
    background: linear-gradient(14deg, var(--lcd) 60%, var(--lcd-light) 65%);
    color: var(--ink);
  }
  .tab-icon {
    font-size: 1.15rem;
    line-height: 1;
  }
  .tab-label {
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
}
</style>
