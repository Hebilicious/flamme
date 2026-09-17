<script setup lang="ts">
/**
 * The `<Link>` equivalent (spec §14.1 row 2), and the seam every navigation in this app goes
 * through.
 *
 * Vue ships no link primitive that both resolves params into a URL, animates the navigation and
 * renders a disabled-but-visible control, so this is that primitive. It renders a real `<a href>`
 * (resolved through the router, so middle-click, "open in new tab" and the status bar all work) and
 * takes over plain left clicks to push through the router inside a view transition. A click with a
 * modifier, a non-left button or an already-prevented event is left to the browser.
 *
 * `RouterLink`'s own `view-transition` prop would do part of this, but it cannot express the
 * direction of travel or skip the transition under `prefers-reduced-motion`; `src/view-transition.ts`
 * owns both.
 *
 * ## Every move animates now
 *
 * The route's documents load in the **background** (`flamme.config.ts`: `routing.loaders:
 * 'background'`), so `router.push` commits as soon as the request is on the wire: it does not hold
 * the old screen while the loader answers, and a transition around it no longer freezes the page for
 * a round trip. This component therefore animates every plain click, cold or warm. It used to ask
 * `src/species-cache.ts` "can the cache pay for this move?" and decline the transition when the
 * answer was no, which is dead code now: the question was only ever about what a blocked navigation
 * would do to the snapshot.
 *
 * ## The prefetch waits for intent
 *
 * A hover is not intent by itself: during a flick the rows move under a stationary cursor, and a
 * `mouseenter` per row turned one scroll gesture into eighty prefetches, which then queued ahead of
 * everything the reader could see (the sprite of the row they stopped on arrived ten seconds later).
 * So the hover prefetch waits out a short dwell and is cancelled when the pointer leaves; a press
 * (`pointerdown`) skips the wait, because a touch screen has no hover and the press *is* the intent.
 *
 * ## The shared sprite slot is prepared here, for every link
 *
 * A navigation into a species screen has to name and measure its **source** before the browser
 * captures the old screen (`src/sprite-slot.ts`), and the source is the element the reader pressed
 * when it is painting the destination's sprite (a list row, an evolution-chain entry), or the hero
 * they are leaving when it is not. Every link that lands on a species page therefore prepares the
 * morph here, from the destination's own `:id` param: a dex row, the lid's `species` slab, a
 * prev/next slab, the tab bar, an evolution link and the favourites drawer all take the same path,
 * and none of them can forget. A link that is not a species page (the dex slab, a favourite)
 * prepares nothing.
 *
 * The pressed element travels with the call: a chain entry is painting the destination species'
 * sprite by construction, and `src/sprite-slot.ts` takes the `<img>` it holds as the bitmap the
 * destination hero paints until its own read lands. A link whose element paints something else (a
 * slab, a tab) hands nothing over, and the hero shows its own slot.
 */
import { computed, nextTick, onBeforeUnmount } from 'vue';
import { useRouter, type RouteLocationRaw } from 'vue-router';

import { speciesIdOf } from '../species-id.js';
import { prepareSpriteMorph } from '../sprite-slot.js';
import { runViewTransition, viewTransitionInFlight, type TransitionDirection } from '../view-transition.js';

const props = withDefaults(
  defineProps<{
    readonly to: RouteLocationRaw;
    readonly disabled?: boolean;
    /** Warms the destination on hover and on the way down; `useSpeciesPrefetch` goes here. */
    readonly prefetch?: () => void;
    /**
     * Runs immediately before the transition starts, and is flushed to the DOM before the browser
     * captures the old screen.
     *
     * This is the seam the shared sprite slot needs for a source the destination cannot name: a
     * **row** is not identified by the URL alone (`DexRow` passes its own id, because a row and the
     * species it opens are not the same lookup), so the row's link measures itself here. A `prepare`
     * that only set a ref would be too late: Vue writes the DOM on a microtask, so the click waits one
     * tick for it.
     */
    readonly prepare?: (() => void) | undefined;
    /** Which way the transition travels. Default `forward`. */
    readonly direction?: TransitionDirection;
    /**
     * `true` when this link is the section the reader is in. The anchor is marked
     * `aria-current="page"` and carries `is-current`, which is what the lid's slabs style: a
     * destination that is already open has to be distinguishable from one that is merely hovered.
     */
    readonly current?: boolean;
  }>(),
  { disabled: false, direction: 'forward', current: false },
);

const router = useRouter();

/** The destination as an `href`, so the anchor still works without the click handler. */
const href = computed(() => router.resolve(props.to).href);

/**
 * The species this link opens, or `null` when it does not open one.
 *
 * The route's own `:id` param is the one source of truth: a link to `/1` and a link to
 * `speciesPath(1)` resolve to the same param, so the lid's slab travels from row 1 without knowing
 * anything about the list.
 */
const destinationSpecies = computed<number | null>(() => {
  const id = router.resolve(props.to).params['id'];
  return id === undefined ? null : speciesIdOf(id);
});

/** A plain left click: primary button, no modifier, nothing has handled it yet. */
function isPlainClick(event: MouseEvent): boolean {
  return (
    event.button === 0 &&
    !event.defaultPrevented &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

/** How long the pointer must rest on the link before its destination is warmed. */
const HOVER_DWELL_MS = 120;

/** The pending hover prefetch, if any. */
let hover: ReturnType<typeof setTimeout> | null = null;

/** Warms the destination after `delay`; a second call replaces the first. */
function schedulePrefetch(delay: number): void {
  if (props.prefetch === undefined) {
    return;
  }
  cancelPrefetch();
  if (delay === 0) {
    props.prefetch();
    return;
  }
  hover = setTimeout(() => {
    hover = null;
    props.prefetch?.();
  }, delay);
}

function cancelPrefetch(): void {
  if (hover !== null) {
    clearTimeout(hover);
    hover = null;
  }
}

onBeforeUnmount(cancelPrefetch);

/** The navigation itself, kept out of the handler so the handler stays synchronous. */
async function navigate(pressed: Element | null): Promise<void> {
  // The shared sprite slot, before the browser captures anything. The row's own `prepare` wins when
  // the link has one (it knows which row was pressed); otherwise the destination's species and the
  // element the reader pressed are enough: an entry that is painting that species' sprite hands its
  // bitmap over, and a source that is not (a slab, the hero being left) hands nothing. A link that is
  // not a species page (the dex slab) names nothing and hands nothing over, whatever it contains.
  const destination = destinationSpecies.value;
  if (props.prepare !== undefined) {
    props.prepare();
  } else {
    prepareSpriteMorph(destination, destination === null ? null : pressed);
  }
  // An intermediate press of a rapid sequence (a held arrow key, a fast finger) does not start its
  // own transition: the browser would capture a snapshot the next press discards, and the screen the
  // reader asked for would land frames late. The press is still a real navigation and the plate is
  // still prepared; the sequence animates again once the reader settles
  // (`viewTransitionInFlight`, `src/view-transition.ts`).
  const animate = !viewTransitionInFlight();
  // the prepared DOM (the shared element's name) has to be in place before the snapshot
  await nextTick();
  try {
    await runViewTransition(() => router.push(props.to), {
      direction: props.direction,
      transition: animate,
    });
  } catch {
    // A cancelled or duplicated navigation is not an error a link reports.
  }
}

function onClick(event: MouseEvent): void {
  if (props.disabled || !isPlainClick(event)) {
    return;
  }
  event.preventDefault();
  // The element under the press, which is the link itself for every plain click. `currentTarget` is
  // the `<a>` this handler is bound to, so the lookup cannot be fooled by a click on a child.
  const pressed = event.currentTarget;
  void navigate(pressed instanceof Element ? pressed : null);
}
</script>

<template>
  <span v-if="props.disabled" class="nav-link disabled" aria-disabled="true" data-disabled="true">
    <slot />
  </span>
  <a
    v-else
    class="nav-link"
    :class="{ 'is-current': props.current }"
    :href="href"
    :aria-current="props.current ? 'page' : undefined"
    @click="onClick"
    @mouseenter="schedulePrefetch(HOVER_DWELL_MS)"
    @mouseleave="cancelPrefetch()"
    @focus="schedulePrefetch(HOVER_DWELL_MS)"
    @blur="cancelPrefetch()"
    @pointerdown="schedulePrefetch(0)"
  >
    <slot />
  </a>
</template>

<style scoped>
.nav-link {
  text-decoration: none;
  color: inherit;
  /*
   * The app's shared interaction language, on the one primitive every link goes through: an active
   * press moves the control one pixel down. The hover itself belongs to the thing that is being
   * hovered (a slab, a chip, a row, a tab), so each of those states its own material in its own file;
   * the focus ring is the global `:focus-visible` rule in `src/styles.css`.
   */
  transition: transform 60ms ease-out;
}
.nav-link:active {
  transform: translateY(1px);
}
.disabled {
  opacity: 0.4;
  cursor: not-allowed;
  pointer-events: none;
}
</style>
