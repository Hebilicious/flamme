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
 *   starts, so the stylesheet can read how the reader moved even though nothing keys off it today.
 *
 * There is **one** transition, and it names **one** element: the destination species screen's hero
 * sprite ({@link HERO_TRANSITION_NAME}, bound on `.species-sprite` in `SpeciesPanel.vue`). Nothing on
 * the source side is named — a dex row's sprite carries no name — so the browser has no second box to
 * interpolate and the hero simply appears at its final box, exactly as it does on a lid-tab click.
 * The measured sprite morph (`--sprite-travel-*`, the row measurement) stays deleted. The chrome is
 * never named and never moves.
 */
import { nextTick } from 'vue';

/** The attribute `styles.css` reads to pick the slide direction of the `root` group. */
export const TRANSITION_DIRECTION_ATTRIBUTE = 'data-vt-direction';

/**
 * The app's **one** `view-transition-name`: the species hero sprite (`.species-sprite` in
 * `SpeciesPanel.vue`).
 *
 * Naming the **destination** and nothing else is the whole of the trigger-independence rule. The
 * owner's verdict was that the lid tab's swap was the good move and the list click's measured morph
 * was not, and the difference between them was that only the list click named a *source*: with a name
 * on both sides the browser interpolates the group's box from the row's 52px sprite to the hero's
 * 168px square, and with a name on one side there is nothing to interpolate. The hero is the same box
 * on every species screen (the frame around it is a fixed 10.5rem and the sprite inside is a square),
 * so a species → species move has two identical boxes and still no travel.
 */
export const HERO_TRANSITION_NAME = 'sprite-slot';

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
}

/**
 * Runs `update` inside a view transition, or plainly when the API is unavailable or motion is
 * reduced. Resolves `true` when a transition actually ran, which is what the browser check asserts.
 *
 * There is no "skip this one" option any more. There used to be, so that a species page whose data
 * the cache could not answer navigated *outside* a transition: `router.push` did not resolve until
 * the route's loader had fetched, and a transition around that held the browser's snapshot of the
 * old screen for the whole round trip. Route documents now load in the background
 * (`flamme.config.ts`: `routing.loaders: 'background'`), so the push commits immediately and every
 * move animates.
 *
 * The update callback is where the DOM changes: `runViewTransition` awaits it and a `nextTick`, so
 * Vue's render is part of the same transition and the new snapshot is the committed one.
 */
export async function runViewTransition(
  update: () => unknown,
  options: ViewTransitionOptions = {},
): Promise<boolean> {
  setTransitionDirection(options.direction ?? 'forward');

  if (!viewTransitionsSupported() || prefersReducedMotion()) {
    await update();
    await nextTick();
    return false;
  }

  /** The update's own failure, kept out of the browser's promise chain so it can be re-thrown. */
  let failure: { error: unknown } | null = null;
  const callback = async (): Promise<void> => {
    try {
      await update();
      await nextTick();
    } catch (error) {
      failure = { error };
      throw error;
    }
  };

  let transition: ViewTransition;
  try {
    transition = document.startViewTransition(callback);
  } catch {
    // A browser that throws here (a disabled API, a document that is not displayed) still gets the
    // update: the animation is optional, the state change is not.
    await callback();
    return false;
  }

  try {
    await transition.finished;
  } catch {
    // A skipped or interrupted transition rejects `finished`; the update it carried already ran.
    // The callback's own failure is re-thrown below instead, so a caller still sees it.
  }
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
