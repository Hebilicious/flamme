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
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';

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
import { viewTransitionInFlight } from '../../view-transition.js';
import TypeDefenseMatrix from '../../components/TypeDefenseMatrix.vue';
import InstrumentIcon from '../../components/InstrumentIcon.vue';
import ScreenKeys from '../../components/ScreenKeys.vue';
import ScreenScene from '../../components/ScreenScene.vue';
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
  const query = withGeneration(
    { ...route.query, game: null, sheet: null },
    toggledGeneration(chosenGeneration.value, pressed),
  );
  if (!sameQuery(route.query, query)) {
    void router.push({ query, hash: route.hash });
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
const game = computed(
  () => games.value.find(([code]) => code === queryValue(route.query['game']))?.[0] ?? '',
);
function selectGame(code: string): void {
  void router.replace({
    query: { ...route.query, game: code || undefined, sheet: undefined },
    hash: route.hash,
  });
}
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
const chapters = [
  { id: 'overview', label: 'Overview', icon: 'species' },
  { id: 'stats', label: 'Stats', icon: 'profile' },
  { id: 'field', label: 'Field', icon: 'field' },
  { id: 'entries', label: 'Entries', icon: 'dex' },
  { id: 'defense', label: 'Defense', icon: 'abilities' },
  { id: 'evolution', label: 'Evolution', icon: 'evolution' },
  { id: 'moves', label: 'Moves', icon: 'moves' },
] as const;
const selected = computed(() => {
  const hash = route.hash === '#guide' ? '#field' : route.hash;
  return chapters.find((chapter) => '#' + chapter.id === hash) ?? chapters[0];
});
const overview = computed(() => selected.value.id === 'overview');
const scrolled = ref(false);
const overviewPanel = shallowRef<HTMLElement | null>(null);
watch(
  overviewPanel,
  (panel, _, onCleanup) => {
    const name = panel?.querySelector('.hero .nameplate');
    if (!name || typeof IntersectionObserver !== 'function') return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        scrolled.value = !!entry && !entry.isIntersecting && entry.boundingClientRect.width > 0;
      },
      { root: document.getElementById('screen') },
    );
    observer.observe(name);
    onCleanup(() => observer.disconnect());
  },
  { flush: 'post' },
);
watch(
  [id, selected],
  () => {
    scrolled.value = false;
    const viewport = document.getElementById('screen');
    if (viewport) viewport.scrollTop = 0;
    const scene = document.querySelector('.scene-view');
    if (scene) scene.scrollTop = 0;
  },
  { flush: 'post' },
);

async function jump(to: string, focus = false) {
  if (to !== selected.value.id) {
    await router.push({ query: route.query, hash: to === 'overview' ? '' : '#' + to });
    await nextTick();
  }
  const viewport = document.getElementById('screen');
  if (viewport) viewport.scrollTop = 0;
  if (focus) document.getElementById(to)?.focus({ preventScroll: true });
}
</script>

<template>
  <ErrorPanel v-if="failed" :errors="errors ?? []" :retry="refetch" />
  <div
    v-else
    class="container dossier"
    :class="{ paged: !overview }"
    id="move-panel"
    :data-species-id="id"
    @touchstart.passive="swipe.onTouchStart"
    @touchend="swipe.onTouchEnd"
  >
    <header
      class="rail specimen-bar"
      :class="{ floating: overview }"
      v-show="!overview || scrolled"
    >
      <div v-if="shown" class="identity">
        <img :src="'/sprites/' + id + '.png'" alt="" width="54" height="54" />
        <div class="identity-text">
          <span>{{ formatDexNumber(id) }}</span>
          <strong>{{ shown.name }}</strong>
        </div>
        <div class="types">
          <TypeBadge v-for="type in types" :key="type" :type="type" />
        </div>
      </div>
      <h1 v-if="shown" tabindex="-1">{{ selected.label }}</h1>
      <div v-if="shown && !overview" class="controls">
        <button
          type="button"
          class="icon-key star"
          :aria-label="favorite ? 'Remove favorite' : 'Add favorite'"
          :title="favorite ? 'Remove favorite' : 'Add favorite'"
          :aria-pressed="favorite"
          :disabled="favoriteIsBusy"
          @click="toggleFavorite"
          @contextmenu.prevent="removeFavorite"
        >
          <InstrumentIcon name="star" :size="20" :filled="favorite" />
        </button>
        <TeamToggle :id="id" compact />
        <SpeciesNavigation :id="id" :generation="chosenGeneration" />
      </div>
    </header>
    <div id="overview" ref="overviewPanel" v-show="overview" class="overview" tabindex="-1">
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
        @entries="jump('entries', true)"
      >
        <template #types><SpeciesTypes :species="shown" /></template>
      </SpeciesPanel>
    </div>
    <ScreenScene
      v-show="!overview"
      :habitat="shown?.classification.habitat ?? null"
      class="chapters"
    >
      <div class="chapter" id="stats" tabindex="-1" v-show="selected.id === 'stats'">
        <StatsCalculator
          v-if="shown"
          :key="id"
          :stats="shown.base_stats"
          :total="shown.baseStatTotal"
          :rank="shown.statRank"
          :percentile="shown.statPercentile"
        />
      </div>
      <DossierFieldGuide
        v-if="shown"
        v-show="selected.id === 'field'"
        id="field"
        :key="id"
        tabindex="-1"
        :species="shown"
      />
      <PokedexEntries
        v-if="shown"
        v-show="selected.id === 'entries'"
        id="entries"
        tabindex="-1"
        :key="id"
        :species="shown"
      />
      <TypeDefenseMatrix
        v-if="shown"
        v-show="selected.id === 'defense'"
        id="defense"
        tabindex="-1"
        :key="id"
        :species="shown"
      />
      <EvolutionChain
        v-show="selected.id === 'evolution' && !loading"
        id="evolution"
        tabindex="-1"
        :species="shown"
      />
      <MoveBrowser
        v-show="selected.id === 'moves' && !loading"
        tabindex="-1"
        :moves="moves"
        :games="games"
        :game="game"
        @select-game="selectGame"
        :types="types"
        :id="id"
        :loading="loading"
        :generations="generations"
        :generation="generation"
        :species-generation="chosenGeneration"
        @select-generation="selectGeneration"
      />
    </ScreenScene>
    <ScreenKeys
      class="jump chapter-rail"
      label="Dossier chapters"
      :keys="chapters"
      :selected="selected.id"
      @select="jump"
    />
  </div>
</template>

<style src="../../dossier.css"></style>

<style scoped>
.container {
  --rail-gap: 10px;
  display: flex;
  flex-direction: column;
  min-height: 100cqh;
  padding-bottom: calc(var(--rail-gap) - 1px);
  position: relative;
  isolation: isolate;
}
.container.paged {
  height: 100cqh;
}
.chapters {
  flex: 1 1 auto;
  min-height: 0;
}
.overview,
.overview :deep(.hero) {
  flex: 1 0 auto;
}
.overview {
  display: flex;
  flex-direction: column;
}
.chapter-rail {
  width: min(100%, 60rem);
  flex: none;
  align-self: center;
  position: sticky;
  bottom: var(--rail-gap);
  z-index: 6;
  margin-top: var(--rail-gap);
}
.specimen-bar {
  --bar-height: 56px;
  height: var(--bar-height);
  position: sticky;
  top: 0;
  flex: none;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--rail-gap);
  padding-inline: 10px;
  border-radius: 14px;
  background:
    linear-gradient(
      110deg,
      color-mix(in srgb, var(--type-color) 20%, transparent),
      transparent 50%,
      #ffffff09
    ),
    var(--rail);
  box-shadow: var(--seam), var(--lift);
  --ring-offset: -3px;
}
.specimen-bar.floating {
  margin-bottom: calc(-1 * var(--bar-height));
}
.specimen-bar h1 {
  width: 6em;
  text-align: center;
  color: var(--signal);
  font: 700 1.375rem/1.1 var(--display);
  letter-spacing: -0.02em;
}
.identity,
.identity-text,
.controls,
.types {
  display: flex;
  align-items: center;
  gap: 10px;
}
.identity,
.controls {
  flex: 1;
  min-width: 0;
}
.controls {
  justify-content: end;
  gap: 2px;
}
.identity img {
  image-rendering: pixelated;
  flex: none;
}
.identity-text span {
  color: var(--signal);
  font: 600 0.875rem var(--digits);
}
.identity-text strong {
  font: 700 1.25rem/1.1 var(--display);
  letter-spacing: -0.02em;
}
.types {
  gap: 4px;
}
.specimen-bar :deep(.species-nav) {
  gap: 0;
}
.specimen-bar :deep(.species-nav span:not(.nav-link)) {
  position: absolute;
  clip-path: inset(50%);
  width: 1px;
  height: 1px;
  overflow: hidden;
}
.specimen-bar .star[aria-pressed='true'] {
  color: var(--queued);
}
.specimen-bar :deep(.party[aria-pressed='true']) {
  color: var(--signal);
}
@media (hover: hover) and (pointer: fine) {
  .specimen-bar :deep(.species-nav a:hover) {
    color: var(--contact);
    background: #ffffff15;
  }
}
@media (max-width: 74rem) {
  .identity-text {
    flex-direction: column;
    align-items: start;
    gap: 1px;
  }
  .identity-text span {
    font-size: 0.75rem;
  }
  .types :deep(.badge-text) {
    position: absolute;
    clip-path: inset(50%);
  }
}
@media (max-width: 48rem) {
  .container {
    --rail-gap: 6px;
    padding-bottom: 0;
  }
  .chapter-rail {
    bottom: 1px;
  }
  .specimen-bar {
    padding-inline: 4px;
    --bar-height: 52px;
  }
  .identity {
    gap: 3px;
  }
  .identity img {
    width: 44px;
    height: 44px;
  }
  .identity-text strong {
    font-size: 1rem;
    overflow-wrap: anywhere;
  }
  .identity-text {
    min-width: 0;
  }
  .specimen-bar h1 {
    font-size: 1rem;
  }
}
@container lcd (width >= 33rem) {
  .specimen-bar h1 {
    position: absolute;
    clip-path: inset(50%);
    width: 1px;
    height: 1px;
    overflow: hidden;
  }
}
@container lcd (width < 33rem) {
  .specimen-bar:not(.floating) {
    --bar-height: 62px;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-rows: 1fr 1fr;
  }
  .specimen-bar:not(.floating) h1 {
    grid-area: 1/1;
    text-align: start;
    align-self: end;
    margin-inline-start: 48px;
    font: 600 0.75rem var(--digits);
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .identity {
    grid-area: 1/1/3/2;
    min-height: 100%;
  }
  .specimen-bar:not(.floating) .identity-text {
    align-self: center;
    margin-top: 20px;
  }
  .identity-text span {
    display: none;
  }
  .controls {
    grid-area: 1/2/3/3;
    gap: 0;
  }
  .types {
    display: none;
  }
}
@media (max-width: 24rem) {
  .specimen-bar:not(.floating) h1 {
    margin-inline-start: 4px;
  }
  .identity img {
    display: none;
  }
  .identity {
    padding-inline-start: 4px;
  }
  .identity-text strong {
    font-size: 0.875rem;
  }
}
@container lcd (width < 20rem) {
  .chapter-rail {
    width: 100cqw;
    padding-inline: 0;
  }
}
@media (48rem < width < 62rem) and (height <= 52rem) {
  .container {
    --rail-gap: 6px;
    padding-top: 6px;
  }
}
@media (width <= 48rem) and (31.25rem <= height < 49rem) {
  .container {
    --rail-gap: 4px;
    --min-pad: 5px;
    padding-top: 4px;
  }
  .chapter-rail {
    padding-block: 2px;
  }
  .specimen-bar:not(.floating) {
    --bar-height: 48px;
  }
}
</style>
