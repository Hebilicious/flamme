<gql>
	query Info($id: Int! = 1) @loading {
		species(id: $id, delay: 500) {
			id
			pokedexNumber
			name
			flavor_text
			favorite
			...SpriteInfo
			evolution_chain @loading(count: 3) {
				id
				...SpeciesPreview
			}
			moves(first: 1) @paginate(mode: SinglePage) {
				edges @loading(count: 1) {
					node {
						learned_at
						method
						move {
							name
							accuracy
							power
							pp
							type
						}
						...MoveDisplay
					}
				}
				pageInfo {
					hasNextPage
					hasPreviousPage
				}
			}
		}
	}
</gql>

<script setup lang="ts">
/**
 * The species page (`src/routes/[[id]]/+page.tsx` in the example).
 *
 * Its `Info` document is an SFC gql block (the Vize-native surface). Such a block is compiled but
 * not typed by itself, so the document name is imported from `$houdini-vue` as well: that import is
 * what the transform reuses and what gives `useQuery` its generated types (spec §9.3, §14.2
 * row 31). The `ToggleFavorite` mutation is colocated as a `graphql()` tagged template, and the
 * layout's favourites query is a `.gql` file, so all three document surfaces are exercised.
 */
import { computed, shallowRef } from 'vue';
import { useRoute } from 'vue-router';

import type { GraphQLResponseError } from '@houdini-vue/runtime';
import { QueryLoaderError } from '@houdini-vue/router';
import { isLoaded, useMutation, useQuery } from '@houdini-vue/vue';
import { Info, graphql } from '$houdini-vue';

import Container from '../components/Container.vue';
import ErrorPanel from '../components/ErrorPanel.vue';
import MoveBrowser from '../components/MoveBrowser.vue';
import SpeciesPanel from '../components/SpeciesPanel.vue';

const props = defineProps<{ readonly id: number }>();

/**
 * Paging is the query handle's own surface (`loadNextPage`/`loadPreviousPage` plus
 * `loadingNextPage`/`loadingPreviousPage` and `hasNextPage`/`hasPreviousPage`), exactly as spec §8.3
 * documents it. The app keeps no cursor state of its own.
 */
const {
  data,
  errors,
  fetching,
  refetch,
  hasNextPage,
  hasPreviousPage,
  loadingNextPage,
  loadingPreviousPage,
  loadNextPage,
  loadPreviousPage,
} = useQuery(Info, () => ({ id: props.id }));

const toggleFavoriteDocument = graphql(`
	mutation ToggleFavorite($id: Int!) {
		toggleFavorite(id: $id) {
			species {
				id
				favorite
				...FavoriteSpecies_toggle
			}
		}
	}
`);

const { mutate, pending } = useMutation(toggleFavoriteDocument);
const mutationError = shallowRef<string | null>(null);

/** `isLoaded` removes the loading frame, so the panels only ever see readable fields (§8.3). */
const species = computed(() => {
  const value = data.value?.species ?? null;
  return value !== null && isLoaded(value) ? value : null;
});

/**
 * The route's `Info` loader owns this page's first read (REQ-4.1): its request marks the shared
 * `(Info, variables)` store started, so this handle's `useQuery` never sends a second time and a
 * *failed* navigation read lives on the loader instead. Reading the loader's handle once here (in
 * setup, where its injection context exists) merges that failure into the error view; data still
 * renders from the handle above.
 */
const routeLoader = useRoute().meta.loaders?.[0];
const loaderHandle = routeLoader === undefined ? undefined : routeLoader();
const loaderErrors = computed<readonly GraphQLResponseError[]>(() => {
  const error: unknown = loaderHandle?.error.value;
  return error instanceof QueryLoaderError ? error.errors : [];
});

/** Every error the page renders: this handle's own, plus the route loader's failed read. */
const pageErrors = computed<readonly GraphQLResponseError[]>(() => [
  ...(errors.value ?? []),
  ...loaderErrors.value,
]);

/** The error row of §12.3: no data, no request in flight, and at least one error. */
const failed = computed(
  () => species.value === null && !fetching.value && pageErrors.value.length > 0,
);

/** Shimmer state: no readable species and no error to show. */
const loading = computed(() => species.value === null && !failed.value);

/**
 * Flips the star. The optimistic payload writes `favorite` into the cache layer before the request,
 * so the star turns immediately; the mutation's `...FavoriteSpecies_toggle` spread updates the
 * `FavoriteSpecies` list in the same layer, which is why the bar needs no refetch (§8.5).
 */
async function toggleFavorite(): Promise<void> {
  const current = species.value;
  if (current === null) {
    return;
  }
  mutationError.value = null;
  try {
    await mutate({
      variables: { id: current.id },
      optimistic: {
        toggleFavorite: { species: { id: current.id, favorite: !current.favorite } },
      },
    });
  } catch (error) {
    mutationError.value =
      error instanceof Error ? error.message : 'the favourite could not be saved';
  }
}
</script>

<template>
  <ErrorPanel v-if="failed" :errors="pageErrors" :retry="refetch" />
  <Container v-else>
    <p v-if="mutationError" class="warning" data-testid="mutation-error">{{ mutationError }}</p>
    <p v-else-if="pageErrors.length > 0" class="warning" data-testid="partial-warning">
      {{ pageErrors[0]?.message }}
    </p>

    <SpeciesPanel
      :species="species"
      :loading="loading"
      :favorite-pending="pending"
      @toggle="toggleFavorite"
    />

    <MoveBrowser
      :id="props.id"
      :species="species"
      :loading="loading"
      :has-next-page="hasNextPage"
      :has-previous-page="hasPreviousPage"
      :loading-next-page="loadingNextPage"
      :loading-previous-page="loadingPreviousPage"
      @next="loadNextPage()"
      @previous="loadPreviousPage()"
    />
  </Container>
</template>

<style scoped>
.warning {
  flex-basis: 100%;
  color: darkorange;
}
</style>
