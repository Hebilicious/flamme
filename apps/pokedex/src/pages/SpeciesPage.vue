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
 * not typed by itself, so the document name is imported from `$flamme` as well: that import is
 * what the transform reuses and what gives `useQuery` its generated types (spec §9.3, §14.2
 * row 31). The `ToggleFavorite` mutation is colocated as a `graphql()` tagged template, and the
 * layout's favourites query is a `.gql` file, so all three document surfaces are exercised.
 *
 * The page declares **no** query of its own: `useRouteQuery(loader)` renders the read the route's
 * loader owns (REQ-1). The document, the variables (the route's `[[id]]` segment) and the policy live
 * in `src/loaders.ts`; the handle below is `useQuery`'s handle, so the template renders, pages and
 * refetches exactly as before, and the loader's failed read arrives in the same `errors`.
 */
import { computed, shallowRef } from 'vue';

import { useRouteQuery } from '@flamme/router';
import { isLoaded, useMutation } from '@flamme/vue';
import { graphql } from '$flamme';

import Container from '../components/Container.vue';
import ErrorPanel from '../components/ErrorPanel.vue';
import MoveBrowser from '../components/MoveBrowser.vue';
import SpeciesPanel from '../components/SpeciesPanel.vue';
import { useAppLoaders } from '../loaders.js';

const props = defineProps<{ readonly id: number }>();

/**
 * The route's `Info` read, sourced from the loader and therefore from the cache. Paging is the
 * handle's own surface (`loadNextPage`/`loadPreviousPage` plus `loadingNextPage`/
 * `loadingPreviousPage` and `hasNextPage`/`hasPreviousPage`), exactly as spec §8.3 documents it; the
 * app keeps no cursor state of its own.
 *
 * `errors` is already the page's whole error surface: the loader's failure and this read's own
 * errors, merged and deduplicated by the composable.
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
} = useRouteQuery(useAppLoaders().info);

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

/** The error row of §12.3: no data, no request in flight, and at least one error. */
const failed = computed(
  () => species.value === null && !fetching.value && (errors.value?.length ?? 0) > 0,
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
  <ErrorPanel v-if="failed" :errors="errors ?? []" :retry="refetch" />
  <Container v-else>
    <p v-if="mutationError" class="warning" data-testid="mutation-error">{{ mutationError }}</p>
    <p v-else-if="(errors?.length ?? 0) > 0" class="warning" data-testid="partial-warning">
      {{ errors?.[0]?.message }}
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
