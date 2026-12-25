/**
 * The dex's imperative navigation, in one place.
 *
 * `NavLink` covers a click on a link. Three call sites are not a click on a link: the list's Enter
 * key, the species screen's swipe gesture and its arrow keys, and the mobile bar's random button.
 * They all have to navigate **inside a view transition**, with a direction, and none of them should
 * have to know how a transition is started.
 *
 * ## One navigation at a time, and the newest target wins
 *
 * Holding an arrow key fires a keydown every few tens of milliseconds, and `router.push` does not
 * settle until the route commits. Starting a push per event is worse than useless: vue-router aborts
 * a navigation that a newer push supersedes, so two presses close together can cancel *each other*
 * and the dex does not move at all — which is what "the key feels stuck" was.
 *
 * So a navigation that is already in flight is not interrupted, the newest target is remembered, and
 * it is opened as soon as the push settles. A held key walks the dex at the speed the router
 * commits, and no press is silently dropped.
 *
 * What "settles" means here is the **route**, not the animation ({@link runViewTransition}'s
 * `settle: 'update'`): the queue used to wait for `transition.finished`, so a held key moved one
 * species per 260ms of animation, and the second press of a sequence waited out the first press's
 * whole transition before it was even opened. The first press animates, the presses after it are
 * plain route changes ({@link viewTransitionInFlight}), and the plate morphs again once the reader
 * stops.
 *
 * Every move here is animated. The route's documents load in the background
 * (`routing.loaders: 'background'`), so a push commits as soon as its read is answered — a warm
 * neighbour is a cache read, so that is the next frame; `src/species-cache.ts`, which used to answer
 * "can the cache pay for this move?", is gone.
 */
import { nextTick } from 'vue';
import { useRouter, type RouteLocationRaw } from 'vue-router';

import { generationFromQuery } from './generation-filter.js';
import { speciesLocation } from './species-path.js';
import { prepareSpriteMorph } from './sprite-slot.js';
import {
  runViewTransition,
  viewTransitionInFlight,
  type TransitionDirection,
} from './view-transition.js';

/** The navigation surface the list, the species page and the mobile bar share. */
export interface DexNavigation {
  /** Pushes a location inside a view transition. */
  open(to: RouteLocationRaw, direction?: TransitionDirection): Promise<void>;
  /** Pushes one species' page. */
  openSpecies(id: number, direction?: TransitionDirection): Promise<void>;
}

export function useDexNavigation(): DexNavigation {
  const router = useRouter();

  /** `true` while a push this composable started is still settling. */
  let busy = false;
  /** The newest location asked for while `busy`; opened as soon as the current push settles. */
  let queued: { readonly to: RouteLocationRaw; readonly direction: TransitionDirection } | null =
    null;

  /**
   * One push. It resolves when the **route has committed**, not when the animation has finished: the
   * queue below is drained at the speed the router commits, so a held arrow key walks the dex instead
   * of waiting out the 260ms transition of every screen it passes through. A press that arrives while
   * a transition is already running does not start another one ({@link viewTransitionInFlight}), which
   * is what keeps an intermediate press down to a frame.
   */
  async function push(to: RouteLocationRaw, direction: TransitionDirection): Promise<void> {
    try {
      await runViewTransition(() => router.push(to), {
        direction,
        transition: !viewTransitionInFlight(),
        settle: 'update',
      });
    } catch {}
  }
  async function open(
    to: RouteLocationRaw,
    direction: TransitionDirection = 'forward',
  ): Promise<void> {
    if (busy) {
      queued = { to, direction };
      return;
    }
    busy = true;
    try {
      await push(to, direction);
      while (queued !== null) {
        const next = queued;
        queued = null;
        // oxlint-disable-next-line no-await-in-loop -- one push at a time is the point
        await push(next.to, next.direction);
      }
    } finally {
      busy = false;
      queued = null;
    }
  }

  return {
    open,
    async openSpecies(id: number, direction: TransitionDirection = 'forward'): Promise<void> {
      prepareSpriteMorph(id);
      await nextTick();
      await open(
        speciesLocation(id, generationFromQuery(router.currentRoute.value.query['gen'])),
        direction,
      );
    },
  };
}
