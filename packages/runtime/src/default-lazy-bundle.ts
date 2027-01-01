/**
 * Single lazy capability bundle loaded on demand by `default-lazy.ts` in browser production
 * builds when an unpruned `Client` or `Cache` exercises an optional subsystem. Each export is
 * guarded by its own `FLAMME_CAP_*` compile-time flag so selective capability builds (`@defer`
 * without `@paginate`, etc.) still drop disabled capability modules completely.
 */
import { listsCapability as rawLists } from './cache/lists-capability.js';
import { optimisticCapability as rawOptimistic } from './cache/optimistic-capability.js';
import { pagesCapability as rawPages } from './cache/page-store.js';
import type {
  ClientDeferCapability,
  ClientPagesCapability,
  ClientRefetchCapability,
  ListsCapability,
  OptimisticCapability,
  PagesCapability,
  WindowRefetchCapability,
} from './capabilities.js';
import { clientDeferCapability as rawClientDefer } from './client-defer.js';
import { clientPagesCapability as rawClientPages } from './client-pagination.js';
import { clientRefetchCapability as rawClientRefetch } from './client-refetch.js';
import { windowRefetchCapability as rawWindowRefetch } from './client-window-refetch.js';

declare const FLAMME_CAP_LISTS: boolean | undefined;
declare const FLAMME_CAP_PAGINATE: boolean | undefined;
declare const FLAMME_CAP_OPTIMISTIC: boolean | undefined;
declare const FLAMME_CAP_DEFER: boolean | undefined;
declare const FLAMME_CAP_REFETCH: boolean | undefined;
declare const FLAMME_CAP_WINDOW_REFETCH: boolean | undefined;

export const listsCapability: ListsCapability | null =
  typeof FLAMME_CAP_LISTS === 'undefined' || FLAMME_CAP_LISTS ? rawLists : null;
export const pagesCapability: PagesCapability | null =
  typeof FLAMME_CAP_PAGINATE === 'undefined' || FLAMME_CAP_PAGINATE ? rawPages : null;
export const optimisticCapability: OptimisticCapability | null =
  typeof FLAMME_CAP_OPTIMISTIC === 'undefined' || FLAMME_CAP_OPTIMISTIC ? rawOptimistic : null;
export const clientDeferCapability: ClientDeferCapability | null =
  typeof FLAMME_CAP_DEFER === 'undefined' || FLAMME_CAP_DEFER ? rawClientDefer : null;
export const clientPagesCapability: ClientPagesCapability | null =
  typeof FLAMME_CAP_PAGINATE === 'undefined' || FLAMME_CAP_PAGINATE ? rawClientPages : null;
export const clientRefetchCapability: ClientRefetchCapability | null =
  typeof FLAMME_CAP_REFETCH === 'undefined' || FLAMME_CAP_REFETCH ? rawClientRefetch : null;
export const windowRefetchCapability: WindowRefetchCapability | null =
  typeof FLAMME_CAP_WINDOW_REFETCH === 'undefined' || FLAMME_CAP_WINDOW_REFETCH
    ? rawWindowRefetch
    : null;
