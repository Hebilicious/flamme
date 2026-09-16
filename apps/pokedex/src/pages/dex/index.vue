<script setup lang="ts">
/**
 * The dex list's page: the route's `SpeciesList` document, one `useMutation` for the stars, and the
 * one local-first status banner.
 *
 * The page is `dex/index.vue`, so its record is `/dex` and it is **not** a root-level page: the route
 * generator gives `/` to the layout record through a static root page when one exists, and `/` must
 * stay the species page (`/` -> `/1`, the app's original URL contract). `dex/+page.gql` is the
 * colocated document and therefore the route's loader, so a navigation to `/dex` issues **one**
 * request for the whole dex (`speciesCount`, the type list and 1025 rows). The
 * page hands those rows to `DexList`, which filters them locally: search, type and generation cost
 * nothing, online or off. Rows render through their own `DexRow` fragment and hover prefetches their
 * page, so opening a species from here is at most one request.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import { usePageQuery } from '@flamme/router/auto';
import { useMutation } from '@flamme/vue';
import { graphql, type SpeciesList$result } from '$flamme';
import { useRoute } from 'vue-router';

import DexList from '../../components/DexList.vue';
import ErrorPanel from '../../components/ErrorPanel.vue';
import { loadedSpeciesList, type DexNode, type SpeciesType } from '../../dex-types.js';
import { useDexNavigation } from '../../dex-navigation.js';
import {
  clearDeviceMessage,
  clearDeviceMessages,
  setDeviceMessage,
} from '../../device-message.js';
import { favoritePopping, withFavoriteFeedback } from '../../favorite-feedback.js';

/**
 * The route's read, sourced from the generated loader and therefore from the cache. `usePageQuery()`
 * takes no argument: the document is the record's own.
 */
const { data, errors, fetching, refetch } = usePageQuery<SpeciesList$result>();

const route = useRoute();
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
const dex = ref<InstanceType<typeof DexList> | null>(null);

const toggleFavoriteDocument = graphql(`
	mutation ToggleFavoriteFromList($id: Int!) {
		toggleFavorite(id: $id) {
			species {
				id
				favorite
				...FavoriteSpecies_toggle
			}
		}
	}
`);

const { mutate, errors: mutationErrors } = useMutation(toggleFavoriteDocument);

/**
 * A refused star is published to the device's status strip rather than to a paragraph in this page's
 * flow: the strip is always rendered at a fixed height, so the reason appears without moving the
 * list under it. The list is long and the strip is one line, which is the whole surface a write from
 * a row needs.
 */
watch(
  () => mutationErrors.value?.[0]?.message,
  (message) => {
    if (message === undefined) {
      clearDeviceMessage('mutation');
    } else {
      setDeviceMessage({ id: 'mutation', testid: 'mutation-error', text: message });
    }
  },
);

/**
 * Writes one row's favourite state. It is the same write the species screen makes, against the same
 * cache: the optimistic payload updates the `Species:<id>` record the row reads and the
 * `FavoriteSpecies` list the drawer renders, so both move in the same frame. The call goes through
 * the star's own feedback (`src/favorite-feedback.ts`): that button pops, and no document-level view
 * transition is started.
 */
async function writeFavorite(id: number, favorite: boolean): Promise<void> {
  await withFavoriteFeedback(id, () =>
    mutate({ variables: { id }, optimistic: { toggleFavorite: { species: { id, favorite } } } }),
  );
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

onMounted(() => {
  // the mobile bar's Search tab lands on `/dex?focus=search`
  if (route.query['focus'] === 'search') {
    dex.value?.focusSearch();
  }
});

onBeforeUnmount(() => {
  // a refused write reported from this list must not outlive it on the device's strip
  clearDeviceMessages();
});
</script>

<template>
  <ErrorPanel v-if="failed" :errors="errors ?? []" :retry="refetch" />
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
/*
 * The list fills the LCD exactly. There is no status paragraph here either: the device's status
 * strip renders the sync state (`+layout.vue`), which is what stopped the whole list from stepping
 * down 27px whenever the app went offline.
 */
.list-page {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
}
</style>
