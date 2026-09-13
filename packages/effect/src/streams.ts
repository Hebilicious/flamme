/**
 * The two streaming operations: a subscription's payloads and the incremental frames of a query.
 *
 * Both are `Stream.callback` over the runtime's push channels, wrapped in `Effect.acquireRelease`,
 * so the stream's scope owns the transport: closing the scope (an interrupt, a `Stream.take`, the
 * end of `Stream.runCollect`) runs the release and unsubscribes, and a query stream's release also
 * tears the store down, which aborts a request still in flight.
 */
import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import * as Queue from 'effect/Queue';
import * as Stream from 'effect/Stream';

import { SubscriptionTransportError, createClient } from '@flamme/runtime';
import type { Artifact, Client, QueryResult, SubscribeFn } from '@flamme/runtime';

import { toFlammeError } from './errors.js';
import type { FlammeError } from './errors.js';
import type { FlammeQueryOptions } from './operations.js';

/**
 * A view of `client` whose subscription frames are marked as they are produced.
 *
 * `Client.subscribe`'s payload channel reports every commit of the subscription's store, and the
 * runtime's own completion bookkeeping (`{ fetching: false }`) commits the same values as the
 * payload that preceded it, so the two are indistinguishable from a result alone. The wrapper calls
 * `onPayload` synchronously before the runtime handles the payload, and the commit the runtime
 * produces in response runs before anything else can, so a frame that follows a marked payload is
 * that payload's frame. The client is a view over the same cache, plugins and transports; it is
 * never disposed, because the stream owns the subscription, not the client.
 */
function payloadTappedClient(client: Client, onPayload: () => void): Client {
  const transport: SubscribeFn | undefined = client.config.subscribe;
  if (transport === undefined) {
    return client;
  }
  return createClient({
    ...client.config,
    subscribe: (request, handlers) =>
      transport(request, {
        next: (value) => {
          onPayload();
          handlers.next(value);
        },
        error: (error) => {
          handlers.error(error);
        },
        complete: () => {
          handlers.complete();
        },
      }),
  });
}

/**
 * One element per subscription payload, as the store's masked results; the transport's failure
 * fails the stream with `FlammeSubscriptionError` and its completion ends it.
 */
export function subscribeWith<TData>(
  client: Client,
  artifact: Artifact<'subscription', TData>,
  options: FlammeQueryOptions = {},
): Stream.Stream<QueryResult<TData>, FlammeError> {
  const variables = options.variables ?? {};
  const context = { operation: artifact.name, variables };
  return Stream.callback<QueryResult<TData>, FlammeError>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        let payload = false;
        const view = payloadTappedClient(client, () => {
          payload = true;
        });
        return view.subscribe<TData>(
          artifact,
          {
            variables,
            ...(options.policy === undefined ? {} : { policy: options.policy }),
          },
          {
            next: (result) => {
              const failure = result.errors?.find(
                (error) => error instanceof SubscriptionTransportError,
              );
              if (failure !== undefined) {
                Queue.failCauseUnsafe(queue, Cause.fail(toFlammeError(failure, context)));
                return;
              }
              if (!payload) {
                // a seed or bookkeeping commit: the transport delivered nothing in this turn
                return;
              }
              payload = false;
              Queue.offerUnsafe(queue, result);
            },
            close: () => {
              Queue.endUnsafe(queue);
            },
          },
        );
      }),
      (close) =>
        Effect.sync(() => {
          close();
        }),
    ),
  );
}

/**
 * The frames of one query response: the initial payload and then one per `@defer`/`@stream` patch,
 * ending when the response reports `hasNext: false`. A response without incremental directives is a
 * single element.
 *
 * Only the commits the network stage produced are elements. A cache write wakes the document's own
 * cache subscription, which re-reads and commits the same values again; those frames are the same
 * data and are not part of the response, so they are filtered out by their `source`.
 */
export function incrementalWith<TData>(
  client: Client,
  artifact: Artifact<'query', TData>,
  options: FlammeQueryOptions = {},
): Stream.Stream<QueryResult<TData>, FlammeError> {
  const variables = options.variables ?? {};
  const context = { operation: artifact.name, variables };
  return Stream.callback<QueryResult<TData>, FlammeError>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const store = client.observe<TData>({ artifact, variables });
        let settled = false;
        let last: QueryResult<TData> | null = null;
        let ended = false;
        const end = (): void => {
          ended = true;
          Queue.endUnsafe(queue);
        };
        const maybeEnd = (): void => {
          if (!ended && settled && (last === null || !last.hasNext)) {
            end();
          }
        };
        const off = store.subscribe((result) => {
          if (ended || result.source !== 'network') {
            return;
          }
          last = result;
          Queue.offerUnsafe(queue, result);
          maybeEnd();
        });
        const settle = (): void => {
          settled = true;
          maybeEnd();
        };
        const failed = (cause: unknown): void => {
          if (ended) {
            return;
          }
          ended = true;
          Queue.failCauseUnsafe(queue, Cause.fail(toFlammeError(cause, context)));
        };
        void store
          .send({ variables, policy: options.policy ?? 'NetworkOnly' })
          .then(settle, failed);
        return () => {
          off();
          store.cleanup();
        };
      }),
      (teardown) =>
        Effect.sync(() => {
          teardown();
        }),
    ),
  );
}
