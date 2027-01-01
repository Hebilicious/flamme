/**
 * Minimal document-cache GraphQL client and Vue plugin for `@flamme-graphql/vue/lite`.
 *
 * Keeps per-app / per-request isolation via a detached `effectScope`, `markRaw`, and `app.provide`
 * (D6) without bundling the normalized entity cache, layers, lists, pagination, or fragment
 * subscriptions.
 */
import {
  effectScope,
  hasInjectionContext,
  inject,
  markRaw,
  toRaw,
  type App,
  type EffectScope,
  type InjectionKey,
} from 'vue';
import {
  marshalInputs,
  type Artifact,
  type CachePolicy,
  type DataSource,
  type GraphQLResponseError,
  type ScalarCodecs,
  type SubscriptionSelection,
  type TransportFn,
  type TransportRequest,
  type TransportResponse,
  type Variables,
} from '@flamme-graphql/runtime';

import { isRecord, stableStringify } from '../keys.js';

/** Injection key for the per-app (per-request on the server) lite client. */
export const FLAMME_LITE_KEY: InjectionKey<LiteClient> = /* @__PURE__ */ Symbol.for('flamme.lite');

/** Cache policies supported by `@flamme-graphql/vue/lite` (identical to Flamme's `CachePolicy`). */
export type LiteCachePolicy = CachePolicy;

/** Per-operation metadata and headers forwarded to the transport. */
export interface LiteRequestOptions {
  /** Per-operation metadata bag forwarded to `TransportRequest`. */
  readonly context?: Readonly<Record<string, unknown>>;
  /** Per-operation HTTP headers forwarded to `TransportRequest`. */
  readonly headers?: Readonly<Record<string, string>>;
}

/** Options for {@link createLiteClient}. */
export interface LiteClientOptions {
  /** Transport for every GraphQL operation. */
  readonly fetch: TransportFn;
  /** Default cache policy when an artifact does not declare one. Defaults to `'CacheOrNetwork'`. */
  readonly cachePolicy?: LiteCachePolicy;
  /** Milliseconds before a cached document entry becomes stale. Defaults to `'infinite'`. */
  readonly staleTime?: number | 'infinite';
  /** Custom scalar codecs (`marshal` / `unmarshal`). */
  readonly scalars?: ScalarCodecs;
}

/** Options for {@link LiteClient.query}. */
export interface LiteClientQueryOptions extends LiteRequestOptions {
  readonly variables?: Variables;
  /** Cache policy override. */
  readonly policy?: LiteCachePolicy;
  /** Caller abort signal; aborts the underlying fetch once no active callers remain. */
  readonly signal?: AbortSignal;
}

/** Options for {@link LiteClient.mutate}. */
export interface LiteClientMutationOptions extends LiteRequestOptions {
  readonly variables?: Variables;
  readonly signal?: AbortSignal;
}

/** Settled document result returned by {@link LiteClient.readQuery}, {@link LiteClient.query}, and {@link LiteClient.mutate}. */
export interface LiteQueryResult<TData = unknown> {
  readonly data: TData | null;
  readonly errors: readonly GraphQLResponseError[] | null;
  readonly stale: boolean;
  readonly source: DataSource | null;
}

/** Minimal document-cache client backing `@flamme-graphql/vue/lite`. */
export interface LiteClient {
  readonly config: {
    readonly cachePolicy: LiteCachePolicy;
    readonly staleTime: number | 'infinite';
  };
  readQuery<TData>(
    artifact: Artifact<'query', TData>,
    variables?: Variables,
    options?: LiteRequestOptions,
  ): LiteQueryResult<TData>;
  query<TData>(
    artifact: Artifact<'query', TData>,
    options?: LiteClientQueryOptions,
  ): Promise<LiteQueryResult<TData>>;
  mutate<TData>(
    artifact: Artifact<'mutation', TData>,
    options?: LiteClientMutationOptions,
  ): Promise<LiteQueryResult<TData>>;
  subscribe(key: string, listener: () => void): () => void;
  cacheKey(artifact: Artifact, variables?: Variables, options?: LiteRequestOptions): string;
  generationOf(artifactHash: string): number;
  invalidate(artifact?: Artifact<'query'>): void;
  clearCache(): void;
  retain(handle: { dispose(): void }): () => void;
  dispose(): void;
}

/** Options accepted by {@link createFlamme} in `@flamme-graphql/vue/lite`. */
export interface LiteFlammeOptions {
  /** A pre-built lite client this app takes ownership of. */
  readonly client?: LiteClient;
  /** Transport for every GraphQL operation. Required unless `client` is provided. */
  readonly fetch?: TransportFn;
  /** Default cache policy when an artifact does not declare one. Defaults to `'CacheOrNetwork'`. */
  readonly cachePolicy?: LiteCachePolicy;
  /** Milliseconds before a cached document entry becomes stale. Defaults to `'infinite'`. */
  readonly staleTime?: number | 'infinite';
  /** Custom scalar codecs (`marshal` / `unmarshal`). */
  readonly scalars?: ScalarCodecs;
}

/** The per-app handle returned by {@link createFlamme} in `@flamme-graphql/vue/lite`. */
export interface LiteFlammeApp {
  /** The raw (never reactive) lite client injected into components. */
  readonly client: LiteClient;
  /** Vue plugin: `app.use(flamme.plugin)`. */
  readonly plugin: { install(app: App): void };
  /** The detached scope the client lives in. */
  readonly scope: EffectScope;
  /** Resolves immediately; mirrors full `FlammeApp.ready` for one-line upgrade parity. */
  readonly ready: Promise<void>;
  /** Aborts in-flight requests, disposes retained handles, and stops the scope. Idempotent. */
  dispose(): void;
}

/** Options accepted by `app.use(FlammePlugin, { client })`. */
export interface LitePluginOptions {
  readonly client: LiteClient;
}

interface CacheEntry {
  readonly artifactHash: string;
  readonly data: unknown;
  readonly errors: readonly GraphQLResponseError[] | null;
  readonly fetchedAt: number;
}

interface InFlightEntry {
  readonly artifactHash: string;
  readonly controller: AbortController;
  readonly promise: Promise<LiteQueryResult>;
  refCount: number;
}

type ClientLifecycle = 'active' | 'disposed';

/** `true` when an error represents an aborted fetch. */
export function isLiteAbortError(error: unknown): boolean {
  return (
    (error instanceof Error && error.name === 'AbortError') ||
    (isRecord(error) && error['name'] === 'AbortError')
  );
}

/** Extracts valid GraphQL response errors from a thrown rejection, or wraps the error message. */
export function normalizeLiteErrors(error: unknown): readonly GraphQLResponseError[] {
  if (Array.isArray(error)) {
    const valid = error.filter(
      (entry): entry is GraphQLResponseError =>
        isRecord(entry) && typeof entry['message'] === 'string',
    );
    if (valid.length > 0) {
      return valid;
    }
  }
  if (isRecord(error) && Array.isArray(error['errors'])) {
    const valid = error['errors'].filter(
      (entry): entry is GraphQLResponseError =>
        isRecord(entry) && typeof entry['message'] === 'string',
    );
    if (valid.length > 0) {
      return valid;
    }
  }
  if (error instanceof Error) {
    return [error];
  }
  if (isRecord(error) && typeof error['message'] === 'string') {
    return [{ message: error['message'] }];
  }
  return [{ message: String(error) }];
}

function hashHeaderSignature(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193);
    h2 = Math.imul(h2 ^ code, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function mergeScalarCodecs(
  artifactScalars: ScalarCodecs | undefined,
  clientScalars: ScalarCodecs | undefined,
): ScalarCodecs | undefined {
  if (artifactScalars === undefined && clientScalars === undefined) {
    return undefined;
  }
  const merged: Record<string, NonNullable<ScalarCodecs[string]>> = {};
  for (const source of [clientScalars, artifactScalars]) {
    if (source === undefined) {
      continue;
    }
    for (const [name, codec] of Object.entries(source)) {
      if (codec?.unmarshal !== undefined) {
        merged[name] = codec;
      }
    }
  }
  return Object.keys(merged).length === 0 ? undefined : merged;
}

function unmarshalValue(
  value: unknown,
  typeName: string,
  selection: SubscriptionSelection | undefined,
  codecs: ScalarCodecs,
): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => unmarshalValue(item, typeName, selection, codecs));
  }
  if (selection !== undefined && isRecord(value)) {
    return unmarshalObject(selection, value, codecs);
  }
  const codec = codecs[typeName];
  return codec?.unmarshal !== undefined ? codec.unmarshal(value) : value;
}

function unmarshalObject(
  selection: SubscriptionSelection,
  record: Record<string, unknown>,
  codecs: ScalarCodecs,
): Record<string, unknown> {
  const typename = typeof record['__typename'] === 'string' ? record['__typename'] : undefined;
  const branch = typename !== undefined ? selection.abstractFields?.[typename] : undefined;
  const fields = { ...selection.fields, ...branch?.fields };
  let changed = false;
  const copy: Record<string, unknown> = { ...record };
  for (const [key, spec] of Object.entries(fields)) {
    if (!Object.hasOwn(record, key)) {
      continue;
    }
    const next = unmarshalValue(record[key], spec.type, spec.selection, codecs);
    if (!Object.is(next, record[key])) {
      copy[key] = next;
      changed = true;
    }
  }
  return changed ? copy : record;
}

function buildTransportRequest(
  artifact: Artifact,
  variables: Variables,
  options?: LiteRequestOptions,
): TransportRequest {
  return {
    query: artifact.raw,
    operationName: artifact.name,
    hash: artifact.hash,
    variables,
    artifact,
    ...(options?.context !== undefined && { context: options.context }),
    ...(options?.headers !== undefined && { headers: options.headers }),
  };
}

/** Creates a minimal document-cache GraphQL client for `@flamme-graphql/vue/lite`. */
export function createLiteClient(options: LiteClientOptions): LiteClient {
  const defaultPolicy: LiteCachePolicy = options.cachePolicy ?? 'CacheOrNetwork';
  const staleTime: number | 'infinite' = options.staleTime ?? 'infinite';
  const scalars = options.scalars;

  let lifecycle: ClientLifecycle = 'active';
  let clearGeneration = 0;
  let writeSeq = 0;
  let nextContextId = 0;
  const contextIds = new WeakMap<object, number>();
  const artifactGenerations = new Map<string, number>();
  const latestWriteSeq = new Map<string, number>();
  const cache = new Map<string, CacheEntry>();
  const listeners = new Map<string, Set<() => void>>();
  const inFlight = new Map<string, InFlightEntry>();
  const activeControllers = new Set<AbortController>();
  const retained = new Set<{ dispose(): void }>();

  function generationOf(artifactHash: string): number {
    return clearGeneration + (artifactGenerations.get(artifactHash) ?? 0);
  }

  function contextIdentity(context: Readonly<Record<string, unknown>>): number {
    let id = contextIds.get(context);
    if (id === undefined) {
      nextContextId += 1;
      id = nextContextId;
      contextIds.set(context, id);
    }
    return id;
  }

  function keyOf(artifact: Artifact, variables: Variables, req?: LiteRequestOptions): string {
    let key = `${artifact.hash}::${stableStringify(variables)}`;
    if (req?.context !== undefined) {
      key += `::ctx:${contextIdentity(req.context)}`;
    }
    if (req?.headers !== undefined) {
      const normalized = Object.fromEntries(
        Object.entries(req.headers).map(([name, value]) => [name.toLowerCase(), value]),
      );
      key += `::hdr:${hashHeaderSignature(stableStringify(normalized))}`;
    }
    return key;
  }

  function isStale(entry: CacheEntry): boolean {
    if (staleTime === 'infinite') {
      return false;
    }
    return Date.now() - entry.fetchedAt >= staleTime;
  }

  function notifyKey(key: string): void {
    const set = listeners.get(key);
    if (set === undefined) {
      return;
    }
    for (const listener of Array.from(set)) {
      listener();
    }
  }

  function cacheKey(artifact: Artifact, variables?: Variables, req?: LiteRequestOptions): string {
    const marshalled = marshalInputs(artifact, variables, scalars);
    return keyOf(artifact, marshalled, req);
  }

  function readQuery<TData>(
    artifact: Artifact<'query', TData>,
    variables?: Variables,
    req?: LiteRequestOptions,
  ): LiteQueryResult<TData> {
    const key = cacheKey(artifact, variables, req);
    const entry = cache.get(key);
    if (entry === undefined) {
      return { data: null, errors: null, stale: false, source: null };
    }
    return {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- entry was written from this query artifact's response
      data: entry.data as TData | null,
      errors: entry.errors,
      stale: isStale(entry),
      source: 'cache',
    };
  }

  async function runNetwork<TData>(
    artifact: Artifact<'query' | 'mutation', TData>,
    variables: Variables,
    req: LiteRequestOptions | undefined,
    controller: AbortController,
  ): Promise<LiteQueryResult<TData>> {
    activeControllers.add(controller);
    try {
      const response: TransportResponse = await options.fetch(
        buildTransportRequest(artifact, variables, req),
        controller.signal,
      );
      const rawData = response.data === undefined || response.data === null ? null : response.data;
      const codecs = rawData !== null ? mergeScalarCodecs(artifact.scalars, scalars) : undefined;
      const decoded =
        rawData !== null && codecs !== undefined && isRecord(rawData)
          ? unmarshalObject(artifact.selection, rawData, codecs)
          : rawData;
      const errors =
        response.errors !== undefined && response.errors !== null && response.errors.length > 0
          ? response.errors
          : null;
      return {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- transport payload (with custom scalars unmarshalled) matches the compiled artifact selection
        data: decoded as TData | null,
        errors,
        stale: false,
        source: 'network',
      };
    } catch (error) {
      if (isLiteAbortError(error) || controller.signal.aborted) {
        throw error;
      }
      return {
        data: null,
        errors: normalizeLiteErrors(error),
        stale: false,
        source: 'network',
      };
    } finally {
      activeControllers.delete(controller);
    }
  }

  function commitCacheEntry(
    key: string,
    artifactHash: string,
    result: LiteQueryResult,
    genAtStart: number,
    seq: number,
  ): boolean {
    if (lifecycle === 'disposed') {
      return false;
    }
    if (generationOf(artifactHash) !== genAtStart || seq < (latestWriteSeq.get(key) ?? 0)) {
      return false;
    }
    if (result.data !== null) {
      latestWriteSeq.set(key, seq);
      cache.set(key, {
        artifactHash,
        data: result.data,
        errors: result.errors,
        fetchedAt: Date.now(),
      });
      notifyKey(key);
    }
    return true;
  }

  function settleNetworkResult<TData>(
    artifact: Artifact<'query', TData>,
    marshalled: Variables,
    queryOptions: LiteClientQueryOptions | undefined,
    key: string,
    result: LiteQueryResult<TData>,
    genAtStart: number,
    seq: number,
  ): LiteQueryResult<TData> {
    if (commitCacheEntry(key, artifact.hash, result, genAtStart, seq)) {
      return result;
    }
    return readQuery<TData>(artifact, marshalled, queryOptions);
  }

  function attachCallerSignal(entry: InFlightEntry, key: string, signal?: AbortSignal): () => void {
    entry.refCount += 1;
    let released = false;
    const release = (): void => {
      if (released) {
        return;
      }
      released = true;
      entry.refCount -= 1;
      if (entry.refCount <= 0) {
        if (inFlight.get(key) === entry) {
          inFlight.delete(key);
        }
        entry.controller.abort();
      }
    };
    if (signal !== undefined) {
      if (signal.aborted) {
        release();
      } else {
        signal.addEventListener('abort', release, { once: true });
      }
    }
    return () => {
      signal?.removeEventListener('abort', release);
    };
  }

  async function query<TData>(
    artifact: Artifact<'query', TData>,
    queryOptions?: LiteClientQueryOptions,
  ): Promise<LiteQueryResult<TData>> {
    if (lifecycle === 'disposed') {
      return { data: null, errors: null, stale: false, source: null };
    }
    const marshalled = marshalInputs(artifact, queryOptions?.variables, scalars);
    const key = keyOf(artifact, marshalled, queryOptions);
    const policy: LiteCachePolicy = queryOptions?.policy ?? artifact.policy ?? defaultPolicy;

    if (policy !== 'NetworkOnly' && policy !== 'CacheAndNetwork') {
      const existing = cache.get(key);
      if (existing !== undefined) {
        const stale = isStale(existing);
        if (!stale || policy === 'CacheOnly') {
          return {
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- entry was written from this query artifact's response
            data: existing.data as TData | null,
            errors: existing.errors,
            stale,
            source: 'cache',
          };
        }
      } else if (policy === 'CacheOnly') {
        return { data: null, errors: null, stale: false, source: null };
      }
    }

    if (queryOptions?.signal?.aborted) {
      throw new DOMException('The operation was aborted.', 'AbortError');
    }

    const genAtStart = generationOf(artifact.hash);
    const useDedupe = policy !== 'NetworkOnly';
    if (useDedupe) {
      let existingFlight = inFlight.get(key);
      if (existingFlight === undefined) {
        const seq = ++writeSeq;
        const controller = new AbortController();
        const promise = runNetwork<TData>(artifact, marshalled, queryOptions, controller).then(
          (result) => {
            if (inFlight.get(key) === created) {
              inFlight.delete(key);
            }
            if (!controller.signal.aborted) {
              return settleNetworkResult(
                artifact,
                marshalled,
                queryOptions,
                key,
                result,
                genAtStart,
                seq,
              );
            }
            return result;
          },
          (error: unknown) => {
            if (inFlight.get(key) === created) {
              inFlight.delete(key);
            }
            throw error;
          },
        );
        const created: InFlightEntry = {
          artifactHash: artifact.hash,
          controller,
          promise,
          refCount: 0,
        };
        inFlight.set(key, created);
        existingFlight = created;
      }
      const detach = attachCallerSignal(existingFlight, key, queryOptions?.signal);
      try {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- deduped entry belongs to this query artifact
        return (await existingFlight.promise) as LiteQueryResult<TData>;
      } finally {
        detach();
      }
    }

    const seq = ++writeSeq;
    const controller = new AbortController();
    const onAbort = (): void => {
      controller.abort();
    };
    queryOptions?.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const result = await runNetwork<TData>(artifact, marshalled, queryOptions, controller);
      if (!controller.signal.aborted) {
        return settleNetworkResult(
          artifact,
          marshalled,
          queryOptions,
          key,
          result,
          genAtStart,
          seq,
        );
      }
      return result;
    } finally {
      queryOptions?.signal?.removeEventListener('abort', onAbort);
    }
  }

  async function mutate<TData>(
    artifact: Artifact<'mutation', TData>,
    mutationOptions?: LiteClientMutationOptions,
  ): Promise<LiteQueryResult<TData>> {
    if (lifecycle === 'disposed') {
      return { data: null, errors: null, stale: false, source: null };
    }
    const marshalled = marshalInputs(artifact, mutationOptions?.variables, scalars);
    const controller = new AbortController();
    const onAbort = (): void => {
      controller.abort();
    };
    if (mutationOptions?.signal?.aborted) {
      controller.abort();
    } else {
      mutationOptions?.signal?.addEventListener('abort', onAbort, { once: true });
    }
    try {
      return await runNetwork<TData>(artifact, marshalled, mutationOptions, controller);
    } finally {
      mutationOptions?.signal?.removeEventListener('abort', onAbort);
    }
  }

  function subscribe(key: string, listener: () => void): () => void {
    let set = listeners.get(key);
    if (set === undefined) {
      set = new Set();
      listeners.set(key, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) {
        listeners.delete(key);
      }
    };
  }

  function invalidate(artifact?: Artifact<'query'>): void {
    if (artifact === undefined) {
      clearCache();
      return;
    }
    artifactGenerations.set(artifact.hash, (artifactGenerations.get(artifact.hash) ?? 0) + 1);
    const touchedKeys = new Set<string>();
    const prefix = `${artifact.hash}::`;
    for (const [key, entry] of Array.from(cache.entries())) {
      if (entry.artifactHash === artifact.hash) {
        cache.delete(key);
        latestWriteSeq.delete(key);
        touchedKeys.add(key);
      }
    }
    for (const [key, entry] of Array.from(inFlight.entries())) {
      if (entry.artifactHash === artifact.hash) {
        inFlight.delete(key);
      }
    }
    for (const key of listeners.keys()) {
      if (key.startsWith(prefix)) {
        touchedKeys.add(key);
      }
    }
    for (const key of touchedKeys) {
      notifyKey(key);
    }
  }

  function clearCache(): void {
    clearGeneration += 1;
    const keys = Array.from(new Set([...cache.keys(), ...listeners.keys()]));
    cache.clear();
    latestWriteSeq.clear();
    inFlight.clear();
    for (const key of keys) {
      notifyKey(key);
    }
  }

  function retain(handle: { dispose(): void }): () => void {
    if (lifecycle === 'disposed') {
      handle.dispose();
      return () => undefined;
    }
    retained.add(handle);
    return () => {
      retained.delete(handle);
    };
  }

  function dispose(): void {
    if (lifecycle === 'disposed') {
      return;
    }
    lifecycle = 'disposed';
    clearGeneration += 1;
    for (const entry of inFlight.values()) {
      entry.controller.abort();
    }
    inFlight.clear();
    for (const controller of Array.from(activeControllers)) {
      controller.abort();
    }
    activeControllers.clear();
    for (const handle of Array.from(retained)) {
      handle.dispose();
    }
    retained.clear();
    listeners.clear();
    cache.clear();
    latestWriteSeq.clear();
  }

  return {
    config: { cachePolicy: defaultPolicy, staleTime },
    readQuery,
    query,
    mutate,
    subscribe,
    cacheKey,
    generationOf,
    invalidate,
    clearCache,
    retain,
    dispose,
  };
}

/** Installs an existing lite client: `app.use(FlammePlugin, { client })`. */
export const FlammePlugin: { install(app: App, options: LitePluginOptions): void } = {
  install(app: App, options: LitePluginOptions): void {
    app.provide(FLAMME_LITE_KEY, markRaw(toRaw(options.client)));
  },
};

/**
 * Creates the per-app lite container: a detached scope, a document-cache `LiteClient`, and one
 * idempotent `dispose()` hooked into `app.onUnmount`.
 */
export function createFlamme(options: LiteFlammeOptions): LiteFlammeApp {
  const scope = effectScope(true);
  let created = options.client;
  if (created === undefined) {
    if (options.fetch === undefined) {
      throw new Error('createFlamme() needs { fetch } (or { client }) to build a lite client');
    }
    const fetch = options.fetch;
    created = scope.run(() =>
      createLiteClient({
        fetch,
        ...(options.cachePolicy !== undefined && { cachePolicy: options.cachePolicy }),
        ...(options.staleTime !== undefined && { staleTime: options.staleTime }),
        ...(options.scalars !== undefined && { scalars: options.scalars }),
      }),
    );
  }
  if (created === undefined) {
    throw new Error('createFlamme() could not create a lite client');
  }
  const raw = markRaw(toRaw(created));
  let disposed = false;

  const flamme: LiteFlammeApp = {
    client: raw,
    scope,
    ready: Promise.resolve(),
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      raw.dispose();
      scope.stop();
    },
    plugin: {
      install(app: App): void {
        app.provide(FLAMME_LITE_KEY, raw);
        app.onUnmount(() => {
          flamme.dispose();
        });
      },
    },
  };
  return flamme;
}

/** Returns the injected {@link LiteClient} inside `setup()` or a plugin install. */
export function useFlamme(): LiteClient {
  if (!hasInjectionContext()) {
    throw new Error('useFlamme() must be called inside setup() or a plugin install');
  }
  const client = inject(FLAMME_LITE_KEY);
  if (client === undefined) {
    throw new Error('no flamme lite client found; call app.use(createFlamme({ … }).plugin)');
  }
  return client;
}

/** Resolves an explicit lite client or the injected app lite client. */
export function useLiteClient(explicit?: LiteClient): LiteClient {
  return explicit ?? useFlamme();
}
