<script setup vapor lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { useFragments, useQuery } from '@flamme-graphql/vue';
import { useRoute } from 'vue-router';
import { formatDexNumber, matchesDexSearch } from '../../shared/dex-search.js';
import FavoritesQuery from '../documents/Favorites.gql';
import { inFavorites, reconcileFavorites } from '../favorite-machine.js';
import { useFavoriteWrite } from '../favorite-write.js';
import { useSheets } from '../sheet.js';
import { generationFromQuery } from '../generation-filter.js';
import { speciesLocation } from '../species-path.js';
import FavoriteFragment from './FavoritePreview/FavoritePreview.gql';
import FavoritePreview from './FavoritePreview/FavoritePreview.vue';
import InstrumentIcon from './InstrumentIcon.vue';
import InstrumentSheet from './InstrumentSheet.vue';
import NavLink from './NavLink.vue';
import Shimmer from './Shimmer.vue';

const route = useRoute();
const { data, fetching, source } = useQuery(FavoritesQuery);
const favoriteWrite = useFavoriteWrite();
const allFavorites = computed(() => {
  const value = data.value?.favorites;
  return Array.isArray(value) ? value : [];
});
watch(() => allFavorites.value.map((entry) => entry.id), reconcileFavorites, { immediate: true });
const favorites = computed(() => allFavorites.value.filter((entry) => inFavorites(entry.id)));
const { data: favoritePreviews } = useFragments(favorites, FavoriteFragment);
const count = computed(() => favorites.value.length);
const tray = shallowRef<HTMLElement | null>(null);
const capacity = ref(6);
const sheets = useSheets();
const open = computed(() => sheets.sheet.value === 'favorites');
const search = ref('');
const finePointer = window.matchMedia?.('(pointer: fine)');
const entries = computed(() =>
  favorites.value.map((favorite, index) => {
    const preview = favoritePreviews.value[index];
    const name = typeof preview?.name === 'string' ? preview.name : formatDexNumber(favorite.id);
    return {
      id: favorite.id,
      name,
      src: typeof preview?.sprites.front === 'string' ? preview.sprites.front : null,
    };
  }),
);
const matches = computed(() =>
  entries.value.filter((item) => matchesDexSearch(item, search.value)),
);

async function removeFavorite(id: number): Promise<void> {
  await favoriteWrite.write(id, false);
}

let observer: ResizeObserver | undefined;
onMounted(() => {
  if (typeof ResizeObserver !== 'function' || !tray.value) return;
  observer = new ResizeObserver(([entry]) => {
    if (entry) capacity.value = Math.floor(entry.contentRect.height / 44);
  });
  observer.observe(tray.value);
});
onBeforeUnmount(() => observer?.disconnect());

function show(): void {
  search.value = '';
  void sheets.open('favorites');
}
defineExpose({ show });
</script>

<template>
  <section id="favorites" class="favorites" aria-label="Favorites">
    <span class="legend title">Favorites</span>
    <div ref="tray" class="favorites-slot">
      <div
        v-if="!source || (fetching && !count)"
        class="favorites-row"
        data-testid="favorites-loading"
      >
        <Shimmer width="100%" height="2.75rem" />
      </div>
      <span v-else-if="!count" class="favorites-empty" data-testid="favorites-empty"
        >No Favorites Selected</span
      >
      <ul v-else class="favorites-row" data-testid="favorites-list">
        <li
          v-for="favorite in favorites.slice(0, capacity)"
          :key="favorite.id"
          class="favorites-item"
        >
          <FavoritePreview :species="favorite" @remove="removeFavorite" />
        </li>
      </ul>
    </div>
    <button
      type="button"
      class="icon-key favorites-count"
      aria-haspopup="dialog"
      :aria-label="`Favorites, ${count} saved`"
      data-testid="favorites-count"
      @click="show"
    >
      <InstrumentIcon name="star" :size="18" :filled="count > 0" />{{ count }}
    </button>
  </section>
  <InstrumentSheet v-if="open" title="Favorites" @close="sheets.close()">
    <label v-if="count" class="field">
      <InstrumentIcon name="search" :size="20" />
      <input
        v-model="search"
        type="search"
        :autofocus="finePointer?.matches"
        placeholder="Search favorites"
        aria-label="Search favorites"
      />
    </label>
    <p v-if="!count">Star a species to save it here.</p>
    <p v-else-if="!matches.length">No matching favorites</p>
    <div v-for="item in matches" :key="item.id" class="favorite-row">
      <NavLink :to="speciesLocation(item.id, generationFromQuery(route.query['gen']), route.query)">
        <img v-if="item.src" :src="item.src" alt="" width="44" height="44" />
        <small>{{ formatDexNumber(item.id) }}</small> {{ item.name }}
      </NavLink>
      <button
        type="button"
        class="icon-key"
        :aria-label="'Remove ' + item.name"
        title="Remove favorite"
        @click="removeFavorite(item.id)"
      >
        <InstrumentIcon name="star" filled :size="20" />
      </button>
    </div>
  </InstrumentSheet>
</template>

<style scoped>
.favorites {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  height: 4.25rem;
  max-height: var(--dock);
  min-width: 0;
  color: var(--rail-muted);
}
.favorites-slot {
  flex: 1;
  min-width: 0;
  padding-inline: 6px;
  border-radius: var(--radius);
  box-shadow:
    inset 0 2px 3px #0005,
    0 1px #ffffff26;
  background: var(--shell-deep);
}
.favorites-row,
.favorites-empty {
  display: flex;
  align-items: center;
  height: 44px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.favorites-empty {
  font: 400 0.8125rem/1.125rem var(--body);
  white-space: nowrap;
  padding-inline-start: 0.375rem;
}
.favorites-item {
  width: 44px;
  height: 44px;
}
.favorites-count {
  min-width: 4rem;
  width: 4.5rem;
  gap: 0.375rem;
  border: 1px solid transparent;
  background: linear-gradient(#ffffff08, transparent), var(--ink-soft);
  box-shadow: var(--seam);
  font: 600 0.875rem/1rem var(--digits);
  color: var(--on-rail);
}
.favorites-count svg {
  color: var(--queued);
}
p {
  margin: 0;
  padding-block: 0.75rem;
  text-align: center;
  color: var(--muted);
}
.favorite-row,
.favorite-row a {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.favorite-row {
  padding-block: 0.375rem;
}
.favorite-row + .favorite-row {
  border-top: 1px solid var(--divider);
}
.favorite-row a {
  min-width: 0;
  overflow-wrap: anywhere;
  flex: 1;
  font-weight: 600;
}
.favorite-row small {
  color: var(--muted);
  font: 500 0.8125rem var(--digits);
}
.favorite-row img {
  image-rendering: pixelated;
}
@media (hover: hover) and (pointer: fine) {
  .favorites-count:hover {
    border-color: var(--signal);
    box-shadow:
      var(--seam),
      0 0 8px var(--glow);
  }
  .favorite-row a:hover {
    background: var(--inset);
    border-radius: var(--radius);
    color: var(--accent-ink);
  }
}
.title,
.favorites-empty {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
@media (width > 48rem) and (height >= 31.25rem), (width > 62rem) {
  .favorites {
    flex-direction: column-reverse;
    height: 100%;
    max-height: none;
    width: 100%;
    min-height: 0;
    gap: 8px;
  }
  .favorites-slot {
    width: 48px;
    padding: 0 2px;
    min-height: 0;
    background: none;
    box-shadow: none;
  }
  .favorites-slot:has(.favorites-empty)::before {
    content: '';
    display: block;
    margin: auto;
    width: 28px;
    height: 100%;
    max-height: 70px;
    background: repeating-linear-gradient(
      -55deg,
      #0006 0 2px,
      #ffffff30 2px 3px,
      transparent 3px 7px
    );
    mask-image: linear-gradient(transparent, black 26%, black 74%, transparent);
  }
  .favorites-row {
    flex-direction: column;
    height: 100%;
  }
  .favorites-count {
    width: 100%;
    min-width: 44px;
    min-height: 52px;
    gap: 3px;
    flex-direction: column;
    font-size: 0.75rem;
    border-radius: 10px;
  }
}
@media (max-width: 48rem), (max-width: 62rem) and (max-height: 31.24rem) {
  .favorites-slot {
    display: none;
  }
  .favorites {
    justify-content: end;
  }
}
</style>
