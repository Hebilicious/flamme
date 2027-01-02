/**
 * Synchronous module fallbacks used outside Vite browser production bundles (Node, Vitest, Vite
 * dev, and SSR). Every call site guards these helpers behind `if (!BROWSER_PROD)` so Vite folds
 * them out completely in SPA production builds and keeps the underlying optional subsystems in
 * lazy chunks (or 0 bytes when unused).
 */
import * as lists from './cache/lists.js';
import { listsCapability } from './cache/lists-capability.js';
import { optimisticCapability } from './cache/optimistic-capability.js';
import { pagesCapability } from './cache/page-store.js';
import * as pages from './cache/pages.js';
import type {
  ClientDeferCapability,
  ClientPagesCapability,
  ClientRefetchCapability,
  ListsCapability,
  OptimisticCapability,
  PagesCapability,
  WindowRefetchCapability,
} from './capabilities.js';
import { clientDeferCapability } from './client-defer.js';
import { clientPagesCapability } from './client-pagination.js';
import { clientRefetchCapability } from './client-refetch.js';
import { windowRefetchCapability } from './client-window-refetch.js';
import { DeferredOccurrenceTracker } from './deferred-tracker.js';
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

export function syncListsCapability(): ListsCapability {
  return listsCapability;
}

export function syncPagesCapability(): PagesCapability {
  return pagesCapability;
}

export function syncOptimisticCapability(): OptimisticCapability {
  return optimisticCapability;
}

export function syncClientDeferCapability(): ClientDeferCapability {
  return clientDeferCapability;
}

export function syncClientPagesCapability(): ClientPagesCapability {
  return clientPagesCapability;
}

export function syncClientRefetchCapability(): ClientRefetchCapability {
  return clientRefetchCapability;
}

export function syncWindowRefetchCapability(): WindowRefetchCapability {
  return windowRefetchCapability;
}

export {
  cacheDeferredState as syncCacheDeferredState,
  createSsrDeferredStream as syncCreateSsrDeferredStream,
};
