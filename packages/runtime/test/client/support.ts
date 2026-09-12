/**
 * Small shared helpers for the client tests: reading a varied field out of a fixture payload and
 * settling a `send` whose promise may reject through the `throwOnError` plugin.
 */
import type { DocumentStore, QueryResult } from '../../src/index.js';
import type { InfoData } from './fixture.js';

/** The record view of a fixture payload value, or `null`. */
export function recordOf(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- fixture payloads are plain JSON objects
  return value as Record<string, unknown>;
}

/** The move name of the first edge: the field the fixtures vary to tell payloads apart. */
export function firstMoveName(data: InfoData | null): unknown {
  const edges = data?.species?.moves?.edges;
  if (!Array.isArray(edges)) {
    return undefined;
  }
  const edge = recordOf(edges[0]);
  const node = recordOf(edge?.['node']);
  const move = recordOf(node?.['move']);
  return move?.['name'];
}

/** The species ids of a masked `Favorites` result, in order. */
export function favoriteIds(
  data: { readonly favorites?: readonly { readonly id?: number }[] | null } | null,
): readonly number[] {
  return (data?.favorites ?? []).map((entry) => entry.id ?? -1);
}

/** Awaits a `send` that is allowed to reject and returns the settled state either way. */
export async function settled<TData>(
  promise: Promise<QueryResult<TData>>,
  store: DocumentStore<TData>,
): Promise<{ readonly error: unknown; readonly result: QueryResult<TData> }> {
  try {
    const result = await promise;
    return { error: null, result };
  } catch (error) {
    return { error, result: store.state };
  }
}
