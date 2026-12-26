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
import { isLoadingFrame } from '../loading.js';
import { devWarn } from '../dev.js';

declare const process: { readonly env?: { readonly NODE_ENV?: string } };

const DEV =
  (import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env?.DEV ??
  (typeof process === 'undefined' || !process.env || process.env.NODE_ENV !== 'production');
import { FlammeRuntimeError, NetworkError } from '../errors.js';
import {
  advanceDeferredState,
  announcedDeferredOccurrences,
  applyIncrementalPatch,
  captureIncrementalTargets,
  createIncrementalStreamState,
  finishIncrementalStream,
  initialDeferredState,
  matchDeferred,
  receiveIncrementalPatch,
  targetRecordAtPath,
  type IncrementalPatch,
  type IncrementalTargetIndex,
} from '../incremental.js';
import {
  activeClientDeferredSpecs,
  fetchClientDeferredSpec,
  hasNonNullFragmentField,
  missingFieldCount,
  resolveDeferredTargetRefs,
} from '../missing.js';
import { isAbortError } from './fetch.js';
import type { ClientPlugin, RequestContext } from '../pipeline.js';
import { isStaleRequest, requestStateOf } from '../pipeline.js';
import {
  readDocument,
  reportPartial,
  resolveExposedData,
  ROOT_RECORD,
  writeDocument,
} from '../reader.js';
import { requiredNullError } from '../required.js';
import { clientDeferredTracker, clientFragmentStatus } from '../client.js';
import type { GraphQLResponseError } from '../client.js';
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

      const tracker = clientDeferredTracker(client);
      const hydratedRequestId = tracker.hydratedRequestId();
      const read = readDocument<unknown>(client.cache, ctx.artifact, ctx.variables, {
        previous: ctx.result.data,
        ...(layer === undefined ? {} : { layer }),
        ...(hydratedRequestId === undefined ? {} : { deferredRequestId: hydratedRequestId }),
      });
      state.read = read;
      const queryKey = `${ctx.artifact.hash}::${stableStringify(ctx.variables)}`;
      const queryDeferred = tracker.statusForQuery(
        client.cache,
        ctx.artifact,
        ctx.variables,
        queryKey,
      );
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
      writeDocument(ctx.client.cache, ctx.artifact, response.data, ctx.variables, {
        ...(layer === undefined ? {} : { layer }),
        ...(state.pageUpdates.length === 0 ? {} : { applyUpdates: state.pageUpdates }),
      });

      const clientDeferred = activeClientDeferredSpecs(ctx.artifact);
      const incremental = response.hasNext === true || clientDeferred.length > 0;
      const incrementalTargets =
        incremental && response.data !== undefined && response.data !== null
          ? captureIncrementalTargets(ctx.client.cache, ctx.artifact, ctx.variables, response.data)
          : undefined;
      const tracker = clientDeferredTracker(ctx.client);
      const queryVars = state.pageRequest ? state.storeVariables : ctx.variables;
      const queryKey = `${ctx.artifact.hash}::${stableStringify(queryVars)}`;
      if (ctx.artifact.kind === 'query' && !state.pageRequest) {
        tracker.resetQueryLabels(queryKey);
      }
      const deferredRequestId = incremental ? tracker.allocateRequestId() : undefined;
      if (deferredRequestId !== undefined) {
        if (ctx.artifact.kind === 'query' && !state.pageRequest) {
          tracker.setQueryRequestId(queryKey, deferredRequestId);
        }
        const announced = announcedDeferredOccurrences(
          ctx.artifact,
          ctx.variables,
          incrementalTargets,
        );
        tracker.announce(deferredRequestId, announced);
      }

      if (!state.pageRequest) {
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
      ctx.commit({
        data: exposed.data,
        partial: reportPartial(read.partial, partialOk),
        stale: read.stale,
        source: 'network',
        errors: effectiveErrors,
        extensions: response.extensions ?? null,
        fetching: incremental || ctx.result.fetching,
        hasNext: incremental,
        deferred: state.deferred,
        variables: state.pageRequest ? state.storeVariables : ctx.variables,
      });

      if (response.hasNext === true && response.patches !== undefined) {
        const patchErrors = await consumePatches(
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
      } else if (clientDeferred.length > 0) {
        await consumeClientDeferred(ctx, clientDeferred, incrementalTargets, deferredRequestId);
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

/**
 * Fetches every client-mode `@defer` fragment target through its refetch companion after the
 * initial payload commits, updating `deferred[label]` and `hasNext` identically to server mode.
 */
async function consumeClientDeferred(
  ctx: RequestContext,
  specs: readonly NonNullable<Artifact['deferred']>[number][],
  targets?: IncrementalTargetIndex,
  deferredRequestId?: number,
): Promise<void> {
  const state = requestStateOf(ctx);
  const tracker = clientDeferredTracker(ctx.client);
  const epoch = ctx.client.cache.dataEpoch;
  const partialOk = ctx.artifact.partial === true;
  const variables = state.pageRequest ? state.storeVariables : ctx.variables;
  const queryKey = `${ctx.artifact.hash}::${stableStringify(variables)}`;
  const initialErrors = ctx.result.errors ?? [];
  const collected: GraphQLResponseError[] = [];

  try {
    await Promise.all(
      specs.map(async (spec) => {
        if (ctx.signal.aborted || isStaleRequest(ctx) || ctx.client.cache.dataEpoch !== epoch) {
          return;
        }
        const companion =
          spec.fragment === undefined
            ? undefined
            : ctx.artifact.clientDeferredArtifacts?.[spec.fragment];
        const targetRefs =
          companion === undefined
            ? []
            : resolveDeferredTargetRefs(
                ctx.client.cache,
                ctx.artifact,
                spec,
                ROOT_RECORD,
                variables,
              );
        const missingBefore =
          companion === undefined
            ? 0
            : targetRefs.reduce(
                (total, ref) => total + missingFieldCount(ctx.client.cache, companion, ref),
                0,
              );
        const outcome = await fetchClientDeferredSpec(
          ctx.client,
          ctx.artifact,
          spec,
          variables,
          ctx.signal,
          DEV ? ctx.correlationId : undefined,
        );
        if (ctx.signal.aborted || isStaleRequest(ctx) || ctx.client.cache.dataEpoch !== epoch) {
          return;
        }
        if (outcome.errors.length > 0) {
          collected.push(...outcome.errors);
          tracker.recordQueryLabelErrors(queryKey, spec.label, outcome.errors);
        }
        const missingAfter =
          companion === undefined
            ? 0
            : targetRefs.reduce(
                (total, ref) => total + missingFieldCount(ctx.client.cache, companion, ref),
                0,
              );
        const deliveredAnyNonNull =
          companion !== undefined &&
          targetRefs.some((ref) => hasNonNullFragmentField(ctx.client.cache, companion, ref));
        const failedDelivery =
          (missingAfter > 0 && missingAfter >= missingBefore) ||
          (outcome.errors.length > 0 && !deliveredAnyNonNull);
        if (deferredRequestId !== undefined) {
          const recordId = targetRecordAtPath(targets, spec.path);
          if (outcome.errors.length > 0 || failedDelivery) {
            tracker.fail(deferredRequestId, spec.path, recordId, spec.label, outcome.errors);
          } else {
            tracker.deliver(deferredRequestId, spec.path, recordId, spec.label);
          }
        }
        state.deferred = advanceDeferredState(state.deferred, ctx.artifact, {
          path: spec.path,
          label: spec.label,
          ...(failedDelivery ? { failed: true } : {}),
          hasNext: true,
        });
        const remainingPending = Object.values(state.deferred).includes('pending');
        const read = readDocument<unknown>(ctx.client.cache, ctx.artifact, variables, {
          previous: ctx.result.data,
          ...(deferredRequestId === undefined ? {} : { deferredRequestId }),
        });
        state.read = read;
        const baseErrors =
          collected.length === 0 ? ctx.result.errors : [...initialErrors, ...collected];
        const nextErrors =
          (baseErrors === null || baseErrors.length === 0) && read.requiredNullPath !== undefined
            ? [requiredNullError(read.requiredNullPath)]
            : baseErrors;
        const exposed = resolveExposedData({
          read,
          partialAllowed: partialOk,
          retained: state.getRetainedData(),
          optimistic: ctx.client.cache.storage.layers.length > 1,
          artifactName: ctx.artifact.name,
        });
        state.setRetainedData(exposed.nextRetained);
        ctx.commit({
          data: exposed.data,
          partial: reportPartial(read.partial, partialOk),
          stale: read.stale,
          source: 'network',
          errors: nextErrors,
          hasNext: remainingPending,
          deferred: state.deferred,
          variables,
        });
      }),
    );
  } catch (error) {
    if (isAbortError(error, ctx.signal)) {
      if (deferredRequestId !== undefined) {
        tracker.cancel(deferredRequestId);
      }
      ctx.commit({ hasNext: false, fetching: false, deferred: state.deferred });
      return;
    }
    const failure =
      error instanceof FlammeRuntimeError
        ? error
        : new NetworkError('Client-side @defer companion request failed.', { cause: error });
    if (deferredRequestId !== undefined) {
      tracker.finish(deferredRequestId, [failure]);
    }
    ctx.commit({
      errors: [...initialErrors, ...collected, failure],
      hasNext: false,
      fetching: false,
      deferred: state.deferred,
    });
    return;
  }
  if (deferredRequestId !== undefined) {
    if (ctx.signal.aborted || isStaleRequest(ctx)) {
      tracker.cancel(deferredRequestId);
    } else {
      tracker.finish(deferredRequestId, collected);
    }
  }
  ctx.commit({ hasNext: false, fetching: false, deferred: state.deferred });
}

/**
 * Merges the incremental patches of one response as they arrive (§7.13).
 *
 * Each patch is written into the normalized cache and the document is re-read, so a subscriber at
 * fragment granularity renders the moment its own fields land — the parent's result is only replaced
 * when the read produced something new. The four behaviours this function is responsible for:
 *
 * * **Out of order.** Patches are applied one at a time and each names its own path, so two targets
 *   (and two elements of one target under a list) do not depend on each other's order.
 * * **A patch with `errors`.** The data member is still merged when there is one, and the errors are
 *   appended to the result's `errors`; an errors-only patch changes nothing but the errors.
 * * **A path the cache no longer holds** (a reset, or an evicted record). The write is skipped, a DEV
 *   warning names the label and path, the target still completes, and `partial` reports the absent
 *   fields. No exception reaches the caller: a patch for data nobody asked for any more is not a
 *   failure of the request.
 * * **A stream that is torn down** (the transport rejects mid-body, or the client is disposed). The
 *   patches already merged stay, the error is recorded, `hasNext` becomes `false`, and every target
 *   that never arrived stays `pending` — which, with `hasNext: false`, is how a boundary tells
 *   "failed" from "still coming" (§8.7, the `Deferred` component).
 */
async function consumePatches(
  ctx: RequestContext,
  patches: AsyncIterable<IncrementalPatch>,
  targets?: IncrementalTargetIndex,
  deferredRequestId?: number,
): Promise<readonly GraphQLResponseError[]> {
  const state = requestStateOf(ctx);
  const tracker = clientDeferredTracker(ctx.client);
  const partialOk = ctx.artifact.partial === true;
  const queryVars = state.pageRequest ? state.storeVariables : ctx.variables;
  const queryKey = `${ctx.artifact.hash}::${stableStringify(queryVars)}`;
  const initialErrors = ctx.result.errors ?? [];
  const stream = createIncrementalStreamState(state.deferred);
  const scopedPatchErrors: GraphQLResponseError[] = [];

  const commitPatch = (hasNext: boolean): void => {
    const read = readDocument<unknown>(
      ctx.client.cache,
      ctx.artifact,
      state.pageRequest ? state.storeVariables : ctx.variables,
      {
        previous: ctx.result.data,
        ...(deferredRequestId === undefined ? {} : { deferredRequestId }),
      },
    );
    state.read = read;
    const baseErrors =
      stream.errors.length === 0 ? ctx.result.errors : [...initialErrors, ...stream.errors];
    const nextErrors =
      (baseErrors === null || baseErrors.length === 0) && read.requiredNullPath !== undefined
        ? [requiredNullError(read.requiredNullPath)]
        : baseErrors;
    const exposed = resolveExposedData({
      read,
      partialAllowed: partialOk,
      retained: state.getRetainedData(),
      optimistic: ctx.client.cache.storage.layers.length > 1,
      artifactName: ctx.artifact.name,
    });
    state.setRetainedData(exposed.nextRetained);
    ctx.commit({
      data: exposed.data,
      partial: reportPartial(read.partial, partialOk),
      stale: read.stale,
      source: 'network',
      errors: nextErrors,
      hasNext,
      deferred: state.deferred,
      variables: state.pageRequest ? state.storeVariables : ctx.variables,
    });
  };

  try {
    for await (const patch of patches) {
      if (ctx.signal.aborted) {
        if (deferredRequestId !== undefined) {
          tracker.cancel(deferredRequestId);
        }
        ctx.commit({ hasNext: false, fetching: false, deferred: state.deferred });
        return scopedPatchErrors;
      }
      if (isStaleRequest(ctx)) {
        if (deferredRequestId !== undefined) {
          tracker.cancel(deferredRequestId);
        }
        ctx.commit({ hasNext: false, fetching: false, deferred: state.deferred });
        return scopedPatchErrors;
      }
      const matchedSpec =
        patch.terminal !== true && patch.unscopedError !== true
          ? matchDeferred(ctx.artifact.deferred ?? [], patch)
          : undefined;
      const matchedWireLabel = patch.label ?? matchedSpec?.label;
      if (deferredRequestId !== undefined && matchedSpec?.kind === 'list') {
        const lastStep = patch.path.at(-1);
        const listPath = typeof lastStep === 'number' ? patch.path.slice(0, -1) : patch.path;
        const parentRecordId = targetRecordAtPath(targets, listPath.slice(0, -1));
        if (tracker.isSettled(deferredRequestId, listPath, parentRecordId, matchedWireLabel)) {
          if (!patch.hasNext) {
            receiveIncrementalPatch(stream, ctx.artifact, patch);
            state.deferred = stream.deferred;
          }
          continue;
        }
      }
      const outcome = applyIncrementalPatch(
        ctx.client.cache,
        ctx.artifact,
        state.pageRequest ? state.storeVariables : ctx.variables,
        patch,
        targets,
      );
      if (outcome.applied && deferredRequestId !== undefined) {
        tracker.announce(
          deferredRequestId,
          announcedDeferredOccurrences(ctx.artifact, queryVars, targets),
        );
      }
      if (outcome.missingPath) {
        devWarn(
          `The incremental patch at [${patch.path.join(', ')}] (label "${patch.label ?? matchDeferred(ctx.artifact.deferred ?? [], patch)?.label ?? '?'}") found no record to write, so its fields stay absent.`,
          'the cache no longer holds that path: a reset or an eviction happened while the response was streaming',
        );
      }
      const normalizedPatchErrors =
        patch.errors !== undefined && patch.errors.length > 0
          ? patch.errors.map((err) =>
              err.path !== undefined || patch.unscopedError === true || patch.path.length === 0
                ? err
                : { ...err, path: patch.path },
            )
          : undefined;
      if (normalizedPatchErrors !== undefined) {
        scopedPatchErrors.push(...normalizedPatchErrors);
      }
      if (
        deferredRequestId !== undefined &&
        patch.terminal !== true &&
        patch.unscopedError !== true
      ) {
        const matched = matchDeferred(ctx.artifact.deferred ?? [], patch);
        const wireLabel = patch.label ?? matched?.label;
        if (
          matched !== undefined &&
          matched.ownerFragment === undefined &&
          normalizedPatchErrors !== undefined
        ) {
          tracker.recordQueryLabelErrors(queryKey, matched.label, normalizedPatchErrors);
        }
        if (outcome.streamList !== undefined) {
          const done = patch.failed === true || patch.completed === true || !patch.hasNext;
          tracker.appendListChunk(deferredRequestId, {
            path: outcome.streamList.path,
            recordId: outcome.streamList.recordId,
            wireLabel,
            fieldKey: outcome.streamList.fieldKey,
            index: outcome.streamList.index,
            storage: outcome.streamList.storage,
            items: outcome.streamList.items,
            done,
            ...(patch.failed === true ? { failed: true } : {}),
            ...(normalizedPatchErrors === undefined ? {} : { errors: normalizedPatchErrors }),
          });
        } else if (matched?.kind === 'list') {
          const lastStep = patch.path.at(-1);
          const listPath = typeof lastStep === 'number' ? patch.path.slice(0, -1) : patch.path;
          const parentRecordId = targetRecordAtPath(targets, listPath.slice(0, -1));
          if (patch.failed === true) {
            tracker.fail(
              deferredRequestId,
              listPath,
              parentRecordId,
              wireLabel,
              normalizedPatchErrors,
            );
          } else if (patch.completed === true) {
            tracker.deliver(deferredRequestId, listPath, parentRecordId, wireLabel);
          }
        } else {
          const recordId = targetRecordAtPath(targets, patch.path);
          if (patch.failed === true) {
            tracker.fail(deferredRequestId, patch.path, recordId, wireLabel, normalizedPatchErrors);
          } else if (outcome.applied) {
            tracker.deliver(deferredRequestId, patch.path, recordId, wireLabel);
          }
        }
      }
      receiveIncrementalPatch(stream, ctx.artifact, patch);
      state.deferred = stream.deferred;
      if (patch.terminal !== true && !state.pageRequest) {
        commitPatch(patch.hasNext);
      }
    }
  } catch (error) {
    if (isAbortError(error, ctx.signal)) {
      if (deferredRequestId !== undefined) {
        tracker.cancel(deferredRequestId);
      }
      ctx.commit({ hasNext: false, fetching: false, deferred: state.deferred });
      return scopedPatchErrors;
    }
    const failure =
      error instanceof FlammeRuntimeError
        ? error
        : new NetworkError('The incremental response ended before its last patch.', {
            cause: error,
          });
    if (deferredRequestId !== undefined) {
      tracker.finish(deferredRequestId, [failure]);
    }
    scopedPatchErrors.push(failure);
    ctx.commit({
      errors: [...initialErrors, ...stream.errors, failure],
      hasNext: false,
      fetching: false,
      deferred: state.deferred,
    });
    return scopedPatchErrors;
  }
  const cleanStreamEnd = stream.phase === 'ended';
  finishIncrementalStream(stream);
  if (deferredRequestId !== undefined) {
    tracker.finish(deferredRequestId, stream.errors, { cleanStreamEnd });
  }
  state.deferred = stream.deferred;
  ctx.commit({
    ...(stream.errors.length === 0 ? {} : { errors: [...initialErrors, ...stream.errors] }),
    hasNext: false,
    fetching: false,
    deferred: state.deferred,
  });
  return scopedPatchErrors;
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
