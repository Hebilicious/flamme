/**
 * Modular `@optimisticKey` stamping and layer remapping capability (§7.14).
 *
 * Extracted from `cache/index.ts` and `plugins/mutation.ts` so SPAs without `@optimisticKey` ship
 * 0 bytes of temporary-id stamping, key remapping, and dynamic `../optimistic.js` imports.
 */
import { hasOptimisticKeys, type Artifact, type RecordId } from '../artifact.js';
import type { CacheLayer } from '../cache.js';
import type { CacheCapabilityHost, OptimisticCapability } from '../capabilities.js';
import { DEV, devWarn } from '../dev.js';
import type * as OptimisticModule from '../optimistic.js';
import { requestStateOf, type RequestContext } from '../pipeline.js';
import { syncOptimisticModule } from '../sync-fallbacks.js';
import { asRecord, keyFieldsForType, recordIdFor } from './keys.js';

type ViteImportMeta = ImportMeta & {
  readonly env?: { readonly PROD?: boolean; readonly SSR?: boolean };
};

const BROWSER_PROD =
  (import.meta as ViteImportMeta).env?.PROD === true &&
  (import.meta as ViteImportMeta).env?.SSR === false;

declare const FLAMME_CAP_OPTIMISTIC: boolean | undefined;
const CAP_OPTIMISTIC: boolean =
  typeof FLAMME_CAP_OPTIMISTIC === 'undefined' || FLAMME_CAP_OPTIMISTIC;

let loadedOptimisticMod: typeof OptimisticModule | null = null;

/** Returns the `@optimisticKey` module synchronously when already loaded or outside browser prod. */
export function getOptimisticSync(): typeof OptimisticModule | null {
  if (loadedOptimisticMod !== null) {
    return loadedOptimisticMod;
  }
  if (!BROWSER_PROD) {
    loadedOptimisticMod = syncOptimisticModule();
    return loadedOptimisticMod;
  }
  return null;
}

/** Loads `../optimistic.js` on demand before stamping `@optimisticKey` payloads in browser prod. */
export async function ensureOptimisticModule(): Promise<typeof OptimisticModule> {
  if (!CAP_OPTIMISTIC) {
    throw new Error('Optimistic capability is disabled on this build.');
  }
  const existing = getOptimisticSync();
  if (existing !== null) {
    return existing;
  }
  loadedOptimisticMod = await import('../optimistic.js');
  return loadedOptimisticMod;
}

function recordMap<V>(table: Map<string, Map<string, V>>, recordId: string): Map<string, V> {
  const existing = table.get(recordId);
  if (existing !== undefined) {
    return existing;
  }
  const created = new Map<string, V>();
  table.set(recordId, created);
  return created;
}

function remapOptimisticInCache(
  host: CacheCapabilityHost,
  from: RecordId,
  to: RecordId,
  layer: CacheLayer,
): boolean {
  const storage = host.cache.storage;
  if (from === to || storage.isDetached(layer)) {
    return false;
  }
  const fields = layer.fields.get(from);
  const links = layer.links.get(from);
  const found = !layer.deleted.has(from) && (fields !== undefined || links !== undefined);

  if (fields !== undefined) {
    const target = recordMap(layer.fields, to);
    for (const [field, value] of fields) {
      if (!target.has(field)) {
        target.set(field, value);
      }
    }
    layer.fields.delete(from);
  }
  if (links !== undefined) {
    const target = recordMap(layer.links, to);
    for (const [field, value] of links) {
      if (!target.has(field)) {
        target.set(field, value);
      }
    }
    layer.links.delete(from);
  }

  for (const linkMap of layer.links.values()) {
    for (const [field, value] of linkMap) {
      if (value === from) {
        linkMap.set(field, to);
        continue;
      }
      if (Array.isArray(value) && value.includes(from)) {
        linkMap.set(
          field,
          value.map((id) => (id === from ? to : id)),
        );
      }
    }
  }
  for (const fieldMap of layer.fields.values()) {
    for (const [field, value] of fieldMap) {
      if (value === from) {
        fieldMap.set(field, to);
      }
    }
  }
  layer.deleted.delete(from);
  if (layer === storage.baseLayer()) {
    storage.markDirty([...layer.fields.keys(), ...layer.links.keys(), from, to]);
  }
  host.markRecordsDirty([from, to]);
  return found;
}

function describePath(path: readonly (string | number)[]): string {
  return path.length === 0 ? '<root>' : path.map((step) => String(step)).join('.');
}

function remapOptimisticKeysForMutation(ctx: RequestContext, layer: CacheLayer): void {
  const state = requestStateOf(ctx);
  if (state.optimisticKeySites.length === 0) {
    return;
  }
  const optimisticMod = getOptimisticSync();
  if (optimisticMod === null) {
    return;
  }
  const data = state.response?.data ?? null;
  for (const site of state.optimisticKeySites) {
    const temporary = optimisticMod.optimisticRecordId(site);
    const record = asRecord(optimisticMod.valueAtPath(data, site.path));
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

/** Standard `@optimisticKey` capability hook wired into `Cache` when optimistic keys are enabled. */
export const optimisticCapability: OptimisticCapability =
  /* @__PURE__ */ Object.freeze<OptimisticCapability>({
    remapOptimistic: remapOptimisticInCache,
    prepareAndStamp: (
      artifact: Artifact,
      optimistic: Readonly<Record<string, unknown>>,
      apply,
      waitBeforeApply?: Promise<void>,
    ): void | Promise<void> => {
      const needsOptimisticKeys = hasOptimisticKeys(artifact);
      const syncOptMod = needsOptimisticKeys ? getOptimisticSync() : null;
      const needAsyncOpt = needsOptimisticKeys && syncOptMod === null;
      if (waitBeforeApply !== undefined || needAsyncOpt) {
        const waitPromise = waitBeforeApply ?? Promise.resolve();
        const optPromise = needAsyncOpt ? ensureOptimisticModule() : Promise.resolve(syncOptMod);
        return Promise.all([waitPromise, optPromise]).then(([, mod]) => {
          apply(
            mod === null
              ? { data: optimistic, sites: [] }
              : mod.stampOptimisticKeys(artifact, optimistic),
          );
          return undefined;
        });
      }
      apply(
        syncOptMod === null
          ? { data: optimistic, sites: [] }
          : syncOptMod.stampOptimisticKeys(artifact, optimistic),
      );
      return undefined;
    },
    remapKeys: remapOptimisticKeysForMutation,
  });
