/**
 * Request dedupe, request ids and the abort seam (§5.6).
 *
 * The registry is owned by the `Client`, so two stores observing the same document and variables
 * share one network request: the first store becomes the leader and owns the `AbortController`, the
 * others join and receive the leader's result. The entry is released when every store that joined
 * it has settled or cleaned up, and the controller is aborted only when the client is disposed or a
 * `@dedupe(cancelFirst: true)` request replaces it.
 */
import type { Artifact, CachePolicy, Variables } from './artifact.js';
import type { RequestCause } from './causality.js';
import type { QueryResult } from './result.js';
import { asRecord } from './cache/keys.js';

/** The `@dedupe` configuration the compiler records in `pluginData.dedupe` (§7.9). */
export interface DedupeConfig {
  readonly cancelFirst: boolean;
  readonly match: 'variables' | 'all';
}

/**
 * One in-flight request. `refs` counts the stores that will consume the result, `promise` never
 * rejects (the failure travels in `failure`, so a joiner can decide for itself), and `resolve` is
 * the deferred the leader settles once its pipeline has finished.
 */
export interface InFlightRequest<TData> {
  readonly key: string;
  readonly controller: AbortController;
  readonly promise: Promise<QueryResult>;
  readonly requestId: number;
  /** DEV-only per-client correlation ID of the leader request. */
  correlationId?: number;
  /** DEV-only list of causes merged across the leader and deduped joiners. */
  causes?: RequestCause[];
  refs: number;
  /** The `throwOnError` rejection of the leader, if any. */
  failure: unknown;
  /** The leader's final result, copied by every joiner. */
  result: QueryResult<TData> | null;
  readonly resolve: (result: QueryResult) => void;
  /** The commit channel: the leader publishes every commit, each store that joined subscribes. */
  readonly joins: RequestJoins<TData>;
  /**
   * The leader's result at its **first payload**, once its response has delivered one (§7.13), or
   * `null` while the response has not started streaming. A read that joins the request reads the
   * same payload: it is the state a route loader settles on.
   */
  firstPayload: QueryResult<TData> | null;
  /**
   * Registers one first-payload listener. The listener runs immediately when the payload already
   * arrived, so a read that joins late still learns it, and once more if it has not. The returned
   * function unregisters it.
   */
  onFirstPayload(listener: (result: QueryResult<TData>) => void): () => void;
  /**
   * Publishes the leader's first payload to every listener and remembers it for later joiners. Only
   * the leader calls this, at most once, from the commit that announced `hasNext: true`.
   */
  publishFirstPayload(result: QueryResult<TData>): void;
}

/**
 * The commit channel of one in-flight request (§5.6, §7.13). A store that joins an in-flight request
 * shares its whole result, not just its final state: the leader publishes each commit it accepts and
 * every joiner receives it while the response is still streaming, so a joiner's `hasNext`,
 * `deferred` and data track the patches the way the leader's do.
 */
export interface RequestJoins<TData> {
  /** Registers one joiner; the returned function unregisters it. */
  add(listener: (patch: Partial<QueryResult<TData>>) => void): () => void;
  /** Fans one accepted leader commit out to every registered joiner. */
  publish(patch: Partial<QueryResult<TData>>): void;
}

/** The per-client in-flight table. */
export class RequestRegistry {
  readonly #entries = new Map<string, InFlightRequest<unknown>>();

  /** Creates and registers a leader entry; the caller runs the pipeline and calls `resolve`. */
  create<TData>(
    key: string,
    requestId: number,
    controller: AbortController,
  ): InFlightRequest<TData> {
    let settle: ((result: QueryResult) => void) | undefined;
    const promise = new Promise<QueryResult>((resolve) => {
      settle = resolve;
    });
    const listeners = new Set<(patch: Partial<QueryResult<TData>>) => void>();
    const firstPayloadListeners = new Set<(result: QueryResult<TData>) => void>();
    const entry: InFlightRequest<TData> = {
      key,
      controller,
      promise,
      requestId,
      refs: 1,
      failure: undefined,
      result: null,
      firstPayload: null,
      resolve: (result) => settle?.(result),
      joins: {
        add: (listener) => {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        publish: (patch) => {
          for (const listener of Array.from(listeners)) {
            listener(patch);
          }
        },
      },
      onFirstPayload: (listener) => {
        if (entry.firstPayload !== null) {
          listener(entry.firstPayload);
          return () => {};
        }
        firstPayloadListeners.add(listener);
        return () => {
          firstPayloadListeners.delete(listener);
        };
      },
      publishFirstPayload: (result) => {
        if (entry.firstPayload !== null) {
          return;
        }
        entry.firstPayload = result;
        for (const listener of Array.from(firstPayloadListeners)) {
          listener(result);
        }
        firstPayloadListeners.clear();
      },
    };
    this.#entries.set(key, entry);
    return entry;
  }

  /** The in-flight entry for a key, if any. The caller owns the artifact's data type. */
  get<TData>(key: string): InFlightRequest<TData> | undefined {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the entry's TData is the artifact's own type, which the caller holds
    return this.#entries.get(key) as InFlightRequest<TData> | undefined;
  }

  /** Drops one reference; the entry leaves the table when the last store lets go of it. */
  release(entry: InFlightRequest<unknown>): void {
    entry.refs -= 1;
    if (entry.refs > 0) {
      return;
    }
    if (this.#entries.get(entry.key) === entry) {
      this.#entries.delete(entry.key);
    }
  }

  /** Aborts an entry's controller and removes it (`@dedupe(cancelFirst: true)`). */
  cancel(entry: InFlightRequest<unknown>): void {
    entry.controller.abort();
    if (this.#entries.get(entry.key) === entry) {
      this.#entries.delete(entry.key);
    }
  }

  /** Aborts every request in flight (`client.dispose()`). */
  abortAll(): void {
    const entries = [...this.#entries.values()];
    this.#entries.clear();
    for (const entry of entries) {
      entry.controller.abort();
    }
  }

  /** How many requests are in flight. */
  get size(): number {
    return this.#entries.size;
  }
}

/** The `@dedupe` configuration of an artifact; the default shares by variables. */
export function dedupeConfigOf(artifact: Artifact): DedupeConfig {
  const record = asRecord(artifact.pluginData['dedupe']);
  if (record === null) {
    return { cancelFirst: false, match: 'variables' };
  }
  return {
    cancelFirst: record['cancelFirst'] === true,
    match: record['match'] === 'all' ? 'all' : 'variables',
  };
}

let opaqueMetadataSeq = 0;

/** `` `${artifact.hash}::${stableStringify(variables)}` ``, or the hash alone for `match: 'all'`. */
export function requestKey(artifact: Artifact, variables: Variables): string {
  const config = dedupeConfigOf(artifact);
  return config.match === 'all' ? artifact.hash : `${artifact.hash}::${stableStringify(variables)}`;
}

/**
 * Dedupe key for one request: identical to {@link requestKey} when neither `context` nor `headers`
 * is present; otherwise includes a canonical metadata suffix (case-insensitive header keys), or a
 * unique opaque key when `context` contains non-JSON-serializable values so concurrent callers with
 * distinct credentials or tenants never share one in-flight request.
 */
export function requestKeyWithMetadata(
  artifact: Artifact,
  variables: Variables,
  context: Readonly<Record<string, unknown>> | undefined,
  headers: Readonly<Record<string, string>> | undefined,
): string {
  const base = requestKey(artifact, variables);
  if (context === undefined && headers === undefined) {
    return base;
  }
  const normalizedHeaders =
    headers === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]),
        );
  const ctxKey = context === undefined ? '' : serializeMetadataValue(context, new WeakSet());
  if (ctxKey === null) {
    opaqueMetadataSeq += 1;
    return `${base}::opaque:${opaqueMetadataSeq}`;
  }
  const hdrKey = normalizedHeaders === undefined ? '' : stableStringify(normalizedHeaders);
  return `${base}::ctx:${ctxKey}::hdr:${hdrKey}`;
}

function serializeMetadataValue(value: unknown, seen: WeakSet<object>): string | null {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? JSON.stringify(value) : null;
  }
  if (value === undefined) {
    return 'undefined';
  }
  if (typeof value !== 'object') {
    return null;
  }
  if (seen.has(value)) {
    return null;
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const parts: string[] = [];
      for (const entry of value) {
        const encoded = serializeMetadataValue(entry, seen);
        if (encoded === null) {
          return null;
        }
        parts.push(encoded);
      }
      return `[${parts.join(',')}]`;
    }
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      return null;
    }
    const record = asRecord(value);
    if (record === null) {
      return null;
    }
    const keys = Object.keys(record).toSorted();
    if (
      Object.getOwnPropertySymbols(value).length > 0 ||
      Object.getOwnPropertyNames(value).length !== keys.length
    ) {
      return null;
    }
    const entries: string[] = [];
    for (const key of keys) {
      const encoded = serializeMetadataValue(record[key], seen);
      if (encoded === null) {
        return null;
      }
      entries.push(`${JSON.stringify(key)}:${encoded}`);
    }
    return `{${entries.join(',')}}`;
  } finally {
    seen.delete(value);
  }
}

/** Canonical JSON: object keys are sorted at every depth, so two equal records share one key. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'undefined';
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(',')}]`;
  }
  const record = asRecord(value);
  if (record === null) {
    return 'undefined';
  }
  const keys = Object.keys(record).toSorted();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(',')}}`;
}

/** The policy a request runs under; exported for the report's precedence table. */
export function resolveCachePolicy(
  explicit: CachePolicy | undefined,
  artifact: Artifact,
  fallback: CachePolicy,
): CachePolicy {
  return explicit ?? artifact.policy ?? fallback;
}
