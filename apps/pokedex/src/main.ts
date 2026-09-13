/**
 * The browser entry point (`src/main.ts`).
 *
 * The router is **one call**: `createFlammeRouter` reads the generated route table
 * (`$flamme/routes`, written by `flamme()` from `src/pages/**`), binds every page's loader to this
 * client and hands back the `DataLoaderPlugin` options. There is no route table here, no
 * `createRouteLoaders`, no `meta.loaders` and no `provide`: the generator owns all of it, and the
 * pages call `usePageQuery()` with no argument.
 *
 * The client is built inside `start()` (one per page load, never at module scope, §8.11) and
 * installed before the router mounts, so the first component that calls a composable already has
 * its client injected.
 *
 * Local-first (`@flamme/local`): the container also carries the durable cache and the offline queue.
 * `await flamme.local.hydrate()` restores both **before** the router is built, so a warm page load
 * paints from the device with no request at all, and a queued write comes back with it. The Vue
 * plugin is installed next to the Flamme one so any component can call `useLocalFirst()`.
 *
 * Order: the Flamme client, `DataLoaderPlugin` (before the router, the order vue-router documents),
 * then the router. `DataLoaderPlugin` installs the navigation guards that run each route's
 * generated loaders, so the page's request is already issued while the navigation resolves (REQ-4).
 */
import { localFirstPlugin } from '@flamme/local/vue';
import { DataLoaderPlugin } from '@flamme/router';
import { createApp } from 'vue';
import { createWebHistory } from 'vue-router';

import App from './pages/+layout.vue';
import { createAppClient } from './client.js';
import { createAppRouter } from './routes.js';

// Vite's CSS pipeline is entered through a bare import, and there is no binding to assign.
// oxlint-disable-next-line import/no-unassigned-import
import './styles.css';

async function start(): Promise<void> {
  const flamme = createAppClient();
  // before the router and before the first render: the loaders must be able to read the restored
  // cache, and hydration is what re-derives a queued local write into its optimistic layer
  await flamme.local.hydrate();
  const { router, dataLoader } = await createAppRouter({
    client: flamme.client,
    history: createWebHistory(),
  });
  const app = createApp(App);

  app.use(flamme.plugin);
  app.use(localFirstPlugin(flamme.local));
  app.use(DataLoaderPlugin, dataLoader());
  app.use(router);
  // Mounted before the first navigation settles (the page's loader makes `isReady()` wait for its
  // request). The shell renders its own loading state and the layout's `Favorites` query is issued
  // against an empty cache; waiting for the loader first would leave that query reading the cache
  // the loader had just written, and it would never send a request of its own.
  app.mount('#app');
}

void start();
