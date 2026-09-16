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
 * direction of travel, skip the transition under `prefers-reduced-motion`, or decline it when the
 * destination's data is not in the cache; `src/view-transition.ts` owns the first two and
 * `src/species-cache.ts` answers the third.
 *
 * ## The prefetch waits for intent
 *
 * A hover is not intent by itself: during a flick the rows move under a stationary cursor, and a
 * `mouseenter` per row turned one scroll gesture into eighty prefetches, which then queued ahead of
 * everything the reader could see (the sprite of the row they stopped on arrived ten seconds later).
 * So the hover prefetch waits out a short dwell and is cancelled when the pointer leaves; a press
 * (`pointerdown`) skips the wait, because a touch screen has no hover and the press *is* the intent.
 */
import { computed, onBeforeUnmount } from 'vue';
import { useRouter, type RouteLocationRaw } from 'vue-router';

import { speciesIdOf } from '../species-id.js';
import { useSpeciesCache } from '../species-cache.js';
import { runViewTransition, type TransitionDirection } from '../view-transition.js';

const props = withDefaults(
  defineProps<{
    readonly to: RouteLocationRaw;
    readonly disabled?: boolean;
    /** Warms the destination on hover and on the way down; `useSpeciesPrefetch` goes here. */
    readonly prefetch?: () => void;
    /** Which way the transition travels. Default `forward`. */
    readonly direction?: TransitionDirection;
  }>(),
  { disabled: false, direction: 'forward' },
);

const router = useRouter();
const speciesCache = useSpeciesCache();

/** The destination as an `href`, so the anchor still works without the click handler. */
const href = computed(() => router.resolve(props.to).href);

/**
 * Whether this link's navigation can be animated.
 *
 * A species page whose documents the cache can answer is an immediate DOM swap, so the sprite morph
 * and the cross-fade have something to animate. A species page that would have to fetch is not: the
 * router does not resolve the push until the request does, and a transition around that would hold
 * the old screen's snapshot for the whole round trip. The species route is the only route with a
 * loader that can fetch (`Info` and `SpeciesTypes`), so every other destination animates.
 */
const canTransition = computed(() => {
  const resolved = router.resolve(props.to);
  const isSpecies = resolved.matched.some((record) => record.name === '[[id]]');
  if (!isSpecies) {
    return true;
  }
  return speciesCache.isCached(speciesIdOf(resolved.params['id']));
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
async function navigate(): Promise<void> {
  try {
    await runViewTransition(() => router.push(props.to), {
      direction: props.direction,
      skip: !canTransition.value,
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
  void navigate();
}
</script>

<template>
  <span v-if="props.disabled" class="nav-link disabled" aria-disabled="true" data-disabled="true">
    <slot />
  </span>
  <a
    v-else
    class="nav-link"
    :href="href"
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
}
.disabled {
  opacity: 0.4;
  cursor: not-allowed;
  pointer-events: none;
}
</style>
