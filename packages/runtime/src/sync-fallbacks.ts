/**
 * Synchronous module fallbacks used outside Vite browser production bundles (Node, Vitest, Vite
 * dev, and SSR). Every call site guards these helpers behind `if (!BROWSER_PROD)` so Vite folds
 * them out completely in SPA production builds and keeps the underlying optional subsystems in
 * lazy chunks (or 0 bytes when unused).
 */
import * as lists from './cache/lists.js';
import * as pages from './cache/pages.js';
import { DeferredOccurrenceTracker, applyStreamListPatches } from './deferred-tracker.js';
import { cacheDeferredState } from './incremental.js';
import * as incrementalRunner from './incremental-runner.js';
import * as missing from './missing.js';
import * as optimistic from './optimistic.js';
import { createSsrDeferredStream } from './ssr-stream.js';

export function syncListsModule(): typeof lists {
  return lists;
}

export function syncPagesModule(): typeof pages {
  return pages;
}

export function syncMissingModule(): typeof missing {
  return missing;
}

export function syncIncrementalRunner(): typeof incrementalRunner {
  return incrementalRunner;
}

export function syncDeferredTrackerCtor(): typeof DeferredOccurrenceTracker {
  return DeferredOccurrenceTracker;
}

export function syncOptimisticModule(): typeof optimistic {
  return optimistic;
}

export {
  applyStreamListPatches as syncApplyStreamListPatches,
  cacheDeferredState as syncCacheDeferredState,
  createSsrDeferredStream as syncCreateSsrDeferredStream,
};
