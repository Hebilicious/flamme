<script setup lang="ts">
/**
 * The species page (`src/routes/[[id]]/+page.tsx` in the example), as `src/pages/[[id]].vue`.
 *
 * Its `Info` document is the colocated `[[id]]/+page.gql` next to it, which the route generator
 * finds and turns into the route's loader: the `[[id]]` segment is coerced from the URL's string to
 * the document's `$id: Int!` by name, with no call-site wiring (REQ-2). The `ToggleFavorite`
 * mutation is colocated as a `graphql()` tagged template and the layout's favourites query is a
 * `.gql` file, so both document surfaces of the app are exercised.
 *
 * The page's **second** document, `SpeciesTypes`, is a **route group**: `[[id]]/(types)/+page.gql`
 * with its own component, `[[id]]/(types)/+page.vue`, which this page renders through the
 * `SpeciesPanel`'s `types` slot (`<RouterView />`). The group's record nests inside this one at the
 * same URL and its loader is issued in the same navigation, so the two documents cost two requests
 * in one round trip; each component reads its own with `usePageQuery()` and neither can read the
 * other's.
 *
 * `usePageQuery()` takes **no argument**: it reads the loader of the page currently rendering from
 * vue-router's own route records, so this file names no document, no client and no variables. The
 * handle is `useQuery`'s, so the template renders, pages and refetches exactly as before, and the
 * loader's failed read arrives in the same `errors`.
 *
 * The star is the ordinary `useMutation`, and it is local-first because the app installed a local
 * store (`createFlamme({ local })` in `src/client.ts`): the write is queued durably, replayed when
 * connectivity returns, and the page shows one status banner while it waits. The component imports
 * nothing from `@flamme/local` to get that.
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';

import { usePageQuery } from '@flamme/router/auto';
import { isLoaded, useMutation } from '@flamme/vue';
import { RouterView, useRoute } from 'vue-router';
import { graphql, SpriteInfo, type Info$result } from '$flamme';

import { DEX_SIZE } from '../../shared/dex-search.js';
import { newestGeneration } from '../../shared/learnset.js';
import { selectedGeneration } from '../generation-filter.js';
import Container from '../components/Container.vue';
import { speciesIdOf } from '../species-id.js';
import type { MoveEntry } from '../species-types.js';
import { useDexNavigation } from '../dex-navigation.js';
import { clearDeviceMessage, clearDeviceMessages, setDeviceMessage } from '../device-message.js';
import { favoritePopping, withFavoriteFeedback } from '../favorite-feedback.js';
import { useSpeciesPrefetch } from '../prefetch.js';
import { preloadSprite } from '../sprite-preload.js';
import { useSpriteUrl } from '../sprite-url.js';
import { useSwipeNavigation } from '../use-swipe.js';
import ErrorPanel from '../components/ErrorPanel.vue';
import EvolutionChain from '../components/EvolutionChain.vue';
import MoveBrowser from '../components/MoveBrowser.vue';
import SpeciesPanel from '../components/SpeciesPanel.vue';

/**
 * The route id, for the child that renders the move page. It comes from the route itself, not from
 * a `props` function: the generated route record passes no props, because the id the page renders
 * is the id the loader already read (through the generator's coercion of `[[id]]`), so a second
 * prop would be a second source of truth.
 */
const route = useRoute();
const id = computed(() => speciesIdOf(route.params['id']));

/**
 * The route's `Info` read, sourced from the loader and therefore from the cache.
 *
 * The document no longer paginates its move connection: it reads the whole learnset in this one read
 * and the screen pages it in memory (see `moves`/`moveIndex` below). That is why this handle's
 * pagination surface is not used at all any more: a press that walked the connection would be a
 * request per move, which is what it used to be.
 *
 * `errors` is already the page's whole error surface: the loader's failure and this read's own
 * errors, merged and deduplicated by the composable.
 */
// The type argument is the record's own document: with a route group in the table the generated
// registry is a union of both records' data, and `usePageQuery()` picks its loader at runtime.
const query = usePageQuery<Info$result>();
const { data, errors, fetching, refetch } = query;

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


/** The star's own call, not the queue's state: `pending` here is true only from this click's call
 * until its outcome is known, and `errors` carries what the server said if the write was refused.
 * The queue-wide `pending` above counts entries waiting for a delivery pass, which is not what a
 * disabled control means.
 */
const { mutate, pending: favoritePending, errors: mutationErrors } = useMutation(toggleFavoriteDocument);
const mutationError = shallowRef<string | null>(null);

/**
 * What this screen has to report, published to the device's status strip rather than rendered above
 * the panels. A paragraph in the page's flow moved the whole screen by 67px every time a write was
 * refused or parked; the strip is always there and always the same height.
 */
watch(
  [mutationError, () => errors.value?.[0]?.message],
  () => {
    const refused = mutationError.value;
    const partial = errors.value?.[0]?.message ?? null;
    if (refused === null) {
      clearDeviceMessage('mutation');
    } else {
      setDeviceMessage({ id: 'mutation', testid: 'mutation-error', text: refused });
    }
    if (partial === null) {
      clearDeviceMessage('read');
    } else {
      setDeviceMessage({ id: 'read', testid: 'partial-warning', text: partial });
    }
  },
  { immediate: true },
);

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
 * The species' **whole** learnset, every generation of it, as the screen read it: `Info` selects the
 * connection without a window and without a `generation`, so every edge is here and paging is
 * arithmetic on this array.
 *
 * That is the fix for the version that read `moves(first: 1) @paginate`: every arrow press was a
 * round trip to the fixture (500ms of its own latency) and the moves past the first eight were not
 * in the dataset at all. A press now moves {@link moveIndex} and nothing else: no request, no
 * loading frame between the old move and the new one.
 */
const learnset = computed<readonly MoveEntry[]>(() =>
  (species.value?.moves.edges ?? []).flatMap((edge) => (edge.node === null ? [] : [edge.node])),
);

/**
 * The generation on screen: the chips' choice (`src/generation-filter.ts`, the same chips that filter
 * the dex list), or the newest generation the species appears in — the default the fixture API itself
 * answers with (`shared/learnset.ts`), so an untouched screen shows `3 / 48` for Bulbasaur rather
 * than the 86 moves the nine generations union to.
 *
 * A chosen generation the species is not in falls back to its newest: a learnset panel that shows
 * nothing is not a learnset, and 248 of the 1025 species were last printed before Gen 9.
 */
const generation = computed(() => {
  const chosen = selectedGeneration.value;
  if (chosen === null || !learnset.value.some((entry) => entry.generation === chosen)) {
    return newestGeneration(learnset.value);
  }
  return chosen;
});

/** The chosen generation's moves: one partition of the learnset, in the server's order. */
const moves = computed<readonly MoveEntry[]>(() =>
  learnset.value.filter((entry) => entry.generation === generation.value),
);

/**
 * The counter's denominator: the filtered list's own length.
 *
 * The connection's `totalCount` is not it any more. With no `generation` argument the server counts
 * every generation it holds, which is not the list the counter is counting; the counter follows the
 * generation chips, and so does this number.
 */
const moveTotal = computed(() => moves.value.length);

/** Where the reader is in that list. The page owns it, exactly as the connection handle used to. */
const moveIndex = ref(0);

/** The move on display, or `null` while the route's documents are in flight. */
const currentMove = computed<MoveEntry | null>(() => moves.value[moveIndex.value] ?? null);

/** The counter's numerator, 1-based and clamped so the readout can never say `0 / 47`. */
const movePosition = computed(() => Math.min(moveIndex.value + 1, Math.max(1, moveTotal.value)));

/** A different species or generation is a different list: the cursor starts at its first move. */
watch([id, generation], () => {
  moveIndex.value = 0;
});

/** A shorter list must not leave the cursor past its end. */
watch(moveTotal, (total) => {
  if (moveIndex.value > total - 1) {
    moveIndex.value = Math.max(0, total - 1);
  }
});

/** The arrows' two moves: local index arithmetic, no read. */
function showNextMove(): void {
  if (moveIndex.value < moveTotal.value - 1) {
    moveIndex.value += 1;
  }
}
function showPreviousMove(): void {
  if (moveIndex.value > 0) {
    moveIndex.value -= 1;
  }
}

/**
 * The species' own neighbours in the National Dex, and the transitions that carry the reader between
 * them. `id - 1`/`id + 1` are clamped to the dex, so neither the gesture nor the arrow keys can land
 * on the fixture's out-of-range error page. The links themselves are `MoveBrowser`'s existing
 * prev/next pair, and the arrows and the swipe both end up in the same wrapper.
 */
const navigation = useDexNavigation();
function goTo(next: number, direction: 'forward' | 'back'): void {
  if (next >= 1 && next <= DEX_SIZE) {
    void navigation.openSpecies(next, direction);
  }
}
function goPrevious(): void {
  goTo(id.value - 1, 'back');
}
function goNext(): void {
  goTo(id.value + 1, 'forward');
}

/** The swipe gesture: left for the next species, right for the previous one. */
const swipe = useSwipeNavigation({ next: goNext, previous: goPrevious });

/**
 * The species around this one are the ones the arrow keys, the swipe and the prev/next slabs open, so
 * their pages are warmed as soon as this screen is on display and their sprites are preloaded. A
 * warmed page is then a cache read with its bitmap already in memory: the move does no request, and
 * what the reader sees is the next screen with its sprite already painted, not a spinner.
 *
 * **One step each way is enough.** The warm is the route's own composed read (`prefetchRoute` in
 * `src/prefetch.ts`), and the read a navigation does is identical to it, so a reader who outruns the
 * warm does not pay for it: the navigation's loader joins the request already in flight and settles
 * on its first payload. The reach is one step because that is the species the next move opens; a
 * wider reach would only start requests earlier than the reader can ask for them.
 *
 * The sprite URL is **read back from the cache** once the prefetch has written it, not guessed from a
 * URL pattern: the composed document is what selects `sprites.front`, so the preload uses exactly the
 * URL the API answered with.
 */
const prefetchSpecies = useSpeciesPrefetch();
const spriteUrl = useSpriteUrl();

/** How many species either side of this one are warmed: the next move, and the last one. */
const WARM_REACH = 1;

/** `true` once this screen has been left: a preload that outlives it must not touch the client. */
const disposed = ref(false);

/** Warms one neighbour's page and then its sprite, in that order. */
async function warmNeighbour(neighbour: number): Promise<void> {
  await prefetchSpecies(neighbour);
  if (disposed.value) {
    return;
  }
  preloadSprite(spriteUrl({ parent: `${SpriteInfo.rootType}:${String(neighbour)}`, variables: {} }));
}

watch(
  id,
  (current) => {
    for (let step = 1; step <= WARM_REACH; step += 1) {
      for (const neighbour of [current - step, current + step]) {
        if (neighbour >= 1 && neighbour <= DEX_SIZE) {
          void warmNeighbour(neighbour);
        }
      }
    }
  },
  { immediate: true },
);

/**
 * The species on screen is already being displayed, so its own bitmap is only preloaded for the
 * *next* screen: the neighbour preloads above cover the species either side, and this covers the
 * current one when it arrives, which is what keeps a swap from landing on an empty panel.
 */
watch(
  () => (species.value === null ? null : `${SpriteInfo.rootType}:${String(species.value.id)}`),
  (parent) => {
    if (parent !== null) {
      preloadSprite(spriteUrl({ parent, variables: {} }));
    }
  },
  { immediate: true },
);

/** The arrow keys are the gesture's keyboard equivalent, not a second feature. */
function onKeydown(event: KeyboardEvent): void {
  const target = event.target;
  const typing =
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable);
  if (typing || event.metaKey || event.ctrlKey || event.altKey) {
    return;
  }
  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    goPrevious();
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    goNext();
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown);
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  disposed.value = true;
  // the device outlives this screen: its messages must not
  clearDeviceMessages();
});

/**
 * Nothing on this screen is named for a view transition.
 *
 * The hero slot used to carry the app's one slot name, paired with the activated list row's sprite.
 * That pairing is gone (`src/styles.css`): every dex → species move is the same transition whatever
 * the trigger was, and the hero's geometry is the same pending and loaded (`.species-sprite` is a
 * fixed 10.5rem box in a fixed panel), so there is nothing left for a name to pair.
 */
const starPopping = computed(() => favoritePopping(species.value?.id));

/**
 * Writes one favourite state. Both the star's click and its right-click come through here, so the
 * two carry the same optimistic payload, the same local-first queueing and the same star feedback.
 *
 * The optimistic payload writes `favorite` into a cache layer before anything is sent, so the star
 * turns immediately; the mutation's `...FavoriteSpecies_toggle` spread updates the `FavoriteSpecies`
 * list in the same layer, which is why the bar needs no refetch (§8.5).
 *
 * Because the app is local-first, this call queues the write durably: the star survives a reload
 * while offline and is replayed in order when the server is reachable again. A GraphQL rejection
 * parks the entry instead of rejecting the call, so the server's reason arrives in `errors` and the
 * queue-wide `pending` (the banner's count) keeps the entry visible until the app resolves it.
 */
async function writeFavorite(speciesId: number, favorite: boolean): Promise<void> {
  mutationError.value = null;
  // the star's own feedback: the pop keyframe on that one button, nothing document-wide
  await withFavoriteFeedback(speciesId, () =>
    mutate({
      variables: { id: speciesId },
      optimistic: { toggleFavorite: { species: { id: speciesId, favorite } } },
    }),
  );
  mutationError.value = mutationErrors.value?.[0]?.message ?? null;
}

/** Flips the star. */
async function toggleFavorite(): Promise<void> {
  const current = species.value;
  if (current === null) {
    return;
  }
  await writeFavorite(current.id, !current.favorite);
}

/** Right-click on a filled star: the same write, one direction. Nothing to remove on an empty one. */
async function removeFavorite(): Promise<void> {
  const current = species.value;
  if (current === null || !current.favorite) {
    return;
  }
  await writeFavorite(current.id, false);
}
</script>

<template>
  <ErrorPanel v-if="failed" :errors="errors ?? []" :retry="refetch" />
  <!-- The swipe handlers live on the page, not on a panel: the gesture is the page's, and it has to
       work wherever the finger lands. -->
  <Container v-else @touchstart.passive="swipe.onTouchStart" @touchend="swipe.onTouchEnd">
    <SpeciesPanel
      :species="species"
      :loading="loading"
      :favorite-pending="favoritePending"
      :star-popping="starPopping"
      @toggle="toggleFavorite"
      @remove="removeFavorite"
    >
      <!-- The route group's section: `(types)/+page.vue` renders its own document here. -->
      <template #types><RouterView /></template>
    </SpeciesPanel>

    <MoveBrowser
      :id="id"
      :move="currentMove"
      :position="movePosition"
      :total="moveTotal"
      :loading="loading"
      @next="showNextMove"
      @previous="showPreviousMove"
    >
      <!-- The defer boundary's own state travels with the chain: the right panel is where it lives. -->
      <template #chain><EvolutionChain :species="species" :result="query" /></template>
    </MoveBrowser>
  </Container>
</template>

<style scoped>
/*
 * There is no status paragraph here. What this screen has to report (a refused write, a partial
 * read) is published to the device's status strip (`src/device-message.ts`), which is always
 * rendered at a fixed height. A `<p>` in this flow moved both panels by 67px whenever it appeared;
 * the strip changes a word instead.
 */
</style>
