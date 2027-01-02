/**
 * `cachePlugin` (§5.2): the policy decision and the cache read.
 *
 * Delegates optional `@defer`/`@stream`, `@loading`, `@required`, `@list`, and `@paginate` hooks
 * through `cacheCapabilitiesOf` / `clientCapabilitiesOf` so modular SPAs ship 0 bytes of unused
 * capability modules.
 */
import type { Artifact, CachePolicy, DataSource } from '../artifact.js';
import { cacheCapabilitiesOf, clientCapabilitiesOf, isLoadingFrameFor } from '../capabilities.js';
import type { GraphQLResponseError } from '../client.js';
import { clientFragmentStatus } from '../client.js';
import { NetworkError } from '../errors.js';
import type { ClientPlugin, RequestContext } from '../pipeline.js';
import { isStaleRequest, requestStateOf } from '../pipeline.js';
import {
  readDocument,
  reportPartial,
  resolveExposedData,
  writeDocument,
  type DocumentRead,
} from '../reader.js';
import { stableStringify } from '../requests.js';
import { NO_DEFERRED } from '../result.js';

declare const FLAMME_CAP_DEFER: boolean | undefined;
declare const FLAMME_CAP_LOADING: boolean | undefined;
declare const FLAMME_CAP_REQUIRED: boolean | undefined;
declare const FLAMME_CAP_LISTS: boolean | undefined;
declare const FLAMME_CAP_PAGINATE: boolean | undefined;
declare const FLAMME_CAP_FRAGMENTS: boolean | undefined;
declare const FLAMME_CAP_OPTIMISTIC_LAYERS: boolean | undefined;

const CAP_DEFER: boolean = typeof FLAMME_CAP_DEFER === 'undefined' || FLAMME_CAP_DEFER;
const CAP_LOADING: boolean = typeof FLAMME_CAP_LOADING === 'undefined' || FLAMME_CAP_LOADING;
const CAP_REQUIRED: boolean = typeof FLAMME_CAP_REQUIRED === 'undefined' || FLAMME_CAP_REQUIRED;
const CAP_LISTS: boolean = typeof FLAMME_CAP_LISTS === 'undefined' || FLAMME_CAP_LISTS;
const CAP_PAGINATE: boolean = typeof FLAMME_CAP_PAGINATE === 'undefined' || FLAMME_CAP_PAGINATE;
const CAP_FRAGMENTS: boolean = typeof FLAMME_CAP_FRAGMENTS === 'undefined' || FLAMME_CAP_FRAGMENTS;
const CAP_OPTIMISTIC_LAYERS: boolean =
  typeof FLAMME_CAP_OPTIMISTIC_LAYERS === 'undefined' || FLAMME_CAP_OPTIMISTIC_LAYERS;

/**
 * The one exception to "a GraphQL error payload is data, not an exception" (§12.1): a `CacheOnly`
 * read that cannot answer reports this plain, frozen marker rather than an error class.
 */
export const CACHE_MISS: GraphQLResponseError = Object.freeze({ message: 'CacheMiss' });

/** `true` when this error is the `CacheMiss` marker rather than a real failure. */
export function isCacheMiss(error: GraphQLResponseError): boolean {
  return error === CACHE_MISS;
}

function settledIncremental(
  client: RequestContext['client'],
  artifact: Artifact,
): { readonly hasNext: false; readonly deferred: typeof NO_DEFERRED } {
  if (!CAP_DEFER) {
    return { hasNext: false, deferred: NO_DEFERRED };
  }
  const deferCap = clientCapabilitiesOf(client).clientDefer;
  return {
    hasNext: false,
    deferred: deferCap === null ? NO_DEFERRED : deferCap.initialState(artifact, {}, false),
  };
}

/** `true` when the policy needs a transport call, given what the cache just answered (§5.5). */
export function requiresNetwork(policy: CachePolicy, read: DocumentRead<unknown> | null): boolean {
  if (policy === 'CacheOnly') {
    return false;
  }
  if (policy === 'CacheOrNetwork') {
    if (read === null) {
      return true;
    }
    if (read.requiredNullPath !== undefined && !read.fetchPartial && !read.stale) {
      return false;
    }
    return !read.hasData || read.fetchPartial || read.stale;
  }
  return true;
}

function cacheSource(partial: boolean): DataSource {
  return partial ? 'partial' : 'cache';
}

function frameCleared(
  cache: RequestContext['client']['cache'],
  data: unknown,
): Partial<{ readonly data: null; readonly partial: boolean }> {
  return CAP_LOADING && isLoadingFrameFor(cache, data) ? { data: null, partial: true } : {};
}

/** The cache plugin: masked reads, policy, partial/stale, loading frames and the payload write. */
export function cachePlugin(): ClientPlugin {
  return {
    name: 'cachePlugin',
    beforeNetwork: (ctx: RequestContext) => {
      const state = requestStateOf(ctx);
      const client = ctx.client;
      const cache = client.cache;
      const enabled = client.config.enabled;
      const partialOk = ctx.artifact.partial === true;
      const layer = state.layer ?? undefined;

      if (CAP_PAGINATE && state.pageRequest) {
        const shouldFetch = enabled && ctx.policy !== 'CacheOnly';
        state.shouldFetch = shouldFetch;
        ctx.commit({
          fetching: shouldFetch,
          variables: state.storeVariables,
          errors: null,
          ...(shouldFetch ? {} : settledIncremental(client, ctx.artifact)),
        });
        return;
      }

      if (CAP_OPTIMISTIC_LAYERS && state.optimistic !== undefined) {
        state.shouldFetch = enabled && requiresNetwork(ctx.policy, null);
        ctx.commit({
          fetching: state.shouldFetch,
          variables: ctx.variables,
          errors: null,
          ...(state.shouldFetch ? {} : settledIncremental(client, ctx.artifact)),
        });
        return;
      }

      if (ctx.policy === 'NetworkOnly') {
        state.shouldFetch = enabled;
        if (
          CAP_FRAGMENTS &&
          enabled &&
          ctx.artifact.kind === 'query' &&
          state.fragmentRequestId === undefined
        ) {
          const tracker = clientFragmentStatus(client);
          if (tracker !== null) {
            state.fragmentRequestId = tracker.startRequest(cache, ctx.artifact, ctx.variables);
          }
        }
        ctx.commit({
          fetching: enabled,
          variables: ctx.variables,
          errors: null,
          ...(enabled ? {} : settledIncremental(client, ctx.artifact)),
        });
        return;
      }

      const clientCaps = clientCapabilitiesOf(client);
      const cacheCaps = cacheCapabilitiesOf(cache);
      const tracker = CAP_DEFER ? (clientCaps.clientDefer?.trackerIfActive(client) ?? null) : null;
      const hydratedRequestId = CAP_DEFER ? tracker?.hydratedRequestId() : undefined;
      const read = readDocument<unknown>(cache, ctx.artifact, ctx.variables, {
        previous: ctx.result.data,
        ...(layer === undefined ? {} : { layer }),
        ...(hydratedRequestId === undefined ? {} : { deferredRequestId: hydratedRequestId }),
      });
      state.read = read;
      const queryKey =
        !CAP_DEFER || tracker === null
          ? ''
          : `${ctx.artifact.hash}::${stableStringify(ctx.variables)}`;
      const queryDeferred =
        !CAP_DEFER || tracker === null
          ? null
          : tracker.statusForQuery(cache, ctx.artifact, ctx.variables, queryKey);
      const coveredByHydratedStream =
        CAP_DEFER &&
        read.hasData &&
        !read.stale &&
        tracker !== null &&
        queryDeferred?.hasHydratedPending === true &&
        tracker.isCoveredByPendingDeferred(
          cache,
          ctx.artifact,
          ctx.variables,
          queryDeferred.pendingLabels,
          layer,
        );
      state.shouldFetch = enabled && !coveredByHydratedStream && requiresNetwork(ctx.policy, read);
      const requiredNullPath = CAP_REQUIRED && !read.partial ? read.requiredNullPath : undefined;
      const settledRequiredNull = CAP_REQUIRED && requiredNullPath !== undefined;
      const missing = (!read.hasData && !settledRequiredNull) || read.partial;
      const optimistic = cache.storage.layers.length > 1;
      const exposed = resolveExposedData({
        read,
        partialAllowed: partialOk,
        allowLoadingFrame:
          CAP_LOADING && ctx.artifact.enableLoadingState !== undefined && state.shouldFetch,
        retained: state.getRetainedData(),
        optimistic,
        artifactName: ctx.artifact.name,
        ...(CAP_LOADING && cacheCaps.loading !== null
          ? { isLoadingFrame: cacheCaps.loading.isLoadingFrame }
          : {}),
      });
      state.setRetainedData(exposed.nextRetained);

      if (
        CAP_REQUIRED &&
        requiredNullPath !== undefined &&
        !state.shouldFetch &&
        cacheCaps.required !== null
      ) {
        ctx.commit({
          data: null,
          partial: false,
          stale: read.stale,
          source: 'cache',
          errors: [cacheCaps.required.nullError(requiredNullPath)],
          fetching: false,
          variables: ctx.variables,
          ...settledIncremental(client, ctx.artifact),
        });
        return;
      }

      if (read.hasData) {
        ctx.commit({
          data: exposed.data,
          partial: reportPartial(read.partial, partialOk),
          stale: read.stale,
          source: cacheSource(read.partial),
          variables: ctx.variables,
        });
      } else if (settledRequiredNull) {
        ctx.commit({
          data: null,
          partial: false,
          stale: read.stale,
          source: 'cache',
          variables: ctx.variables,
        });
      } else if (state.shouldFetch && exposed.data !== null) {
        ctx.commit({ data: exposed.data, partial: false });
      } else {
        ctx.commit({
          data: exposed.data,
          partial: reportPartial(true, partialOk),
          variables: ctx.variables,
        });
      }

      if (ctx.policy === 'CacheOnly' && missing) {
        ctx.commit({
          partial: true,
          source: 'cache',
          errors: [CACHE_MISS],
          fetching: false,
          variables: ctx.variables,
        });
        return;
      }

      if (CAP_FRAGMENTS) {
        if (state.shouldFetch && ctx.artifact.kind === 'query') {
          if (state.fragmentRequestId === undefined) {
            const fragmentTracker = clientFragmentStatus(client);
            if (fragmentTracker !== null) {
              state.fragmentRequestId = fragmentTracker.startRequest(
                cache,
                ctx.artifact,
                ctx.variables,
              );
            }
          }
        } else if (state.fragmentRequestId !== undefined) {
          const id = state.fragmentRequestId;
          state.fragmentRequestId = undefined;
          clientFragmentStatus(client)?.finishRequest(id, cache, ctx.artifact, ctx.variables, {
            aborted: true,
            errors: null,
            hasData: false,
          });
        }
      }

      ctx.commit({
        fetching: state.shouldFetch,
        variables: ctx.variables,
        errors:
          !state.shouldFetch && queryDeferred !== null && queryDeferred.errors !== null
            ? queryDeferred.errors
            : null,
        ...(state.shouldFetch
          ? {}
          : queryDeferred !== null
            ? { hasNext: queryDeferred.hasNext, deferred: queryDeferred.deferred }
            : settledIncremental(client, ctx.artifact)),
      });
    },
    afterNetwork: async (ctx: RequestContext): Promise<void> => {
      const state = requestStateOf(ctx);
      const client = ctx.client;
      const cache = client.cache;
      const finishFragment = (outcome: {
        readonly aborted: boolean;
        readonly errors: readonly GraphQLResponseError[] | null;
        readonly hasData: boolean;
      }): void => {
        if (!CAP_FRAGMENTS || state.fragmentRequestId === undefined) {
          return;
        }
        const id = state.fragmentRequestId;
        state.fragmentRequestId = undefined;
        clientFragmentStatus(client)?.finishRequest(
          id,
          cache,
          ctx.artifact,
          ctx.variables,
          outcome,
        );
      };
      if (!state.fetched || state.aborted) {
        if (state.aborted) {
          finishFragment({ aborted: true, errors: null, hasData: false });
        }
        return;
      }
      if (isStaleRequest(ctx)) {
        finishFragment({ aborted: true, errors: null, hasData: false });
        ctx.commit({ fetching: false, hasNext: false });
        return;
      }
      if (state.error !== undefined) {
        const failure =
          state.error instanceof Error
            ? state.error
            : new NetworkError('The transport rejected before a response existed.', {
                cause: state.error,
              });
        finishFragment({ aborted: false, errors: [failure], hasData: false });
        ctx.commit({
          errors: [failure],
          fetching: false,
          hasNext: false,
          ...frameCleared(cache, ctx.result.data),
        });
        return;
      }
      const response = state.response;
      if (response === null) {
        finishFragment({ aborted: false, errors: null, hasData: false });
        return;
      }
      const errors = response.errors ?? null;
      if (response.data === undefined || response.data === null) {
        finishFragment({ aborted: false, errors, hasData: false });
        ctx.commit({
          errors,
          source: 'network',
          fetching: false,
          hasNext: false,
          ...frameCleared(cache, ctx.result.data),
        });
        return;
      }

      const partialOk = ctx.artifact.partial === true;
      const layer = state.layer ?? undefined;
      const omissions =
        ctx.artifact.kind === 'query' && !state.pageRequest
          ? cache.detectPayloadOmissions(
              ctx.artifact.selection,
              response.data,
              ctx.variables,
              errors,
            )
          : [];
      const cacheCaps = cacheCapabilitiesOf(cache);
      const clientCaps = clientCapabilitiesOf(client);
      if (CAP_LISTS && cacheCaps.lists !== null) {
        await cacheCaps.lists.ensureLoaded(cache, ctx.artifact);
      }
      if (
        CAP_PAGINATE &&
        cacheCaps.pages !== null &&
        ctx.artifact.refetch !== undefined &&
        !state.pageRequest
      ) {
        await cacheCaps.pages.ensureLoaded(cache);
      }
      if (isStaleRequest(ctx) || ctx.signal.aborted) {
        return;
      }
      writeDocument(cache, ctx.artifact, response.data, ctx.variables, {
        ...(layer === undefined ? {} : { layer }),
        ...(CAP_PAGINATE && state.pageUpdates.length > 0
          ? { applyUpdates: state.pageUpdates }
          : {}),
      });

      const deferCap = CAP_DEFER ? clientCaps.clientDefer : null;
      const clientDeferred =
        !CAP_DEFER || deferCap === null ? [] : deferCap.activeClientSpecs(ctx.artifact);
      const incremental =
        CAP_DEFER && deferCap !== null && (response.hasNext === true || clientDeferred.length > 0);
      const commitNetworkRead = (
        deferredRequestId: number | undefined,
      ): readonly GraphQLResponseError[] | null => {
        if (CAP_PAGINATE && !state.pageRequest && ctx.artifact.refetch !== undefined) {
          cache.capturePage(ctx.artifact, ctx.variables);
        }
        const read = readDocument<unknown>(
          cache,
          ctx.artifact,
          state.pageRequest ? state.storeVariables : ctx.variables,
          {
            previous: state.pageRequest ? ctx.result.data : undefined,
            ...(layer === undefined ? {} : { layer }),
            ...(deferredRequestId === undefined ? {} : { deferredRequestId }),
          },
        );
        state.read = read;
        const mergedErrors = omissions.length === 0 ? errors : [...(errors ?? []), ...omissions];
        const effectiveErrors =
          CAP_REQUIRED &&
          (mergedErrors === null || mergedErrors.length === 0) &&
          read.requiredNullPath !== undefined &&
          cacheCaps.required !== null
            ? [cacheCaps.required.nullError(read.requiredNullPath)]
            : mergedErrors;
        const exposed = resolveExposedData({
          read,
          partialAllowed: partialOk,
          retained: state.getRetainedData(),
          optimistic: cache.storage.layers.length > 1,
          artifactName: ctx.artifact.name,
          ...(CAP_LOADING && cacheCaps.loading !== null
            ? { isLoadingFrame: cacheCaps.loading.isLoadingFrame }
            : {}),
        });
        state.setRetainedData(exposed.nextRetained);
        state.deferred =
          !CAP_DEFER || deferCap === null
            ? NO_DEFERRED
            : deferCap.initialState(ctx.artifact, ctx.variables, incremental);
        const pendingMutationLayer =
          CAP_OPTIMISTIC_LAYERS && ctx.artifact.kind === 'mutation' && state.layer !== null;
        ctx.commit({
          data: exposed.data,
          partial: reportPartial(read.partial, partialOk),
          stale: read.stale,
          source: 'network',
          errors: effectiveErrors,
          extensions: response.extensions ?? null,
          fetching: incremental || pendingMutationLayer,
          hasNext: incremental,
          deferred: state.deferred,
          variables: state.pageRequest ? state.storeVariables : ctx.variables,
        });
        return effectiveErrors;
      };

      if (CAP_DEFER && incremental && deferCap !== null) {
        const queryVars = state.pageRequest ? state.storeVariables : ctx.variables;
        const queryKey = `${ctx.artifact.hash}::${stableStringify(queryVars)}`;
        let effectiveErrors: readonly GraphQLResponseError[] | null = errors;
        await deferCap.runIncremental({
          ctx,
          response,
          clientDeferred,
          queryKey,
          get effectiveErrors() {
            return effectiveErrors;
          },
          commitInitial: (deferredRequestId) => {
            effectiveErrors = commitNetworkRead(deferredRequestId);
          },
          finishFragment,
        });
        return;
      }

      const effectiveErrors = commitNetworkRead(undefined);
      finishFragment({ aborted: false, errors: effectiveErrors, hasData: true });
    },
    cleanup: (ctx: RequestContext): void => {
      if (!CAP_FRAGMENTS) {
        return;
      }
      const state = requestStateOf(ctx);
      if (state.fragmentRequestId === undefined) {
        return;
      }
      const id = state.fragmentRequestId;
      state.fragmentRequestId = undefined;
      clientFragmentStatus(ctx.client)?.finishRequest(
        id,
        ctx.client.cache,
        ctx.artifact,
        ctx.variables,
        {
          aborted: true,
          errors: null,
          hasData: false,
        },
      );
    },
  };
}

/** The artifact-level `@cache(partial:)` / `config.partial` a caller can read without a request. */
export function partialAllowed(artifact: Artifact, configured: boolean): boolean {
  return artifact.partial ?? configured;
}
