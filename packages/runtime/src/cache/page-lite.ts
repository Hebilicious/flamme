/**
 * Lightweight pagination snapshot constants and wire mappers (§6.8, §6.10).
 *
 * Kept separate from `./pages.js` so `Cache` serialization/hydration and `Client` fallbacks never
 * pull the pagination handlers into bundles that never use `@paginate`.
 */
import type { ConnectionSnapshot, PageInfo } from '../cache.js';
import type { SerializedPage } from '../serialize.js';

/** The fallback `PageInfo` when a connection is absent or incomplete. */
export const NULL_PAGE_INFO: PageInfo = {
  startCursor: null,
  endCursor: null,
  hasNextPage: false,
  hasPreviousPage: false,
};

/** The wire form of an in-memory connection snapshot, carrying the pagination mode (§6.10). */
export function toSerializedPage(
  page: ConnectionSnapshot,
  mode: 'SinglePage' | 'Infinite',
): SerializedPage {
  return {
    path: [...page.path],
    ids: [...page.ids],
    edges: page.edges.map((edge) => ({ cursor: edge.cursor, id: edge.id })),
    pageInfo: { ...page.pageInfo },
    complete: page.complete,
    mode,
  };
}

/** The in-memory form of a hydrated page; `ids` falls back to the edge ids (§6.10). */
export function fromSerializedPage(page: SerializedPage): ConnectionSnapshot {
  return {
    path: [...page.path],
    ids: page.ids.length > 0 ? [...page.ids] : page.edges.map((edge) => edge.id),
    edges: page.edges.map((edge) => ({ cursor: edge.cursor, id: edge.id })),
    pageInfo: { ...page.pageInfo },
    complete: page.complete,
  };
}
