/**
 * `mutationPlugin` (§5.2, §6.2, §7.4).
 *
 * Delegates `@list` operations and `@optimisticKey` stamping/remapping through `cacheCapabilitiesOf`
 * so SPAs without `@list` or `@optimisticKey` ship 0 bytes of those subsystems.
 */
import type { Artifact, Variables } from '../artifact.js';
import type { Cache, CacheLayer } from '../cache.js';
import { discardOverlay } from '../cache/core-storage.js';
import { cacheCapabilitiesOf } from '../capabilities.js';
import { devWarn } from '../dev.js';
import type { OptimisticKeySite } from '../optimistic.js';

declare const process: { readonly env?: { readonly NODE_ENV?: string } };
type EnvMeta = ImportMeta & { readonly env?: { readonly DEV?: boolean } };
const DEV: boolean =
  (import.meta as EnvMeta).env?.DEV ??
  (typeof process !== 'undefined' &&
    process.env !== undefined &&
    process.env.NODE_ENV !== 'production');
import type { ClientPlugin, RequestContext } from '../pipeline.js';
import { isStaleRequest, requestStateOf } from '../pipeline.js';
import { readDocument, reportPartial, writeDocument } from '../reader.js';

declare const FLAMME_CAP_LISTS: boolean | undefined;
declare const FLAMME_CAP_OPTIMISTIC: boolean | undefined;
declare const FLAMME_CAP_OPTIMISTIC_LAYERS: boolean | undefined;

const CAP_LISTS: boolean = typeof FLAMME_CAP_LISTS === 'undefined' || FLAMME_CAP_LISTS;
const CAP_OPTIMISTIC: boolean =
  typeof FLAMME_CAP_OPTIMISTIC === 'undefined' || FLAMME_CAP_OPTIMISTIC;
const CAP_OPTIMISTIC_LAYERS: boolean =
  typeof FLAMME_CAP_OPTIMISTIC_LAYERS === 'undefined' || FLAMME_CAP_OPTIMISTIC_LAYERS;

function failed(
  ctx: RequestContext,
  response: { readonly data?: unknown; readonly errors?: unknown } | null,
): boolean {
  const state = requestStateOf(ctx);
  if (state.aborted || state.error !== undefined || isStaleRequest(ctx)) {
    return true;
  }
  if (response === null) {
    return true;
  }
  return response.data === undefined || response.data === null;
}

/** The mutation plugin: the optimistic layer, `artifact.operations` and the rollback. */
export function mutationPlugin(): ClientPlugin {
  return {
    name: 'mutationPlugin',
    start: (ctx: RequestContext): void | Promise<void> => {
      if (ctx.artifact.kind !== 'mutation') {
        return undefined;
      }
      const state = requestStateOf(ctx);
      state.beforeData = ctx.result.data;

      const cache = ctx.client.cache;
      const cacheCaps = cacheCapabilitiesOf(cache);
      const optimistic = CAP_OPTIMISTIC_LAYERS ? state.optimistic : undefined;
      const needsLists =
        CAP_LISTS && cacheCaps.lists !== null && cacheCaps.lists.artifactHasLists(ctx.artifact);
      if (!CAP_OPTIMISTIC_LAYERS || optimistic === undefined) {
        ctx.commit({ fetching: true, variables: ctx.variables, errors: null });
        if (CAP_LISTS && needsLists && cacheCaps.lists !== null) {
          return cacheCaps.lists.ensureLoaded(cache, ctx.artifact);
        }
        return undefined;
      }
      const layer = cache.createLayer(true);
      state.layer = layer;
      const applyOptimistic = (stamped: {
        readonly data: unknown;
        readonly sites: readonly OptimisticKeySite[];
      }): void => {
        if (isStaleRequest(ctx) || ctx.signal.aborted || state.layer !== layer) {
          return;
        }
        state.optimisticKeySites = stamped.sites;
        writeDocument(cache, ctx.artifact, stamped.data, ctx.variables, {
          layer,
          optimistic: true,
        });
        if (CAP_LISTS) {
          applyOperations(cache, ctx.artifact, stamped.data, ctx.variables, layer);
        }
        const read = readDocument<unknown>(cache, ctx.artifact, state.storeVariables, {
          layer,
          previous: ctx.result.data,
        });
        ctx.commit({
          data: read.data,
          partial: reportPartial(read.partial, ctx.artifact.partial === true),
          stale: false,
          source: 'optimistic',
          variables: state.storeVariables,
          fetching: true,
          errors: null,
        });
      };
      const waitLists =
        CAP_LISTS && needsLists && cacheCaps.lists !== null
          ? cacheCaps.lists.ensureLoaded(cache, ctx.artifact)
          : undefined;
      if (CAP_OPTIMISTIC && cacheCaps.optimistic !== null) {
        return cacheCaps.optimistic.prepareAndStamp(
          ctx.artifact,
          optimistic,
          applyOptimistic,
          waitLists,
        );
      }
      if (waitLists !== undefined) {
        return waitLists.then(() => {
          applyOptimistic({ data: optimistic, sites: [] });
          return undefined;
        });
      }
      applyOptimistic({ data: optimistic, sites: [] });
      return undefined;
    },
    end: (ctx: RequestContext) => {
      if (ctx.artifact.kind !== 'mutation') {
        return;
      }
      const state = requestStateOf(ctx);
      const cache = ctx.client.cache;
      const cacheCaps = cacheCapabilitiesOf(cache);
      const layer = state.layer;
      const partialAllowed = ctx.artifact.partial === true;

      if (failed(ctx, state.response)) {
        if (!CAP_OPTIMISTIC_LAYERS || layer === null) {
          if (ctx.result.fetching) {
            ctx.commit({ fetching: false });
          }
          return;
        }
        const rollback = rollbackMutationLayer(cache, layer);
        state.layer = null;
        const read = readDocument<unknown>(cache, ctx.artifact, state.storeVariables, {
          previous: ctx.result.data,
        });
        ctx.commit({
          data: isStaleRequest(ctx) ? null : (state.beforeData ?? null),
          partial: reportPartial(read.partial, partialAllowed),
          stale: true,
          source: 'cache',
          fetching: false,
        });
        if (DEV && rollback !== null) {
          devWarn(
            `The rollback of a failed mutation threw, so it was dropped directly: ${
              rollback instanceof Error ? rollback.message : describeUnknown(rollback)
            } (FLM4007).`,
            'report this with the layer state from client.serialize()',
          );
        }
        return;
      }

      if (CAP_OPTIMISTIC_LAYERS && CAP_OPTIMISTIC && layer !== null) {
        cacheCaps.optimistic?.remapKeys(ctx, layer);
      }
      if (CAP_LISTS) {
        applyOperations(
          cache,
          ctx.artifact,
          state.response?.data ?? null,
          ctx.variables,
          cache.storage.baseLayer(),
        );
      }
      if (!CAP_OPTIMISTIC_LAYERS || layer === null) {
        return;
      }
      state.layer = null;
      resolveMutationLayer(cache, layer);
      const read = readDocument<unknown>(cache, ctx.artifact, state.storeVariables, {
        previous: ctx.result.data,
      });
      ctx.commit({
        data: read.data,
        partial: reportPartial(read.partial, partialAllowed),
        stale: read.stale,
        source: 'network',
        fetching: false,
      });
    },
    cleanup: (ctx: RequestContext) => {
      if (!CAP_OPTIMISTIC_LAYERS) {
        return;
      }
      const state = requestStateOf(ctx);
      if (state.layer === null) {
        return;
      }
      const layer = state.layer;
      state.layer = null;
      rollbackMutationLayer(ctx.client.cache, layer);
    },
  };
}

/** Applies every `@list` operation a mutation payload carries when the lists capability is enabled. */
export function applyOperations(
  cache: Cache,
  artifact: Artifact,
  data: unknown,
  variables: Variables,
  layer: CacheLayer,
): void {
  if (CAP_LISTS) {
    cacheCapabilitiesOf(cache).lists?.applyOperations(cache, artifact, data, variables, layer);
  }
}

function isTopmostLayer(cache: Cache, layer: CacheLayer): boolean {
  return cache.storage.layers.length > 1 && cache.storage.layers.at(-1) === layer;
}

/** Resolves a confirmed mutation's layer directly into the base layer. */
export function resolveMutationLayer(cache: Cache, layer: CacheLayer): void {
  if (cache.storage.isDetached(layer)) {
    return;
  }
  if (cache.storage.layers.length === 2 && cache.storage.layers[1] === layer) {
    cache.clearLayer(layer, { resolve: true });
    return;
  }
  const touched = cache.storage.resolveLayerToBase(layer);
  cache.refresh([...touched]);
}

/** Rolls a failed mutation's optimistic layer back, returning any unexpected `clearLayer` failure. */
export function rollbackMutationLayer(cache: Cache, layer: CacheLayer): unknown {
  if (cache.storage.isDetached(layer)) {
    return null;
  }
  if (!isTopmostLayer(cache, layer)) {
    for (const [recordId, fields] of layer.fields) {
      for (const field of fields.keys()) {
        cache.stale.markFieldStale(recordId, field);
      }
    }
    for (const recordId of layer.deleted) {
      cache.stale.markRecordStale(recordId);
    }
    const touched = discardOverlay(cache.storage, layer);
    cache.stale.dropLayer(layer.id);
    cache.refresh([...touched]);
    return null;
  }
  try {
    cache.clearLayer(layer, { resolve: false });
    return null;
  } catch (error) {
    try {
      const touched = discardOverlay(cache.storage, layer);
      cache.stale.dropLayer(layer.id);
      cache.refresh([...touched]);
    } catch {}
    return error;
  }
}

function describeUnknown(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return Object.prototype.toString.call(value);
}
