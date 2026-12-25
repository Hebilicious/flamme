<script setup vapor lang="ts">
/**
 * The dex list's page: the route's `SpeciesList` document, one `useMutation` for the stars, and the
 * one local-first status banner.
 *
 * The page is `dex/+page.vue`, so its record is `/dex` and it is **not** a root-level page: the route
 * generator gives `/` to the layout record through a static root page when one exists, and `/` must
 * stay the species page (`/` -> `/1`, the app's original URL contract). `dex/+page.gql` is the
 * colocated document and therefore the route's loader, so a navigation to `/dex` issues **one**
 * request for the whole dex (`speciesCount`, the type list and 1025 rows). The
 * page hands those rows to `DexList`, which filters them locally: search, type and generation cost
 * nothing, online or off. Rows render through their own `DexRow` fragment and hover prefetches their
 * page, so opening a species from here is at most one request.
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue';

import { useSyncStatus } from '@flamme-graphql/vue';
import { usePageQuery } from '@flamme-graphql/router/auto';
import SpeciesList from './+page.gql';
import { useRoute } from 'vue-router';

import DexList from '../../components/DexList.vue';
import ErrorPanel from '../../components/ErrorPanel.vue';
import { loadedSpeciesList, type DexNode, type SpeciesType } from '../../dex-types.js';
import { useDexNavigation } from '../../dex-navigation.js';
import { clearDeviceMessages } from '../../device-message.js';
import { favoritePopping } from '../../favorite-feedback.js';
import { useFavoriteWrite } from '../../favorite-write.js';

/**
 * The route's read, sourced from the generated loader and therefore from the cache. `usePageQuery()`
 * takes no argument: the document is the record's own.
 */
const { data, errors, fetching, refetch } = usePageQuery(SpeciesList);

const route = useRoute();
const { online } = useSyncStatus();
const navigation = useDexNavigation();

/**
 * The answered branch of the read, or `null` while the document is still a loading frame
 * (`src/dex-types.ts` owns that narrowing: the list's leaves are frames per element, not one frame).
 */
const result = computed(() => loadedSpeciesList(data.value));

/** The rows, in dex order. Only the answered branch has them. */
const nodes = computed<readonly DexNode[]>(() => result.value?.speciesList ?? []);

/** The size of the whole dex, from the API (1025); what the filter kept is `rows.length`. */
const total = computed(() => result.value?.speciesCount ?? 0);

/** The type filter's options, from the API's own enum, so the chips cannot drift from the schema. */
const types = computed<readonly SpeciesType[]>(() => result.value?.types ?? []);

/** The first paint: nothing readable yet and no error to show. */
const loading = computed(() => result.value === null && (errors.value?.length ?? 0) === 0);

/** The §12.3 error row: no data, no request in flight, at least one error. */
const failed = computed(
  () => nodes.value.length === 0 && !fetching.value && (errors.value?.length ?? 0) > 0,
);

/** The list, so `/dex?focus=search` can put the cursor in the search box. */
const dex = ref<{ readonly focusSearch?: () => void } | null>(null);

/**
 * The star's write, from the shared favourite path: one idempotent `setFavorite` per direction
 * through the local store, and the machine (`src/favorite-machine.ts`) as the value both this list's
 * stars and the drawer render.
 */
const favoriteWrite = useFavoriteWrite();

/**
 * Writes one row's favourite state. It is the same write the species screen makes, against the same
 * machine and the same cache: the optimistic payload updates the `Species:<id>` record the row reads
 * and the `FavoriteSpecies` list the drawer renders, and both the row's star and the drawer's
 * membership are derived from `src/favorite-machine.ts`. The call goes through the star's own
 * feedback (`src/favorite-feedback.ts`): that button pops, and no document-level view transition is
 * started.
 */
async function writeFavorite(id: number, favorite: boolean): Promise<void> {
  await favoriteWrite.write(id, favorite);
}

/** A click on a row's star. */
async function toggleFavorite(id: number, favorite: boolean): Promise<void> {
  await writeFavorite(id, !favorite);
}

/** A right-click on a filled row star: the same write, one direction. */
async function removeFavorite(id: number): Promise<void> {
  await writeFavorite(id, false);
}

/** Enter on a row, from the list's keyboard navigation. */
function selectSpecies(id: number): void {
  void navigation.openSpecies(id);
}

watch(
  [dex, () => route.query['focus']],
  ([list, focus]) => {
    if (focus === 'search') list?.focusSearch?.();
  },
  { flush: 'post' },
);

onBeforeUnmount(() => {
  clearDeviceMessages();
});
</script>

<template>
  <section v-if="failed">
    <h1 v-if="!online">Dex not saved on this device</h1>
    <ErrorPanel :errors="errors ?? []" :retry="refetch" />
  </section>
  <section v-else class="list-page">
    <DexList
      ref="dex"
      :nodes="nodes"
      :types="types"
      :total="total"
      :loading="loading"
      :favorite-popping="favoritePopping"
      @toggle="toggleFavorite"
      @remove="removeFavorite"
      @select="selectSpecies"
    />
  </section>
</template>

<style scoped>
.list-page {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
}
</style>
