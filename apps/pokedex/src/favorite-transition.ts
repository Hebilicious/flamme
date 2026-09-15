/**
 * The favourite toggle's own transition.
 *
 * The star is a state change, not a route change, so it needs a transition of its own: the button is
 * given the shared `view-transition-name` `favorite-toggle` for the duration of the update, the
 * update runs inside `startViewTransition`, and `styles.css` animates the old and the new snapshot of
 * that one element (a small pop and a colour change). Nothing else on the page moves.
 *
 * The name has to be on exactly **one** element in the document, which is why it is derived from the
 * id being toggled rather than set on every star: a list of 1025 rows would otherwise register 1025
 * elements under one name and the browser would abort the transition.
 */
import { nextTick, ref } from 'vue';

import { runViewTransition } from './view-transition.js';

/** The `view-transition-name` the toggle animates under. */
export const FAVORITE_TRANSITION_NAME = 'favorite-toggle';

/** The species whose star is animating right now, or `null`. */
const animating = ref<number | null>(null);

/** The `view-transition-name` this element should carry, or `undefined`. */
export function favoriteTransitionName(id: number | undefined): string | undefined {
  return id !== undefined && animating.value === id ? FAVORITE_TRANSITION_NAME : undefined;
}

/** `true` while a toggle is animating; exposed for the tests and the ARIA live state. */
export function favoriteTransitionActive(): boolean {
  return animating.value !== null;
}

/**
 * Runs one favourite write inside the star's transition. The name is registered on the DOM (and
 * cleared after the transition settles, success or failure), so the star is the only element the
 * browser captures for that group.
 */
export async function withFavoriteTransition(id: number, update: () => unknown): Promise<void> {
  animating.value = id;
  // the name has to be in the DOM before the old snapshot is taken
  await nextTick();
  try {
    await runViewTransition(update, { direction: 'none' });
  } finally {
    animating.value = null;
  }
}
