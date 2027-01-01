/**
 * Modular client-side missing-field recovery and `@refetchable` fragment refetch capability.
 *
 * Extracted from `client.ts` so SPAs that never call `fetchMissingFields` or `refetchFragment`
 * ship 0 bytes of `MissingFieldBatcher` wiring or dynamic `./missing.js` imports.
 */
import type {
  Artifact,
  ArtifactKind,
  CachePolicy,
  FragmentReference,
  Variables,
} from './artifact.js';
import type { ClientRefetchCapability } from './capabilities.js';
import type { RequestCause } from './causality.js';
import type { Client, GraphQLResponseError } from './client.js';
import { emptyResult, isClientDisposed, unwrapFragmentReference } from './client.js';
import { DEV } from './dev.js';
import { isPending } from './loading.js';
import type { MissingFieldBatcher } from './missing.js';
import type { QueryResult } from './result.js';
import { syncMissingModule } from './sync-fallbacks.js';
import { deriveVariables } from './variables.js';
import { keyFieldsForType } from './cache/keys.js';

type ViteImportMeta = ImportMeta & {
  readonly env?: { readonly PROD?: boolean; readonly SSR?: boolean };
};

const BROWSER_PROD =
  (import.meta as ViteImportMeta).env?.PROD === true &&
  (import.meta as ViteImportMeta).env?.SSR === false;

declare const FLAMME_CAP_REFETCH: boolean | undefined;
const CAP_REFETCH: boolean = typeof FLAMME_CAP_REFETCH === 'undefined' || FLAMME_CAP_REFETCH;

export type MissingModule = ReturnType<typeof syncMissingModule>;

let cachedMissingModule: MissingModule | null = null;
const batcherByClient = new WeakMap<Client, MissingFieldBatcher | null>();

/** Returns `./missing.js` synchronously when already loaded or outside browser prod. */
export function getMissingModuleSync(): MissingModule | null {
  if (cachedMissingModule !== null) {
    return cachedMissingModule;
  }
  if (!BROWSER_PROD) {
    cachedMissingModule = syncMissingModule();
    return cachedMissingModule;
  }
  return null;
}

/** Loads `./missing.js` on demand and caches it for synchronous retry-capability checks. */
export async function loadMissingModule(): Promise<MissingModule> {
  if (!CAP_REFETCH) {
    throw new Error('Refetch capability is disabled on this build.');
  }
  const existing = getMissingModuleSync();
  if (existing !== null) {
    return existing;
  }
  const mod = await import('./missing.js');
  cachedMissingModule = mod;
  return mod;
}

/** Returns this client's `MissingFieldBatcher` synchronously when `./missing.js` is available. */
export function getMissingBatcherSync(client: Client): MissingFieldBatcher | null {
  const existing = batcherByClient.get(client);
  if (existing !== undefined && existing !== null) {
    return existing;
  }
  const missing = getMissingModuleSync();
  if (missing === null) {
    return null;
  }
  const created = new missing.MissingFieldBatcher(client, () => isClientDisposed(client));
  batcherByClient.set(client, created);
  return created;
}

/** Lazily loads `./missing.js` and returns this client's `MissingFieldBatcher`. */
export async function ensureClientMissingBatcher(client: Client): Promise<MissingFieldBatcher> {
  const existing = getMissingBatcherSync(client);
  if (existing !== null) {
    return existing;
  }
  const { MissingFieldBatcher } = await loadMissingModule();
  const current = batcherByClient.get(client);
  if (current !== undefined && current !== null) {
    return current;
  }
  const created = new MissingFieldBatcher(client, () => isClientDisposed(client));
  batcherByClient.set(client, created);
  return created;
}

/** Reads key variables for a refetch/pagination companion targeting `target`. */
export async function entityVariablesForTarget(
  client: Client,
  reference: FragmentReference,
  target: NonNullable<Artifact['refetchTarget']>,
): Promise<Record<string, unknown>> {
  const { extractKeyValue } = await loadMissingModule();
  const value = extractKeyValue(client.cache, reference.parent, target);
  return value === undefined ? {} : { [target.argName]: value };
}

/** Reads key variables for a fragment owner record from `client.cache.storage`. */
export function entityVariables(
  client: Client,
  reference: FragmentReference,
  targetType: string,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of keyFieldsForType(client.cache.config, targetType)) {
    const resolved = client.cache.storage.resolve(reference.parent, key);
    if (!resolved.found || resolved.value === undefined || resolved.value === null) {
      continue;
    }
    out[key] = resolved.value;
  }
  return out;
}

/** Standard client refetch and missing-field recovery capability hook. */
export const clientRefetchCapability: ClientRefetchCapability = /* @__PURE__ */ Object.freeze({
  fetchMissingFields: async <TKey = unknown>(
    client: Client,
    artifact: Artifact<ArtifactKind, unknown, unknown, TKey>,
    reference: FragmentReference | TKey,
    options?: {
      readonly signal?: AbortSignal;
      readonly force?: boolean;
      readonly cause?: RequestCause;
    },
  ): Promise<readonly GraphQLResponseError[]> => {
    const { ref: resolved } = unwrapFragmentReference(artifact, reference);
    if (resolved === null) {
      return [];
    }
    const batcher = getMissingBatcherSync(client) ?? (await ensureClientMissingBatcher(client));
    if (isClientDisposed(client)) {
      return [];
    }
    return batcher.enqueue(artifact, resolved, {
      ...(options?.signal === undefined ? {} : { signal: options.signal }),
      ...(options?.force === undefined ? {} : { force: options.force }),
      ...(DEV
        ? {
            cause: options?.cause ?? { reason: 'missing-fields', detail: artifact.name },
          }
        : {}),
    });
  },
  refetchFragment: async (
    client: Client,
    companion: Artifact<'query'>,
    reference: FragmentReference,
    variables: Variables = {},
    options?: { readonly policy?: CachePolicy; readonly signal?: AbortSignal },
  ): Promise<QueryResult> => {
    if (isPending(reference) || companion.kind !== 'query') {
      return emptyResult(variables);
    }
    const target = companion.refetchTarget;
    const entity =
      target !== undefined
        ? await entityVariablesForTarget(client, reference, target)
        : entityVariables(client, reference, companion.refetch?.targetType ?? '');
    const merged = deriveVariables(companion.input, {
      ...companion.input?.defaults,
      ...entity,
      ...reference.variables,
      ...variables,
    });
    return client.query(companion, {
      variables: merged,
      policy: options?.policy ?? 'NetworkOnly',
      ...(options?.signal === undefined ? {} : { signal: options.signal }),
      ...(DEV ? { cause: { reason: 'refetch', detail: companion.name } } : {}),
      sendOptions: {
        cacheParams: {
          disableSubscriptions: true,
        },
      },
    });
  },
  reset: (client: Client): void => {
    batcherByClient.get(client)?.reset();
  },
  dispose: (client: Client): void => {
    batcherByClient.get(client)?.dispose();
    batcherByClient.delete(client);
  },
});
