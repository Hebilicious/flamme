/**
 * The service worker's registration and its update path.
 *
 * The worker itself is `scripts/service-worker.ts`, emitted to `dist/sw.js` by the prerender pass
 * together with `dist/precache-manifest.json`. This module is the page's half of the contract:
 *
 *   - **register** it, in production only (a dev server has no `sw.js`);
 *   - **a new build takes over immediately**. The worker precaches its whole version and activates
 *     (`skipWaiting`), claims the open pages (`clients.claim`) and announces its version. There is no
 *     waiting state and no button: a reader is never asked to accept an update. A worker that ends up
 *     waiting anyway - a navigation in flight can make the browser defer the activation - is released
 *     by any open page (`releaseWaiting`);
 *   - **a page reloads itself when the version under it changes**. At boot the page asks its
 *     controller which build it is (`ASK_VERSION`); when a later activation, or the `controllerchange`
 *     that follows a takeover, reports a different version, the page reloads once. A first install
 *     does not reload: the HTML the reader is looking at came from the network a moment ago and is the
 *     same build the worker just cached. A boot-time mismatch checks the workers on their way in
 *     first ({@link incomingWorkers}): a navigation that raced a deploy can be handed the *new* build's
 *     HTML while that build's worker is still installing, and a page that is already the newest build
 *     is not reloaded;
 *   - **the page asks for an update at boot and on every route change**. A client-side route change
 *     never goes near `sw.js`, so the browser would otherwise not look for a new build for as long as
 *     the reader stays on the page. `checkForUpdate` runs once the worker is registered, after every
 *     completed route change (`src/navigation.ts` calls it through the `afterNavigate` hook) and
 *     whenever a hidden page becomes visible again. A reload alone is therefore enough after a deploy.
 *
 * That is the whole update path: a versioned cache (`flamme-docs-<hash>`), an immediate activation, and
 * a reload the reader does not have to ask for.
 *
 * Nothing here is required for the app to work: without a service worker the content still resolves
 * from the bundle and the cache still persists in IndexedDB, but a cold reload with the network off
 * would have no shell to load. The worker is what makes *reload* offline, and it is the reason the
 * built app is served over HTTP rather than opened from the filesystem.
 */

import {
  ACTIVATED,
  ASK_VERSION,
  BUILD_PLACEHOLDER,
  SERVICE_WORKER_URL,
  SKIP_WAITING,
} from './sw-protocol.js';

let registration: ServiceWorkerRegistration | null = null;
/** The queue {@link checkBuild} adds to, so two workers are never compared at the same time. */
let checking: Promise<void> = Promise.resolve();
let reloading = false;

/**
 * The build this document was rendered from: the meta tag `scripts/prerender.ts` stamps into every
 * page, and the same string the worker names its cache after.
 *
 * This is the page's own identity, and it is why nothing here has to guess. A document that boots with
 * an older build's markup can be controlled by a newer worker (the browser's update check runs before
 * the document is created), and no amount of listening to `controllerchange` reveals that: the page
 * would adopt the new worker as its baseline and run the old markup under it. Comparing the markup's
 * own version with the controller's is the only test that answers the question the reader cares about.
 *
 * `null` when the page is not a prerendered document (`vite dev`, an unprerendered route), where the
 * comparison is impossible and nothing is reloaded.
 */
function documentBuild(): string | null {
  const content = document.querySelector('meta[name="flamme-build"]')?.getAttribute('content');
  if (content === null || content === undefined || content === '' || content === BUILD_PLACEHOLDER) {
    return null;
  }
  return content;
}

/** One field of a message that another program sent, read without asserting its shape. */
function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
}

/** Asks a worker which build it is, over a message channel. `null` when it does not answer. */
function askVersion(worker: ServiceWorker | null): Promise<string | null> {
  if (worker === null) return Promise.resolve(null);
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => {
      resolve(null);
    }, 2000);
    channel.port1.addEventListener(
      'message',
      (event: MessageEvent) => {
        clearTimeout(timer);
        const version = field(event.data, 'version');
        resolve(typeof version === 'string' ? version : null);
      },
      { once: true },
    );
    // A port that only has a listener is not delivering anything yet; `onmessage` starts one and
    // `addEventListener` does not, which is a silence rather than an error.
    channel.port1.start();
    try {
      worker.postMessage({ type: ASK_VERSION }, [channel.port2]);
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

/** Where a page records the build it has already reloaded away from, so it cannot do it twice. */
const RELOADED_KEY = 'flamme-docs-reloaded-from';
/** How long that record is honoured. Long enough for a reload, short enough to heal on its own. */
const RELOADED_WINDOW_MS = 60_000;
/**
 * How long a page that booted while a worker was installing waits for that worker to settle.
 *
 * A worker that is still installing cannot always answer a message yet, so a boot-time mismatch is not
 * decided while one is on its way in: the page waits for the state change and looks again. The wait is
 * bounded because a broken install must not leave a page stuck; it is generous because a slow network
 * is not a broken one, and nothing in the meantime is degraded (the page is readable, and the takeover
 * announces itself when it happens).
 */
const INCOMING_WAIT_MS = 30_000;
/** How many times the version handshake is tried before a page gives up on it. */
const HANDSHAKE_ATTEMPTS = 5;
/** How long to wait between those attempts. */
const HANDSHAKE_RETRY_MS = 400;

/**
 * Reloads the page once, on the build its markup did not come from.
 *
 * Twice would be a loop, so the document's own build is recorded before the reload: a page that comes
 * back with the same markup it reloaded away from stays put. That state is what a broken deploy looks
 * like (HTML that never got stamped with the new version), and a page that reloads forever is worse
 * than one that is a build behind.
 */
function reloadOnce(): void {
  if (reloading) return;
  reloading = true;
  const from = documentBuild();
  try {
    if (from !== null) {
      const recorded: unknown = JSON.parse(sessionStorage.getItem(RELOADED_KEY) ?? 'null');
      const version: unknown =
        typeof recorded === 'object' && recorded !== null
          ? Reflect.get(recorded, 'version')
          : undefined;
      const at: unknown =
        typeof recorded === 'object' && recorded !== null ? Reflect.get(recorded, 'at') : undefined;
      const recent = typeof at === 'number' && Date.now() - at < RELOADED_WINDOW_MS;
      if (version === from && recent) return;
      sessionStorage.setItem(RELOADED_KEY, JSON.stringify({ version: from, at: Date.now() }));
    }
  } catch {
    // A reader in private mode gets the in-memory guard alone; a loop is still impossible in one
    // document, which is the case the flag covers.
  }
  // The check runs at boot, which is before `load`: a reload issued now would interrupt the load the
  // reader is waiting for. It is the same reload, one event later.
  if (document.readyState === 'complete') {
    location.reload();
    return;
  }
  addEventListener('load', () => location.reload(), { once: true });
}

/**
 * The workers the registration has besides the one the page is already talking to.
 *
 * A page whose markup does not match its controller is not necessarily stale. A navigation that raced a
 * deploy is answered with the *newest* bytes, because a document is revalidated, while the worker those
 * bytes belong to is still precaching or claiming; that worker is in this list. The document is then
 * the build of the worker on its way in, which makes it the newest build on the device rather than a
 * stale one. Reloading it would discard a page that is already current, mid-load, and the reload would
 * be answered by the very worker that is still installing.
 *
 * Asking the incoming worker which build it is settles the question without a timer, which matters
 * because the install can take as long as the network takes: a timer would either be too short (and
 * reload into the install) or needlessly slow.
 */
function incomingWorkers(current: ServiceWorker | null): readonly ServiceWorker[] {
  const workers =
    registration === null
      ? []
      : [registration.installing, registration.waiting, registration.active];
  return workers.filter((worker): worker is ServiceWorker => worker !== null && worker !== current);
}

/** The worker that is on its way in but not yet serving, or `null` when none is. */
function pendingWorker(): ServiceWorker | null {
  const worker = registration === null ? null : (registration.installing ?? registration.waiting);
  // A redundant worker is not arriving: it is an install that failed, and the page is stale after all.
  return worker === null || worker.state === 'redundant' ? null : worker;
}

/** Resolves when a worker reaches `activated` or `redundant`, or when the bound passes. */
function workerSettled(worker: ServiceWorker, timeoutMs: number): Promise<void> {
  if (worker.state === 'activated' || worker.state === 'redundant') return Promise.resolve();
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      worker.removeEventListener('statechange', onChange);
      resolve();
    };
    const onChange = (): void => {
      if (worker.state === 'activated' || worker.state === 'redundant') done();
    };
    const timer = setTimeout(done, timeoutMs);
    worker.addEventListener('statechange', onChange);
  });
}

/**
 * Compares the build this document was rendered from with the build its controller serves, and reloads
 * once when they differ.
 *
 * Called at boot, on `controllerchange`, and when a worker announces that it has activated. The three
 * cover the ways a page can end up under a worker: the one it booted with, the one that claimed it,
 * and the one that replaced it. A page whose markup and worker agree is left alone, which is what
 * keeps a first install or a plain reload from reloading itself.
 *
 * Comparisons are queued rather than raced: each one is a message round trip, and two of them in
 * flight at once could see two different controllers and report a change that is not one.
 */
function checkBuild(worker: ServiceWorker | null, arrivals = false): Promise<void> {
  checking = checking.then(
    () => checkBuildNow(worker, 0, arrivals),
    () => checkBuildNow(worker, 0, arrivals),
  );
  return checking;
}

/**
 * One queued {@link checkBuild}.
 *
 * The handshake is retried, because a page can be told about its new controller while that worker is
 * still activating and the answer does not always come back the first time. Giving up on the first
 * silence is how a page ends up running the previous build's markup under the new worker with nothing
 * left to notice: the controller has already changed, so no further `controllerchange` is coming.
 */
async function checkBuildNow(
  worker: ServiceWorker | null,
  attempt = 0,
  arrivals = false,
): Promise<void> {
  const documentVersion = documentBuild();
  if (documentVersion === null) return;
  const workerVersion = await askVersion(worker);
  if (workerVersion === null) {
    // Recursive rather than a loop, for the reason `waitForBuild` in the update check is: each try is
    // a round trip to another program, and they have to stay in order.
    if (attempt + 1 >= HANDSHAKE_ATTEMPTS) return;
    await new Promise((done) => setTimeout(done, HANDSHAKE_RETRY_MS));
    return checkBuildNow(worker, attempt + 1, arrivals);
  }
  if (workerVersion === documentVersion) return;
  if (arrivals) {
    if (await isArriving(documentVersion)) return;
    const pending = pendingWorker();
    if (pending !== null) {
      // The build this document was rendered from may belong to a worker that is still installing, and
      // such a worker cannot always answer a message yet. Wait for it to settle, then look again; this
      // is the deploy-in-flight case, and reloading into it is the state that must not happen. The wait
      // is outside the comparison queue, so a takeover that arrives meanwhile is not held behind it.
      void workerSettled(pending, INCOMING_WAIT_MS).then(() =>
        checkBuild(navigator.serviceWorker.controller, true),
      );
      return;
    }
  }
  console.warn(
    `[docs] this page was rendered from build ${documentVersion} and is controlled by ` +
      `${workerVersion}: reloading`,
  );
  reloadOnce();
}

/**
 * `true` when a worker on its way in serves the build this document was rendered from.
 *
 * The boot-time comparison is the one that can see a deploy in flight, and the one that must not
 * mistake the newest build for a stale one. See {@link incomingWorkers}.
 */
async function isArriving(documentVersion: string, index = 0): Promise<boolean> {
  // Recursive rather than a loop, for the reason the handshake is: each ask is a round trip to another
  // program, and they have to stay in order.
  const workers = incomingWorkers(navigator.serviceWorker.controller);
  if (index >= workers.length) return false;
  if ((await askVersion(workers[index] ?? null)) === documentVersion) return true;
  return isArriving(documentVersion, index + 1);
}

/**
 * Tells a worker that has installed and is waiting to take over.
 *
 * `scripts/service-worker.ts` asks to skip the wait from its own install handler, and this is the
 * second chance: a worker that installed while a navigation was in flight can be left waiting (the
 * browser defers the activation, and nothing retries it), and a waiting worker is a reader on the
 * previous build, with the previous build's cache. Any open page sends the message, which is the one
 * the retired update button used to send.
 */
function releaseWaiting(): void {
  const waiting = registration?.waiting ?? null;
  if (waiting === null) return;
  waiting.postMessage({ type: SKIP_WAITING }, []);
}

/**
 * Asks the browser whether a newer build exists.
 *
 * Called after every route change and when the page becomes visible. The browser fetches `sw.js`,
 * compares it byte for byte with the installed one, and installs the new worker when it differs; the
 * install precaches, activates, and the reload above follows. Never rejects.
 */
export function checkForUpdate(): void {
  // A worker that is waiting is a reader on the previous build: release it before, in case one is
  // already there, and let the install this call may start be caught by the `updatefound` listener.
  releaseWaiting();
  void registration?.update().catch(() => {
    // An update check that cannot reach the network is not a page failure.
  });
}

/**
 * Registers the worker. Returns a disposer that removes the page-side listeners (the worker stays
 * registered: a docs page does not uninstall the reader's offline copy).
 */
export function registerServiceWorker(): () => void {
  if (!('serviceWorker' in navigator)) {
    return () => {};
  }
  /**
   * Watches the worker that now controls the page.
   *
   * `controllerchange` can fire while that worker is still activating, and a handshake sent then may
   * go unanswered; the state change is the other half of the signal, and checking on both means the
   * page does not depend on which arrived first.
   */
  const onControllerChange = (): void => {
    const controller = navigator.serviceWorker.controller;
    if (controller !== null && controller.state !== 'activated') {
      controller.addEventListener(
        'statechange',
        () => {
          if (controller.state === 'activated') void checkBuild(controller);
        },
        { once: true },
      );
    }
    void checkBuild(controller);
  };
  const onMessage = (event: MessageEvent): void => {
    if (field(event.data, 'type') === ACTIVATED) {
      void checkBuild(navigator.serviceWorker.controller);
    }
  };
  const onVisibility = (): void => {
    if (document.visibilityState === 'visible') checkForUpdate();
  };
  /** Watches a newly found worker until it has installed, then lets it take over. */
  const onUpdateFound = (): void => {
    const installing = registration?.installing ?? null;
    if (installing === null) return;
    installing.addEventListener('statechange', () => {
      if (installing.state === 'installed') releaseWaiting();
    });
  };
  navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
  navigator.serviceWorker.addEventListener('message', onMessage);
  document.addEventListener('visibilitychange', onVisibility);
  void navigator.serviceWorker
    .register(SERVICE_WORKER_URL, { scope: '/', updateViaCache: 'none' })
    .then(async (created) => {
      registration = created;
      created.addEventListener('updatefound', onUpdateFound);
      // A worker may already be waiting from an earlier page load.
      releaseWaiting();
      // A page that boots uncontrolled is claimed by the worker that installs next; one that boots
      // under a worker is compared with it here, before the reader has read anything, and with the
      // settle a deploy in flight needs.
      await checkBuild(navigator.serviceWorker.controller, true);
      // And ask straight away: a reader who reloads a page they left open should not have to navigate
      // before the deploy they reloaded for can reach them.
      checkForUpdate();
      return undefined;
    })
    .catch((error: unknown) => {
      // A registration failure is not a page failure: the app is local-first either way.
      console.warn('[docs] no service worker:', error);
    });
  return () => {
    navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
    navigator.serviceWorker.removeEventListener('message', onMessage);
    document.removeEventListener('visibilitychange', onVisibility);
    registration?.removeEventListener('updatefound', onUpdateFound);
  };
}
