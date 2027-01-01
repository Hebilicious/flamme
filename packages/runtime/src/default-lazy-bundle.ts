/**
 * Single lazy capability bundle loaded on demand by `default-lazy.ts` in browser production
 * builds when an unpruned `Client` or `Cache` exercises an optional subsystem. Keeping all seven
 * optional capability wrappers in one dynamic chunk avoids fragmenting the eager entry chunk in
 * Vite 8 Rolldown while keeping every heavy runtime module (`lists.ts`, `pages.ts`, `missing.ts`,
 * `deferred-tracker.ts`, `incremental-runner.ts`, `optimistic.ts`) behind its own lazy import.
 */
export { listsCapability } from './cache/lists-capability.js';
export { optimisticCapability } from './cache/optimistic-capability.js';
export { pagesCapability } from './cache/page-store.js';
export { clientDeferCapability } from './client-defer.js';
export { clientPagesCapability } from './client-pagination.js';
export { clientRefetchCapability } from './client-refetch.js';
export { windowRefetchCapability } from './client-window-refetch.js';
