/**
 * The dex's imperative navigation, in one place.
 *
 * `NavLink` covers a click on a link. Three call sites are not a click on a link: the list's Enter
 * key, the species page's swipe gesture and its arrow keys, and the mobile bar's random button. They
 * all have to navigate **inside a view transition**, with a direction, and none of them should have
 * to know how a transition is started.
 */
import { useRouter, type RouteLocationRaw } from 'vue-router';

import { speciesPath } from './species-path.js';
import { runViewTransition, type TransitionDirection } from './view-transition.js';

/** The navigation surface the list, the species page and the mobile bar share. */
export interface DexNavigation {
  /** Pushes a location inside a view transition. */
  open(to: RouteLocationRaw, direction?: TransitionDirection): Promise<void>;
  /** Pushes one species' page. */
  openSpecies(id: number, direction?: TransitionDirection): Promise<void>;
}

export function useDexNavigation(): DexNavigation {
  const router = useRouter();

  async function open(to: RouteLocationRaw, direction: TransitionDirection = 'forward'): Promise<void> {
    try {
      await runViewTransition(() => router.push(to), { direction });
    } catch {
      // A cancelled or duplicated navigation is not an error a caller renders.
    }
  }

  return {
    open,
    openSpecies(id: number, direction: TransitionDirection = 'forward'): Promise<void> {
      return open(speciesPath(id), direction);
    },
  };
}
