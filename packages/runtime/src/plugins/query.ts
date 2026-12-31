/**
 * `queryPlugin` (§5.2): the kind plugin for `query` artifacts.
 *
 * `end` installs the document's cache subscription exactly once, at the fragment granularity the
 * registry speaks: the key is `_ROOT_::<hash>` (with `::<variables>` appended when variables are
 * non-empty), the selection is the artifact's own, and the variables are read from the store at
 * message time. An `update` message re-reads the document and commits it; a `refetch` message
 * re-sends the store with `NetworkOnly`. A page request never installs a subscription
 * (`cacheParams.disableSubscriptions`), and a torn-down request does not install one at all.
 */
import type { ClientPlugin, RequestContext } from '../pipeline.js';
import { isStaleRequest, requestStateOf } from '../pipeline.js';
import { readDocument, reportPartial, resolveExposedData, ROOT_RECORD } from '../reader.js';
import { requiredNullError } from '../required.js';
import { clientDeferredTrackerIfActive, subscribeClientStreamedDeferred } from '../client.js';
import { fragmentSubscriptionKey } from '../mask.js';
import { stableStringify } from '../requests.js';
import type { CacheMessage } from '../cache.js';

/** The document-scoped cache subscription: masked reads resolve updates into the store. */
export function queryPlugin(): ClientPlugin {
  return {
    name: 'queryPlugin',
    end: (ctx: RequestContext) => {
      const state = requestStateOf(ctx);
      if (ctx.artifact.kind !== 'query' || state.pageRequest || state.aborted) {
        return;
      }
      const cache = ctx.client.cache;
      const artifact = ctx.artifact;
      const partialAllowed = artifact.partial === true;
      if (state.read !== null && state.read.hasData && !state.read.fetchPartial) {
        state.resetPartialRecovery();
      }

      const syncFromCache = (fromStreamEvent: boolean): void => {
        if (isStaleRequest(ctx)) {
          return;
        }
        const tracker = clientDeferredTrackerIfActive(ctx.client);
        const queryKey = `${artifact.hash}::${stableStringify(state.storeVariables)}`;
        const queryDeferred =
          tracker?.statusForQuery(cache, artifact, state.storeVariables, queryKey) ?? null;
        const hydratedRequestId = tracker?.hydratedRequestId();
        const read = readDocument<unknown>(cache, artifact, state.storeVariables, {
          previous: ctx.result.data,
          ...(state.layer === null ? {} : { layer: state.layer }),
          ...(hydratedRequestId === undefined ? {} : { deferredRequestId: hydratedRequestId }),
        });
        const optimistic = cache.storage.layers.length > 1;
        if (read.hasData && !read.fetchPartial) {
          state.resetPartialRecovery();
        }
        if (
          !fromStreamEvent &&
          !ctx.setup &&
          !optimistic &&
          read.hasData &&
          read.fetchPartial &&
          queryDeferred?.hasHydratedPending !== true &&
          artifact.enableLoadingState === undefined &&
          !ctx.result.fetching &&
          ctx.client.config.enabled &&
          state.canAutoRefetch() &&
          (state.subscriptionPolicy === 'CacheOrNetwork' ||
            state.subscriptionPolicy === 'CacheAndNetwork') &&
          state.tryPartialRecovery()
        ) {
          state.resend('NetworkOnly');
          return;
        }
        const exposed = resolveExposedData({
          read,
          partialAllowed,
          allowLoadingFrame:
            artifact.enableLoadingState !== undefined && (read.hasData || ctx.result.fetching),
          retained: state.getRetainedData(),
          optimistic,
          artifactName: artifact.name,
        });
        state.setRetainedData(exposed.nextRetained);
        const nextErrors =
          read.requiredNullPath !== undefined && !read.partial
            ? [requiredNullError(read.requiredNullPath)]
            : !ctx.result.fetching && queryDeferred !== null && queryDeferred.errors !== null
              ? queryDeferred.errors
              : undefined;
        const nextPartial = reportPartial(read.partial, partialAllowed);
        const unchangedView =
          Object.is(exposed.data, ctx.result.data) &&
          nextPartial === ctx.result.partial &&
          read.stale === ctx.result.stale &&
          ctx.result.source !== null;
        state.commitBackground({
          data: exposed.data,
          partial: nextPartial,
          stale: read.stale,
          source: unchangedView ? ctx.result.source : read.partial ? 'partial' : 'cache',
          ...(nextErrors === undefined ? {} : { errors: nextErrors }),
          ...(!ctx.result.fetching && queryDeferred !== null
            ? { deferred: queryDeferred.deferred, hasNext: queryDeferred.hasNext }
            : {}),
        });
      };

      const disposeCache = cache.subscribe({
        key: fragmentSubscriptionKey(
          { parent: ROOT_RECORD, variables: state.storeVariables },
          artifact.hash,
        ),
        rootType: artifact.rootType,
        selection: artifact.selection,
        parentID: ROOT_RECORD,
        variables: () => state.storeVariables,
        ...(artifact.scalars === undefined ? {} : { scalars: artifact.scalars }),
        onMessage: (message: CacheMessage) => {
          if (message.kind === 'refetch') {
            if (!state.canAutoRefetch()) {
              syncFromCache(false);
              return;
            }
            state.resetPartialRecovery();
            state.resend('NetworkOnly');
            return;
          }
          syncFromCache(false);
        },
      });
      const disposeStreamed =
        artifact.deferred !== undefined && artifact.deferred.length > 0
          ? subscribeClientStreamedDeferred(ctx.client, () => {
              syncFromCache(true);
            })
          : null;
      state.installSubscription(() => {
        disposeCache();
        disposeStreamed?.();
      });
      if (disposeStreamed !== null && !ctx.result.fetching) {
        const tracker = clientDeferredTrackerIfActive(ctx.client);
        const queryKey = `${artifact.hash}::${stableStringify(state.storeVariables)}`;
        const latest =
          tracker?.statusForQuery(cache, artifact, state.storeVariables, queryKey) ?? null;
        if (
          latest !== null &&
          (latest.hasNext !== ctx.result.hasNext ||
            Object.entries(latest.deferred).some(
              ([label, status]) => ctx.result.deferred[label] !== status,
            ))
        ) {
          syncFromCache(true);
        }
      }
    },
  };
}
