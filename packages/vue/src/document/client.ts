/**
 * Minimal document-cache GraphQL client and Vue plugin for `@flamme-graphql/vue/document`.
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

import { hashHeaderSignature, isRecord, stableStringify } from '../keys.js';

/** Injection key for the per-app (per-request on the server) document-cache client. */
export const FLAMME_DOCUMENT_KEY: InjectionKey<DocumentClient> =
  /* @__PURE__ */ Symbol.for('flamme.document');

/** Per-operation metadata and headers forwarded to the transport. */
export interface DocumentRequestOptions {
  /** Per-operation metadata bag forwarded to `TransportRequest`. */
  readonly context?: Readonly<Record<string, unknown>>;
  /** Per-operation HTTP headers forwarded to `TransportRequest`. */
  readonly headers?: Readonly<Record<string, string>>;
}

/** Options for {@link createDocumentClient}. */
export interface DocumentClientOptions {
  /** Transport for every GraphQL operation. */
  readonly fetch: TransportFn;
  /** Default cache policy when an artifact does not declare one. Defaults to `'CacheOrNetwork'`. */
  readonly cachePolicy?: CachePolicy;
  /** Milliseconds before a cached document entry becomes stale. Defaults to `'infinite'`. */
  readonly staleTime?: number | 'infinite';
  /** Custom scalar codecs (`marshal` / `unmarshal`). */
  readonly scalars?: ScalarCodecs;
}

/** Options for {@link DocumentClient.query}. */
export interface DocumentClientQueryOptions extends DocumentRequestOptions {
  readonly variables?: Variables;
  /** Cache policy override. */
  readonly policy?: CachePolicy;
  /** Caller abort signal; aborts the underlying fetch once no active callers remain. */
  readonly signal?: AbortSignal;
}

/** Options for {@link DocumentClient.mutate}. */
export interface DocumentClientMutationOptions extends DocumentRequestOptions {
  readonly variables?: Variables;
  readonly signal?: AbortSignal;
}

/** Settled document result returned by {@link DocumentClient.readQuery}, {@link DocumentClient.query}, and {@link DocumentClient.mutate}. */
export interface DocumentQueryResult<TData = unknown> {
  readonly data: TData | null;
  readonly errors: readonly GraphQLResponseError[] | null;
  readonly stale: boolean;
  readonly source: DataSource | null;
}

/** Minimal document-cache client backing `@flamme-graphql/vue/document`. */
export interface DocumentClient {
  readonly config: {
    readonly cachePolicy: CachePolicy;
    readonly staleTime: number | 'infinite';
  };
  readQuery<TData>(
    artifact: Artifact<'query', TData>,
    variables?: Variables,
    options?: DocumentRequestOptions,
  ): DocumentQueryResult<TData>;
  query<TData>(
    artifact: Artifact<'query', TData>,
    options?: DocumentClientQueryOptions,
  ): Promise<DocumentQueryResult<TData>>;
  mutate<TData>(
    artifact: Artifact<'mutation', TData>,
    options?: DocumentClientMutationOptions,
  ): Promise<DocumentQueryResult<TData>>;
  subscribe(key: string, listener: () => void): () => void;
  cacheKey(artifact: Artifact, variables?: Variables, options?: DocumentRequestOptions): string;
  invalidate(artifact?: Artifact<'query'>): void;
  clearCache(): void;
  retain(handle: { dispose(): void }): () => void;
  dispose(): void;
}

/**
 * Options accepted by {@link createFlamme} in `@flamme-graphql/vue/document`.
 *
 * Accepts optional normalized-cache fields (`keys`, `defaultKeys`, `mergeTypes`, `schemaHash`,
 * `scope`) as no-ops so switching `cacheMode` between `'normalized'` and `'document'` requires no
 * changes to `createFlamme(...)` call sites.
 */
export interface DocumentFlammeOptions {
  /** A pre-built document client this app takes ownership of. */
  readonly client?: DocumentClient;
  /** Transport for every GraphQL operation. Required unless `client` is provided. */
  readonly fetch?: TransportFn;
  /** Default cache policy when an artifact does not declare one. Defaults to `'CacheOrNetwork'`. */
  readonly cachePolicy?: CachePolicy;
  /** Milliseconds before a cached document entry becomes stale. Defaults to `'infinite'`. */
  readonly staleTime?: number | 'infinite';
  /** Custom scalar codecs (`marshal` / `unmarshal`). */
  readonly scalars?: ScalarCodecs;
  /** Accepted for one-line `cacheMode` parity with normalized mode; unused by the document cache. */
  readonly keys?: Readonly<Record<string, readonly string[]>>;
  /** Accepted for one-line `cacheMode` parity with normalized mode; unused by the document cache. */
  readonly defaultKeys?: readonly string[];
  /** Accepted for one-line `cacheMode` parity with normalized mode; unused by the document cache. */
  readonly mergeTypes?: readonly string[] | ReadonlySet<string>;
  /** Accepted for one-line `cacheMode` parity with normalized mode; unused by the document cache. */
  readonly schemaHash?: string;
  /** Accepted for one-line `cacheMode` parity with normalized mode; unused by the document cache. */
  readonly scope?: string;
}

/** The per-app handle returned by {@link createFlamme} in `@flamme-graphql/vue/document`. */
export interface DocumentFlammeApp {
  /** The raw (never reactive) document client injected into components. */
  readonly client: DocumentClient;
  /** Vue plugin: `app.use(flamme.plugin)`. */
  readonly plugin: { install(app: App): void };
  /** The detached scope the client lives in. */
  readonly scope: EffectScope;
  /** Resolves immediately; mirrors normalized `FlammeApp.ready` for one-line `cacheMode` parity. */
  readonly ready: Promise<void>;
  /** Aborts in-flight requests, disposes retained handles, and stops the scope. Idempotent. */
  dispose(): void;
}

/** Options accepted by `app.use(FlammePlugin, { client })`. */
export interface DocumentPluginOptions {
  readonly client: DocumentClient;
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
  readonly promise: Promise<DocumentQueryResult>;
  refCount: number;
}

type ClientLifecycle = 'active' | 'disposed';

/** Extracts valid GraphQL response errors from a thrown rejection, or wraps the error message. */
export function normalizeDocumentErrors(error: unknown): readonly GraphQLResponseError[] {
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
  options?: DocumentRequestOptions,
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

/** Creates a minimal document-cache GraphQL client for `@flamme-graphql/vue/document`. */
export function createDocumentClient(options: DocumentClientOptions): DocumentClient {
  const defaultPolicy: CachePolicy = options.cachePolicy ?? 'CacheOrNetwork';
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

  function keyOf(artifact: Artifact, variables: Variables, req?: DocumentRequestOptions): string {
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

  function cacheKey(
    artifact: Artifact,
    variables?: Variables,
    req?: DocumentRequestOptions,
  ): string {
    const marshalled = marshalInputs(artifact, variables, scalars);
    return keyOf(artifact, marshalled, req);
  }

  function readByKey<TData>(key: string): DocumentQueryResult<TData> {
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

  function readQuery<TData>(
    artifact: Artifact<'query', TData>,
    variables?: Variables,
    req?: DocumentRequestOptions,
  ): DocumentQueryResult<TData> {
    return readByKey<TData>(cacheKey(artifact, variables, req));
  }

  async function runNetwork<TData>(
    artifact: Artifact<'query' | 'mutation', TData>,
    variables: Variables,
    req: DocumentRequestOptions | undefined,
    controller: AbortController,
  ): Promise<DocumentQueryResult<TData>> {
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
      if (controller.signal.aborted) {
        throw error;
      }
      return {
        data: null,
        errors: normalizeDocumentErrors(error),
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
    result: DocumentQueryResult,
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
    artifactHash: string,
    key: string,
    result: DocumentQueryResult<TData>,
    genAtStart: number,
    seq: number,
  ): DocumentQueryResult<TData> {
    if (commitCacheEntry(key, artifactHash, result, genAtStart, seq)) {
      return result;
    }
    return readByKey<TData>(key);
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
    queryOptions?: DocumentClientQueryOptions,
  ): Promise<DocumentQueryResult<TData>> {
    if (lifecycle === 'disposed') {
      return { data: null, errors: null, stale: false, source: null };
    }
    const marshalled = marshalInputs(artifact, queryOptions?.variables, scalars);
    const key = keyOf(artifact, marshalled, queryOptions);
    const policy: CachePolicy = queryOptions?.policy ?? artifact.policy ?? defaultPolicy;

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
    const fetchAndSettle = (controller: AbortController): Promise<DocumentQueryResult<TData>> => {
      const seq = ++writeSeq;
      return runNetwork<TData>(artifact, marshalled, queryOptions, controller).then((result) =>
        controller.signal.aborted
          ? result
          : settleNetworkResult(artifact.hash, key, result, genAtStart, seq),
      );
    };

    if (policy !== 'NetworkOnly') {
      let existingFlight = inFlight.get(key);
      if (existingFlight === undefined) {
        const controller = new AbortController();
        const clearFlight = (): void => {
          if (inFlight.get(key) === created) {
            inFlight.delete(key);
          }
        };
        const promise = fetchAndSettle(controller).then(
          (result) => {
            clearFlight();
            return result;
          },
          (error: unknown) => {
            clearFlight();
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
        return (await existingFlight.promise) as DocumentQueryResult<TData>;
      } finally {
        detach();
      }
    }

    const controller = new AbortController();
    const onAbort = (): void => {
      controller.abort();
    };
    queryOptions?.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      return await fetchAndSettle(controller);
    } finally {
      queryOptions?.signal?.removeEventListener('abort', onAbort);
    }
  }

  async function mutate<TData>(
    artifact: Artifact<'mutation', TData>,
    mutationOptions?: DocumentClientMutationOptions,
  ): Promise<DocumentQueryResult<TData>> {
    if (lifecycle === 'disposed') {
      return {
        data: null,
        errors: [new Error('DocumentClient has been disposed')],
        stale: false,
        source: null,
      };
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
    invalidate,
    clearCache,
    retain,
    dispose,
  };
}

/** Installs an existing document client: `app.use(FlammePlugin, { client })`. */
export const FlammePlugin: { install(app: App, options: DocumentPluginOptions): void } = {
  install(app: App, options: DocumentPluginOptions): void {
    app.provide(FLAMME_DOCUMENT_KEY, markRaw(toRaw(options.client)));
  },
};

/**
 * Builds a per-app document-cache client and Vue plugin (`app.use(createFlamme({ fetch }).plugin)`).
 *
 * Call once per app (once per request on the server). `dispose()` runs automatically on
 * `app.onUnmount()` and may also be called directly.
 */
export function createFlamme(options: DocumentFlammeOptions): DocumentFlammeApp {
  const scope = effectScope(true);
  let created: DocumentClient | undefined;
  if (options.client !== undefined) {
    created = options.client;
  } else {
    if (options.fetch === undefined) {
      scope.stop();
      throw new Error('createFlamme() needs { fetch } (or { client }) to build a document client');
    }
    const fetch = options.fetch;
    created = scope.run(() =>
      createDocumentClient({
        fetch,
        ...(options.cachePolicy !== undefined && { cachePolicy: options.cachePolicy }),
        ...(options.staleTime !== undefined && { staleTime: options.staleTime }),
        ...(options.scalars !== undefined && { scalars: options.scalars }),
      }),
    );
  }
  if (created === undefined) {
    throw new Error('createFlamme() could not create a document client');
  }
  const raw = markRaw(toRaw(created));
  let disposed = false;

  const flamme: DocumentFlammeApp = {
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
        app.provide(FLAMME_DOCUMENT_KEY, raw);
        app.onUnmount(() => {
          flamme.dispose();
        });
      },
    },
  };
  return flamme;
}

/** Returns the injected {@link DocumentClient} inside `setup()` or a plugin install. */
export function useFlamme(): DocumentClient {
  if (!hasInjectionContext()) {
    throw new Error('useFlamme() must be called inside setup() or a plugin install');
  }
  const client = inject(FLAMME_DOCUMENT_KEY);
  if (client === undefined) {
    throw new Error('no flamme document client found; call app.use(createFlamme({ … }).plugin)');
  }
  return client;
}

/** Resolves an explicit document client or the injected app document client. */
export function useDocumentClient(explicit?: DocumentClient): DocumentClient {
  return explicit ?? useFlamme();
}
