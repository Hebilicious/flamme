<script setup lang="ts">
/**
 * The layout: the device shell above the routed page (`src/pages/+layout.vue`). The route generator
 * turns it into the layout every page renders, so the favourites drawer, the lid, the status line,
 * the controls and the mobile tab bar are never unmounted when the page navigates between species
 * (REQ-1) — and, because every one of them has a reserved height, a navigation or a state change
 * cannot move any of them either.
 *
 * The shell is the Houdini Pokédex device, top to bottom:
 *
 * - **the favourites drawer** (`FavoritesContainer`): the white, double-bordered drawer of the
 *   original, sitting above the device, whose height is fixed whether it holds nought sprites or
 *   twelve;
 * - **the lid**: the blue lens, the three lights, the brand line and the section slabs. The lights
 *   are the original's, wired to the app's own state: red offline, yellow while writes wait, green
 *   when everything is settled;
 * - **the screen**: a dark bezel around the green LCD where the routed page renders. The page scrolls
 *   *inside* the LCD, so the document never scrolls and no scrollbar can appear or vanish between two
 *   routes;
 * - **the status line**: a black readout strip, always rendered at the same height. Its text carries
 *   the connectivity and write-queue state that used to be a banner that pushed the page down;
 * - **the controls**: the D-pad, the hinge, the A/B buttons and the speaker grille on a desk, and the
 *   tab bar (`MobileTabBar`) in their place on a phone, where a thumb reaches it.
 *
 * The `Favorites` query belongs to the drawer, which every route renders, so it is a component-level
 * read and not a route loader: the document has no route of its own to hang a loader on.
 * `+layout.gql` beside this file is the convention for a layout that *does* need one.
 *
 * The **mobile shell** lives here rather than in a second component tree: the tab bar is a CSS-hidden
 * element (`MobileTabBar`), the lid shrinks to one line, and the controls step aside for the bar. One
 * DOM means a resize cannot leave the app in a half-switched state; `@media (max-width: 48rem)` is
 * the only breakpoint strategy (see `styles.css` for why the shell uses viewport queries rather than
 * container queries).
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import { useSyncStatus } from '@flamme/vue';
import { RouterView, useRoute, useRouter } from 'vue-router';

import FavoritesContainer from '../components/FavoritesContainer.vue';
import MobileTabBar from '../components/MobileTabBar.vue';
import NavLink from '../components/NavLink.vue';
import { deviceMessages } from '../device-message.js';
import {
  generationFromQuery,
  generationLinkQuery,
  GENERATION_QUERY_KEY,
} from '../generation-filter.js';
import { lastSpeciesId } from '../last-species.js';
import { speciesLocation } from '../species-path.js';

const { online, pending } = useSyncStatus();

/** The status readout, or `null` when the device has nothing to report but "ready". */
const status = computed(() => {
  if (!online.value) {
    return 'Offline, changes are saved locally';
  }
  if (pending.value > 0) {
    return `${pending.value} change${pending.value === 1 ? '' : 's'} waiting to sync`;
  }
  return null;
});

/** The light that is lit: red offline, yellow while writes wait, green when everything is settled. */
const led = computed(() => (!online.value ? 'red' : pending.value > 0 ? 'yellow' : 'green'));

/**
 * `true` while a navigation this router started is in flight.
 *
 * A species page whose data the cache cannot answer takes a round trip, and the router does not swap
 * the screen until it lands (that is what route loaders are for). The readout says so: without it a
 * cold click looks like a click that did nothing for half a second. This is a word in a strip that is
 * always rendered, so saying it moves nothing.
 *
 * Only a **different screen** counts. The filters are URL state now (`src/dex-query.ts`), so typing in
 * the search box or pressing a chip is a query-only navigation that commits in the same tick, and
 * flagging those would strobe the strip on every keystroke.
 */
const router = useRouter();
const navigating = ref(false);
router.beforeEach((to, from) => {
  if (to.path !== from.path) {
    navigating.value = true;
  }
});
router.afterEach(() => {
  navigating.value = false;
});
router.onError(() => {
  navigating.value = false;
});

/** The strip's text: what the app has to report, else what it is doing, else that it is ready. */
const readout = computed(() => {
  if (status.value !== null) {
    return status.value;
  }
  if (navigating.value) {
    return 'loading…';
  }
  return online.value ? 'ready · synced' : 'offline';
});

/**
 * The LCD's scroll cue.
 *
 * The LCD is the app's one scroll container, so a species screen whose readouts are taller than the
 * screen continues *below the fold*, and the reader has to be told. A platform scrollbar is not
 * something to rely on for that: an overlay scrollbar (macOS, touch, and this app's headless
 * Chromium) is invisible until the reader has already scrolled, which is exactly when the cue is no
 * longer needed. So the layout draws its own: a shadow along the LCD's bottom edge, visible while
 * there is more to read.
 *
 * The state comes from an `IntersectionObserver` against the LCD, watching a zero-height sentinel
 * after the routed page. It is the browser's own layout that decides, so a species' data landing, a
 * deferred patch filling in and a resize all update the cue without the layout measuring anything.
 */
const lcd = ref<HTMLElement | null>(null);
const endOfScreen = ref<HTMLElement | null>(null);
const moreBelow = ref(false);
let endObserver: IntersectionObserver | null = null;

/**
 * The LCD starts at the top of every routed page.
 *
 * The LCD is the app's one scroll container and it **persists** across a navigation (it is the
 * shell's, not the page's), so without this a reader who had scrolled a species screen and then
 * opened another one arrived halfway down the new screen: a page that "looked like a reload" of a
 * screen they had already scrolled. Only the scroll position is reset — the shell, its geometry and
 * its scroll cue are untouched — and it is reset in the same tick as the route change, so the
 * transition's snapshot of the new screen is already at the top.
 */
const route = useRoute();
watch(
  () => route.path,
  () => {
    const element = lcd.value;
    if (element !== null && element.scrollTop !== 0) {
      element.scrollTop = 0;
    }
  },
);

/**
 * The lid's two sections, for the slabs' active state: the dex list is its own screen, and every
 * other route renders a species (an out-of-range id renders the error panel, which is still reached
 * from the species section). `route.path` rather than the route name, because a query change
 * (`/dex?focus=search`) stays on the same screen.
 */
const currentSection = computed(() => (route.path === '/dex' ? 'dex' : 'species'));

/**
 * Where the lid's slabs go.
 *
 * The **species** slab reopens the species the reader looked at last (`src/last-species.ts`, kept in
 * `sessionStorage` so a reload keeps it), instead of always landing on `/1`; the id it carries is
 * whatever the species screen remembered, and the slab's `is-current` state is still the section's, so
 * the mark is unchanged.
 *
 * The **dex** slab carries the generation the reader has chosen (`src/generation-filter.ts`), which is
 * URL state on both screens: a trip to a species screen and back through the slabs keeps the list
 * filtered the way the reader left it.
 */
const speciesTarget = computed(() =>
  speciesLocation(lastSpeciesId.value, generationFromQuery(route.query[GENERATION_QUERY_KEY])),
);
const dexTarget = computed(() => ({
  path: '/dex',
  query: generationLinkQuery(generationFromQuery(route.query[GENERATION_QUERY_KEY])),
}));

onMounted(() => {
  const root = lcd.value;
  const target = endOfScreen.value;
  // jsdom has neither layout nor the API; the cue is a browser affordance and stays hidden there
  if (root === null || target === null || typeof IntersectionObserver !== 'function') {
    return;
  }
  endObserver = new IntersectionObserver(
    (entries) => {
      const entry = entries.at(-1);
      moreBelow.value = entry !== undefined && !entry.isIntersecting;
    },
    // the sentinel is a zero-height line: the 1px margin keeps the cue from flickering when it
    // touches the bottom edge exactly
    { root, rootMargin: '0px 0px 1px 0px', threshold: 0 },
  );
  endObserver.observe(target);
});

onBeforeUnmount(() => {
  endObserver?.disconnect();
  endObserver = null;
});
</script>

<template>
  <div class="shell" :data-led="led">
    <FavoritesContainer />

    <main class="device">
      <header class="lid">
        <span class="ball" aria-hidden="true"><i class="ball-highlight"></i></span>
        <span class="lights" aria-hidden="true">
          <i class="light red-light" :class="{ 'is-lit': led === 'red' }"></i>
          <i class="light yellow-light" :class="{ 'is-lit': led === 'yellow' }"></i>
          <i class="light green-light" :class="{ 'is-lit': led === 'green' }"></i>
        </span>
        <p class="brand">
          <span class="brand-mark device-label">Flamme</span>
          <span class="brand-model device-label">Pokédex · National Dex</span>
        </p>
        <h1 class="device-title"><NavLink to="/dex">Pokédex</NavLink></h1>
        <nav class="app-nav" aria-label="Sections">
          <NavLink class="nav-slab" :to="dexTarget" :current="currentSection === 'dex'" data-testid="dex-slab">
            dex
          </NavLink>
          <NavLink
            class="nav-slab"
            :to="speciesTarget"
            :current="currentSection === 'species'"
            data-testid="species-slab"
          >
            species
          </NavLink>
        </nav>
      </header>

      <div class="screen">
        <div class="bezel">
          <div ref="lcd" class="lcd">
            <RouterView />
            <!-- The cue's sentinel: no box, no paint, just the line the observer watches. -->
            <span ref="endOfScreen" class="lcd-end" aria-hidden="true"></span>
          </div>
          <!-- Drawn over the LCD's bottom edge while the sentinel is out of view. -->
          <span class="lcd-more" :data-visible="String(moreBelow)" aria-hidden="true"></span>
        </div>
        <p class="status" :data-message="deviceMessages.length > 0">
          <span class="light" :class="`${led}-light`" aria-hidden="true"></span>
          <span class="status-readout device-label" data-testid="device-status">
            {{ readout }}
          </span>
          <!-- The one local-first surface a reader sees. It lives inside an always-rendered strip, so
               turning it on or off changes the readout, never the geometry. -->
          <span
            v-if="status !== null"
            class="status-note"
            data-testid="sync-status"
            :data-online="String(online)"
            :data-pending="String(pending)"
          >
            {{ status }}
          </span>
          <!-- What the page has to say (a refused write, a partial read). Same strip, same height:
               a message appearing is a word changing, not the page moving. -->
          <span
            v-for="message in deviceMessages"
            :key="message.id"
            class="status-message"
            :data-testid="message.testid"
          >
            {{ message.text }}
          </span>
        </p>
      </div>

      <footer class="controls" aria-hidden="true">
        <span class="dpad"><i></i><i></i><i></i><i></i><i></i><i></i></span>
        <span class="hinge"><i></i><i></i><i></i></span>
        <span class="buttons"><b class="round">A</b><b class="round">B</b></span>
        <span class="speaker"></span>
      </footer>
    </main>

    <MobileTabBar />
  </div>
</template>

<style scoped>
/*
 * The shell is exactly one viewport tall at every size, and every strip in it has a fixed height.
 * That is the whole layout-shift fix: no state can change the shell's geometry.
 */
.shell {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  width: min(100%, 76rem);
  height: 100%;
  min-height: 0;
  padding: 0.75rem;
}
.device {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  border: 3px solid var(--outline);
  border-radius: 1rem;
  background: var(--pokedex-red);
  box-shadow:
    0 18px 40px rgb(0 0 0 / 45%),
    inset 0 2px 0 rgb(255 255 255 / 25%),
    inset 0 -6px 12px rgb(0 0 0 / 25%);
}

/* ------------------------------------------------------------------ the lid */
.lid {
  position: relative;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 0.9rem;
  height: 5rem;
  padding: 0 1.25rem;
  background: linear-gradient(180deg, var(--shell-light), var(--pokedex-red) 38%, var(--shell-mid));
  /*
   * The clamshell's stepped edge: the left half of the lid is taller than the right. `--lid-step` is
   * the one place that ratio is written, because it is also what the right-hand cluster has to stay
   * above (`.device-title` and `.app-nav` below): the clip removes the last 42% of the right-hand
   * side, and anything painted into that band is simply gone — which is how the `p` of "species" and
   * the bottom of "Pokédex" were being cut off.
   */
  --lid-step: 58%;
  clip-path: polygon(0 0, 100% 0, 100% var(--lid-step), 64% var(--lid-step), 60% 100%, 0 100%);
}
.ball {
  position: relative;
  flex: 0 0 auto;
  display: block;
  width: 3.5rem;
  height: 3.5rem;
  border-radius: 50%;
  background: var(--lens);
  border: 0.35rem solid var(--lens-ring);
  outline: 3px solid var(--outline);
}
.ball-highlight {
  position: absolute;
  top: 0.5rem;
  left: 0.85rem;
  width: 0.6rem;
  height: 0.6rem;
  border-radius: 50%;
  background: var(--lens-highlight);
}
.lights {
  flex: 0 0 auto;
  display: flex;
  gap: 0.6rem;
}
.light {
  display: block;
  width: 0.95rem;
  height: 0.95rem;
  border-radius: 50%;
  border: 2px solid var(--outline);
}
.red-light {
  background: var(--light-red);
}
.yellow-light {
  background: var(--light-yellow);
}
.green-light {
  background: var(--light-green);
}
.light.is-lit {
  box-shadow: 0 0 0.6rem 0.15rem currentcolor;
}
.red-light.is-lit {
  color: var(--light-red);
}
.yellow-light.is-lit {
  color: var(--light-yellow);
}
.green-light.is-lit {
  color: var(--light-green);
}
/*
 * The brand labels and the title are VT323 text on the lid, and VT323's ink is taller than its em
 * box (its ascent plus descent is about 1.01em, and a lowercase descender reaches past both): at
 * `line-height: 1` the glyphs painted outside their own line box and, for the two labels the stepped
 * edge cuts across, outside the lid. Every label here therefore declares a line box with room for its
 * descenders (`line-height` above 1 plus a little vertical padding), which is what
 * `test/browser-checks.ts` measures on the built app: no glyph's ink may touch its own box's edge.
 */
.brand {
  display: flex;
  flex-direction: column;
  margin: 0 0 0 0.25rem;
  min-width: 0;
  color: rgb(255 255 255 / 90%);
  text-shadow: 1px 1px 0 rgb(0 0 0 / 45%);
}
.brand-mark {
  font-size: 1.05rem;
  line-height: 1.35;
  padding: 0.05rem 0;
}
.brand-model {
  font-size: 0.85rem;
  line-height: 1.35;
  padding: 0.05rem 0;
  opacity: 0.85;
}
/*
 * The title and the section slabs sit on the right-hand side of the lid, which the step cuts at
 * `--lid-step` of the lid's height. `align-self: flex-start` plus a 0.3rem lead-in puts the pair in
 * the band the step leaves: the slabs end at 2.6rem of the 5rem lid against the step's 2.9rem, so
 * their lower border and their descenders are clear of the cut.
 */
.device-title {
  align-self: flex-start;
  margin: 0.3rem 0 0 auto;
  font-family: var(--readout);
  font-size: 1.7rem;
  font-weight: 400;
  line-height: 1.35;
  color: rgb(255 255 255 / 92%);
  text-shadow: 2px 2px 0 rgb(0 0 0 / 45%);
}
.device-title a {
  color: inherit;
}
.app-nav {
  align-self: flex-start;
  display: flex;
  gap: 0.4rem;
  margin-top: 0.3rem;
}
/* The original's navigation slabs: black, 3px radius, VT323, a bevel on two edges. */
.nav-slab {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 4.5rem;
  height: 2.25rem;
  padding: 0.2rem 0.75rem;
  border-radius: 3px;
  border-top: 2px solid var(--ink-soft);
  border-right: 2px solid var(--ink-soft);
  background: var(--outline);
  color: white;
  font-family: var(--readout);
  font-size: 1.3rem;
  line-height: 1.4;
}
/* The lid's tabs answer the pointer like every other control: the slab lifts and its bevel lights. */
.nav-slab:hover {
  background: var(--ink-soft);
  border-top-color: var(--shell-light);
  border-right-color: var(--shell-light);
}
/*
 * The tab the reader is on. The two slabs used to be identical on both screens, so nothing said
 * which half of the device was open. The lit one is the same "this destination is live" material the
 * mobile tab bar uses (`.tab.is-on`, `MobileTabBar.vue`): the LCD's own green, with dark ink, which
 * is distinct from the black default (`--outline`), from the hover (`--ink-soft`) and from the press
 * (`--shell-deep`), and it is the one state the hover cannot reach.
 */
.nav-slab.is-current {
  border-color: var(--lcd-border);
  background: linear-gradient(14deg, var(--lcd) 60%, var(--lcd-light) 65%);
  color: var(--ink);
}
.nav-slab.is-current:hover {
  background: linear-gradient(14deg, var(--lcd-dim) 60%, #fff 65%);
}
.nav-slab:active {
  background: var(--shell-deep);
  border-top-color: var(--shell-mid);
  border-right-color: var(--shell-mid);
  transform: translateY(1px);
}
/* The title is a link home: it lights on hover and presses in on the way down. */
.device-title a:hover {
  color: var(--lcd-dim);
}
.device-title a:active {
  color: var(--lcd);
  transform: translateY(1px);
}

/* ------------------------------------------------------------------ the screen */
.screen {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 0.6rem 1rem 0.4rem;
}
.bezel {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  padding: 0.5rem;
  border: 3px solid var(--outline);
  border-radius: 0.5rem 0.5rem 1.25rem 0.5rem;
  background: linear-gradient(180deg, var(--shell-dark), var(--shell-darker));
  box-shadow: inset 0 3px 8px rgb(0 0 0 / 70%);
}
/*
 * The LCD: the routed page renders here and scrolls here. The document never scrolls, so a
 * navigation cannot add or remove a scrollbar and cannot reflow the viewport.
 *
 * This is the app's **only** scroll container: a species screen whose readouts are taller than the
 * screen scrolls here (the panels fit their content, `Container.vue`), under a styled scrollbar, and
 * `scrollbar-gutter: stable` reserves its width at every size, so a screen that crosses the threshold
 * cannot shift the readouts sideways.
 */
.lcd {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  overflow-x: hidden;
  border: inset var(--lcd-border) 3px;
  border-radius: 4px;
  background: linear-gradient(14deg, var(--lcd) 60%, var(--lcd-light) 65%);
  color: var(--ink);
  font-family: var(--readout);
  scrollbar-color: var(--shell-mid) transparent;
  scrollbar-gutter: stable;
  overscroll-behavior: contain;
}

/* The observation sentinel: a zero-height line after the routed page, in the LCD's flow. */
.lcd-end {
  flex: 0 0 auto;
  height: 0;
}
/*
 * The scroll cue: a shadow along the LCD's bottom edge, shown while the routed page continues below
 * the fold (`moreBelow`, from the sentinel's intersection). It sits inside the LCD's border, over the
 * content, and never takes a pointer event.
 */
.lcd-more {
  position: absolute;
  left: calc(0.5rem + 3px);
  right: calc(0.5rem + 3px);
  bottom: calc(0.5rem + 3px);
  height: 2.2rem;
  border-radius: 0 0 4px 4px;
  background: linear-gradient(180deg, rgb(0 0 0 / 0%), rgb(0 0 0 / 28%));
  opacity: 0;
  pointer-events: none;
}
.lcd-more[data-visible='true'] {
  opacity: 1;
}

/* ------------------------------------------------------------------ the status line */
.status {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  height: 2.1rem;
  margin: 0.4rem 0 0;
  padding: 0 0.6rem;
  border: 3px solid var(--outline);
  border-radius: 3px;
  background: var(--outline);
  color: white;
  /* a long message is truncated, never allowed to widen the strip */
  min-width: 0;
  overflow: hidden;
}
.status .light {
  width: 0.7rem;
  height: 0.7rem;
}
.status-readout {
  font-size: 1.05rem;
  line-height: 1;
  color: rgb(255 255 255 / 85%);
  white-space: nowrap;
}
.status-note {
  margin-left: auto;
  overflow: hidden;
  color: var(--light-yellow);
  font-family: var(--readout);
  font-size: 1.15rem;
  line-height: 1;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* A page's message outranks the sync readout: it is the one the reader has to act on. */
.status-message {
  overflow: hidden;
  color: var(--shell-light);
  font-family: var(--readout);
  font-size: 1.15rem;
  line-height: 1;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.status-note + .status-message {
  margin-left: 0.75rem;
}
.status-message:first-of-type {
  margin-left: auto;
}

/* ------------------------------------------------------------------ the controls */
.controls {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 5.25rem;
  padding: 0 1.75rem;
}
.dpad {
  position: relative;
  display: block;
  width: 3.6rem;
  height: 3.6rem;
}
.dpad i {
  position: absolute;
  background: var(--outline);
  border-radius: 0.15rem;
}
.dpad i:nth-child(1) {
  left: 1.2rem;
  top: 0;
  width: 1.2rem;
  height: 3.6rem;
}
.dpad i:nth-child(2) {
  top: 1.2rem;
  left: 0;
  width: 3.6rem;
  height: 1.2rem;
}
/*
 * The pad is the cross plus a dot on each of its four arms: children 1 and 2 are the vertical and
 * horizontal bars, 3..6 are the direction dots. The version before this one had five children and
 * positioned only three dots (top, left, right), so the pad was missing its bottom direction: the
 * reader saw a cross with a lit top and sides and nothing below. Each dot is centred on its arm
 * (the bars span 1.2rem..2.4rem of the 3.6rem pad, so their centrelines are at 1.8rem; a 0.7rem dot
 * whose centre is 0.6rem from the pad's edge sits on the arm, at `left: 1.45rem` for the vertical
 * pair and `top: 1.45rem` for the horizontal pair).
 */
.dpad i:nth-child(3),
.dpad i:nth-child(4),
.dpad i:nth-child(5),
.dpad i:nth-child(6) {
  left: 1.45rem;
  width: 0.7rem;
  height: 0.7rem;
  border-radius: 50%;
  background: var(--shell-deep);
}
.dpad i:nth-child(3) {
  top: 0.25rem;
}
.dpad i:nth-child(4) {
  left: 0.25rem;
  top: 1.45rem;
}
.dpad i:nth-child(5) {
  left: 2.65rem;
  top: 1.45rem;
}
.dpad i:nth-child(6) {
  top: 2.65rem;
}
/* The original's hinge: alternating slabs and gaps down the middle of the clamshell. */
.hinge {
  display: flex;
  gap: 0.5rem;
}
.hinge i {
  width: 2.5rem;
  height: 0.6rem;
  border-radius: 2px;
  border: 2px solid var(--outline);
  background: var(--shell-mid);
}
.buttons {
  display: flex;
  gap: 0.6rem;
}
.round {
  display: grid;
  place-items: center;
  width: 2.5rem;
  height: 2.5rem;
  border: 3px solid var(--outline);
  border-radius: 50%;
  background: linear-gradient(180deg, #f4f4f4, #cfcfcf);
  color: var(--ink);
  font-family: var(--readout);
  font-size: 1.3rem;
  line-height: 1;
}
.speaker {
  width: 5.5rem;
  height: 2.2rem;
  border-radius: 0.3rem;
  background-image: radial-gradient(circle, rgb(0 0 0 / 55%) 1.5px, transparent 1.6px);
  background-size: 0.62rem 0.62rem;
  background-position: 0.2rem 0.2rem;
}

/* ------------------------------------------------------------------ the phone */
@media (max-width: 48rem) {
  .shell {
    gap: 0;
    padding: 0;
  }
  .device {
    border-width: 0;
    border-radius: 0;
    box-shadow: none;
  }
  .lid {
    height: 3.25rem;
    gap: 0.5rem;
    padding: 0 0.75rem;
    /* The compact lid has no room for the step: at 3.25rem the cut lands at 1.9rem, through the
       title's own line box. The stepped edge is a desk detail; on a phone the lid is one line. */
    clip-path: none;
  }
  .ball {
    width: 2rem;
    height: 2rem;
    border-width: 0.22rem;
  }
  .ball-highlight {
    top: 0.28rem;
    left: 0.45rem;
    width: 0.35rem;
    height: 0.35rem;
  }
  .light {
    width: 0.7rem;
    height: 0.7rem;
    border-width: 1.5px;
  }
  .brand-model,
  .app-nav {
    display: none;
  }
  .brand-mark {
    font-size: 0.9rem;
  }
  .device-title {
    align-self: center;
    margin-top: 0;
    font-size: 1.25rem;
  }
  .screen {
    padding: 0.35rem 0.35rem 0;
  }
  .bezel {
    padding: 0.35rem;
    border-radius: 0.4rem;
  }
  .lcd-more {
    left: calc(0.35rem + 3px);
    right: calc(0.35rem + 3px);
    bottom: calc(0.35rem + 3px);
  }
  /* The tab bar is the bottom of the device on a phone, so the decorative controls step aside and
     the status line sits directly above it. The safe-area inset is the tab bar's own padding. */
  .controls {
    display: none;
  }
  .status {
    height: 1.8rem;
    margin-top: 0.35rem;
    padding: 0 0.4rem;
  }
  .status-readout,
  .status-note,
  .status-message {
    font-size: 0.95rem;
  }
  /* A phone cannot show a readout and a message on one line: the message wins, and the LED still
     carries the sync state. */
  .status[data-message='true'] .status-readout,
  .status[data-message='true'] .status-note {
    display: none;
  }
}
</style>
