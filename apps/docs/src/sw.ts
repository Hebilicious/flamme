/**
 * The service worker's registration and its update path.
 *
 * The worker itself is `scripts/service-worker.ts`, emitted to `dist/sw.js` by the prerender pass
 * together with `dist/precache-manifest.json`. This module is the page's half of the contract:
 *
 *   - **register** it, in production only (a dev server has no `sw.js`);
 *   - **first install** takes over immediately. There is no page under the old worker's control, so
 *     there is nothing to interrupt, and a reader who then goes offline is covered on the first
 *     reload rather than the second;
 *   - **an update** does not take over. The worker waits, {@link updateReady} becomes true, and the
 *     page shows a button. Only a click posts `SKIP_WAITING`, and the `controllerchange` that follows
 *     reloads once. That is the whole update path: an explicit cache version
 *     (`flamme-docs-<hash>`), an explicit wait, an explicit reload.
 *
 * Nothing here is required for the app to work: without a service worker the content still resolves
 * from the bundle and the cache still persists in IndexedDB, but a cold reload with the network off
 * would have no shell to load. The worker is what makes *reload* offline, and it is the reason the
 * built app is served over HTTP rather than opened from the filesystem.
 */

import { shallowRef, type ShallowRef } from 'vue';

/** Where the worker lives; the prerender pass writes exactly this file into `dist/`. */
export const SERVICE_WORKER_URL = '/sw.js';

/** The message that tells a waiting worker to activate now. */
export const SKIP_WAITING = 'SKIP_WAITING';

/** `true` when a newer build is installed and waiting for the reader to accept it. */
export const updateReady: ShallowRef<boolean> = shallowRef(false);

let registration: ServiceWorkerRegistration | null = null;
let reloading = false;

/** The worker's `install` step: precache the manifest, then decide whether to wait. */
function watchInstalling(worker: ServiceWorker): void {
  worker.addEventListener('statechange', () => {
    if (worker.state !== 'installed') return;
    if (navigator.serviceWorker.controller === null) {
      // The first install: nothing is controlled yet, so taking over costs nothing.
      worker.postMessage({ type: SKIP_WAITING }, []);
      return;
    }
    updateReady.value = true;
  });
}

/** Installs the update: the waiting worker activates, and the controller change reloads the page. */
export function applyUpdate(): void {
  const waiting = registration?.waiting;
  if (waiting === null || waiting === undefined) {
    updateReady.value = false;
    return;
  }
  waiting.postMessage({ type: SKIP_WAITING }, []);
}

/**
 * Registers the worker. Returns a disposer that removes the page-side listeners (the worker stays
 * registered: a docs page does not uninstall the reader's offline copy).
 */
export function registerServiceWorker(): () => void {
  if (!('serviceWorker' in navigator)) {
    return () => {};
  }
  const onControllerChange = (): void => {
    if (reloading) return;
    reloading = true;
    updateReady.value = false;
    location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
  void navigator.serviceWorker
    .register(SERVICE_WORKER_URL, { scope: '/' })
    .then((created) => {
      registration = created;
      if (created.waiting !== null) {
        // A worker from an earlier visit is already waiting: an update is available at boot.
        updateReady.value = navigator.serviceWorker.controller !== null;
      }
      created.addEventListener('updatefound', () => {
        const installing = created.installing;
        if (installing !== null) {
          watchInstalling(installing);
        }
      });
      return undefined;
    })
    .catch((error: unknown) => {
      // A registration failure is not a page failure: the app is local-first either way.
      console.warn('[docs] no service worker:', error);
    });
  return () => navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
}
