/**
 * The browser entry point.
 *
 * The order is the contract: the container first, then `await flamme.ready` (every client exists and
 * every durable snapshot is restored before anything reads a cache), then the router built over the
 * app's client registry, then `DataLoaderPlugin` **before** the router (the order vue-router
 * documents, and what runs the generated loaders during a navigation), then the mount.
 */
import { DataLoaderPlugin } from '@flamme-graphql/router';
import { createApp, h } from 'vue';
import { RouterView, createWebHistory } from 'vue-router';

import { createStorefrontClient } from './client.js';
import { createStorefrontRouter } from './routes.js';

async function start(): Promise<void> {
  const flamme = createStorefrontClient();
  await flamme.ready;
  const { router, dataLoader } = await createStorefrontRouter({
    clients: flamme.clients,
    history: createWebHistory(),
  });
  const app = createApp({ render: () => h(RouterView) });
  app.use(flamme.plugin);
  app.use(DataLoaderPlugin, dataLoader());
  app.use(router);
  app.mount('#app');
}

void start();
