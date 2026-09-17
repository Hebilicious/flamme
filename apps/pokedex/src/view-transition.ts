/**
 * View Transitions, in one place.
 *
 * Every route change in this app goes through {@link runViewTransition} (`NavLink`, the dex's
 * imperative moves, and the browser's own back/forward). The wrapper exists because the requirements
 * around `document.startViewTransition` are easy to get subtly wrong:
 *
 * - **a graceful fallback**: the API is missing in older browsers (and in jsdom), so the update runs
 *   anyway and the caller's promise still settles;
 * - **`prefers-reduced-motion`**: a transition is a movement, so a user who asked for less motion
 *   gets the new state immediately, with no transition started at all;
 * - **direction**: the travel direction (`forward` for a push, `back` for a return, `none` for a
 *   change that does not travel) is published as an attribute on `<html>` before the transition
 *   starts, and `styles.css` reads it: a return settles faster than a push.
 *
 * There is **one** transition and it names **one** element, the app's shared sprite slot
 * (`src/sprite-slot.ts` owns the name and the measured travel). The source of the move (the row the
 * reader activated, or the hero they are leaving) and its destination (the species screen's hero)
 * both wear it, and every navigation that lands on a species screen goes through
 * {@link prepareSpriteMorph} before the browser captures the old screen. The chrome is never named
 * and never moves: the `root` group is stated as static in the stylesheet.
 */
import { nextTick } from 'vue';

import { clearSpriteMorph, prepareSpriteMorph } from './sprite-slot.js';

/** The attribute `styles.css` reads to pick the slide direction of the `root` group. */
export const TRANSITION_DIRECTION_ATTRIBUTE = 'data-vt-direction';

/** Which way an update travels: into a page, back out of it, or nowhere (a state change). */
export type TransitionDirection = 'forward' | 'back' | 'none';

/** `true` when the browser implements the View Transitions API. */
export function viewTransitionsSupported(): boolean {
  return typeof document !== 'undefined' && typeof document.startViewTransition === 'function';
}

/** `true` when the user asked the platform for less motion. */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Publishes the direction for `styles.css` (no-op without a document). */
export function setTransitionDirection(direction: TransitionDirection): void {
  if (typeof document === 'undefined') {
    return;
  }
  document.documentElement.setAttribute(TRANSITION_DIRECTION_ATTRIBUTE, direction);
}

/** Options for {@link runViewTransition}. */
export interface ViewTransitionOptions {
  /** Default `forward`. */
  readonly direction?: TransitionDirection;
  /**
   * `false` runs the update **without** starting a transition. Default `true`.
   *
   * A press that arrives while a transition this app started is still running is an intermediate
   * press: the reader is holding an arrow key, or walking the dex with a fast finger, and the screen
   * between two of those presses is a frame on the way rather than a place they stopped. Starting a
   * second transition there is what made the sequence slow: the browser has to capture a snapshot the
   * new transition is about to discard, and the update waits for it, so the destination lands two or
   * three frames late (and, while the fixture's `delay: 500` was still in the app's documents, a
   * whole round trip late). `src/dex-navigation.ts` and `NavLink` ask
   * {@link viewTransitionInFlight} and pass `false`, so an intermediate press is a plain, immediate
   * route change; the plate morphs again on the next press the reader makes once it has settled. The
   * shared element's name is still prepared and still cleared on every path.
   */
  readonly transition?: boolean;
  /**
   * When the returned promise resolves. Default `'transition'`: after the animation has finished.
   *
   * `'update'` resolves as soon as the update callback has run and Vue has rendered, and lets the
   * animation keep running. It is for callers that are **queuing** moves rather than making one: a
   * held arrow key must open its next species as soon as the route has committed, not wait 260ms for
   * an animation of a screen the reader has already left (`src/dex-navigation.ts`). The morph is
   * still cleared when the animation ends, on every path.
   */
  readonly settle?: 'transition' | 'update';
}

/** How many transitions this app has started and not yet seen finish. */
let running = 0;

/**
 * `true` while a view transition this app started is still running.
 *
 * It counts the app's **own** transitions (`document.startViewTransition` calls made through
 * {@link runViewTransition}), which is what a rapid sequence coalesces. A transition started by
 * something else in the page is not something this app can reason about.
 */
export function viewTransitionInFlight(): boolean {
  return running > 0;
}

/**
 * Runs `update` inside a view transition, or plainly when the API is unavailable, motion is reduced,
 * or the caller asked for a plain update ({@link ViewTransitionOptions.transition}). Resolves `true`
 * when a transition actually ran, which is what the browser check asserts.
 *
 * There is still no "skip this one because the cache cannot pay for it" option: route documents load
 * in the background (`flamme.config.ts`: `routing.loaders: 'background'`), so `router.push` commits
 * as soon as the request is on the wire and every move animates. What `transition: false` is for is
 * the second and later press of a rapid sequence, where an animation would cost frames the reader
 * has already moved past.
 *
 * The update callback is where the DOM changes: `runViewTransition` awaits it and a `nextTick`, so
 * Vue's render is part of the same transition and the new snapshot is the committed one.
 *
 * The shared sprite slot's morph is set up the moment the pseudo tree exists
 * ({@link morphSpriteSlot} on `ready`): that is the one moment both ends of the move can be read (the
 * old DOM is gone, its box was measured before the navigation, and the new one is committed), and it
 * is the last moment before the animations start, so the travel is in the keyframe's first frame
 * rather than one frame late. The morph is cleared in the `finally`, on every path: a name left on a
 * row would make the *next* transition abort on a duplicate.
 */
export async function runViewTransition(
  update: () => unknown,
  options: ViewTransitionOptions = {},
): Promise<boolean> {
  setTransitionDirection(options.direction ?? 'forward');

  if (options.transition === false || !viewTransitionsSupported() || prefersReducedMotion()) {
    await update();
    await nextTick();
    // no transition ran, so there is nothing to morph and no name may stay behind
    clearSpriteMorph();
    return false;
  }

  /** The update's own failure, kept out of the browser's promise chain so it can be re-thrown. */
  let failure: { error: unknown } | null = null;
  /** Resolves once the update callback has run and Vue has rendered, success or failure. */
  let markUpdated: (() => void) | null = null;
  const updated = new Promise<void>((resolve) => {
    markUpdated = resolve;
  });
  const callback = async (): Promise<void> => {
    try {
      await update();
      await nextTick();
    } catch (error) {
      failure = { error };
      throw error;
    } finally {
      markUpdated?.();
    }
  };

  let transition: ViewTransition;
  running += 1;
  try {
    transition = document.startViewTransition(callback);
  } catch {
    // A browser that throws here (a disabled API, a document that is not displayed) still gets the
    // update: the animation is optional, the state change is not.
    running -= 1;
    await callback();
    clearSpriteMorph();
    return false;
  }

  /** The animation's own end: the name comes off the shared element on every path. */
  const animationDone = transition.finished
    .catch(() => {
      // A skipped or interrupted transition rejects `finished`; the update it carried already ran.
    })
    .then(() => {
      running -= 1;
      clearSpriteMorph();
      return true;
    });

  if (options.settle === 'update') {
    await updated;
    // the animation is left to run out; a caller that is walking the dex must not wait for it
    void animationDone;
    if (failure !== null) {
      throw (failure as { error: unknown }).error;
    }
    return true;
  }

  await animationDone;
  if (failure !== null) {
    throw (failure as { error: unknown }).error;
  }
  return true;
}

/** The router surface {@link installHistoryTransitions} needs. */
export interface RouteSettleSource {
  /**
   * Calls `listener` after the next navigation settles, and returns the unsubscribe. `vue-router`'s
   * `afterEach` is exactly this.
   */
  afterEach(listener: () => void): () => void;
}

/**
 * Wraps the browser's **own** back/forward navigation in a transition.
 *
 * A link click goes through {@link runViewTransition} because the app starts that navigation itself.
 * A history entry does not: the router's own `popstate` listener starts the navigation, and the
 * transition has to be started *synchronously* in the same event, before the router touches the DOM,
 * or the old snapshot is already gone. So this listens alongside the router, starts the transition
 * immediately, and lets its callback wait for the navigation to settle.
 *
 * The wait is bounded (`timeoutMs`): a `popstate` that produces no navigation (the same route, an
 * aborted guard) would otherwise leave the transition callback pending forever, and a view transition
 * that never finishes leaves the page in its captured state.
 */
export function installHistoryTransitions(
  source: RouteSettleSource,
  options: { readonly timeoutMs?: number } = {},
): () => void {
  const timeoutMs = options.timeoutMs ?? 200;
  const onPopState = (): void => {
    // The source of a history move is the screen the reader is leaving, and this is the last moment
    // it is still on screen (`id: null` says "measure the hero I am on, I do not know where the
    // browser is taking me"). A back move onto a species screen then morphs the hero it left into
    // the hero it arrives at, exactly like the prev/next slabs; a move back to the list has no
    // destination slot at all, so nothing is named and the sprite swaps in place.
    prepareSpriteMorph(null);
    void runViewTransition(
      () =>
        new Promise<void>((resolve) => {
          let unsubscribe: (() => void) | null = null;
          let done = false;
          /**
           * Settles once, whichever comes first: the navigation, or the bound. A `source` that calls
           * its listener synchronously must not touch `unsubscribe` before it exists, which is why
           * the settle path goes through this closure rather than referencing `unsubscribe` inline.
           */
          const finish = (): void => {
            if (done) {
              return;
            }
            done = true;
            clearTimeout(timer);
            unsubscribe?.();
            resolve();
          };
          const timer = setTimeout(finish, timeoutMs);
          unsubscribe = source.afterEach(finish);
          if (done) {
            unsubscribe();
          }
        }),
      { direction: 'back' },
    );
  };
  window.addEventListener('popstate', onPopState);
  return () => {
    window.removeEventListener('popstate', onPopState);
  };
}
