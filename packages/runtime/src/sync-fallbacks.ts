/**
 * Synchronous module fallbacks used outside Vite browser production bundles (Node, Vitest, Vite
 * dev, and SSR). Every call site guards these helpers behind `if (!BROWSER_PROD)` so Vite folds
 * them out completely in SPA production builds and keeps the underlying optional subsystems in
 * lazy chunks (or 0 bytes when unused).
 */
import { ListManager } from './cache/lists.js';
import {
  buildConnection,
  cursorHandlers,
  locateConnection,
  offsetHandlers,
  pageKeyFor,
  readConnection,
  rewriteCursorArgs,
} from './cache/pages.js';
import { DeferredOccurrenceTracker } from './deferred-tracker.js';
import {
  consumeClientDeferred,
  consumePatches,
  prepareIncrementalTracking,
} from './incremental-runner.js';
import {
  extractKeyValue,
  fetchClientDeferredSpec,
  hasNonNullFragmentField,
  missingFieldCount,
  MissingFieldBatcher,
  resolveDeferredTargetRefs,
  resolveRetryableDeferredTarget,
} from './missing.js';
import { createSsrDeferredStream } from './ssr-stream.js';

export function syncListManagerCtor(): typeof ListManager {
  return ListManager;
}

export function syncPagesModule(): {
  readonly buildConnection: typeof buildConnection;
  readonly cursorHandlers: typeof cursorHandlers;
  readonly locateConnection: typeof locateConnection;
  readonly offsetHandlers: typeof offsetHandlers;
  readonly pageKeyFor: typeof pageKeyFor;
  readonly readConnection: typeof readConnection;
  readonly rewriteCursorArgs: typeof rewriteCursorArgs;
} {
  return {
    buildConnection,
    cursorHandlers,
    locateConnection,
    offsetHandlers,
    pageKeyFor,
    readConnection,
    rewriteCursorArgs,
  };
}

export function syncMissingModule(): {
  readonly extractKeyValue: typeof extractKeyValue;
  readonly fetchClientDeferredSpec: typeof fetchClientDeferredSpec;
  readonly hasNonNullFragmentField: typeof hasNonNullFragmentField;
  readonly missingFieldCount: typeof missingFieldCount;
  readonly MissingFieldBatcher: typeof MissingFieldBatcher;
  readonly resolveDeferredTargetRefs: typeof resolveDeferredTargetRefs;
  readonly resolveRetryableDeferredTarget: typeof resolveRetryableDeferredTarget;
} {
  return {
    extractKeyValue,
    fetchClientDeferredSpec,
    hasNonNullFragmentField,
    missingFieldCount,
    MissingFieldBatcher,
    resolveDeferredTargetRefs,
    resolveRetryableDeferredTarget,
  };
}

export function syncIncrementalRunner(): {
  readonly prepareIncrementalTracking: typeof prepareIncrementalTracking;
  readonly consumeClientDeferred: typeof consumeClientDeferred;
  readonly consumePatches: typeof consumePatches;
} {
  return {
    prepareIncrementalTracking,
    consumeClientDeferred,
    consumePatches,
  };
}

export function syncDeferredTrackerCtor(): typeof DeferredOccurrenceTracker {
  return DeferredOccurrenceTracker;
}

export { createSsrDeferredStream as syncCreateSsrDeferredStream };
