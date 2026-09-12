/**
 * The router harness: a real Vue app, a real memory-history router, the loader plugin installed in
 * the documented order (`app.use(DataLoaderPlugin, { router })` before `app.use(router)`) and a lazy
 * page module exporting the loader, which is how vue-router discovers loaders through `record.mods`.
 */
import { createApp, type App } from 'vue';
import {
  createMemoryHistory,
  createRouter,
  type RouteComponent,
  type RouteRecordRaw,
  type Router,
} from 'vue-router';

import { DataLoaderPlugin } from '../src/loader.js';

/** A lazy page module exporting the loaders the navigation guard collects. */
export function lazyPage(exports: Record<string, unknown>): RouteComponent {
  const load = (): Promise<Record<string, unknown>> => Promise.resolve(exports);
  return load;
}

export interface Harness {
  readonly app: App;
  readonly router: Router;
}

/** Builds an app + router with the loader plugin installed in the documented order. */
export function createHarness(routes: RouteRecordRaw[]): Harness {
  const router = createRouter({ history: createMemoryHistory(), routes });
  // The error tests assert the push rejection; without a handler vue-router also console.errors it.
  router.onError(() => {});
  const app = createApp({ render: () => null });
  app.use(DataLoaderPlugin, { router });
  app.use(router);
  return { app, router };
}

/** Polls a condition across macrotasks; throws rather than hanging when it never holds. */
export async function waitFor(predicate: () => boolean, turns = 64): Promise<void> {
  const attempt = async (remaining: number): Promise<void> => {
    if (predicate()) {
      return;
    }
    if (remaining <= 0) {
      throw new Error('waitFor: the condition never became true');
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    return attempt(remaining - 1);
  };
  return attempt(turns);
}
