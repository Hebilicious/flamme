<script setup lang="ts">
/**
 * The favourites bar (`FavoritesContainer.tsx`). The query lives in the layout, not the page, so the
 * bar outlives navigation between species (spec §14.1 row 8). Its `favorites @list(name:
 * "FavoriteSpecies")` field is what the `ToggleFavorite` payload's `...FavoriteSpecies_toggle`
 * spread updates in place, with no refetch (PoC behaviour 5).
 *
 * The document is a `.gql` file imported into this component: one of the three document surfaces,
 * alongside `graphql()` tags and SFC gql blocks.
 */
import { computed } from 'vue';

import { useQuery } from '@houdini-vue/vue';

import FavoritesQuery from '../documents/Favorites.gql';
import FavoritePreview from './FavoritePreview.vue';
import Shimmer from './Shimmer.vue';

const { data, fetching, source } = useQuery(FavoritesQuery);

/**
 * `source` is `null` until a result exists, which is what separates "the bar has not answered yet"
 * from "the bar answered and nothing is selected". Without it the empty state can flash (and be
 * acted on) before the first response.
 */
const settled = computed(() => source.value !== null);

/**
 * The masked list elements; both the loaded object and a loading frame satisfy the fragment's `$key`.
 *
 * `Array.isArray` is load-bearing: the runtime materializes a document-level `@loading` frame for a
 * list field without `@loading(count:)` as a single placeholder object rather than an array, and
 * `v-for` over that object would render one child per key. The guard keeps the bar on its shimmer
 * until a real array arrives (see the blocker note in `research/slice7-report.md`).
 */
const favorites = computed(() => {
  const value = data.value?.favorites;
  return Array.isArray(value) ? value : [];
});
</script>

<template>
  <div id="favorites" class="favorites">
    <div
      v-if="!settled || (fetching && favorites.length === 0)"
      class="favorites-row"
      data-testid="favorites-loading"
    >
      <Shimmer v-for="slot in 3" :key="slot" width="3rem" height="3rem" />
    </div>
    <p v-else-if="favorites.length === 0" class="favorites-empty" data-testid="favorites-empty">
      No Favorites Selected
    </p>
    <ul v-else class="favorites-row" data-testid="favorites-list">
      <li v-for="(favorite, index) in favorites" :key="index" class="favorites-item">
        <FavoritePreview :species="favorite" />
      </li>
    </ul>
  </div>
</template>

<style scoped>
.favorites {
  min-height: 3.5rem;
  padding: 0.5rem 0;
  border-bottom: 1px solid rgb(0 0 0 / 10%);
}
.favorites-row {
  display: flex;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
