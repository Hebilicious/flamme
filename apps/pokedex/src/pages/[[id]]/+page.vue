<script setup vapor lang="ts">
/**
 * The species page (`src/routes/[[id]]/+page.tsx` in the example), as `src/pages/[[id]]/+page.vue`.
 *
 * Its `Info` document is the colocated `[[id]]/+page.gql` next to it, which the route generator
 * finds and turns into the route's loader: the `[[id]]` segment is coerced from the URL's string to
 * the document's `$id: Int!` by name, with no call-site wiring (REQ-2). The layout's favourites query
 * is a `.gql` file and the favourite **write** is a `graphql()` tagged template in
 * `src/favorite-write.ts` (one idempotent `setFavorite` per direction, shared with the list and the
 * drawer), so both document surfaces of the app are exercised.
 *
 * The species' **types** row is a **fragment**, not a second document: `SpeciesTypes` is declared
 * next to the component that paints it (`src/components/SpeciesTypes.vue`), spread into this page's
 * own `[[id]]/+page.gql` (`...SpeciesTypes`), and read there with `useFragment`. It arrives with the
 * payload this screen paints, in the same frame, and this page hands it the same gate-held species it
 * hands every other panel, so the chips cannot land on a frame of their own.
 *
 * `useScreenQuery()` takes **no argument** either: it is `usePageQuery` plus the registration with
 * the gate, it reads the loader of the page currently rendering from vue-router's own route records,
 * so this file names no document, no client and no variables. The handle is `useQuery`'s, so the
 * template renders, pages and refetches exactly as before, and the loader's failed read arrives in
 * the same `errors`.
 *
 * **One read, one paint.** The document selects everything this screen paints (species, flavour,
 * sprite, evolution chain, the whole learnset, and the types through the `SpeciesTypes` fragment)
 * with no `delay` and no `@defer`, and the screen renders its pending state until that one read has
 * settled and the bitmaps it paints are decoded ({@link loading}), so the screen cannot assemble
 * itself in stages in front of the reader.
 *
 * The star is the ordinary `useMutation`, and it is local-first because the app installed a local
 * store (`createFlamme({ local })` in `src/client.ts`): the write is queued durably, replayed when
 * connectivity returns, and the page shows one status banner while it waits. The component imports
 * nothing from `@flamme-graphql/local` to get that.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import { isLoaded } from '@flamme-graphql/vue';
import { useRoute, useRouter } from 'vue-router';
import Info from './+page.gql';

import { artworkUrl, GENERATION_GAMES } from '../../../data/extended.js';
import { DEX_SIZE, formatDexNumber } from '../../../shared/dex-search.js';
import { provideScreenGate, useScreenQuery } from '../../screen-gate.js';
import {
  effectiveGeneration,
  generationFromQuery,
  GENERATION_QUERY_KEY,
  toggledGeneration,
  withGeneration,
} from '../../generation-filter.js';
import { rememberSpecies } from '../../last-species.js';
import { queryValue, sameQuery } from '../../query-value.js';
import { useFlammeTelemetry } from '../../telemetry.js';
import StatsCalculator from '../../components/StatsCalculator.vue';
import DossierFieldGuide from '../../components/DossierFieldGuide.vue';
import PokedexEntries from '../../components/PokedexEntries.vue';
import { prefersReducedMotion, viewTransitionInFlight } from '../../view-transition.js';
import TypeDefenseMatrix from '../../components/TypeDefenseMatrix.vue';
import InstrumentIcon from '../../components/InstrumentIcon.vue';
import RouteIndicator from '../../components/RouteIndicator.vue';
import SpeciesNavigation from '../../components/SpeciesNavigation.vue';
import TeamToggle from '../../components/TeamToggle.vue';
import TypeBadge from '../../components/TypeBadge.vue';
import { speciesIdOf } from '../../species-id.js';
import { useDexNavigation } from '../../dex-navigation.js';
import { clearDeviceMessage, clearDeviceMessages, setDeviceMessage } from '../../device-message.js';
import { favoritePopping } from '../../favorite-feedback.js';
import {
  favoriteBusy,
  favoriteFailure,
  favoriteValue,
  reconcileFavorite,
} from '../../favorite-machine.js';
import { useFavoriteWrite } from '../../favorite-write.js';
import { canWarmSpecies, useSpeciesWarm } from '../../prefetch.js';
import { specimenView } from '../../species-path.js';
import { decodeSprite, decodedSprite, preloadSprite } from '../../sprite-preload.js';
import { spriteRecordId, useSpriteUrl } from '../../components/Sprite/sprite-url.js';
import { useSwipeNavigation } from '../../use-swipe.js';
import type { MoveEntry } from '../../species-types.js';
import ErrorPanel from '../../components/ErrorPanel.vue';
import EvolutionChain from '../../components/EvolutionChain.vue';
import MoveBrowser from '../../components/MoveBrowser.vue';
import SpeciesPanel from '../../components/SpeciesPanel.vue';
import SpeciesTypes from '../../components/SpeciesTypes/SpeciesTypes.vue';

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
 * The screen's ready gate, provided here and read by every component that paints
 * (`src/screen-gate.ts`). It is created before the reads below register with it.
 */
const screen = provideScreenGate();
const screenReady = screen.ready;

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

const query = useScreenQuery(Info);
const { data, errors, fetching, refetch } = query;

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
 * The species the screen **paints**, which is the one above only while the gate is open.
 *
 * The read can answer a frame before the screen can be painted whole (the types are in the same
 * payload, but the chain's bitmaps have to be decoded), and rendering from `species` directly is
 * exactly how a screen assembles itself in front of the reader: the move rows and the count
 * paint from the learnset, so they landed a frame before the nameplate they belong to. Every value
 * below that feeds a pixel comes from this one instead, so the screen has a single source of "what
 * may be painted" and a single frame in which it becomes true.
 *
 * It is deliberately not the source of the **warms**: the sprites are preloaded and decoded from
 * `species` as soon as the read answers, because those decodes are what the gate is waiting for.
 */
const shown = computed(() => (screenReady.value ? species.value : null));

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
const favorite = computed(() => favoriteValue(id.value, shown.value?.favorite ?? false));
const favoriteIsBusy = computed(() => favoriteBusy(id.value));
const favoriteHasFailed = computed(() => favoriteFailure(id.value) !== null);

watch(
  () => (shown.value === null ? null : ([shown.value.id, shown.value.favorite] as const)),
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

/** Shimmer state: no readable species and no error to show, or a read the screen paints from that
 * has not settled yet. The gate holds the pending screen while the read is on its way and while the
 * bitmaps are decoded, so the species, its flavour, its types and its chain never land in different
 * frames. */
const loading = computed(() => !screenReady.value || (species.value === null && !failed.value));

const learnset = computed<readonly MoveEntry[]>(() =>
  (shown.value?.moves.edges ?? []).flatMap((edge) => (edge.node === null ? [] : [edge.node])),
);

/**
 * The generation on screen: the URL's choice, or the newest generation the species appears in — the
 * default the fixture API itself answers with (`shared/learnset.ts`), so an untouched screen shows
 * `48 moves` for Bulbasaur rather than the 86 moves the nine generations union to.
 *
 * A chosen generation the species is not in falls back to its newest: a learnset panel that shows
 * nothing is not a learnset, and 248 of the 1025 species were last printed before Gen 9. The chips
 * render this effective generation, so the fallback is visible rather than silent. The fallback rule
 * itself lives in `src/generation-filter.ts`, next to the key it reads, because the dex list needs the
 * same rule read against its own chips.
 */
const linkedMove = computed(() => queryValue(route.query['move']));
const generation = computed(() => {
  const relevant =
    linkedMove.value && chosenGeneration.value === null
      ? learnset.value.filter((entry) => entry.move.slug === linkedMove.value)
      : [];
  return effectiveGeneration(chosenGeneration.value, relevant.length ? relevant : learnset.value);
});

/** The chosen generation's moves: one partition of the learnset, in the server's order. */
const generationMoves = computed(() =>
  learnset.value.filter((entry) => entry.generation === generation.value),
);
const games = computed(() => {
  const available = new Map<string, string>();
  for (const entry of generationMoves.value) {
    entry.gameCodes.forEach((code, index) => available.set(code, entry.games[index] ?? code));
  }
  const order = GENERATION_GAMES[generation.value ?? 0]?.map(({ short }) => short) ?? [];
  return [...available].toSorted(([a], [b]) => order.indexOf(a) - order.indexOf(b));
});
const game = ref('');
watch(
  [id, generation],
  () => {
    const saved = router.options.history.state['learnset'];
    game.value =
      saved &&
      typeof saved === 'object' &&
      !Array.isArray(saved) &&
      saved['id'] === id.value &&
      saved['generation'] === generation.value
        ? (games.value.find(([code]) => code === saved['game'])?.[0] ?? '')
        : '';
  },
  { immediate: true },
);
const moves = computed(() =>
  game.value
    ? generationMoves.value.filter((entry) => entry.gameCodes.includes(game.value))
    : generationMoves.value,
);

/**
 * The generations this species has a learnset in, for the moves panel's chips: the partitions the one
 * read answered with, in order. The dex list's chips are the generations the *dex* covers; these are
 * the species' own, because a species' learnset only has the games it appears in.
 */
const generations = computed<readonly number[]>(() =>
  [...new Set(learnset.value.map((entry) => entry.generation))].toSorted(
    (left, right) => left - right,
  ),
);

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

function warmNeighbours(current: number) {
  for (let step = 1; step <= WARM_REACH; step += 1) {
    for (const neighbour of [current - step, current + step]) {
      if (neighbour >= 1 && neighbour <= DEX_SIZE) void warmSpecies(neighbour);
    }
  }
}

watch(
  [id, () => route.query['shiny'], () => route.query['facing'], () => route.query['view']],
  ([current], [previous], onCleanup) => {
    if (previous !== undefined && Math.abs(current - previous) === 1 && canWarmSpecies()) {
      const { view, shiny } = specimenView(route.query);
      if (view === 'art' || view === 'card') {
        for (const step of [1, 2]) {
          const ahead = current + step * (current - previous);
          if (ahead >= 1 && ahead <= DEX_SIZE) preloadSprite(artworkUrl(ahead, shiny));
        }
      }
    }
    if (previous !== undefined && current !== previous && viewTransitionInFlight()) {
      const frame = requestAnimationFrame(() => warmNeighbours(current));
      onCleanup(() => cancelAnimationFrame(frame));
    } else warmNeighbours(current);
  },
  { immediate: true },
);

watch(
  () => (species.value === null ? null : spriteRecordId(species.value.id)),
  (parent) => {
    if (parent !== null) {
      preloadSprite(spriteUrl({ parent, variables: {} }));
    }
  },
  { immediate: true },
);

/**
 * The bitmaps this screen paints: the hero's own sprite and the three forms of the chain, as URLs.
 *
 * They are part of what the screen paints, so they are held with the rest of it. The hero plate is
 * the obvious one; the chain is the subtle one. `EvolutionChain` only swaps to a new species' forms
 * once their bitmaps are **decoded** (so the boxes never show a half-painted frame), which is one
 * frame after the data on a load whose chain was not warmed — the one part of the screen that could
 * still land late. Holding the same decoded question here means the chain's swap is already
 * satisfied when the payload lands, and the whole screen goes up in one frame.
 *
 * A screen whose sprites the warm already decoded (`useSpeciesWarm`, `src/prefetch.ts`: the reader's
 * own moves, a hovered row's page) waits for nothing here, which is why the reader's own presses stay
 * a cache read painted on the next frame.
 */
const paintedBitmaps = computed<readonly string[]>(() => {
  const current = species.value;
  if (current === null) {
    return [];
  }
  const urls: string[] = [];
  const hero = spriteUrl({ parent: spriteRecordId(current.id), variables: {} });
  if (hero !== null) {
    urls.push(hero);
  }
  for (const form of current.evolution_chain ?? []) {
    const url = spriteUrl(form[' $fragments'].SpriteInfo);
    if (url !== null && !urls.includes(url)) {
      urls.push(url);
    }
  }
  return urls;
});

/**
 * The bitmaps this screen has been told it can paint: the ones the registry already held, and the
 * ones whose fetch settled while the payload was landing.
 *
 * `decodedSprite` is the synchronous question and it is not reactive (the registry is a plain map), so
 * the answer is mirrored here as the promise settles. A URL whose file could not be read is settled
 * too: a broken sprite must not hold the screen pending forever.
 */
const readyBitmaps = ref<ReadonlySet<string>>(new Set());
const failedBitmaps = ref<ReadonlySet<string>>(new Set());

/** `true` once every bitmap this screen paints can be painted, or has failed to arrive. */
const bitmapsDecoded = computed(() =>
  paintedBitmaps.value.every((url) => readyBitmaps.value.has(url) || failedBitmaps.value.has(url)),
);

watch(
  paintedBitmaps,
  (urls) => {
    const held = urls.filter((url) => decodedSprite(url));
    if (held.length > 0) {
      readyBitmaps.value = new Set([...readyBitmaps.value, ...held]);
    }
    const missing = urls.filter((url) => !held.includes(url) && !failedBitmaps.value.has(url));
    if (missing.length === 0) {
      return;
    }
    for (const url of missing) {
      preloadSprite(url);
    }
    void Promise.all(missing.map((url) => decodeSprite(url))).then((results) => {
      const ready = new Set(readyBitmaps.value);
      const broken = new Set(failedBitmaps.value);
      for (const [index, decoded] of results.entries()) {
        const url = missing[index] ?? '';
        (decoded ? ready : broken).add(url);
      }
      readyBitmaps.value = ready;
      failedBitmaps.value = broken;
      return true;
    });
  },
  { immediate: true, flush: 'sync' },
);

screen.register(() => bitmapsDecoded.value);

/** The arrow keys are the gesture's keyboard equivalent, not a second feature. */
function onKeydown(event: KeyboardEvent): void {
  const target = event.target;
  const typing =
    target instanceof HTMLInputElement ||
    target instanceof HTMLSelectElement ||
    event.defaultPrevented ||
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
  clearDeviceMessages();
});

const starPopping = computed(() => favoritePopping(shown.value?.id));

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
  if (shown.value === null) {
    return;
  }
  await writeFavorite(shown.value.id, !favorite.value);
}

/** Right-click on a filled star: the same write, one direction. Nothing to remove on an empty one. */
async function removeFavorite(): Promise<void> {
  if (shown.value === null || !favorite.value) {
    return;
  }
  await writeFavorite(shown.value.id, false);
}

/** The parked write, sent again from the panel's retry control. */
async function retryFavorite(): Promise<void> {
  if (shown.value !== null) {
    await favoriteWrite.retry(shown.value.id);
  }
}

const { activeType, activeSecondaryType } = useFlammeTelemetry();
const types = computed(() =>
  activeSecondaryType.value ? [activeType.value, activeSecondaryType.value] : [activeType.value],
);
const chapters = ['Overview', 'Entries', 'Defense', 'Evolution', 'Moves'];
const selected = ref('Overview');
const stuck = ref(false);
const focused = ref(false);
function holdFocus({ target }: FocusEvent) {
  focused.value =
    target instanceof Element && !target.closest('.jump') && target.matches(':focus-visible');
}
function jump(to: string, smooth = false) {
  const chapter = document.getElementById(to.toLowerCase());
  chapter?.scrollIntoView?.({
    block: 'start',
    behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'instant',
  });
  chapter?.focus({ preventScroll: true });
  selected.value = to;
}
function trackSection() {
  const viewport = document.getElementById('screen');
  if (!viewport) return;
  const top = viewport.getBoundingClientRect().top;
  const bar = viewport.querySelector('.specimen-bar');
  stuck.value = !!bar && viewport.scrollTop > 0 && bar.getBoundingClientRect().top <= top + 1;
  if (!bar || !stuck.value) {
    selected.value = 'Overview';
    return;
  }
  if (viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 1) {
    selected.value = 'Moves';
    return;
  }
  const edge = top + bar.clientHeight + 18;
  selected.value =
    chapters.findLast(
      (name) =>
        (document.getElementById(name.toLowerCase())?.getBoundingClientRect().top ?? Infinity) <=
        edge,
    ) ?? 'Overview';
}
watch(id, () => {
  selected.value = 'Overview';
  stuck.value = false;
});
onMounted(() => {
  document.getElementById('screen')?.addEventListener('scroll', trackSection, { passive: true });
  window.addEventListener('resize', trackSection);
});
onBeforeUnmount(() => {
  document.getElementById('screen')?.removeEventListener('scroll', trackSection);
  window.removeEventListener('resize', trackSection);
});
</script>

<template>
  <ErrorPanel v-if="failed" :errors="errors ?? []" :retry="refetch" />
  <div
    v-else
    class="container dossier"
    id="move-panel"
    :data-species-id="id"
    @touchstart.passive="swipe.onTouchStart"
    @touchend="swipe.onTouchEnd"
  >
    <SpeciesPanel
      :id="id"
      :species="shown"
      :loading="loading"
      :favorite="favorite"
      :favorite-busy="favoriteIsBusy"
      :favorite-failed="favoriteHasFailed"
      :star-popping="starPopping"
      :species-generation="chosenGeneration"
      @toggle="toggleFavorite"
      @remove="removeFavorite"
      @retry="retryFavorite"
      @entries="jump('Entries', $event)"
    >
      <template #types><SpeciesTypes :species="shown" /></template>
    </SpeciesPanel>

    <div
      class="bar-anchor rail chapter-rail specimen-bar"
      :class="{ stuck: stuck || focused }"
      @focusin="holdFocus"
      @focusout="focused = false"
    >
      <template v-if="shown">
        <div class="identity">
          <img :src="'/sprites/' + id + '.png'" alt="" width="48" height="48" />
          <div class="identity-text">
            <span>{{ formatDexNumber(id) }}</span>
            <strong>{{ shown.name }}</strong>
          </div>
          <div class="types">
            <TypeBadge v-for="type in types" :key="type" :type="type" />
          </div>
        </div>
        <SpeciesNavigation :id="id" :generation="chosenGeneration" />
        <button
          type="button"
          class="icon-key star"
          :aria-label="favorite ? 'Remove favorite' : 'Add favorite'"
          :title="favorite ? 'Remove favorite' : 'Add favorite'"
          :aria-pressed="favorite"
          :disabled="favoriteIsBusy"
          @click="toggleFavorite"
        >
          <InstrumentIcon name="star" :size="20" :filled="favorite" />
        </button>
        <TeamToggle :id="id" compact />
      </template>
      <nav class="jump" aria-label="Dossier chapters">
        <RouteIndicator :section="selected" />
        <button
          v-for="chapter in chapters"
          :key="chapter"
          type="button"
          :class="{ 'is-on': selected === chapter }"
          :aria-current="selected === chapter ? 'location' : undefined"
          @click="jump(chapter)"
        >
          {{ chapter }}
        </button>
      </nav>
    </div>
    <div class="chapters">
      <div id="overview" tabindex="-1" class="chapter stats">
        <StatsCalculator
          v-if="shown"
          :key="id"
          :stats="shown.base_stats"
          :total="shown.baseStatTotal"
          :rank="shown.statRank"
          :percentile="shown.statPercentile"
        />
      </div>
      <DossierFieldGuide v-if="shown" :species="shown" />
      <template v-else>
        <div class="chapter size-placeholder" aria-hidden="true"></div>
        <div class="chapter span guide-placeholder" aria-hidden="true"></div>
      </template>
      <PokedexEntries
        v-if="shown"
        id="entries"
        tabindex="-1"
        class="span"
        :key="id"
        :entries="shown.flavorEntries"
        @collapse="jump('Entries')"
      />
      <div v-else class="chapter span entries-placeholder" aria-hidden="true"></div>
      <TypeDefenseMatrix
        v-if="shown"
        id="defense"
        class="span"
        tabindex="-1"
        :key="id"
        :types="types"
        :defenses="shown.typeDefenses"
      />
      <div v-else class="chapter span defense-placeholder" aria-hidden="true"></div>
      <EvolutionChain id="evolution" class="span" tabindex="-1" :species="shown" />
      <MoveBrowser
        class="span"
        tabindex="-1"
        :moves="moves"
        :games="games"
        :game="game"
        @select-game="game = $event"
        :types="types"
        :id="id"
        :loading="loading"
        :generations="generations"
        :generation="generation"
        :species-generation="chosenGeneration"
        @select-generation="selectGeneration"
      />
    </div>
  </div>
</template>

<style src="../../dossier.css"></style>

<style scoped>
.container {
  display: flex;
  flex-direction: column;
  position: relative;
  isolation: isolate;
}
.chapter-rail {
  flex: none;
  position: sticky;
  top: 0;
  z-index: 5;
  margin: 12px 0;
  display: grid;
  grid-template-columns:
    calc(var(--hit) * 4) minmax(0, 1fr) minmax(24rem, 53%) minmax(0, 1fr)
    var(--hit) var(--hit) calc(var(--hit) * 2);
  align-items: center;
  padding: 0 6px;
  min-width: 0;
  min-height: 52px;
  border-radius: 12px;
  background: none;
  --ring-offset: -3px;
}
.chapter-rail::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  border-radius: inherit;
  background:
    linear-gradient(
      105deg,
      color-mix(in srgb, var(--type-color) 20%, transparent),
      transparent 36%
    ),
    var(--rail);
  box-shadow: var(--lift), var(--seam);
}
@media (min-width: 62.01rem) {
  .chapter-rail::before {
    transition: clip-path 220ms var(--snap);
  }
  .chapter-rail > :not(.jump) {
    transition:
      opacity 160ms var(--snap),
      visibility 160ms;
  }
  .chapter-rail:not(.stuck)::before {
    clip-path: inset(0 23.5% round 12px);
  }
  .chapter-rail:not(.stuck) > :not(.jump) {
    opacity: 0;
    visibility: hidden;
  }
  .jump::before {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: 12px;
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--type-color) 38%, transparent);
    pointer-events: none;
    transition: opacity 160ms var(--snap);
  }
  .stuck .jump::before {
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .chapter-rail::before,
  .chapter-rail > :not(.jump) {
    transition: none;
  }
}
.identity,
.types,
.identity-text {
  display: flex;
  align-items: center;
  gap: 8px;
}
.identity {
  grid-area: 1/1/2/3;
  min-width: 0;
  padding-inline-end: 6px;
}
.identity img {
  image-rendering: pixelated;
  flex-shrink: 0;
}
.identity-text {
  min-width: 0;
}
.identity-text span {
  color: var(--signal);
  font: 600 0.8125rem var(--digits);
}
.identity-text strong {
  font: 700 1.125rem/1.1 var(--display);
  letter-spacing: -0.025em;
}
.specimen-bar :deep(.species-nav) {
  grid-column: 7;
  grid-row: 1;
  gap: 0;
}
.specimen-bar :deep(.species-nav span:not(.nav-link)) {
  position: absolute;
  clip-path: inset(50%);
  width: 1px;
  height: 1px;
  overflow: hidden;
}
.specimen-bar .star {
  grid-area: 1/5;
}
.specimen-bar :deep(.party) {
  grid-area: 1/6;
}
.specimen-bar .star[aria-pressed='true'] {
  color: #ffdb43;
}
.specimen-bar :deep(.party[aria-pressed='true']) {
  color: var(--signal);
}
.jump {
  grid-column: 3;
  grid-row: 1;
  position: relative;
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(max-content, 1fr);
  flex: 1;
  height: 52px;
}
.jump button {
  position: relative;
  font: 600 0.875rem var(--body);
  border-radius: var(--radius);
}
.jump .is-on {
  color: var(--signal);
}
@media (hover: hover) and (pointer: fine) {
  .jump button:hover,
  .specimen-bar :deep(.species-nav a:hover) {
    color: var(--contact);
    background: #ffffff15;
  }
}
.chapters {
  display: grid;
  grid-template-columns: minmax(0, 7fr) minmax(0, 5fr);
  gap: var(--section-gap);
}
.stats {
  min-height: 31rem;
}
.size-placeholder {
  min-height: 26rem;
}
.guide-placeholder {
  min-height: 22rem;
}
.entries-placeholder {
  min-height: 35rem;
}
.defense-placeholder {
  min-height: 17rem;
}
.chapters :deep(.span) {
  grid-column: 1/-1;
}
@media (max-width: 60rem) {
  .chapters {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 82rem) {
  .identity-text {
    flex-direction: column;
    align-items: start;
    gap: 2px;
  }
  .types {
    gap: 3px;
  }
  .types :deep(.badge-text) {
    position: absolute;
    clip-path: inset(50%);
  }
  .types :deep(.type-badge) {
    padding: 0 3px;
  }
}
@media (max-width: 68rem) {
  .identity-text strong {
    font-size: 0.9375rem;
  }
}
@media (max-width: 62rem) {
  .specimen-bar {
    min-height: 100px;
    grid-template-rows: 48px 52px;
    grid-template-columns: minmax(0, 1fr) calc(var(--hit) * 2) var(--hit) var(--hit);
  }
  .identity {
    grid-column: 1;
    gap: 4px;
    padding-right: 0;
  }
  .specimen-bar .star {
    grid-column: 3;
  }
  .specimen-bar :deep(.party) {
    grid-column: 4;
  }
  .identity-text span {
    font-size: 0.6875rem;
  }
  .identity-text strong {
    font-size: 0.9375rem;
    overflow-wrap: anywhere;
  }
  .specimen-bar :deep(.species-nav) {
    grid-column: 2;
  }
  .specimen-bar .jump {
    grid-row: 2;
    grid-column: 1 / -1;
  }
  .jump button {
    font-size: 0.8125rem;
  }
}
@media (max-width: 48rem) {
  .bar-anchor {
    margin: 10px 0 12px;
  }
}
@media (max-width: 31rem) {
  .identity {
    display: grid;
    grid-template-columns: auto auto minmax(0, 1fr);
    min-height: 48px;
    column-gap: 4px;
    row-gap: 0;
  }
  .identity img {
    grid-row: 1 / 3;
    height: 42px;
    width: 42px;
  }
  .identity-text {
    display: contents;
  }
  .identity-text span {
    grid-area: 1 / 2;
  }
  .identity-text strong {
    grid-area: 2 / 2 / 3 / -1;
    align-self: start;
  }
  .types {
    grid-area: 1 / 3;
  }
  .types :deep(.type-badge) {
    min-height: 20px;
    padding: 0 1px;
  }
}
@media (max-width: 23rem) {
  .identity {
    grid-template-columns: 0 auto minmax(0, 1fr);
    column-gap: 2px;
  }
  .identity img {
    display: none;
  }
  .identity-text span {
    font-size: 0.625rem;
  }
  .types {
    gap: 2px;
  }
  .types :deep(.type-badge) {
    padding-inline: 0;
  }
  .identity-text strong {
    font-size: 0.8125rem;
  }
  .jump button {
    font-size: 0.75rem;
  }
}
</style>
