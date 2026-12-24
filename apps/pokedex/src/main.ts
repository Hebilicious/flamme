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
 * Local-first is the container's own `local` mode (`src/client.ts`): the one `app.use(flamme.plugin)`
 * installs the durable cache and the offline queue, and `useMutation` is local-first in every
 * component. `await flamme.ready` restores both **before** the router is built, so a warm page load
 * paints from the device with no request at all, and a queued write comes back with it.
 *
 * Order: the Flamme client, `DataLoaderPlugin` (before the router, the order vue-router documents),
 * then the router. `DataLoaderPlugin` installs the navigation guards that run each route's
 * generated loaders, so the page's request is already issued while the navigation resolves (REQ-4).
 */
import { DataLoaderPlugin } from '@flamme-graphql/router';
import { createVaporApp } from 'vue';
import { createWebHistory, loadRouteLocation } from 'vue-router';

import App from './App.vue';

import { createAppClient, transport, warmOfflineEngine } from './client.js';
import { canWarmSpecies } from './prefetch.js';
import { instrumentTransport } from './telemetry.js';
import { registerServiceWorker, serviceWorkersSupported } from './pwa.js';
import { createAppRouter } from './routes.js';
import { initHardwareTheme } from './theme-store.js';
import { burstOnTypeClick } from './type-vfx.js';
import { installHistoryTransitions } from './view-transition.js';

// oxlint-disable-next-line import/no-unassigned-import
import 'virtual:cssforge.css';
// oxlint-disable-next-line import/no-unassigned-import
import './styles.css';
// oxlint-disable-next-line import/no-unassigned-import
import './type-vfx.css';

function scheduleIdle(task: () => void): void {
  if (window.requestIdleCallback) window.requestIdleCallback(task);
  else setTimeout(task, 250);
}

async function start(): Promise<void> {
  initHardwareTheme();
  const flamme = createAppClient();
  await flamme.ready;
  const history = createWebHistory();
  const { router, dataLoader } = await createAppRouter({
    client: flamme.client,
    history,
  });
  const app = createVaporApp(App);

  installHistoryTransitions(router, { history });

  if (import.meta.env.PROD && serviceWorkersSupported()) {
    const tools = ['/party', '/types', '/moves', '/abilities', '/items'];
    let warmedCore = false;
    const warmCore = () => {
      if (warmedCore || !canWarmSpecies()) return;
      warmedCore = true;
      void warmOfflineEngine();
    };
    if (navigator.serviceWorker.controller) scheduleIdle(warmCore);
    else
      navigator.serviceWorker.addEventListener('controllerchange', () => scheduleIdle(warmCore), {
        once: true,
      });
    const stop = router.afterEach((to, _from, failure) => {
      if (failure || !tools.includes(to.path) || !canWarmSpecies()) return;
      stop();
      const warm = async () => {
        if (!canWarmSpecies()) return;
        const assets = new Set(['/sprites/6.png', '/sprites/9.png']);
        for (const { name } of performance.getEntriesByType('resource')) {
          const url = new URL(name);
          if (url.origin === location.origin && /^\/assets\/[^/]+\.(css|js)$/.test(url.pathname))
            assets.add(url.pathname);
        }
        const { warmToolIndexes } = await import('./tool-warm.js');
        await Promise.allSettled([
          ...Array.from(assets, async (path) => {
            if (!(await caches.match(path, { ignoreVary: true })))
              await fetch(path, { cache: 'force-cache' });
          }),
          ...tools.map((path) => loadRouteLocation(router.resolve(path))),
          warmToolIndexes(flamme.client, instrumentTransport(transport, true)),
        ]);
      };
      const schedule = () => {
        scheduleIdle(() => {
          void warm().catch(() => undefined);
        });
      };
      if (navigator.serviceWorker.controller) schedule();
      else navigator.serviceWorker.addEventListener('controllerchange', schedule, { once: true });
    });
  }

  app.use(flamme.plugin);
  app.use(DataLoaderPlugin, dataLoader());
  app.use(router);
  registerServiceWorker();
  document.addEventListener('click', burstOnTypeClick, true);
  app.mount('#app');
}

void start();
