/**
 * Progressive web app plumbing: the manifest is static (`public/manifest.webmanifest`) and the
 * service worker is a plain script (`public/sw.js`), so this module only registers it.
 *
 * The worker is registered in production builds only. In development it would sit between Vite's dev
 * server and the module graph, where its cache-first strategy would serve stale transformed modules;
 * the offline behaviour it provides is a property of the built app, which is what the browser check
 * exercises (`vite build` then `vite preview`).
 */

/** `true` when the browser can install this app and run its worker. */
export function serviceWorkersSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
}

/**
 * Registers `/sw.js`, on the window's `load` event when that has not happened yet and immediately
 * when it has.
 *
 * The two paths matter because the app's own startup awaits durable state (`await flamme.ready`,
 * an IndexedDB round trip) before it mounts, so `load` can fire before this function is reached; a
 * bare `addEventListener('load', …)` would then never run and the app would silently not install.
 *
 * A failure (an unsupported browser, a private mode that refuses storage, a worker script that did
 * not deploy) is not an app error: everything except the cold-start-offline guarantee works without
 * it.
 */
/** Registers the worker; a rejected registration is not an app error. */
function registerWorker(): void {
  void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
}

export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !serviceWorkersSupported()) {
    return;
  }
  if (document.readyState === 'complete') {
    registerWorker();
    return;
  }
  window.addEventListener('load', registerWorker, { once: true });
}
