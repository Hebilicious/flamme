/**
 * Lightweight lazy pagination handler facade (`cursorHandlers`, `offsetHandlers`).
 *
 * Kept separate from `./index.ts` so bundlers do not create a circular chunk dependency between
 * `cache.ts` and `cache/index.ts` when `useQuery` splits into a lazy route chunk, while keeping
 * `./pages.ts` dynamically imported in browser production builds.
 */
import type { Artifact, Variables } from '../artifact.js';
import type { Client } from '../client.js';
import { syncPagesModule } from '../sync-fallbacks.js';
import type { Cache } from './index.js';
import type { OffsetHandlers } from './pages.js';

type ViteImportMeta = ImportMeta & {
  readonly env?: { readonly PROD?: boolean; readonly SSR?: boolean };
};

const BROWSER_PROD =
  (import.meta as ViteImportMeta).env?.PROD === true &&
  (import.meta as ViteImportMeta).env?.SSR === false;

export type PagesModule = ReturnType<typeof syncPagesModule>;

let loadedPagesMod: PagesModule | null = null;

/** Ensures the pagination helpers module is loaded before capturing or reading pages. */
export async function ensureCachePages(_cache?: Cache): Promise<PagesModule> {
  if (loadedPagesMod === null) {
    loadedPagesMod = await import('./pages.js');
  }
  return loadedPagesMod;
}

/** Returns the pagination helpers module synchronously when already loaded or outside browser prod. */
export function getPagesSync(): PagesModule | null {
  if (loadedPagesMod !== null) {
    return loadedPagesMod;
  }
  if (!BROWSER_PROD) {
    loadedPagesMod = syncPagesModule();
    return loadedPagesMod;
  }
  return null;
}

/**
 * The imperative page helpers the Vue layer builds its handle on. Deliberately **not reactive**:
 * `runtime` has no Vue dependency (§2.2 rule 3).
 */
export function cursorHandlers(
  artifact: Artifact,
  client: Client,
): {
  loadNextPage(variables: Variables): Promise<void>;
  loadPreviousPage(variables: Variables): Promise<void>;
  nextCursor(variables: Variables): string | null;
  previousCursor(variables: Variables): string | null;
} {
  return {
    loadNextPage: (variables) => {
      const sync = getPagesSync();
      if (sync !== null) {
        return sync.cursorHandlers(artifact, client).loadNextPage(variables);
      }
      return ensureCachePages(client.cache).then((mod) =>
        mod.cursorHandlers(artifact, client).loadNextPage(variables),
      );
    },
    loadPreviousPage: (variables) => {
      const sync = getPagesSync();
      if (sync !== null) {
        return sync.cursorHandlers(artifact, client).loadPreviousPage(variables);
      }
      return ensureCachePages(client.cache).then((mod) =>
        mod.cursorHandlers(artifact, client).loadPreviousPage(variables),
      );
    },
    nextCursor: (variables) => {
      const mod = getPagesSync();
      return mod === null ? null : mod.cursorHandlers(artifact, client).nextCursor(variables);
    },
    previousCursor: (variables) => {
      const mod = getPagesSync();
      return mod === null ? null : mod.cursorHandlers(artifact, client).previousCursor(variables);
    },
  };
}

/**
 * The imperative offset page helper the Vue layer builds its handle on.
 *
 * Houdini's `offsetHandlers` (`runtime/pagination.ts:416-545`) has no `loadPreviousPage` and no
 * `pageInfo`: an offset list has no cursors, so there is nothing to page backwards to. `getOffset`
 * is the current window length (all pages merged in Infinite mode, the current page in
 * `SinglePage`), falling back to the artifact's `pageSize`.
 */
export function offsetHandlers(artifact: Artifact, client: Client): OffsetHandlers {
  let delegate: OffsetHandlers | null = null;
  return {
    offset: (variables) => {
      const mod = getPagesSync();
      if (mod === null) {
        return 0;
      }
      const active = delegate ?? (delegate = mod.offsetHandlers(artifact, client));
      return active.offset(variables);
    },
    loadNextPage: (variables) => {
      const sync = getPagesSync();
      if (sync !== null) {
        const active = delegate ?? (delegate = sync.offsetHandlers(artifact, client));
        return active.loadNextPage(variables);
      }
      return ensureCachePages(client.cache).then((mod) => {
        const active = delegate ?? (delegate = mod.offsetHandlers(artifact, client));
        return active.loadNextPage(variables);
      });
    },
  };
}
