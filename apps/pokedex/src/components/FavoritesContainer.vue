<script setup lang="ts">
/**
 * The favourites ribbon (`FavoritesContainer.tsx`). The query lives in the layout, not the page, so
 * the ribbon outlives navigation between species (spec §14.1 row 8). Its `favorites @list(name:
 * "FavoriteSpecies")` field is what the `ToggleFavorite` payload's `...FavoriteSpecies_toggle`
 * spread updates in place, with no refetch (behaviour 5).
 *
 * This is the app's one **component-level** read, and deliberately so: the ribbon is rendered by the
 * layout, which is the record for `/` and outlives the page, so the document has no route of its own
 * to hang a generated loader on. A layout that *does* want a loader puts its document in
 * `+layout.gql` beside the file, which the generator picks up exactly like a page's `+page.gql`.
 *
 * The document is a `.gql` file imported here, alongside the `graphql()` tags a component uses for
 * its own fragments.
 *
 * The ribbon is also where a favourite is **removed**: a right-click on an entry removes that one
 * favourite (a plain click follows the link, as before). The write is this component's own mutation
 * document and the ordinary local-first path, so it is optimistic, durable and replayed exactly once.
 *
 * The ribbon is a **fixed-height** strip on the device, and its three states (loading, empty, some)
 * are laid out inside that height. Favouriting the first species therefore changes words, not
 * geometry: the old `min-height` let the row grow by 17px the moment it filled, which moved the whole
 * list under it.
 */
import { computed, watch } from 'vue';

import { useMutation, useQuery } from '@flamme/vue';
import { graphql } from '$flamme';

import FavoritesQuery from '../documents/Favorites.gql';
import { setDeviceMessage, clearDeviceMessage } from '../device-message.js';
import { withFavoriteFeedback } from '../favorite-feedback.js';
import FavoritePreview from './FavoritePreview.vue';
import Shimmer from './Shimmer.vue';

const { data, fetching, source } = useQuery(FavoritesQuery);

/**
 * The drawer's own write. The star on a page uses `ToggleFavorite`; this is the same mutation under
 * a third operation name (the runtime keys the queue and the cache by document), and it carries the
 * same `...FavoriteSpecies_toggle` spread, which is what makes a right-click remove the entry from
 * this list in the same frame, with no refetch.
 */
const removeFavoriteDocument = graphql(`
	mutation RemoveFavorite($id: Int!) {
		toggleFavorite(id: $id) {
			species {
				id
				favorite
				...FavoriteSpecies_toggle
			}
		}
	}
`);

const { mutate, errors: mutationErrors } = useMutation(removeFavoriteDocument);

/** A refused removal is published to the device's status strip, like every other write. */
watch(
  () => mutationErrors.value?.[0]?.message,
  (message) => {
    if (message === undefined) {
      clearDeviceMessage('favorite');
    } else {
      setDeviceMessage({ id: 'favorite', testid: 'favorite-error', text: message });
    }
  },
);

/**
 * Removes one favourite, local-first: the optimistic payload clears `favorite` and drops the entry
 * from `FavoriteSpecies` before anything is sent, so it works with the network gone, is queued
 * durably and is replayed exactly once when the server is reachable again.
 */
async function removeFavorite(id: number): Promise<void> {
  await withFavoriteFeedback(id, () =>
    mutate({ variables: { id }, optimistic: { toggleFavorite: { species: { id, favorite: false } } } }),
  );
}

/**
 * `source` is `null` until a result exists, which is what separates "the ribbon has not answered yet"
 * from "the ribbon answered and nothing is selected". Without it the empty state can flash (and be
 * acted on) before the first response.
 */
const settled = computed(() => source.value !== null);

/**
 * The list elements; the loaded objects and a loading frame both satisfy the fragment's `$key`.
 *
 * `Array.isArray` is load-bearing and the compiler's types say so: a bare list loading frame is a
 * `LoadingType`, not an array (`Favorites$result` is the union of the answered shape and
 * `{ favorites: LoadingType }`), and `v-for` over the frame object would render one child per key.
 * The guard keeps the ribbon on its shimmer until a real array arrives.
 */
const favorites = computed(() => {
  const value = data.value?.favorites;
  return Array.isArray(value) ? value : [];
});

/** The slot counter, chrome on the ribbon's right edge. */
const count = computed(() => favorites.value.length);
</script>

<template>
  <section id="favorites" class="favorites" aria-label="Favourites">
    <p class="favorites-title device-label">Favourites</p>
    <div class="favorites-slot">
      <div
        v-if="!settled || (fetching && favorites.length === 0)"
        class="favorites-row"
        data-testid="favorites-loading"
      >
        <Shimmer v-for="slot in 3" :key="slot" width="2.75rem" height="2.75rem" />
      </div>
      <p v-else-if="favorites.length === 0" class="favorites-empty" data-testid="favorites-empty">
        No Favorites Selected
      </p>
      <ul v-else class="favorites-row" data-testid="favorites-list">
        <li v-for="(favorite, index) in favorites" :key="index" class="favorites-item">
          <FavoritePreview :species="favorite" @remove="removeFavorite" />
        </li>
      </ul>
    </div>
    <p class="favorites-count device-label" data-testid="favorites-count">{{ count }} / 12</p>
  </section>
</template>

<style scoped>
/*
 * A fixed-height dark inset with one row of slots. The row never wraps; it scrolls sideways, so the
 * ribbon is the same height with nought entries and with twelve.
 */
.favorites {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 0.75rem;
  height: 4.25rem;
  padding: 0 1.25rem;
  background: linear-gradient(180deg, rgb(0 0 0 / 30%), rgb(0 0 0 / 14%));
  border-bottom: 1px solid rgb(0 0 0 / 30%);
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 12%);
}
.favorites-title,
.favorites-count {
  flex: 0 0 auto;
  margin: 0;
  color: rgb(255 255 255 / 72%);
}
.favorites-count {
  font-variant-numeric: tabular-nums;
}
.favorites-slot {
  flex: 1 1 auto;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}
.favorites-slot::-webkit-scrollbar {
  display: none;
}
.favorites-row {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  height: 3.4rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.favorites-item {
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 3.1rem;
  height: 3.1rem;
  border-radius: 0.4rem;
  background: rgb(255 255 255 / 12%);
  box-shadow:
    inset 0 0 0 1px rgb(255 255 255 / 15%),
    0 1px 2px rgb(0 0 0 / 30%);
}
.favorites-empty {
  margin: 0;
  padding: 0.9rem 0;
  color: rgb(255 255 255 / 70%);
  font-size: 0.8rem;
  font-style: italic;
}
@media (max-width: 48rem) {
  .favorites {
    height: 3.2rem;
    gap: 0.5rem;
    padding: 0 0.75rem;
  }
  .favorites-title,
  .favorites-count {
    font-size: 0.52rem;
  }
  .favorites-row {
    height: 2.5rem;
  }
  .favorites-item {
    width: 2.3rem;
    height: 2.3rem;
  }
}
</style>
