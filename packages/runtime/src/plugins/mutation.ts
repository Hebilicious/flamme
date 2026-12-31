/**
 * `mutationPlugin` (§5.2, §6.2, §7.4).
 *
 * `start` opens the request's optimistic layer and writes the optimistic payload into it; `end`
 * applies the payload's `@list` operations into that layer once the network response has written
 * its records, resolves the layer into the cache on success or rolls it back on failure, and
 * re-reads so subscribers see the real values again. Every operation is applied with `cache.lists.apply`, so an optimistic toggle
 * and its rollback are one layer-scoped array write and no cache logic lives in the client.
 */
import type {
  Artifact,
  ListOperation,
  RecordId,
  SubscriptionSelection,
  Variables,
} from '../artifact.js';
import type { Cache, CacheLayer } from '../cache.js';
import type { ClientPlugin, RequestContext } from '../pipeline.js';
import { isStaleRequest, requestStateOf } from '../pipeline.js';
import { readDocument, reportPartial, writeDocument } from '../reader.js';
import { asRecord, keyFieldsForType, recordIdFor } from '../cache/keys.js';
import { ensureCacheLists } from '../cache/index.js';
import { artifactHasLists, listSpecFor } from '../cache/list-keys.js';
import { discardOverlay } from '../cache/storage.js';
import { DEV, devWarn } from '../dev.js';
import { optimisticRecordId, stampOptimisticKeys, valueAtPath } from '../optimistic.js';

/** `true` when a mutation request failed: aborted, a transport error, or errors with no data. */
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
      const layer = ctx.client.cache.createLayer(true);
      state.layer = layer;

      const optimistic = state.optimistic;
      const needsLists = artifactHasLists(ctx.artifact);
      if (optimistic === undefined) {
        ctx.commit({ fetching: true, variables: ctx.variables, errors: null });
        if (needsLists) {
          return ensureCacheLists(ctx.client.cache).then(() => undefined);
        }
        return undefined;
      }
      const applyOptimistic = (): void => {
        if (isStaleRequest(ctx) || ctx.signal.aborted || state.layer !== layer) {
          return;
        }
        const stamped = stampOptimisticKeys(ctx.artifact, optimistic);
        state.optimisticKeySites = stamped.sites;
        writeDocument(ctx.client.cache, ctx.artifact, stamped.data, ctx.variables, {
          layer,
          optimistic: true,
        });
        applyOperations(ctx.client.cache, ctx.artifact, stamped.data, ctx.variables, layer);
        const read = readDocument<unknown>(ctx.client.cache, ctx.artifact, state.storeVariables, {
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
      if (needsLists) {
        return ensureCacheLists(ctx.client.cache).then(applyOptimistic);
      }
      applyOptimistic();
      return undefined;
    },
    end: (ctx: RequestContext) => {
      const state = requestStateOf(ctx);
      if (ctx.artifact.kind !== 'mutation' || state.layer === null) {
        return;
      }
      const cache = ctx.client.cache;
      const layer = state.layer;
      const partialAllowed = ctx.artifact.partial === true;

      if (failed(ctx, state.response)) {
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

      remapOptimisticKeys(ctx, layer);
      applyOperations(
        cache,
        ctx.artifact,
        state.response?.data ?? null,
        ctx.variables,
        cache.storage.baseLayer(),
      );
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

/**
 * Moves the records the optimistic payload stamped with a generated id to the ids the confirmation
 * assigned (§7.14), rewriting every reference to them.
 *
 * A confirmation that never supplies the id leaves the temporary record in place, and one whose
 * temporary record was removed underneath it cannot move the fields but can still rewrite the
 * references. Both are reported: a silent remap failure would leave a generated id in the cache
 * forever, which is exactly the corruption the directive exists to prevent.
 */
function remapOptimisticKeys(ctx: RequestContext, layer: CacheLayer): void {
  const state = requestStateOf(ctx);
  if (state.optimisticKeySites.length === 0) {
    return;
  }
  const data = state.response?.data ?? null;
  for (const site of state.optimisticKeySites) {
    const temporary = optimisticRecordId(site);
    const record = asRecord(valueAtPath(data, site.path));
    const keys = keyFieldsForType(ctx.client.cache.config, site.type);
    const resolved =
      record !== null &&
      keys.length > 0 &&
      keys.every((field) => record[field] !== undefined && record[field] !== null);
    if (!resolved) {
      if (DEV) {
        devWarn(
          `The confirmation for "${ctx.artifact.name}" left the @optimisticKey field unresolved at ${describePath(site.path)}; "${temporary}" stays in the cache (FLM4024).`,
          `select the field marked @optimisticKey on every "${site.type}" the mutation writes`,
        );
      }
      continue;
    }
    const real = recordIdFor(ctx.client.cache.config, site.type, record);
    if (real === null || real === temporary) {
      continue;
    }
    if (!ctx.client.cache.remapOptimistic(temporary, real, layer)) {
      if (DEV) {
        devWarn(
          `The @optimisticKey remap of "${temporary}" had no temporary record to move to "${real}"; its references were rewritten, so the cache holds no generated id (FLM4024).`,
          'the optimistic record was deleted before the server answered; do not delete an optimistic insert',
        );
      }
    }
  }
}

/** A payload path as `createSpecies.species`, for a warning a human can act on. */
function describePath(path: readonly (string | number)[]): string {
  return path.length === 0 ? '<root>' : path.map((step) => String(step)).join('.');
}

/**
 * Applies every list operation a mutation payload carries. Operations recorded on a payload field
 * (`FieldSpec.operations`, what the compiler emits for `...FavoriteSpecies_toggle`) target that
 * field's record; an artifact-level operation carries an explicit `path` into the payload. An
 * operation naming a list that was never registered is FLM4003: a DEV warning, and the payload write
 * still happens (§12.2). The request's variables reach `ListManager.apply` so the operation's
 * `@when`/`@when_not` conditions can be resolved against them (§6.7).
 */
export function applyOperations(
  cache: Cache,
  artifact: Artifact,
  data: unknown,
  variables: Variables,
  layer: CacheLayer,
): void {
  const operations: { readonly operation: ListOperation; readonly target: RecordId }[] = [];

  for (const operation of artifact.operations ?? []) {
    const target = operation.path === undefined ? null : recordAt(cache, data, operation.path);
    if (target !== null) {
      operations.push({ operation, target });
    }
  }
  collectFieldOperations(cache, artifact.selection, data, operations);

  for (const { operation, target } of operations) {
    if (!cache.lists.has(operation.list)) {
      const spec = listSpecFor(artifact.selection, operation.list);
      if (spec === null) {
        if (DEV) {
          devWarn(
            `The operation "${operation.action}" names the list "${operation.list}", which was never registered (FLM4003).`,
            'write the @list(name:) field first, or fix the @list name in the document',
          );
        }
        continue;
      }
      cache.lists.register(operation.list, spec);
    }
    cache.lists.apply(operation, target, layer, variables);
  }
}

/** `true` when `layer` sits at the top of the optimistic layer stack. */
function isTopmostLayer(cache: Cache, layer: CacheLayer): boolean {
  return cache.storage.layers.length > 1 && cache.storage.layers.at(-1) === layer;
}

/**
 * Resolves a confirmed mutation's layer directly into the base layer so neither out-of-order
 * settlement nor a subsequent rollback of an older sibling optimistic layer loses confirmed writes.
 */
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

/**
 * Rolls a failed mutation's optimistic layer back, returning an unexpected `clearLayer` failure or
 * `null`.
 *
 * Non-topmost overlays (out-of-order concurrent mutations) are discarded directly via
 * `discardOverlay` without leaking `storage.layers` or logging a false FLM4007 warning. When a
 * topmost `clearLayer` throws (for example, a cache decorator under test), the fallback also uses
 * `discardOverlay` so the layer is guaranteed to be removed while keeping the primary failure.
 */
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

/** A thrown value as a message: an `Error` has one, anything else is described rather than stringified. */
function describeUnknown(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return Object.prototype.toString.call(value);
}

/** Walks the selection and the payload together, collecting the operations on each payload field. */
function collectFieldOperations(
  cache: Cache,
  selection: SubscriptionSelection,
  data: unknown,
  out: { readonly operation: ListOperation; readonly target: RecordId }[],
): void {
  const record = asRecord(data);
  if (record === null) {
    return;
  }
  for (const [name, spec] of Object.entries(selection.fields ?? {})) {
    if (!Object.hasOwn(record, name)) {
      continue;
    }
    const value = record[name];
    const elements = Array.isArray(value) ? value : [value];
    for (const element of elements) {
      const single = asRecord(element);
      if (single === null) {
        continue;
      }
      if (spec.operations !== undefined && spec.operations.length > 0) {
        const type = typeof single['__typename'] === 'string' ? single['__typename'] : spec.type;
        const id = recordIdFor(cache.config, type, single);
        if (id !== null) {
          for (const operation of spec.operations) {
            out.push({ operation, target: id });
          }
        }
      }
      if (spec.selection !== undefined) {
        collectFieldOperations(cache, spec.selection, single, out);
      }
    }
  }
}

/** The record id of the payload value at a `ListOperation.path`, or `null`. */
function recordAt(cache: Cache, data: unknown, path: readonly string[]): RecordId | null {
  let current: unknown = data;
  for (const name of path) {
    const record = asRecord(current);
    if (record === null) {
      return null;
    }
    current = record[name];
  }
  const record = asRecord(current);
  if (record === null) {
    return null;
  }
  const type = typeof record['__typename'] === 'string' ? record['__typename'] : null;
  if (type === null) {
    return null;
  }
  return recordIdFor(cache.config, type, record);
}
