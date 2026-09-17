<script setup lang="ts">
/**
 * The species page (`src/routes/[[id]]/+page.tsx` in the example), as `src/pages/[[id]].vue`.
 *
 * Its `Info` document is the colocated `[[id]]/+page.gql` next to it, which the route generator
 * finds and turns into the route's loader: the `[[id]]` segment is coerced from the URL's string to
 * the document's `$id: Int!` by name, with no call-site wiring (REQ-2). The layout's favourites query
 * is a `.gql` file and the favourite **write** is a `graphql()` tagged template in
 * `src/favorite-write.ts` (one idempotent `setFavorite` per direction, shared with the list and the
 * drawer), so both document surfaces of the app are exercised.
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
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import { usePageQuery } from '@flamme/router/auto';
import { isLoaded } from '@flamme/vue';
import { RouterView, useRoute, useRouter } from 'vue-router';
import { SpriteInfo, type Info$result } from '$flamme';

import { DEX_SIZE } from '../../shared/dex-search.js';
import {
  effectiveGeneration,
  generationFromQuery,
  GENERATION_QUERY_KEY,
  toggledGeneration,
  withGeneration,
} from '../generation-filter.js';
import { rememberSpecies } from '../last-species.js';
import { sameQuery } from '../query-value.js';
import Container from '../components/Container.vue';
import { speciesIdOf } from '../species-id.js';
import { useDexNavigation } from '../dex-navigation.js';
import { clearDeviceMessage, clearDeviceMessages, setDeviceMessage } from '../device-message.js';
import { favoritePopping } from '../favorite-feedback.js';
import {
  favoriteBusy,
  favoriteFailure,
  favoriteValue,
  reconcileFavorite,
} from '../favorite-machine.js';
import { useFavoriteWrite } from '../favorite-write.js';
import { useSpeciesWarm } from '../prefetch.js';
import { preloadSprite } from '../sprite-preload.js';
import { useSpriteUrl } from '../sprite-url.js';
import { useSwipeNavigation } from '../use-swipe.js';
import type { MoveEntry } from '../species-types.js';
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
const router = useRouter();
const id = computed(() => speciesIdOf(route.params['id']));

/**
 * The generation the URL asks for, before any fallback, and the one the screen shows.
 *
 * The choice is **URL state** (`/:id?gen=1`, `src/generation-filter.ts`), so a species screen can be
 * pasted, shared and reloaded with its learnset intact, and the history walks the generations the
 * reader actually chose. The fallback is the same rule as before: a species with no learnset in the
 * chosen generation shows its newest, and the chips render that effective generation so the fallback
 * is visible rather than silent.
 */
const chosenGeneration = computed(() => generationFromQuery(route.query[GENERATION_QUERY_KEY]));

/**
 * Remembers this species as the one the lid's `species` slab reopens (`src/last-species.ts`), on mount
 * and on every move to another species. An id the dex cannot open is refused there, so an
 * out-of-range URL does not become the slab's destination.
 */
watch(id, rememberSpecies, { immediate: true });

/**
 * The chips' press: the same toggle as before (choosing the chosen generation clears it), written to
 * the URL as a **discrete** choice, so Back steps between the learnsets the reader looked at.
 */
function selectGeneration(pressed: number): void {
  const query = withGeneration(route.query, toggledGeneration(chosenGeneration.value, pressed));
  if (!sameQuery(route.query, query)) {
    void router.push({ query });
  }
}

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

/**
 * What this screen has to report about its **read**, published to the device's status strip rather
 * than rendered above the panels. A paragraph in the page's flow moved the whole screen by 67px
 * every time a read came back partial; the strip is always there and always the same height. A
 * refused **write** is reported to the same strip by `src/favorite-write.ts`.
 */
watch(
  () => errors.value?.[0]?.message,
  (partial) => {
    if (partial === undefined) {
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

/**
 * The star, from the **favourite state machine** rather than from `species.favorite`.
 *
 * The write lives in `src/favorite-write.ts` (one idempotent `setFavorite` per direction, one path
 * through the local store's own mutate), and the value the star renders, its disabled state and its
 * parked failure all come from the machine (`src/favorite-machine.ts`). The read below is only a
 * **reconcile** input: it seeds the machine and, once the machine has an opinion, it cannot overwrite
 * it — which is what stops a stale `favorite: false` read from untoggling a star the drawer shows.
 */
const favoriteWrite = useFavoriteWrite();

/** The value the star renders: the machine's, or this screen's read while the machine has no entry. */
const favorite = computed(() => favoriteValue(id.value, species.value?.favorite ?? false));
const favoriteIsBusy = computed(() => favoriteBusy(id.value));
const favoriteHasFailed = computed(() => favoriteFailure(id.value) !== null);

/** The **reconcile** transition: every answer this screen reads seeds the machine. */
watch(
  () => (species.value === null ? null : ([species.value.id, species.value.favorite] as const)),
  (answer) => {
    if (answer !== null) {
      reconcileFavorite(answer[0], answer[1]);
    }
  },
  { immediate: true },
);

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
 * The generation on screen: the URL's choice, or the newest generation the species appears in — the
 * default the fixture API itself answers with (`shared/learnset.ts`), so an untouched screen shows
 * `1 / 48` for Bulbasaur rather than the 86 moves the nine generations union to.
 *
 * A chosen generation the species is not in falls back to its newest: a learnset panel that shows
 * nothing is not a learnset, and 248 of the 1025 species were last printed before Gen 9. The chips
 * render this effective generation, so the fallback is visible rather than silent. The fallback rule
 * itself lives in `src/generation-filter.ts`, next to the key it reads, because the dex list needs the
 * same rule read against its own chips.
 */
const generation = computed(() => effectiveGeneration(chosenGeneration.value, learnset.value));

/** The chosen generation's moves: one partition of the learnset, in the server's order. */
const moves = computed<readonly MoveEntry[]>(() =>
  learnset.value.filter((entry) => entry.generation === generation.value),
);

/**
 * The generations this species has a learnset in, for the moves panel's chips: the partitions the one
 * read answered with, in order. The dex list's chips are the generations the *dex* covers; these are
 * the species' own, because a species' learnset only has the games it appears in.
 */
const generations = computed<readonly number[]>(() => [
  ...new Set(learnset.value.map((entry) => entry.generation)),
].toSorted((left, right) => left - right));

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
 * The sprite URL is **read back from the cache** once the page's read has written it, not guessed from
 * a URL pattern: the composed document is what selects `sprites.front`, so the preload uses exactly the
 * URL the API answered with. `useSpeciesWarm` is that pair (`src/prefetch.ts`), and it is what the
 * neighbours, the chain entries and the slabs all use, so the sprite of the screen the reader is about
 * to open is decoded **before** the press rather than fetched after it.
 */
const warmSpecies = useSpeciesWarm();
const spriteUrl = useSpriteUrl();

/** How many species either side of this one are warmed: the next move, and the last one. */
const WARM_REACH = 1;

watch(
  id,
  (current) => {
    for (let step = 1; step <= WARM_REACH; step += 1) {
      for (const neighbour of [current - step, current + step]) {
        if (neighbour >= 1 && neighbour <= DEX_SIZE) {
          void warmSpecies(neighbour);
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
 *
 * The **evolution chain's** forms warm their own sprites from `SpeciesPreview.vue`: the chain is a
 * deferred field of this document, so the page never holds a form's own `SpriteInfo` reference, and
 * the entry that renders it is the one place that does.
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
  // the device outlives this screen: its messages must not
  clearDeviceMessages();
});

/**
 * The hero is this screen's **one named element** for a view transition (`HERO_TRANSITION_NAME`, bound
 * in `SpeciesPanel.vue`, `src/view-transition.ts`), and the destination is the only side that names
 * anything: a list row names no source, so no trigger has a box to travel from. Its geometry is the
 * same pending and loaded (`.species-sprite` is a fixed 10.5rem box in a fixed panel), which is what
 * makes the name safe while the read is still in flight.
 */
const starPopping = computed(() => favoritePopping(species.value?.id));

/**
 * Writes one favourite state. Both the star's click and its right-click come through here, so the
 * two carry the same machine transition, the same optimistic payload and the same star feedback.
 *
 * The optimistic value lives in **the machine** (`src/favorite-machine.ts`), which is also what the
 * drawer's membership is derived from: the write itself only applies the cache layer. The write is
 * idempotent (`setFavorite(id, favorite)`, `src/favorite-write.ts`), so a duplicated or replayed one
 * cannot invert the star, and a refusal parks the reader's intent with a retry rather than flipping
 * the star back.
 */
async function writeFavorite(speciesId: number, next: boolean): Promise<void> {
  await favoriteWrite.write(speciesId, next);
}

/** Flips the star. */
async function toggleFavorite(): Promise<void> {
  if (species.value === null) {
    return;
  }
  await writeFavorite(species.value.id, !favorite.value);
}

/** Right-click on a filled star: the same write, one direction. Nothing to remove on an empty one. */
async function removeFavorite(): Promise<void> {
  if (species.value === null || !favorite.value) {
    return;
  }
  await writeFavorite(species.value.id, false);
}

/** The parked write, sent again from the panel's retry control. */
async function retryFavorite(): Promise<void> {
  if (species.value !== null) {
    await favoriteWrite.retry(species.value.id);
  }
}
</script>

<template>
  <ErrorPanel v-if="failed" :errors="errors ?? []" :retry="refetch" />
  <!-- The swipe handlers live on the page, not on a panel: the gesture is the page's, and it has to
       work wherever the finger lands. -->
  <Container v-else :data-species-id="id" @touchstart.passive="swipe.onTouchStart" @touchend="swipe.onTouchEnd">
    <SpeciesPanel
      :species="species"
      :loading="loading"
      :favorite="favorite"
      :favorite-busy="favoriteIsBusy"
      :favorite-failed="favoriteHasFailed"
      :star-popping="starPopping"
      @toggle="toggleFavorite"
      @remove="removeFavorite"
      @retry="retryFavorite"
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
      :generations="generations"
      :generation="generation"
      :species-generation="chosenGeneration"
      @select-generation="selectGeneration"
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
