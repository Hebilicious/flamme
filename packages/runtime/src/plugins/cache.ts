/**
 * `cachePlugin` (§5.2): the policy decision and the cache read.
 *
 * `beforeNetwork` resolves what the cache can answer, commits it (plus the loading frame of §7.1 and
 * the `CacheMiss` marker of §5.5) and records whether this request needs the network at all;
 * `afterNetwork` writes the payload, captures the document's page and commits the network result.
 * A page request (`cacheParams.disableSubscriptions`) never commits cache data: it exists to load a
 * page into the cache, and the waiting document store hears about it through its subscription.
 */
import type { Artifact, CachePolicy, DataSource, SubscriptionSelection } from '../artifact.js';
import type { CacheLayer } from '../cache.js';
import { ensureCacheLists } from '../cache/index.js';
import { ensureCachePages } from '../cache/page-handlers.js';
import { artifactHasLists } from '../cache/list-keys.js';
import { isLoadingFrame } from '../loading.js';
import { NetworkError } from '../errors.js';
import { activeClientDeferredSpecs, initialDeferredState } from '../deferred-lite.js';
import type { ClientPlugin, RequestContext } from '../pipeline.js';
import { isStaleRequest, requestStateOf } from '../pipeline.js';
import { readDocument, reportPartial, resolveExposedData, writeDocument } from '../reader.js';
import { requiredNullError } from '../required.js';
import { clientDeferredTrackerIfActive, clientFragmentStatus } from '../client.js';
import type { GraphQLResponseError } from '../client.js';
import type * as IncrementalRunner from '../incremental-runner.js';
import type { IncrementalTargetIndex } from '../incremental.js';
import { syncIncrementalRunner } from '../sync-fallbacks.js';

type ViteImportMeta = ImportMeta & {
  readonly env?: { readonly PROD?: boolean; readonly SSR?: boolean };
};

const BROWSER_PROD =
  (import.meta as ViteImportMeta).env?.PROD === true &&
  (import.meta as ViteImportMeta).env?.SSR === false;
import type { DocumentRead } from '../reader.js';
import { stableStringify } from '../requests.js';

/**
 * The one exception to "a GraphQL error payload is data, not an exception" (§12.1): a `CacheOnly`
 * read that cannot answer reports this plain, frozen marker rather than an error class.
 */
export const CACHE_MISS: GraphQLResponseError = Object.freeze({ message: 'CacheMiss' });

/** `true` when this error is the `CacheMiss` marker rather than a real failure. */
export function isCacheMiss(error: GraphQLResponseError): boolean {
  return error === CACHE_MISS;
}

/**
 * The incremental state a request that will *not* fetch leaves behind (§7.13): nothing is coming, so
 * no target stays pending. The fields either are in the cache (`partial`/the fragment read says so)
 * or they are not, and a boundary that waited would wait forever.
 */
function settledIncremental(artifact: Artifact): {
  readonly hasNext: false;
  readonly deferred: ReturnType<typeof initialDeferredState>;
} {
  return {
    hasNext: false,
    deferred: initialDeferredState(artifact, {}, false),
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

/** The `source` a cache read reports: `partial` when fields are missing, `cache` otherwise. */
function cacheSource(partial: boolean): DataSource {
  return partial ? 'partial' : 'cache';
}

/** The cache plugin: masked reads, policy, partial/stale, loading frames and the payload write. */
export function cachePlugin(): ClientPlugin {
  return {
    name: 'cachePlugin',
    beforeNetwork: (ctx: RequestContext) => {
      const state = requestStateOf(ctx);
      const client = ctx.client;
      const enabled = client.config.enabled;
      const partialOk = ctx.artifact.partial === true;
      const layer = state.layer ?? undefined;

      if (state.pageRequest) {
        const shouldFetch = enabled && ctx.policy !== 'CacheOnly';
        state.shouldFetch = shouldFetch;
        ctx.commit({
          fetching: shouldFetch,
          variables: state.storeVariables,
          errors: null,
          ...(shouldFetch ? {} : settledIncremental(ctx.artifact)),
        });
        return;
      }

      if (state.optimistic !== undefined) {
        state.shouldFetch = enabled && requiresNetwork(ctx.policy, null);
        ctx.commit({
          fetching: state.shouldFetch,
          variables: ctx.variables,
          errors: null,
          ...(state.shouldFetch ? {} : settledIncremental(ctx.artifact)),
        });
        return;
      }

      if (ctx.policy === 'NetworkOnly') {
        state.shouldFetch = enabled;
        if (enabled && ctx.artifact.kind === 'query' && state.fragmentRequestId === undefined) {
          state.fragmentRequestId = clientFragmentStatus(client).startRequest(
            client.cache,
            ctx.artifact,
            ctx.variables,
          );
        }
        ctx.commit({
          fetching: enabled,
          variables: ctx.variables,
          errors: null,
          ...(enabled ? {} : settledIncremental(ctx.artifact)),
        });
        return;
      }

      const tracker = clientDeferredTrackerIfActive(client);
      const hydratedRequestId = tracker?.hydratedRequestId();
      const read = readDocument<unknown>(client.cache, ctx.artifact, ctx.variables, {
        previous: ctx.result.data,
        ...(layer === undefined ? {} : { layer }),
        ...(hydratedRequestId === undefined ? {} : { deferredRequestId: hydratedRequestId }),
      });
      state.read = read;
      const queryKey = `${ctx.artifact.hash}::${stableStringify(ctx.variables)}`;
      const queryDeferred =
        tracker?.statusForQuery(client.cache, ctx.artifact, ctx.variables, queryKey) ?? null;
      const coveredByHydratedStream =
        read.hasData &&
        !read.stale &&
        queryDeferred?.hasHydratedPending === true &&
        isCoveredByPendingDeferred(
          client.cache,
          ctx.artifact,
          ctx.variables,
          queryDeferred.pendingLabels,
          layer,
        );
      state.shouldFetch = enabled && !coveredByHydratedStream && requiresNetwork(ctx.policy, read);
      const requiredNullPath = !read.partial ? read.requiredNullPath : undefined;
      const settledRequiredNull = requiredNullPath !== undefined;
      const missing = (!read.hasData && !settledRequiredNull) || read.partial;
      const optimistic = client.cache.storage.layers.length > 1;
      const exposed = resolveExposedData({
        read,
        partialAllowed: partialOk,
        allowLoadingFrame: ctx.artifact.enableLoadingState !== undefined && state.shouldFetch,
        retained: state.getRetainedData(),
        optimistic,
        artifactName: ctx.artifact.name,
      });
      state.setRetainedData(exposed.nextRetained);

      if (requiredNullPath !== undefined && !state.shouldFetch) {
        ctx.commit({
          data: null,
          partial: false,
          stale: read.stale,
          source: 'cache',
          errors: [requiredNullError(requiredNullPath)],
          fetching: false,
          variables: ctx.variables,
          ...settledIncremental(ctx.artifact),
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

      if (state.shouldFetch && ctx.artifact.kind === 'query') {
        if (state.fragmentRequestId === undefined) {
          state.fragmentRequestId = clientFragmentStatus(client).startRequest(
            client.cache,
            ctx.artifact,
            ctx.variables,
          );
        }
      } else if (state.fragmentRequestId !== undefined) {
        const id = state.fragmentRequestId;
        state.fragmentRequestId = undefined;
        clientFragmentStatus(client).finishRequest(id, client.cache, ctx.artifact, ctx.variables, {
          aborted: true,
          errors: null,
          hasData: false,
        });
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
            : settledIncremental(ctx.artifact)),
      });
    },
    afterNetwork: async (ctx: RequestContext): Promise<void> => {
      const state = requestStateOf(ctx);
      const finishFragment = (outcome: {
        readonly aborted: boolean;
        readonly errors: readonly GraphQLResponseError[] | null;
        readonly hasData: boolean;
      }): void => {
        if (state.fragmentRequestId === undefined) {
          return;
        }
        const id = state.fragmentRequestId;
        state.fragmentRequestId = undefined;
        clientFragmentStatus(ctx.client).finishRequest(
          id,
          ctx.client.cache,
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
          ...frameCleared(ctx.result.data),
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
          ...frameCleared(ctx.result.data),
        });
        return;
      }

      const partialOk = ctx.artifact.partial === true;
      const layer = state.layer ?? undefined;
      const omissions =
        ctx.artifact.kind === 'query' && !state.pageRequest
          ? ctx.client.cache.detectPayloadOmissions(
              ctx.artifact.selection,
              response.data,
              ctx.variables,
              errors,
            )
          : [];
      if (artifactHasLists(ctx.artifact)) {
        await ensureCacheLists(ctx.client.cache);
      }
      if (ctx.artifact.refetch !== undefined && !state.pageRequest) {
        await ensureCachePages(ctx.client.cache);
      }
      if (isStaleRequest(ctx) || ctx.signal.aborted) {
        return;
      }
      writeDocument(ctx.client.cache, ctx.artifact, response.data, ctx.variables, {
        ...(layer === undefined ? {} : { layer }),
        ...(state.pageUpdates.length === 0 ? {} : { applyUpdates: state.pageUpdates }),
      });

      const clientDeferred = activeClientDeferredSpecs(ctx.artifact);
      const incremental = response.hasNext === true || clientDeferred.length > 0;
      const queryVars = state.pageRequest ? state.storeVariables : ctx.variables;
      const queryKey = `${ctx.artifact.hash}::${stableStringify(queryVars)}`;
      let runner: typeof IncrementalRunner | undefined;
      let incrementalTargets: IncrementalTargetIndex | undefined;
      let deferredRequestId: number | undefined;
      if (incremental) {
        runner = !BROWSER_PROD ? syncIncrementalRunner() : await import('../incremental-runner.js');
        if (isStaleRequest(ctx) || ctx.signal.aborted) {
          return;
        }
        const prepared = await runner.prepareIncrementalTracking(ctx, response.data, queryKey);
        if (prepared === null) {
          return;
        }
        if (isStaleRequest(ctx) || ctx.signal.aborted) {
          clientDeferredTrackerIfActive(ctx.client)?.cancel(prepared.deferredRequestId);
          return;
        }
        incrementalTargets = prepared.targets;
        deferredRequestId = prepared.deferredRequestId;
      }

      if (!state.pageRequest && ctx.artifact.refetch !== undefined) {
        ctx.client.cache.capturePage(ctx.artifact, ctx.variables);
      }

      const read = readDocument<unknown>(
        ctx.client.cache,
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
        (mergedErrors === null || mergedErrors.length === 0) && read.requiredNullPath !== undefined
          ? [requiredNullError(read.requiredNullPath)]
          : mergedErrors;
      const exposed = resolveExposedData({
        read,
        partialAllowed: partialOk,
        retained: state.getRetainedData(),
        optimistic: ctx.client.cache.storage.layers.length > 1,
        artifactName: ctx.artifact.name,
      });
      state.setRetainedData(exposed.nextRetained);
      state.deferred = initialDeferredState(ctx.artifact, ctx.variables, incremental);
      const pendingMutationLayer = ctx.artifact.kind === 'mutation' && state.layer !== null;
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

      if (response.hasNext === true && response.patches !== undefined && runner !== undefined) {
        const patchErrors = await runner.consumePatches(
          ctx,
          response.patches,
          incrementalTargets,
          deferredRequestId,
        );
        const settledErrors =
          patchErrors.length === 0 ? effectiveErrors : [...(effectiveErrors ?? []), ...patchErrors];
        finishFragment({
          aborted: ctx.signal.aborted || isStaleRequest(ctx),
          errors: settledErrors,
          hasData: true,
        });
      } else if (clientDeferred.length > 0 && runner !== undefined) {
        await runner.consumeClientDeferred(
          ctx,
          clientDeferred,
          incrementalTargets,
          deferredRequestId,
        );
        finishFragment({
          aborted: ctx.signal.aborted || isStaleRequest(ctx),
          errors: ctx.result.errors,
          hasData: true,
        });
      } else {
        finishFragment({ aborted: false, errors: effectiveErrors, hasData: true });
      }
    },
    cleanup: (ctx: RequestContext): void => {
      const state = requestStateOf(ctx);
      if (state.fragmentRequestId === undefined) {
        return;
      }
      const id = state.fragmentRequestId;
      state.fragmentRequestId = undefined;
      clientFragmentStatus(ctx.client).finishRequest(
        id,
        ctx.client.cache,
        ctx.artifact,
        ctx.variables,
        { aborted: true, errors: null, hasData: false },
      );
    },
  };
}

/** The patch that replaces a loading frame with `null` once its request has failed. */
function frameCleared(data: unknown): Partial<{ data: null; partial: boolean }> {
  return isLoadingFrame(data) ? { data: null, partial: true } : {};
}

/** The artifact-level `@cache(partial:)` / `config.partial` a caller can read without a request. */
export function partialAllowed(artifact: Artifact, configured: boolean): boolean {
  return artifact.partial ?? configured;
}

/** `true` when removing fields/fragments under `pendingLabels` leaves a complete cached read. */
function isCoveredByPendingDeferred(
  cache: Parameters<typeof readDocument>[0],
  artifact: Artifact,
  variables: Readonly<Record<string, unknown>>,
  pendingLabels: ReadonlySet<string>,
  layer: CacheLayer | undefined,
): boolean {
  if (pendingLabels.size === 0) {
    return false;
  }
  const pruned = pruneDeferredSelection(artifact.selection, pendingLabels);
  const check = readDocument<unknown>(
    cache,
    { ...artifact, selection: pruned },
    variables,
    layer === undefined ? undefined : { layer },
  );
  return check.hasData && !check.fetchPartial && !check.stale;
}

function pruneDeferredSelection(
  selection: SubscriptionSelection,
  pendingLabels: ReadonlySet<string>,
): SubscriptionSelection {
  const fields =
    selection.fields === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(selection.fields)
            .filter(
              ([, field]) => field.defer === undefined || !pendingLabels.has(field.defer.label),
            )
            .map(([key, field]) => [
              key,
              field.selection === undefined
                ? field
                : { ...field, selection: pruneDeferredSelection(field.selection, pendingLabels) },
            ]),
        );
  const fragments =
    selection.fragments === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(selection.fragments).filter(
            ([, frag]) => frag.defer === undefined || !pendingLabels.has(frag.defer.label),
          ),
        );
  return {
    ...(fields === undefined ? {} : { fields }),
    ...(fragments === undefined ? {} : { fragments }),
  };
}
