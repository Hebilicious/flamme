/**
 * The router: `createFlammeRouter` over the generated route table, and nothing else.
 *
 * `src/pages/**` is the whole route table and `flamme()`/`flamme generate` writes it to
 * `$flamme/routes`, so this module is the one place that names the generated module, and it only
 * re-exports the generated-router factory: `src/main.ts`, `src/entry-server.ts` and `test/` all
 * build the same wiring.
 *
 * There is no handwritten route. The pokedex app has one (`/pokemon/:id`), because a file tree
 * cannot express a redirect; this app has no URL the tree does not already own.
 */
import { createFlammeRouter, type FlammeRoute, type FlammeRouter } from '@flamme/router/auto';
import type { Client } from '@flamme/runtime';
import type { RouterHistory } from 'vue-router';

// The generated table, imported rather than only read at runtime by `createFlammeRouter`: this
// module's import is what puts `$flamme/routes` in the program, and that is where the module
// augmentation that types `usePageQuery()` lives. It is re-exported for typed links and for tests.
import { pages, records } from '$flamme/routes';

export { createFlammeRouter, pages, records };
export type { FlammeRoute, FlammeRouter };

/** Options for {@link createAppRouter}: the client the generated loaders bind to, and the history. */
export interface AppRouterOptions {
  /** The app's client; every generated loader is bound to it here, once. */
  readonly client: Client;
  /** Defaults to `createWebHistory()`; the SSR entry passes a memory history. */
  readonly history?: RouterHistory;
}

/** The app's router, as the browser entry, the SSR entry and the tests build it. */
export async function createAppRouter(
  options: AppRouterOptions,
): Promise<FlammeRouter & { readonly routes: readonly FlammeRoute[] }> {
  const created = await createFlammeRouter({
    client: options.client,
    ...(options.history === undefined ? {} : { history: options.history }),
  });
  return { ...created };
}
