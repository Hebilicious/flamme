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
import { DataLoaderPlugin } from '@flamme-graphql/router';
import { createVaporApp, createVaporSSRApp } from 'vue';
import { createWebHistory } from 'vue-router';

import App from './App.vue';

import { createDocsClient } from './client.js';
import { applyDocumentHead } from './head.js';
import { createDocsBrowserTransport } from './http-transport.js';
import { readHydratePayload } from './hydrate.js';
import { installClientNavigation } from './navigation.js';
import { createAppRouter } from './routes.js';
import { installStyleSwitch } from './style-switch.js';
import { registerServiceWorker, checkForUpdate } from './sw.js';

// oxlint-disable-next-line import/no-unassigned-import
import 'virtual:cssforge.css';
// oxlint-disable-next-line import/no-unassigned-import
import './styles/base.css';
// oxlint-disable-next-line import/no-unassigned-import
import './styles/prose.css';
// oxlint-disable-next-line import/no-unassigned-import
import './styles/twoslash.css';
// oxlint-disable-next-line import/no-unassigned-import
import './styles/benchmarks.css';
// oxlint-disable-next-line import/no-unassigned-import
import './styles/indexes.css';

async function start(): Promise<void> {
  const hydrate = readHydratePayload();
  const transport = createDocsBrowserTransport();
  const flamme = createDocsClient(hydrate === undefined ? { transport } : { hydrate, transport });
  await flamme.ready;
  const { router, dataLoader } = await createAppRouter({
    client: flamme.client,
    history: createWebHistory(),
  });
  const app = (hydrate === undefined ? createVaporApp : createVaporSSRApp)(App);
  app.use(flamme.plugin);
  app.use(DataLoaderPlugin, dataLoader());
  app.use(router);
  await router.isReady();
  app.mount('#app');
  applyDocumentHead(router.currentRoute.value.path);
  installClientNavigation(router, {
    afterNavigate: () => {
      applyDocumentHead(router.currentRoute.value.path);
      checkForUpdate();
    },
  });
  installStyleSwitch();
  if (import.meta.env.PROD) {
    registerServiceWorker();
  }
}

void start();
