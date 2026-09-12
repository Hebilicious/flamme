/**
 * `QueryResult`: four independent flags (§5.4).
 *
 * `fetching` is not `!data`, `partial` is not an error, and `stale` is not `fetching`; the store
 * never collapses them. `isPending` is orthogonal to all of them (it is about placeholder values,
 * not network state).
 */
import type { DataSource, Variables } from './artifact.js';
import type { GraphQLResponseError } from './client.js';

export interface QueryResult<TData = unknown> {
  readonly data: TData | null;
  readonly errors: readonly GraphQLResponseError[] | null;
  /** A request is in flight for these variables. */
  readonly fetching: boolean;
  /** Some selected fields are absent from the cache. */
  readonly partial: boolean;
  /** The data is present but known to be out of date (invalidated, or a layer was rolled back). */
  readonly stale: boolean;
  readonly source: DataSource | null;
  readonly variables: Variables | null;
  readonly extensions: Readonly<Record<string, unknown>> | null;
}
