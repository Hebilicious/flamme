/**
 * `subscriptionPlugin` (§5.2, §8.6): the kind plugin for `subscription` artifacts.
 *
 * It owns the `network` stage (`fetchPlugin` skips subscription artifacts): it opens
 * `config.subscribe(request, handlers)`, writes every payload into the cache and commits the
 * re-read result, and keeps the returned close function for the teardown. A transport that errors
 * or closes before `complete` surfaces as `SubscriptionTransportError` (FLM3004).
 *
 * `Cache.clearData()` (an account switch) **restarts** the subscription: the stream opened under
 * the previous user is closed and a new one is opened, so the transport sends the request again with
 * whatever credentials it carries now. A payload, an error or a completion the old stream still
 * delivers is dropped, because it belongs to the data that was cleared.
 */
import { artifactHasLists } from '../cache/list-keys.js';
import { cacheCapabilitiesOf } from '../capabilities.js';
import type { ClientPlugin, RequestContext } from '../pipeline.js';
import { requestStateOf } from '../pipeline.js';
import { readDocument, reportPartial } from '../reader.js';
import { SubscriptionTransportError } from '../errors.js';
import type { TransportRequest, TransportResponse } from '../client.js';
import type { QueryResult } from '../result.js';
import { applyOperations } from './mutation.js';

type TransportEvent =
  | { readonly kind: 'next'; readonly response: TransportResponse }
  | { readonly kind: 'error'; readonly error: unknown }
  | { readonly kind: 'complete' };

type DrainPhase = 'idle' | 'draining';

/** The subscription transport: one open stream per store, closed on teardown. */
export function subscriptionPlugin(): ClientPlugin {
  return {
    name: 'subscriptionPlugin',
    start: async (ctx: RequestContext) => {
      if (ctx.artifact.kind === 'subscription' && artifactHasLists(ctx.artifact)) {
        await cacheCapabilitiesOf(ctx.client.cache).lists?.ensureLoaded(
          ctx.client.cache,
          ctx.artifact,
        );
      }
    },
    network: (ctx: RequestContext) => {
      if (ctx.artifact.kind !== 'subscription') {
        return;
      }
      const state = requestStateOf(ctx);
      const subscribe = ctx.client.config.subscribe;
      if (subscribe === undefined) {
        const failure = new SubscriptionTransportError(
          `No subscription transport is configured, so "${ctx.artifact.name}" cannot be opened.`,
          { hint: 'pass `subscribe` to createClient (see §5.1)' },
        );
        state.error = failure;
        ctx.commit({ errors: [failure], fetching: false });
        reportClosed(state);
        return;
      }

      state.fetched = true;
      const request: TransportRequest = {
        query: ctx.artifact.raw,
        operationName: ctx.artifact.name,
        hash: ctx.artifact.hash,
        variables: ctx.variables,
        artifact: ctx.artifact,
        ...(ctx.context === undefined ? {} : { context: ctx.context }),
        ...(ctx.headers === undefined ? {} : { headers: ctx.headers }),
      };
      const partialAllowed = ctx.artifact.partial === true;
      const cache = ctx.client.cache;

      let generation = 0;
      let lastEpoch = -1;
      let tornDown = false;
      let closeTransport: (() => void) | null = null;
      const isInactive = (): boolean => tornDown || state.subscriptionClosed;

      const failSubscription = (error: unknown): void => {
        const failure =
          error instanceof SubscriptionTransportError
            ? error
            : new SubscriptionTransportError(
                `The subscription "${ctx.artifact.name}" errored before it completed.`,
                { cause: error, hint: 'check the subscription transport and the server logs' },
              );
        state.error = failure;
        ctx.commit({ errors: [failure], fetching: false });
        reportClosed(state);
      };

      const pending: {
        readonly generation: number;
        readonly epoch: number;
        readonly event: TransportEvent;
      }[] = [];
      let drainPhase: DrainPhase = 'idle';

      const deliver = (
        eventGeneration: number,
        eventEpoch: number,
        event: TransportEvent,
      ): void => {
        if (isInactive() || eventGeneration !== generation || eventEpoch !== cache.dataEpoch) {
          return;
        }
        if (event.kind === 'error') {
          failSubscription(event.error);
          return;
        }
        if (event.kind === 'complete') {
          ctx.commit({ fetching: false });
          reportClosed(state);
          return;
        }
        reportOpened(state);
        if (isInactive() || eventGeneration !== generation || eventEpoch !== cache.dataEpoch) {
          return;
        }
        const response = event.response;
        if (response.data !== undefined && response.data !== null) {
          cache.write({
            selection: ctx.artifact.selection,
            data: response.data,
            variables: ctx.variables,
          });
          applyOperations(
            cache,
            ctx.artifact,
            response.data,
            ctx.variables,
            cache.storage.baseLayer(),
          );
        }
        const read = readDocument<unknown>(cache, ctx.artifact, state.storeVariables, {
          previous: ctx.result.data,
        });
        const patch: Partial<QueryResult> = {
          data: read.data,
          partial: reportPartial(read.partial, partialAllowed),
          stale: read.stale,
          source: 'network',
          errors: response.errors ?? null,
          extensions: response.extensions ?? null,
          fetching: false,
          variables: state.storeVariables,
        };
        const frameResult: QueryResult = Object.freeze({ ...ctx.result, ...patch });
        ctx.commit(patch);
        if (!isInactive() && eventGeneration === generation && eventEpoch === cache.dataEpoch) {
          state.onSubscriptionPayload?.(frameResult);
        }
      };

      const enqueue = (
        eventGeneration: number,
        eventEpoch: number,
        event: TransportEvent,
      ): void => {
        if (isInactive() || eventGeneration !== generation || eventEpoch !== cache.dataEpoch) {
          return;
        }
        pending.push({ generation: eventGeneration, epoch: eventEpoch, event });
        if (drainPhase === 'draining') {
          return;
        }
        drainPhase = 'draining';
        let firstError: unknown;
        let hasError = false;
        try {
          while (pending.length > 0) {
            const next = pending.shift()!;
            try {
              deliver(next.generation, next.epoch, next.event);
            } catch (error) {
              if (!hasError) {
                firstError = error;
                hasError = true;
              }
            }
          }
        } finally {
          drainPhase = 'idle';
        }
        if (hasError) {
          throw firstError;
        }
      };

      const open = (): void => {
        const currentGeneration = ++generation;
        const epoch = cache.dataEpoch;
        lastEpoch = epoch;
        closeTransport = null;
        let close: () => void;
        try {
          close = subscribe(request, {
            next: (response) => {
              enqueue(currentGeneration, epoch, { kind: 'next', response });
            },
            error: (error) => {
              enqueue(currentGeneration, epoch, { kind: 'error', error });
            },
            complete: () => {
              enqueue(currentGeneration, epoch, { kind: 'complete' });
            },
          });
        } catch (error) {
          if (!isInactive() && currentGeneration === generation && epoch === cache.dataEpoch) {
            failSubscription(error);
          }
          return;
        }
        if (tornDown || currentGeneration !== generation || epoch !== cache.dataEpoch) {
          try {
            close();
          } catch {}
          return;
        }
        closeTransport = close;
      };

      const stopRestart = cache.onDataCleared(() => {
        const restartEpoch = cache.dataEpoch;
        if (isInactive() || restartEpoch === lastEpoch) {
          return;
        }
        const restartGeneration = ++generation;
        const previousClose = closeTransport;
        closeTransport = null;
        if (previousClose !== null) {
          try {
            previousClose();
          } catch {}
        }
        if (isInactive() || restartGeneration !== generation || cache.dataEpoch !== restartEpoch) {
          return;
        }
        open();
      });

      state.closeSubscription = () => {
        if (tornDown) {
          return;
        }
        tornDown = true;
        generation += 1;
        stopRestart();
        const close = closeTransport;
        closeTransport = null;
        close?.();
      };

      open();
      if (isInactive()) {
        stopRestart();
      } else {
        reportOpened(state);
      }
    },
    cleanup: (ctx: RequestContext) => {
      const state = requestStateOf(ctx);
      const close = state.closeSubscription;
      state.closeSubscription = null;
      close?.();
      reportClosed(state);
    },
  };
}

/** Fires the `Client.subscribe` open hook exactly once per request, on the first payload. */
function reportOpened(state: {
  onSubscriptionOpen: (() => void) | undefined;
  subscriptionOpened: boolean;
}): void {
  if (state.subscriptionOpened) {
    return;
  }
  state.subscriptionOpened = true;
  state.onSubscriptionOpen?.();
}

/** Fires the `Client.subscribe` close hook exactly once per request. */
function reportClosed(state: {
  onSubscriptionClose: (() => void) | undefined;
  subscriptionClosed: boolean;
}): void {
  if (state.subscriptionClosed) {
    return;
  }
  state.subscriptionClosed = true;
  state.onSubscriptionClose?.();
}
