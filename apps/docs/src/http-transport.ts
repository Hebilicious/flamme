/**
 * Shared HTTP GraphQL transport for both the live documentation website and live proof checks.
 *
 * Online, the browser app and live proofs send real `POST /api/graphql?op=<OperationName>` requests
 * to the documentation server so every navigation, cache miss, mutation, and APQ retry is directly
 * observable in DevTools Network with full response bodies. Offline (or on a static host without
 * `/api/graphql`), the website's transport falls back cleanly to `createLocalTransport()`.
 */

import type { TransportFn, TransportRequest, TransportResponse } from '@flamme-graphql/runtime';

import type { ProofTraceEntry } from './proofs/types.js';
import { createLocalTransport } from './transport.js';

type TraceObserver = (entry: ProofTraceEntry) => void;

let serverReachable: boolean | null = null;
let pendingProbe: Promise<boolean> | null = null;
let listenersInstalled = false;
const appTraceObservers = new Set<TraceObserver>();

function ensureConnectivityListeners(): void {
  if (listenersInstalled || typeof window === 'undefined') return;
  listenersInstalled = true;
  window.addEventListener('online', () => {
    serverReachable = null;
    pendingProbe = null;
  });
  window.addEventListener('offline', () => {
    serverReachable = false;
    pendingProbe = null;
  });
}

function isObjectRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Parses a GraphQL JSON object into a runtime {@link TransportResponse}. */
export function parseGraphqlResponse(parsed: unknown): TransportResponse | null {
  if (!isObjectRecord(parsed)) return null;
  const data = parsed['data'];
  const errors = parsed['errors'];
  const extensions = parsed['extensions'];
  let normalizedErrors: readonly { readonly message: string }[] | undefined;
  if (Array.isArray(errors)) {
    const list: { readonly message: string }[] = [];
    for (const entry of errors) {
      if (!isObjectRecord(entry)) continue;
      list.push({
        message: typeof entry['message'] === 'string' ? entry['message'] : 'GraphQL error',
      });
    }
    normalizedErrors = list;
  }
  return {
    ...(data === null || isObjectRecord(data) ? { data } : {}),
    ...(normalizedErrors !== undefined ? { errors: normalizedErrors } : {}),
    ...(isObjectRecord(extensions) ? { extensions } : {}),
  };
}

/** Splits a {@link TransportRequest} into formatted GraphQL document, extensions, and wire JSON. */
export function extractWireParts(request: TransportRequest): {
  readonly query?: string;
  readonly extensions?: Readonly<Record<string, unknown>>;
  readonly payload: Readonly<Record<string, unknown>>;
} {
  const persisted = request.persistedQuery;
  const query =
    persisted === undefined || persisted.sendDocument ? request.artifact.raw : undefined;
  const extensions =
    persisted === undefined
      ? undefined
      : { persistedQuery: { version: 1, sha256Hash: persisted.hash } };
  const payload: Record<string, unknown> = {
    operationName: request.operationName,
    variables: request.variables,
    ...(query === undefined ? {} : { query }),
    ...(extensions === undefined ? {} : { extensions }),
  };
  return {
    ...(query === undefined ? {} : { query }),
    ...(extensions === undefined ? {} : { extensions }),
    payload,
  };
}

/**
 * Checks whether `/api/graphql` is reachable, caching the result per online session so proof clicks
 * never emit extra `GET /api/graphql` probes.
 */
export function probeGraphqlServer(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return Promise.resolve(false);
  }
  ensureConnectivityListeners();
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    serverReachable = false;
    return Promise.resolve(false);
  }
  if (serverReachable !== null) {
    return Promise.resolve(serverReachable);
  }
  pendingProbe ??= (async (): Promise<boolean> => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, 1500);
    try {
      const response = await fetch('/api/graphql', {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      const type = response.headers.get('content-type') ?? '';
      const ok = response.ok && type.includes('application/json');
      serverReachable = ok;
      return ok;
    } catch {
      serverReachable = false;
      return false;
    } finally {
      clearTimeout(timer);
      pendingProbe = null;
    }
  })();
  return pendingProbe;
}

/** Subscribes to operations sent through the live website's browser transport during a proof run. */
export function observeAppTransport(observer: TraceObserver): () => void {
  appTraceObservers.add(observer);
  return () => {
    appTraceObservers.delete(observer);
  };
}

function emitAppTrace(entry: ProofTraceEntry): void {
  for (const observer of appTraceObservers) {
    observer(entry);
  }
}

/** Options for {@link createHttpTransport}. */
export interface HttpTransportOptions {
  readonly headers?: Readonly<Record<string, string>>;
  readonly onTrace?: TraceObserver;
  readonly onRequest?: (request: TransportRequest) => void;
}

/** Builds a real HTTP transport calling `POST /api/graphql?op=<OperationName>`. */
export function createHttpTransport(options: HttpTransportOptions = {}): TransportFn {
  const extraHeaders = options.headers ?? {};
  return async (request: TransportRequest, signal: AbortSignal): Promise<TransportResponse> => {
    options.onRequest?.(request);
    const { query, extensions, payload } = extractWireParts(request);
    const endpoint = `/api/graphql?op=${encodeURIComponent(request.operationName)}`;
    let status = 0;
    let responseBody: string | undefined;
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...extraHeaders,
        },
        body: JSON.stringify(payload),
        signal,
      });
      status = response.status;
      responseBody = await response.text();
      const type = response.headers.get('content-type') ?? '';
      if (response.ok && type.includes('application/json')) {
        serverReachable = true;
      }
      const parsed: unknown = responseBody.length > 0 ? JSON.parse(responseBody) : null;
      return parseGraphqlResponse(parsed) ?? { data: null };
    } catch (error) {
      if (responseBody === undefined) {
        responseBody = JSON.stringify({
          error: error instanceof Error ? error.message : String(error),
        });
      }
      throw error;
    } finally {
      options.onTrace?.({
        operationName: request.operationName,
        rootType: request.artifact.rootType,
        variables: request.variables,
        ...(query === undefined ? {} : { query }),
        ...(extensions === undefined ? {} : { extensions }),
        transport: 'http',
        endpoint,
        status,
        ...(responseBody === undefined ? {} : { responseBody }),
      });
    }
  };
}

/**
 * The live browser website's own GraphQL transport.
 *
 * Uses `POST /api/graphql` whenever the browser is online and the server is reachable, and falls
 * back transparently to the bundled local docs executor when offline or on a static-only host.
 */
export function createDocsBrowserTransport(): TransportFn {
  ensureConnectivityListeners();
  const localFallback = createLocalTransport();
  return async (request: TransportRequest, signal: AbortSignal): Promise<TransportResponse> => {
    const { query, extensions, payload } = extractWireParts(request);
    const online = typeof navigator === 'undefined' || navigator.onLine;
    if (typeof window !== 'undefined' && online && serverReachable !== false) {
      const endpoint = `/api/graphql?op=${encodeURIComponent(request.operationName)}`;
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
          signal,
        });
        const type = response.headers.get('content-type') ?? '';
        if (response.ok && type.includes('application/json')) {
          serverReachable = true;
          const responseBody = await response.text();
          const parsed: unknown = responseBody.length > 0 ? JSON.parse(responseBody) : null;
          emitAppTrace({
            operationName: request.operationName,
            rootType: request.artifact.rootType,
            variables: request.variables,
            ...(query === undefined ? {} : { query }),
            ...(extensions === undefined ? {} : { extensions }),
            transport: 'http',
            endpoint,
            status: response.status,
            responseBody,
          });
          return parseGraphqlResponse(parsed) ?? { data: null };
        }
        serverReachable = false;
      } catch (error) {
        if (signal.aborted) {
          throw error;
        }
        serverReachable = false;
      }
    }
    const result = await localFallback(request, signal);
    emitAppTrace({
      operationName: request.operationName,
      rootType: request.artifact.rootType,
      variables: request.variables,
      ...(query === undefined ? {} : { query }),
      ...(extensions === undefined ? {} : { extensions }),
      transport: 'local',
      status: 200,
      responseBody: JSON.stringify({ ...result, patches: undefined }),
    });
    return result;
  };
}
