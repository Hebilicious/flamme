/**
 * The Effect error channel of `@flamme/effect`.
 *
 * Every failure the runtime can hand a caller becomes a `Data.TaggedError` with a `_tag`, so
 * `Effect.catchTag` and `Effect.catchTags` select it by name and TypeScript narrows the class. The
 * tags are a 1:1 map of the runtime taxonomy (`packages/runtime/src/errors.ts`) plus the two states
 * the runtime reports through a `QueryResult` rather than by rejecting: a `@flamme/runtime` cache
 * miss (`CACHE_MISS`) and a GraphQL error list. A thrown value that is not in the taxonomy is a
 * `FlammeUnknownError` carrying the value as `cause`.
 */
import * as Data from 'effect/Data';

import {
  ClientDisposedError,
  FlammeRuntimeError,
  GraphQLHttpError,
  HttpError,
  NetworkError,
  SubscriptionTransportError,
} from '@flamme/runtime';
import type { GraphQLResponseError, Variables } from '@flamme/runtime';

/** FLM3001 in the Effect world: the transport rejected before a response existed. */
export class FlammeTransportError extends Data.TaggedError('FlammeTransportError')<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

/** FLM3002: a non-2xx response; `status` and `body` are the transport's own fields. */
export class FlammeHttpError extends Data.TaggedError('FlammeHttpError')<{
  readonly message: string;
  readonly status: number;
  readonly body: string;
  readonly cause?: unknown;
}> {}

/** FLM3003: a 2xx response whose body is not a GraphQL response. */
export class FlammeGraphQLHttpError extends Data.TaggedError('FlammeGraphQLHttpError')<{
  readonly message: string;
  readonly status: number;
  readonly body: string;
  readonly cause?: unknown;
}> {}

/** A GraphQL execution error list: the runtime rejects with the list itself when a response has no data. */
export class FlammeGraphQLError extends Data.TaggedError('FlammeGraphQLError')<{
  readonly message: string;
  readonly errors: readonly GraphQLResponseError[];
}> {}

/** A `CacheOnly` policy read that found no data: the runtime's `CACHE_MISS` marker, as a failure. */
export class FlammeCacheMissError extends Data.TaggedError('FlammeCacheMissError')<{
  readonly message: string;
  readonly artifact: string;
  readonly variables: Variables;
}> {}

/** FLM4006: the client was disposed, so the request can never be delivered. */
export class FlammeDisposedError extends Data.TaggedError('FlammeDisposedError')<{
  readonly message: string;
}> {}

/** FLM3004: the subscription transport is absent, errored, or closed before `complete`. */
export class FlammeSubscriptionError extends Data.TaggedError('FlammeSubscriptionError')<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

/** Any other member of the runtime taxonomy, kept selectable by its `FLMxxxx` code. */
export class FlammeRuntimeFailure extends Data.TaggedError('FlammeRuntimeFailure')<{
  readonly message: string;
  readonly code: `FLM${number}`;
  readonly hint?: string;
  readonly cause?: unknown;
}> {}

/** A thrown value outside the runtime taxonomy: a transport or plugin failure nobody named. */
export class FlammeUnknownError extends Data.TaggedError('FlammeUnknownError')<{
  readonly message: string;
  readonly cause: unknown;
}> {}

/** Everything the operations of this package can fail with; `Effect.catchTag` works on every member. */
export type FlammeError =
  | FlammeTransportError
  | FlammeHttpError
  | FlammeGraphQLHttpError
  | FlammeGraphQLError
  | FlammeCacheMissError
  | FlammeDisposedError
  | FlammeSubscriptionError
  | FlammeRuntimeFailure
  | FlammeUnknownError;

/** What a mapping needs to name the operation that failed in the error message. */
export interface FlammeFailureContext {
  /** The artifact name, e.g. `Info`. */
  readonly operation: string;
  /** The marshalled variables the request carried. */
  readonly variables: Variables;
}

/** `true` for a value the runtime rejected with as a GraphQL error list. */
function isGraphQLErrorList(value: unknown): value is readonly GraphQLResponseError[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry) =>
        typeof entry === 'object' && entry !== null && typeof entry['message'] === 'string',
    )
  );
}

/**
 * Maps one thrown runtime value to its Effect error; a value that is not in the taxonomy becomes a
 * `FlammeUnknownError` with the value as `cause`.
 */
export function toFlammeError(cause: unknown, context: FlammeFailureContext): FlammeError {
  if (cause instanceof HttpError) {
    return new FlammeHttpError({
      message: cause.message,
      status: cause.status,
      body: cause.body,
      cause,
    });
  }
  if (cause instanceof GraphQLHttpError) {
    return new FlammeGraphQLHttpError({
      message: cause.message,
      status: cause.status,
      body: cause.body,
      cause,
    });
  }
  if (cause instanceof NetworkError) {
    return new FlammeTransportError({ message: cause.message, cause });
  }
  if (cause instanceof SubscriptionTransportError) {
    return new FlammeSubscriptionError({ message: cause.message, cause });
  }
  if (cause instanceof ClientDisposedError) {
    return new FlammeDisposedError({ message: cause.message });
  }
  if (isGraphQLErrorList(cause)) {
    return new FlammeGraphQLError({
      message: `"${context.operation}" answered with ${cause.length} GraphQL error(s) and no data.`,
      errors: cause,
    });
  }
  if (cause instanceof FlammeRuntimeError) {
    return new FlammeRuntimeFailure({
      message: cause.message,
      code: cause.code,
      ...(cause.hint === undefined ? {} : { hint: cause.hint }),
      cause,
    });
  }
  return new FlammeUnknownError({
    message: `"${context.operation}" failed with a value outside the Flamme runtime taxonomy.`,
    cause,
  });
}
