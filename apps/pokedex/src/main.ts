/**
 * The browser entry point. The client is built inside `start()` (one per page load, never at module
 * scope, §8.11) and installed before the router mounts, so the first component that calls a composable
 * already has its client injected.
 */
import { createApp } from 'vue';

import App from './App.vue';
import { createAppClient } from './client.js';
import { createAppRouter } from './router.js';

// Vite's CSS pipeline is entered through a bare import, and there is no binding to assign.
// oxlint-disable-next-line import/no-unassigned-import
import './styles.css';

async function start(): Promise<void> {
  const houdini = createAppClient();
  const router = createAppRouter();
  const app = createApp(App);

  app.use(houdini.plugin);
  app.use(router);
  await router.isReady();
  app.mount('#app');
}

void start();
