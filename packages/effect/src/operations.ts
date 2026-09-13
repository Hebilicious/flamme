/**
 * The three one-shot operations, implemented against a `Client`.
 *
 * Each one wraps exactly one call of the runtime's one-shot API in `Effect.tryPromise`, so
 * interruption aborts the request through the `AbortSignal` Effect hands the thunk, and every
 * rejection is mapped by {@link toFlammeError} into the tagged error channel. The declared result
 * stays the runtime's `QueryResult`, the same shape the Vue layer's handles carry.
 */
import * as Effect from 'effect/Effect';

import { isCacheMiss } from '@flamme/runtime';
import type { Artifact, CachePolicy, Client, QueryResult, Variables } from '@flamme/runtime';

import { FlammeCacheMissError, toFlammeError } from './errors.js';
import type { FlammeError } from './errors.js';

/** What `query` and `prefetch` accept: the request's variables and its cache policy. */
export interface FlammeQueryOptions {
  /** The request variables, marshalled by the runtime against the artifact's defaults. */
  readonly variables?: Variables;
  /** Overrides the artifact's baked policy for this request only. */
  readonly policy?: CachePolicy;
}

/** What `mutate` accepts: variables are required on a mutation, plus the optimistic payload. */
export interface FlammeMutationOptions {
  /** The mutation variables. */
  readonly variables: Variables;
  /** Written into an optimistic layer before the request and rolled back on failure. */
  readonly optimistic?: Readonly<Record<string, unknown>>;
}

/**
 * `CacheOnly` reads have no failure to reject with, so the marker the runtime leaves in
 * `result.errors` is turned into the typed `FlammeCacheMissError` here.
 */
function assertDelivered<TData>(
  result: QueryResult<TData>,
  artifact: string,
  variables: Variables,
): Effect.Effect<QueryResult<TData>, FlammeCacheMissError> {
  const missed =
    result.data === null && result.errors?.some((error) => isCacheMiss(error)) === true;
  return missed
    ? Effect.fail(
        new FlammeCacheMissError({
          message: `"${artifact}" was read with a cache-only policy and the cache holds no data for it.`,
          artifact,
          variables,
        }),
      )
    : Effect.succeed(result);
}

/** One query through `client.query`: the request, its abort wiring and the typed failure mapping. */
export function queryWith<TData>(
  client: Client,
  artifact: Artifact<'query', TData>,
  options: FlammeQueryOptions = {},
): Effect.Effect<QueryResult<TData>, FlammeError> {
  const variables = options.variables ?? {};
  return Effect.flatMap(
    Effect.tryPromise({
      try: (signal) =>
        client.query(artifact, {
          variables,
          signal,
          ...(options.policy === undefined ? {} : { policy: options.policy }),
        }),
      catch: (cause) => toFlammeError(cause, { operation: artifact.name, variables }),
    }),
    (result) => assertDelivered(result, artifact.name, variables),
  );
}

/**
 * One mutation through `client.mutate`. The runtime's `MutationOptions.signal` is bridged from the
 * `Effect.tryPromise` signal, so interrupting the fiber aborts the request exactly as it does for a
 * query, and the optimistic layer rolls back.
 */
export function mutateWith<TData>(
  client: Client,
  artifact: Artifact<'mutation', TData>,
  options: FlammeMutationOptions,
): Effect.Effect<QueryResult<TData>, FlammeError> {
  const variables = options.variables;
  return Effect.tryPromise({
    try: (signal) =>
      client.mutate(artifact, {
        variables,
        signal,
        ...(options.optimistic === undefined ? {} : { optimistic: options.optimistic }),
      }),
    catch: (cause) => toFlammeError(cause, { operation: artifact.name, variables }),
  });
}

/**
 * Runs the one-shot query pipeline and discards the value: the payload is in the cache for the
 * query that reads it later, which is what a prefetch is for.
 */
export function prefetchWith<TData>(
  client: Client,
  artifact: Artifact<'query', TData>,
  options: FlammeQueryOptions = {},
): Effect.Effect<void, FlammeError> {
  return Effect.asVoid(queryWith(client, artifact, options));
}
