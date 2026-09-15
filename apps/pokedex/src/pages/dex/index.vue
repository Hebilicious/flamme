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
import { computed, onMounted, ref } from 'vue';

import { usePageQuery } from '@flamme/router/auto';
import { useMutation, useSyncStatus } from '@flamme/vue';
import { graphql, type SpeciesList$result } from '$flamme';
import { useRoute } from 'vue-router';

import DexList from '../../components/DexList.vue';
import ErrorPanel from '../../components/ErrorPanel.vue';
import { loadedSpeciesList, type DexNode, type SpeciesType } from '../../dex-types.js';
import { useDexNavigation } from '../../dex-navigation.js';
import { withFavoriteTransition } from '../../favorite-transition.js';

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

const { mutate } = useMutation(toggleFavoriteDocument);
const { online, pending } = useSyncStatus();

/**
 * Flips one row's star. It is the same write the species page makes, against the same cache: the
 * optimistic payload updates the `Species:<id>` record the row reads and the `FavoriteSpecies` list
 * the bar renders, so both move in the same frame. The call goes through the star's own view
 * transition (`src/favorite-transition.ts`), which is what makes the toggle animate.
 */
async function toggleFavorite(id: number, favorite: boolean): Promise<void> {
  await withFavoriteTransition(id, () =>
    mutate({
      variables: { id },
      optimistic: { toggleFavorite: { species: { id, favorite: !favorite } } },
    }),
  );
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
</script>

<template>
  <ErrorPanel v-if="failed" :errors="errors ?? []" :retry="refetch" />
  <section v-else class="list-page">
    <p
      v-if="!online || pending > 0"
      class="local-status"
      data-testid="sync-status"
      :data-online="String(online)"
      :data-pending="String(pending)"
    >
      {{
        online
          ? `${pending} change${pending === 1 ? '' : 's'} waiting to sync`
          : 'Offline, changes are saved locally'
      }}
    </p>

    <DexList
      ref="dex"
      :nodes="nodes"
      :types="types"
      :total="total"
      :loading="loading"
      @toggle="toggleFavorite"
      @select="selectSpecies"
    />
  </section>
</template>

<style scoped>
.list-page {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0.5rem;
  /* part of the bounded-height chain the list's window measures against */
  min-height: 0;
}
.local-status {
  margin: 0;
  color: dimgray;
  font-style: italic;
}
</style>
