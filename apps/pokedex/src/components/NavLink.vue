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
 * owns both. The hover prefetch stays where it was.
 */
import { computed } from 'vue';
import { useRouter, type RouteLocationRaw } from 'vue-router';

import { runViewTransition, type TransitionDirection } from '../view-transition.js';

const props = withDefaults(
  defineProps<{
    readonly to: RouteLocationRaw;
    readonly disabled?: boolean;
    /** Warms the destination on hover; `useSpeciesPrefetch` is what the app passes here. */
    readonly prefetch?: () => void;
    /** Which way the transition travels. Default `forward`. */
    readonly direction?: TransitionDirection;
  }>(),
  { disabled: false, direction: 'forward' },
);

const router = useRouter();

/** The destination as an `href`, so the anchor still works without the click handler. */
const href = computed(() => router.resolve(props.to).href);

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

/** The navigation itself, kept out of the handler so the handler stays synchronous. */
async function navigate(): Promise<void> {
  try {
    await runViewTransition(() => router.push(props.to), { direction: props.direction });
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
  <a v-else class="nav-link" :href="href" @click="onClick" @mouseenter="props.prefetch?.()">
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
