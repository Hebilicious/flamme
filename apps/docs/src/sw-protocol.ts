/**
 * The messages the page and the service worker agree on, in one place.
 *
 * The worker is a string (`scripts/service-worker.ts`) rendered into `dist/sw.js` at build time and the
 * page is a module (`src/sw.ts`) in the client bundle, so the two cannot import each other. They import
 * this instead: a pair of string constants, no runtime, no imports, safe on both sides of a build.
 */

/** Where the worker lives; the prerender pass writes exactly this file into `dist/`. */
export const SERVICE_WORKER_URL = '/sw.js';

/** Posted by a page that wants to know which build its controller is. Answered on the message port. */
export const ASK_VERSION = 'flamme-docs:version';

/** Broadcast by a worker from `activate`, with its version, to every page it now controls. */
export const ACTIVATED = 'flamme-docs:activated';

/**
 * The placeholder `index.html` carries in its build tag, replaced by `scripts/prerender.ts` with the
 * version of the build it is writing. The page reads the tag and compares it with its controller.
 */
export const BUILD_PLACEHOLDER = '__FLAMME_BUILD__';

/**
 * Posted by a page from a build that still shipped the update button. The worker is already active, so
 * the message is a no-op there; it exists so such a page's button does not hang after this change.
 */
export const SKIP_WAITING = 'SKIP_WAITING';

/** Same-origin URL prefix intercepted by the service worker for browser-observable proof HTTP calls. */
export const PROOF_ENDPOINT_PREFIX = '/__flamme-proof/';

/** Posted by the worker to the issuing tab to resolve one `/__flamme-proof/**` HTTP request. */
export const PROOF_FETCH = 'flamme-docs:proof-fetch';

/** Header identifying which active proof client handles a `/__flamme-proof/**` request. */
export const PROOF_CLIENT_HEADER = 'x-flamme-proof-client';

/** Header identifying one specific in-flight call on a proof client. */
export const PROOF_CALL_HEADER = 'x-flamme-proof-call';
