/**
 * `queryPlugin` (§5.2): the kind plugin for `query` artifacts.
 */
import type { CacheMessage } from '../cache.js';
import { cacheCapabilitiesOf, clientCapabilitiesOf } from '../capabilities.js';
import { fragmentSubscriptionKey } from '../mask.js';
import type { ClientPlugin, RequestContext } from '../pipeline.js';
import { requestStateOf } from '../pipeline.js';
import { readDocument, reportPartial, resolveExposedData, ROOT_RECORD } from '../reader.js';
import { stableStringify } from '../requests.js';

declare const FLAMME_CAP_DEFER: boolean | undefined;
declare const FLAMME_CAP_LOADING: boolean | undefined;
declare const FLAMME_CAP_REQUIRED: boolean | undefined;
declare const FLAMME_CAP_PAGINATE: boolean | undefined;
declare const FLAMME_CAP_SCALARS: boolean | undefined;

const CAP_DEFER: boolean = typeof FLAMME_CAP_DEFER === 'undefined' || FLAMME_CAP_DEFER;
const CAP_LOADING: boolean = typeof FLAMME_CAP_LOADING === 'undefined' || FLAMME_CAP_LOADING;
const CAP_REQUIRED: boolean = typeof FLAMME_CAP_REQUIRED === 'undefined' || FLAMME_CAP_REQUIRED;
const CAP_PAGINATE: boolean = typeof FLAMME_CAP_PAGINATE === 'undefined' || FLAMME_CAP_PAGINATE;
const CAP_SCALARS: boolean = typeof FLAMME_CAP_SCALARS === 'undefined' || FLAMME_CAP_SCALARS;

/** The document-scoped cache subscription: masked reads resolve updates into the store. */
export function queryPlugin(): ClientPlugin {
  return {
    name: 'queryPlugin',
    end: (ctx: RequestContext) => {
      const state = requestStateOf(ctx);
      if (ctx.artifact.kind !== 'query' || (CAP_PAGINATE && state.pageRequest) || state.aborted) {
        return;
      }
      const cache = ctx.client.cache;
      const cacheCaps = cacheCapabilitiesOf(cache);
      const deferCap = CAP_DEFER ? clientCapabilitiesOf(ctx.client).clientDefer : null;
      const artifact = ctx.artifact;
      const partialAllowed = artifact.partial === true;
      if (state.read !== null && state.read.hasData && !state.read.fetchPartial) {
        state.resetPartialRecovery();
      }

      const syncFromCache = (fromStreamEvent: boolean): void => {
        const tracker = CAP_DEFER ? (deferCap?.trackerIfActive(ctx.client) ?? null) : null;
        const queryKey =
          !CAP_DEFER || tracker === null
            ? ''
            : `${artifact.hash}::${stableStringify(state.storeVariables)}`;
        const queryDeferred =
          !CAP_DEFER || tracker === null
            ? null
            : tracker.statusForQuery(cache, artifact, state.storeVariables, queryKey);
        const hydratedRequestId = CAP_DEFER ? tracker?.hydratedRequestId() : undefined;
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
          (!CAP_DEFER || queryDeferred?.hasHydratedPending !== true) &&
          (!CAP_LOADING || artifact.enableLoadingState === undefined) &&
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
            CAP_LOADING &&
            artifact.enableLoadingState !== undefined &&
            (read.hasData || ctx.result.fetching),
          retained: state.getRetainedData(),
          optimistic,
          artifactName: artifact.name,
          ...(CAP_LOADING && cacheCaps.loading !== null
            ? { isLoadingFrame: cacheCaps.loading.isLoadingFrame }
            : {}),
        });
        state.setRetainedData(exposed.nextRetained);
        const nextErrors =
          CAP_REQUIRED &&
          read.requiredNullPath !== undefined &&
          !read.partial &&
          cacheCaps.required !== null
            ? [cacheCaps.required.nullError(read.requiredNullPath)]
            : CAP_DEFER &&
                !ctx.result.fetching &&
                queryDeferred !== null &&
                queryDeferred.errors !== null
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
          ...(CAP_DEFER && !ctx.result.fetching && queryDeferred !== null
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
        ...(CAP_SCALARS && artifact.scalars !== undefined ? { scalars: artifact.scalars } : {}),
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
        CAP_DEFER &&
        deferCap !== null &&
        artifact.deferred !== undefined &&
        artifact.deferred.length > 0
          ? deferCap.subscribeStreamed(ctx.client, () => {
              syncFromCache(true);
            })
          : null;
      state.installSubscription(() => {
        disposeCache();
        disposeStreamed?.();
      });
      if (CAP_DEFER && disposeStreamed !== null && !ctx.result.fetching && deferCap !== null) {
        const tracker = deferCap.trackerIfActive(ctx.client);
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
