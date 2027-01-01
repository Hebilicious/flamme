/** One-shot GraphQL requests with a normalized cache and optional SSR snapshots. */
import type {
  Artifact,
  FragmentReference,
  SubscriptionSelection,
  Variables,
  CacheConfig,
  CacheLayer,
  CacheMessage,
  GraphQLResponseError,
  TransportFn,
  TransportResponse,
  SerializedCache,
} from '@flamme-graphql/runtime';
import { subscriptionsFor } from './cache/index.js';
import type { WriteContext } from './cache/internal.js';
import { readData } from './cache/read.js';
import { requiredReadCapability } from './cache/read-required.js';
import { scalarsCapability } from './cache/scalars-capability.js';
import { decodeRecords, encodeRecords, serializeRecords } from './cache/snapshot.js';
import { embeddedMergeCapability } from './cache/write-merge.js';
import { EMPTY_CACHE_CAPABILITIES } from './capabilities.js';
import { StaleManager } from './cache/stale.js';
import { discardOverlay, InMemoryStorage } from './cache/storage.js';
import type { CacheSubscriptions } from './cache/subscriptions.js';
import { writeSelection } from './cache/write.js';
import { markCompleteSnapshot } from './complete.js';
import { fragmentSubscriptionKey, isFragmentRef } from './mask.js';
import { detectPayloadOmissions } from './omissions.js';
import { CACHE_MISS } from './plugins/cache.js';
import { requiredNullError } from './required.js';
import { computeSnapshotScope } from './serialize.js';
import { buildRequest, marshalInputs } from './variables.js';

/** A transport and the key rules and scalar codecs of one schema. */
export interface CoreConfig extends Omit<CacheConfig, 'gc'> {
  readonly fetch: TransportFn;
}

/** A masked cache view or the result of a single request. */
export interface CoreResult<T> {
  readonly data: T | null;
  readonly partial: boolean;
  readonly stale: boolean;
  readonly errors: readonly GraphQLResponseError[] | null;
}

/** Independent, single-response operations. Subscribe to individual fragments for later changes. */
export interface CoreClient {
  query<T>(
    artifact: Artifact<'query', T>,
    options?: { variables?: Variables; policy?: 'CacheOrNetwork' | 'NetworkOnly' | 'CacheOnly' },
  ): Promise<CoreResult<T>>;
  mutate<T>(
    artifact: Artifact<'mutation', T>,
    options: { variables: Variables; optimistic?: Readonly<Record<string, unknown>> },
  ): Promise<CoreResult<T>>;
  readFragment<T>(
    artifact: Artifact<'fragment', T>,
    reference: FragmentReference | null | undefined,
  ): CoreResult<T>;
  subscribeFragment(
    artifact: Artifact<'fragment'>,
    reference: FragmentReference,
    listener: (message: CacheMessage) => void,
  ): () => void;
}

/** The same operations with base-only snapshots in Flamme's standard wire format. */
export interface SSRClient extends CoreClient {
  serialize(): SerializedCache;
  serializeJSON(): string;
}

function unsupported(): never {
  throw new Error('This operation requires the full @flamme-graphql/runtime client.');
}

function checkSelection(selection: SubscriptionSelection): void {
  for (const field of Object.values(selection.fields ?? {})) {
    if (field.list || field.pagination || field.operations?.length) unsupported();
    if (field.selection) checkSelection(field.selection);
    for (const branch of Object.values(field.abstractFields ?? {})) checkSelection(branch);
  }
  for (const branch of Object.values(selection.abstractFields ?? {})) checkSelection(branch);
}

const checked = new WeakSet<Artifact>();
function check(artifact: Artifact): void {
  if (checked.has(artifact)) return;
  if (
    artifact.deferred ||
    artifact.enableLoadingState ||
    artifact.refetch?.paginated ||
    artifact.optimisticKeys ||
    artifact.operations?.length ||
    artifact.pluginData['dedupe']
  ) {
    unsupported();
  }
  checkSelection(artifact.selection);
  checked.add(artifact);
}

function records(config: CoreConfig) {
  return {
    config,
    storage: new InMemoryStorage(),
    stale: new StaleManager(),
    staleTime: config.staleTime ?? 'infinite',
    fragments: new Map<string, SubscriptionSelection>(),
    mergeTypes: new Set(config.mergeTypes),
    capabilities: {
      ...EMPTY_CACHE_CAPABILITIES,
      required: requiredReadCapability,
      scalars: scalarsCapability,
      embeddedMerge: embeddedMergeCapability,
    },
    get lists(): never {
      return unsupported();
    },
  } satisfies WriteContext;
}

/** Creates a client for one-shot requests, masked reads and fragment subscriptions. */
export function createClient(config: CoreConfig): CoreClient {
  return client(config, records(config));
}

/**
 * Restores a plain or compact base-record snapshot before the first read (snapshots containing
 * `@list` or `@paginate` metadata require the full `@flamme-graphql/runtime` client). Omit
 * `snapshot` to start empty.
 */
export function createSSRClient(config: CoreConfig, snapshot?: string): SSRClient {
  const cache = records(config);
  const { storage, stale } = cache;
  const scope = config.scope ?? computeSnapshotScope(config);
  if (snapshot !== undefined) {
    const restored = decodeRecords(snapshot, scope, config.scope !== undefined, {
      maxLists: 0,
      maxPages: 0,
    });
    storage.hydrate(restored.storage);
    stale.setSnapshotTime(restored.fetchedAt);
  }
  const metadata = () => ({
    scope,
    lists: {},
    pages: {},
    fetchedAt: stale.fetchedAt(storage.baseLayer().id),
  });
  return {
    ...client(config, cache),
    serialize: () => serializeRecords(storage, metadata()),
    serializeJSON: () => encodeRecords(storage, metadata()),
  };
}

function client({ fetch, scalars }: CoreConfig, cache: ReturnType<typeof records>): CoreClient {
  const { storage, stale } = cache;
  let subscriptions: CacheSubscriptions | undefined;

  function read<T>(
    artifact: Artifact<'query' | 'fragment' | 'mutation', T>,
    variables: Variables,
    parent = '_ROOT_',
    errors: CoreResult<T>['errors'] = null,
    checkFetch = false,
  ): CoreResult<T> & { readonly fetchPartial: boolean } {
    const result = readData<T>(cache, {
      selection: artifact.selection,
      variables,
      parent,
      checkFetch,
      ...(artifact.partial === true ? { partialDocument: true } : {}),
      ...(artifact.scalars && { scalars: artifact.scalars }),
    });
    const effectiveErrors =
      (errors === null || errors.length === 0) && result.requiredNullPath !== undefined
        ? [requiredNullError(result.requiredNullPath)]
        : errors;
    const exposedData =
      result.requiredNullPath !== undefined
        ? null
        : result.partial && artifact.partial !== true
          ? null
          : result.data;
    if (!result.partial && exposedData !== null) {
      markCompleteSnapshot(exposedData);
    }
    return {
      data: exposedData,
      partial: result.partial,
      fetchPartial: result.fetchPartial ?? result.partial,
      stale: result.stale,
      errors: effectiveErrors,
    };
  }

  function write(
    artifact: Artifact,
    variables: Variables,
    data: unknown,
    layer?: CacheLayer,
  ): void {
    const outcome = writeSelection(cache, {
      selection: artifact.selection,
      variables,
      data,
      ...(artifact.scalars && { scalars: artifact.scalars }),
      ...(layer && { layer, optimistic: true }),
    });
    subscriptions?.markDirty(subscriptions.keysForChanges(outcome.changes));
  }

  async function send<T>(
    artifact: Artifact<'query' | 'mutation', T>,
    variables: Variables,
    optimistic?: Readonly<Record<string, unknown>>,
  ): Promise<CoreResult<T>> {
    const layer = optimistic === undefined ? undefined : storage.createLayer(true);
    let response: TransportResponse;
    try {
      if (layer) write(artifact, variables, optimistic, layer);
      try {
        response = await fetch(buildRequest(artifact, variables), new AbortController().signal);
      } catch (error) {
        response = { errors: [error instanceof Error ? error : new Error(String(error))] };
      }
      if (response.hasNext || response.patches) unsupported();
    } finally {
      if (layer) {
        const touched = discardOverlay(storage, layer);
        stale.dropLayer(layer.id, touched);
        subscriptions?.markDirty(subscriptions.keysForRecords(touched));
      }
    }
    const errors = response.errors ?? null;
    if (response.data === undefined || response.data === null) {
      if (layer) {
        for (const [id, fields] of layer.fields)
          for (const key of fields.keys()) stale.markFieldStale(id, key);
      }
      return { data: null, partial: true, stale: true, errors };
    }
    const omissions =
      artifact.kind === 'query'
        ? detectPayloadOmissions(
            artifact.selection,
            response.data,
            variables,
            errors,
            cache.fragments,
          )
        : [];
    const mergedErrors = omissions.length === 0 ? errors : [...(errors ?? []), ...omissions];
    write(artifact, variables, response.data);
    return read(artifact, variables, '_ROOT_', mergedErrors);
  }

  return {
    async query(artifact, options = {}) {
      check(artifact);
      const variables = marshalInputs(artifact, options.variables, scalars);
      const policy = options.policy ?? artifact.policy ?? 'CacheOrNetwork';
      if (policy === 'CacheAndNetwork') unsupported();
      if (policy !== 'NetworkOnly') {
        const hit = read(artifact, variables, '_ROOT_', null, true);
        const settledNull = hit.data === null && !hit.partial && hit.errors !== null;
        if ((hit.data !== null || settledNull) && !hit.fetchPartial && !hit.stale) {
          return {
            data: hit.data,
            partial: hit.partial,
            stale: hit.stale,
            errors: hit.errors,
          };
        }
        if (policy === 'CacheOnly')
          return hit.partial || (hit.data === null && !settledNull)
            ? { data: hit.data, partial: true, stale: hit.stale, errors: [CACHE_MISS] }
            : { data: hit.data, partial: hit.partial, stale: hit.stale, errors: hit.errors };
      }
      return send(artifact, variables);
    },
    async mutate(artifact, options) {
      check(artifact);
      return send(
        artifact,
        marshalInputs(artifact, options.variables, scalars),
        options.optimistic,
      );
    },
    readFragment(artifact, reference) {
      check(artifact);
      if (!isFragmentRef(reference))
        return { data: null, partial: true, stale: false, errors: null };
      cache.fragments.set(artifact.name, artifact.selection);
      return read(artifact, reference.variables, reference.parent);
    },
    subscribeFragment(artifact, reference, listener) {
      check(artifact);
      cache.fragments.set(artifact.name, artifact.selection);
      subscriptions ??= subscriptionsFor(cache);
      return subscriptions.subscribe({
        key: fragmentSubscriptionKey(reference, artifact.hash),
        rootType: artifact.rootType,
        selection: artifact.selection,
        parentID: reference.parent,
        variables: () => reference.variables,
        onMessage: listener,
        ...(artifact.scalars && { scalars: artifact.scalars }),
      });
    },
  };
}
