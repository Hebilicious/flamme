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
 * settle until the route's loader has answered. Starting a push per event is worse than useless:
 * vue-router aborts a navigation that a newer push supersedes, so two presses close together can
 * cancel *each other* and the dex does not move at all — which is what "the key feels stuck" was.
 *
 * So a navigation that is already in flight is not interrupted, the newest target is remembered, and
 * it is opened as soon as the push settles. A held key walks the dex at the speed the data allows,
 * and no press is silently dropped.
 */
import { useRouter, type RouteLocationRaw } from 'vue-router';

import { speciesIdOf } from './species-id.js';
import { useSpeciesCache } from './species-cache.js';
import { speciesPath } from './species-path.js';
import { runViewTransition, type TransitionDirection } from './view-transition.js';

/** The navigation surface the list, the species page and the mobile bar share. */
export interface DexNavigation {
  /** Pushes a location inside a view transition. */
  open(to: RouteLocationRaw, direction?: TransitionDirection): Promise<void>;
  /** Pushes one species' page. */
  openSpecies(id: number, direction?: TransitionDirection): Promise<void>;
}

/** A resolved location, narrowed to the two fields the transition decision reads. */
interface ResolvedLike {
  readonly matched: readonly { readonly name?: unknown }[];
  readonly params: Readonly<Record<string, unknown>>;
}

/** The species id a resolved location points at, or `null` when it is not a species page. */
function speciesIdOfLocation(location: ResolvedLike): number | null {
  return location.matched.some((record) => record.name === '[[id]]')
    ? speciesIdOf(location.params['id'])
    : null;
}

export function useDexNavigation(): DexNavigation {
  const router = useRouter();
  const speciesCache = useSpeciesCache();

  /** `true` while a push this composable started is still settling. */
  let busy = false;
  /** The newest location asked for while `busy`; opened as soon as the current push settles. */
  let queued: { readonly to: RouteLocationRaw; readonly direction: TransitionDirection } | null =
    null;

  /** One push, with the transition decision the cache answers. */
  async function push(to: RouteLocationRaw, direction: TransitionDirection): Promise<void> {
    const id = speciesIdOfLocation(router.resolve(to));
    // The arrow keys, the swipe and the Random button all come through here. A move the cache can
    // pay for is animated (the sprite morphs from one species into the next); a move that would have
    // to fetch is not, because `router.push` waits for that fetch and a transition around it would
    // hold the old screen's snapshot for the whole round trip.
    const skip = id !== null && !speciesCache.isCached(id);
    try {
      await runViewTransition(() => router.push(to), { direction, skip });
    } catch {
      // A cancelled or duplicated navigation is not an error a caller renders.
    }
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
      // The reader may have asked for several more while that settled: open the newest, then keep
      // draining, so a held key walks the dex instead of losing presses to aborted navigations.
      // Sequential by construction: one push at a time is the whole point, so the drain cannot be a
      // `Promise.all`.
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
    openSpecies(id: number, direction: TransitionDirection = 'forward'): Promise<void> {
      return open(speciesPath(id), direction);
    },
  };
}
