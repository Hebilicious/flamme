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

  let busy = false;
  let queued: { readonly to: RouteLocationRaw; readonly direction: TransitionDirection } | null =
    null;

  async function push(to: RouteLocationRaw, direction: TransitionDirection): Promise<void> {
    try {
      const sameChapter =
        typeof to !== 'string' && !!to.hash && to.hash === router.currentRoute.value.hash;
      await runViewTransition(() => router.push(to), {
        direction,
        transition: !sameChapter && !viewTransitionInFlight(),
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
      const { query, params, hash } = router.currentRoute.value;
      const chapter = params['id'] === undefined ? '' : hash;
      await open(speciesLocation(id, generationFromQuery(query['gen']), query, chapter), direction);
    },
  };
}
