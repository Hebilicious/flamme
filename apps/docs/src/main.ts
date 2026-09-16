/**
 * The browser entry point.
 *
 * The order is the pokedex app's, with one addition for prerendering:
 *
 *   1. build the container with the prerendered cache payload (`src/hydrate.ts`), so the first client
 *      render has exactly the data the HTML was rendered from;
 *   2. `await flamme.ready`, so the durable snapshot and its queued writes are restored before
 *      anything reads the cache;
 *   3. install the client, `DataLoaderPlugin` (before the router, the order vue-router documents) and
 *      the router, whose table is the generated one;
 *   4. `await router.isReady()`, so the initial navigation's loaders have run against the hydrated
 *      cache before the first render. Mounting earlier would paint a loading state over prerendered
 *      HTML and make hydration a mismatch;
 *   5. mount: `createSSRApp` hydrates the prerendered markup when the page carries a payload, and
 *      `createApp` renders from scratch when it does not (a dev server, an unprerendered route);
 *   6. `installClientNavigation` (`src/navigation.ts`): plain `<a>` links in the rendered content
 *      route through the router, prefetch on hover and on viewport entry, and fade the content area in
 *      once the new page is in the DOM.
 *
 * The service worker is registered last and only in a production build: it is what makes the *next*
 * load work with the network off, and a dev server has no `dist/sw.js` to register. `checkForUpdate`
 * is the other half of that: a client-side route change never asks the browser for `sw.js`, so every
 * completed navigation asks it whether a newer build has been deployed.
 */
import { DataLoaderPlugin } from '@flamme/router';
import { createApp, createSSRApp, h } from 'vue';
import { RouterView, createWebHistory } from 'vue-router';

import { createDocsClient } from './client.js';
import { readHydratePayload } from './hydrate.js';
import { installClientNavigation } from './navigation.js';
import { createAppRouter } from './routes.js';
import { installStyleSwitch } from './style-switch.js';
import { registerServiceWorker, checkForUpdate } from './sw.js';

// Vite's CSS pipeline is entered through a bare import, and there is no binding to assign.
// oxlint-disable-next-line import/no-unassigned-import
import './styles.css';

async function start(): Promise<void> {
  // The payload is the marker for "this HTML was prerendered": with it, the mount is a hydration and
  // the first render must match; without it (`vite dev`, a route the prerender never wrote), there is
  // nothing to hydrate and the app renders client-side, which is why the two branches build a
  // different app.
  const hydrate = readHydratePayload();
  const flamme = createDocsClient(hydrate === undefined ? {} : { hydrate });
  await flamme.ready;
  const { router, dataLoader } = await createAppRouter({
    client: flamme.client,
    history: createWebHistory(),
  });
  const app = (hydrate === undefined ? createApp : createSSRApp)({ render: () => h(RouterView) });
  app.use(flamme.plugin);
  app.use(DataLoaderPlugin, dataLoader());
  app.use(router);
  await router.isReady();
  app.mount('#app');
  installClientNavigation(router, { afterNavigate: checkForUpdate });
  installStyleSwitch();
  if (import.meta.env.PROD) {
    registerServiceWorker();
  }
}

void start();
