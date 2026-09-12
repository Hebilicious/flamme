/**
 * The browser entry point. The client is built inside `start()` (one per page load, never at module
 * scope, §8.11) and installed before the router mounts, so the first component that calls a composable
 * already has its client injected.
 *
 * Three installs, in this order:
 *
 * 1. the Flamme client, for every composable;
 * 2. the app's loaders, so `useRouteQuery(useAppLoaders().info)` finds the loader the router was
 *    built with;
 * 3. `DataLoaderPlugin` before the router, the order vue-router documents. It installs the
 *    navigation guards that run the route's `meta.loaders`, so the page's `Info` request is already
 *    issued while the navigation resolves (REQ-4.1).
 */
import { DataLoaderPlugin } from '@flamme/router';
import { createApp } from 'vue';

import App from './App.vue';
import { createAppClient } from './client.js';
import { LOADERS_KEY } from './loaders.js';
import { createAppRouter, dataLoaderOptions } from './router.js';

// Vite's CSS pipeline is entered through a bare import, and there is no binding to assign.
// oxlint-disable-next-line import/no-unassigned-import
import './styles.css';

async function start(): Promise<void> {
  const flamme = createAppClient();
  const { router, loaders } = createAppRouter({ client: flamme.client });
  const app = createApp(App);

  app.use(flamme.plugin);
  app.provide(LOADERS_KEY, loaders);
  app.use(DataLoaderPlugin, dataLoaderOptions(router));
  app.use(router);
  // Mounted before the first navigation settles (the `Info` loader makes `isReady()` wait for its
  // request). The shell renders its own loading state and the layout's `Favorites` query is issued
  // against an empty cache; waiting for the loader first would leave that query reading the cache the
  // loader had just written, and it would never send a request of its own.
  app.mount('#app');
}

void start();
