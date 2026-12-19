/**
 * The host a check runs against: the app's client factory, with the environment's own storage.
 *
 * The two environments differ in two things:
 *
 *   - **storage:** a reader's browser gets `browserAdapter()` (IndexedDB, then `localStorage`, then
 *     memory), and the CI suite gets a memory map;
 *   - **transport:** when the docs HTTP server is reachable online (`GET /api/graphql`), proof
 *     clients send genuine `POST /api/graphql` and `POST /api/graphql/sse` requests over HTTP so
 *     every request and full JSON/SSE response appears in browser DevTools Network. When offline or
 *     in CI, checks honestly run against the local in-bundle executor with zero fake HTTP calls.
 */

import { browserAdapter, memoryAdapter, type LocalAdapter } from '@flamme-graphql/local';
import type { TransportFn, TransportRequest, TransportResponse } from '@flamme-graphql/runtime';
import { createDocsClient, LOCAL_SNAPSHOT_KEY } from '../client.js';
import { createLocalTransport, transportLogs, type TransportRequestRecord } from '../transport.js';
import type { ProofClient, ProofClientOptions, ProofHost, ProofTraceEntry } from './types.js';

/** Optional configuration when building a {@link ProofHost}. */
export interface ProofHostOptions {
  readonly onTrace?: (entry: ProofTraceEntry) => void;
  /** Route proof traffic to the live HTTP GraphQL server at `/api/graphql` and `/api/graphql/sse`. */
  readonly httpServer?: boolean;
}

function isObjectRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseTransportResponse(parsed: unknown): TransportResponse | null {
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

function extractWireParts(request: TransportRequest): {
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

/** Builds a host for one environment. `createProofHost('browser')` is what the page's button uses. */
export function createProofHost(
  environment: 'browser' | 'ci',
  optionsOrTrace?: ProofHostOptions | ((entry: ProofTraceEntry) => void),
): ProofHost {
  const hostOptions: ProofHostOptions =
    typeof optionsOrTrace === 'function' ? { onTrace: optionsOrTrace } : (optionsOrTrace ?? {});
  const onTrace = hostOptions.onTrace;
  const useHttpServer = environment === 'browser' && hostOptions.httpServer === true;
  const adapterOf = (): LocalAdapter =>
    environment === 'browser' ? browserAdapter() : memoryAdapter();
  const httpTracedRequests = new WeakSet<TransportRequest>();

  const createHttpTransport =
    (extraHeaders: Readonly<Record<string, string>> = {}): TransportFn =>
    async (request: TransportRequest, signal: AbortSignal): Promise<TransportResponse> => {
      httpTracedRequests.add(request);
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
        const parsed: unknown = responseBody.length > 0 ? JSON.parse(responseBody) : null;
        return parseTransportResponse(parsed) ?? { data: null };
      } catch (error) {
        if (responseBody === undefined) {
          responseBody = JSON.stringify({
            error: error instanceof Error ? error.message : String(error),
          });
        }
        throw error;
      } finally {
        onTrace?.({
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

  const sharedHttpTransport = useHttpServer ? createHttpTransport() : undefined;

  function tracedQuery(execute: TransportFn, fallbackTransport: 'local' | 'harness'): TransportFn {
    if (!onTrace) return execute;
    return async (request: TransportRequest, signal: AbortSignal) => {
      const { query, extensions } = extractWireParts(request);
      try {
        const result = await execute(request, signal);
        if (!httpTracedRequests.has(request)) {
          onTrace({
            operationName: request.operationName,
            rootType: request.artifact.rootType,
            variables: request.variables,
            ...(query === undefined ? {} : { query }),
            ...(extensions === undefined ? {} : { extensions }),
            transport: fallbackTransport,
            status: 200,
            responseBody: JSON.stringify({ ...result, patches: undefined }),
          });
        }
        return result;
      } catch (error) {
        if (!httpTracedRequests.has(request)) {
          onTrace({
            operationName: request.operationName,
            rootType: request.artifact.rootType,
            variables: request.variables,
            ...(query === undefined ? {} : { query }),
            ...(extensions === undefined ? {} : { extensions }),
            transport: fallbackTransport,
            status: 0,
            responseBody: JSON.stringify({
              error: error instanceof Error ? error.message : String(error),
            }),
          });
        }
        throw error;
      }
    };
  }

  function tracedSubscribe<Context, Result>(
    execute: (request: TransportRequest, context: Context) => Result,
    usesSseEndpoint: boolean,
  ) {
    if (!onTrace || usesSseEndpoint) return execute;
    return (request: TransportRequest, context: Context) => {
      const { query, extensions } = extractWireParts(request);
      onTrace({
        operationName: request.operationName,
        rootType: request.artifact.rootType,
        variables: request.variables,
        ...(query === undefined ? {} : { query }),
        ...(extensions === undefined ? {} : { extensions }),
        transport: 'harness',
        status: 200,
      });
      return execute(request, context);
    };
  }

  let clients = 0;
  return {
    environment,
    adapter: adapterOf,
    memoryAdapter,
    ...(sharedHttpTransport === undefined ? {} : { httpTransport: sharedHttpTransport }),
    ...(useHttpServer ? { createHttpTransport, sseUrl: '/api/graphql/sse' } : {}),
    ...(onTrace === undefined ? {} : { recordTrace: onTrace }),
    async createClient(options: ProofClientOptions = {}): Promise<ProofClient> {
      clients += 1;
      const clientRequests: TransportRequestRecord[] = [];
      let baseTransport: TransportFn;
      let fallbackTransport: 'local' | 'harness';
      let logs: ReturnType<typeof transportLogs> = null;

      if (options.transport !== undefined) {
        baseTransport = options.transport;
        logs = transportLogs(options.transport);
        fallbackTransport = useHttpServer ? 'harness' : 'local';
      } else if (sharedHttpTransport !== undefined) {
        baseTransport = async (request, signal) => {
          clientRequests.push({
            operationName: request.operationName,
            variables: request.variables,
          });
          return sharedHttpTransport(request, signal);
        };
        fallbackTransport = 'local';
      } else {
        const local = createLocalTransport();
        baseTransport = local;
        logs = transportLogs(local);
        fallbackTransport = 'local';
      }

      const transport = tracedQuery(baseTransport, fallbackTransport);
      const flamme = createDocsClient({
        transport,
        adapter: options.adapter ?? adapterOf(),
        key: options.key ?? `${LOCAL_SNAPSHOT_KEY}.proof.${environment}.${clients}`,
        ...(options.online === undefined ? {} : { online: options.online }),
        ...(options.hydrate === undefined ? {} : { hydrate: options.hydrate }),
        ...(options.local === undefined ? {} : { local: options.local }),
        ...(options.subscribe === undefined
          ? {}
          : {
              subscribe: tracedSubscribe(options.subscribe, options.usesSseEndpoint === true),
            }),
        ...(options.plugins === undefined ? {} : { plugins: options.plugins }),
        ...(options.persistedQueries === undefined
          ? {}
          : { persistedQueries: options.persistedQueries }),
      });
      await flamme.ready;
      return {
        client: flamme.client,
        local: flamme.local,
        transport,
        requests: () => logs?.requests ?? clientRequests,
        writes: () => logs?.writes ?? [],
        dispose: () => {
          flamme.dispose();
        },
      };
    },
  };
}
