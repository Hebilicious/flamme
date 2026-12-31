/**
 * Async consumers for server-mode `@defer`/`@stream` patches and client-mode `@defer` companions.
 *
 * Loaded dynamically from `cachePlugin.afterNetwork` only when a response carries `hasNext: true`
 * or an artifact declares client-mode `@defer` spreads, so non-incremental SPAs bundle 0 bytes of
 * this module, `./incremental.js`, `./missing.js`, and `./deferred-tracker.js`.
 */
import type { Artifact } from './artifact.js';
import type { GraphQLResponseError } from './client.js';
import {
  ensureClientDeferredTracker,
  ensureClientMissingBatcher,
  getDeferredTrackerSync,
  getMissingBatcherSync,
  loadMissingModule,
} from './client.js';
import { devWarn } from './dev.js';
import { FlammeRuntimeError, NetworkError } from './errors.js';
import {
  advanceDeferredState,
  announcedDeferredOccurrences,
  applyIncrementalPatch,
  captureIncrementalTargets,
  createIncrementalStreamState,
  finishIncrementalStream,
  matchDeferred,
  receiveIncrementalPatch,
  targetRecordAtPath,
  type IncrementalPatch,
  type IncrementalTargetIndex,
} from './incremental.js';
import type { RequestContext } from './pipeline.js';
import { isStaleRequest, requestStateOf } from './pipeline.js';
import { isAbortError } from './plugins/fetch.js';
import { readDocument, reportPartial, resolveExposedData, ROOT_RECORD } from './reader.js';
import { requiredNullError } from './required.js';
import { stableStringify } from './requests.js';

declare const process: { readonly env?: { readonly NODE_ENV?: string } };

const DEV =
  (import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env?.DEV ??
  (typeof process === 'undefined' || !process.env || process.env.NODE_ENV !== 'production');

/**
 * Sets up deferred tracking announcements for an incremental response and consumes either server
 * patches or client-mode `@defer` companions after `cachePlugin.afterNetwork` commits the initial
 * payload.
 */
export async function prepareIncrementalTracking(
  ctx: RequestContext,
  responseData: unknown,
  queryKey: string,
): Promise<{
  readonly targets: IncrementalTargetIndex | undefined;
  readonly deferredRequestId: number;
} | null> {
  const state = requestStateOf(ctx);
  const targets =
    responseData !== undefined && responseData !== null
      ? captureIncrementalTargets(ctx.client.cache, ctx.artifact, ctx.variables, responseData)
      : undefined;
  const tracker =
    getDeferredTrackerSync(ctx.client) ?? (await ensureClientDeferredTracker(ctx.client));
  if (isStaleRequest(ctx) || ctx.signal.aborted) {
    return null;
  }
  if (ctx.artifact.kind === 'query' && !state.pageRequest) {
    tracker.resetQueryLabels(queryKey);
  }
  const deferredRequestId = tracker.allocateRequestId();
  if (ctx.artifact.kind === 'query' && !state.pageRequest) {
    tracker.setQueryRequestId(queryKey, deferredRequestId);
  }
  const announced = announcedDeferredOccurrences(ctx.artifact, ctx.variables, targets);
  tracker.announce(deferredRequestId, announced);
  void loadMissingModule();
  return { targets, deferredRequestId };
}

/**
 * Fetches every client-mode `@defer` fragment target through its refetch companion after the
 * initial payload commits, updating `deferred[label]` and `hasNext` identically to server mode.
 */
export async function consumeClientDeferred(
  ctx: RequestContext,
  specs: readonly NonNullable<Artifact['deferred']>[number][],
  targets?: IncrementalTargetIndex,
  deferredRequestId?: number,
): Promise<void> {
  const state = requestStateOf(ctx);
  const tracker =
    getDeferredTrackerSync(ctx.client) ?? (await ensureClientDeferredTracker(ctx.client));
  const batcher =
    getMissingBatcherSync(ctx.client) ?? (await ensureClientMissingBatcher(ctx.client));
  const missing = await loadMissingModule();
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
            : missing.resolveDeferredTargetRefs(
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
                (total, ref) => total + missing.missingFieldCount(ctx.client.cache, companion, ref),
                0,
              );
        const outcome = await missing.fetchClientDeferredSpec(
          ctx.client,
          batcher,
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
                (total, ref) => total + missing.missingFieldCount(ctx.client.cache, companion, ref),
                0,
              );
        const deliveredAnyNonNull =
          companion !== undefined &&
          targetRefs.some((ref) =>
            missing.hasNonNullFragmentField(ctx.client.cache, companion, ref),
          );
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

/** Merges the incremental patches of one response as they arrive (§7.13). */
export async function consumePatches(
  ctx: RequestContext,
  patches: AsyncIterable<IncrementalPatch>,
  targets?: IncrementalTargetIndex,
  deferredRequestId?: number,
): Promise<readonly GraphQLResponseError[]> {
  const state = requestStateOf(ctx);
  const tracker =
    getDeferredTrackerSync(ctx.client) ?? (await ensureClientDeferredTracker(ctx.client));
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
      const wireLabel = patch.label ?? matchedSpec?.label;
      const isListSpec = matchedSpec?.kind === 'list';
      const lastStep = patch.path.at(-1);
      const listPath =
        isListSpec && typeof lastStep === 'number' ? patch.path.slice(0, -1) : patch.path;
      const listParentRecordId = isListSpec
        ? targetRecordAtPath(targets, listPath.slice(0, -1))
        : undefined;
      if (
        deferredRequestId !== undefined &&
        isListSpec &&
        tracker.isSettled(deferredRequestId, listPath, listParentRecordId, wireLabel)
      ) {
        if (!patch.hasNext) {
          receiveIncrementalPatch(stream, ctx.artifact, patch);
          state.deferred = stream.deferred;
        }
        continue;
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
          `The incremental patch at [${patch.path.join(', ')}] (label "${wireLabel ?? '?'}") found no record to write, so its fields stay absent.`,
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
        if (
          matchedSpec !== undefined &&
          matchedSpec.ownerFragment === undefined &&
          normalizedPatchErrors !== undefined
        ) {
          tracker.recordQueryLabelErrors(queryKey, matchedSpec.label, normalizedPatchErrors);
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
        } else if (isListSpec) {
          if (patch.failed === true) {
            tracker.fail(
              deferredRequestId,
              listPath,
              listParentRecordId,
              wireLabel,
              normalizedPatchErrors,
            );
          } else if (patch.completed === true) {
            tracker.deliver(deferredRequestId, listPath, listParentRecordId, wireLabel);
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
