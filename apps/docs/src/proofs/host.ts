/**
 * The host a check runs against: the app's client factory, with the environment's own storage.
 *
 * The two environments differ in two things:
 *
 *   - **storage:** a reader's browser gets `browserAdapter()` (IndexedDB, then `localStorage`, then
 *     memory), and the CI suite gets a memory map;
 *   - **HTTP observability:** when the docs service worker controls the browser tab, proof clients
 *     issue real `window.fetch` POST requests to `/__flamme-proof/**` so every GraphQL operation,
 *     persisted-query retry, network error, and SSE stream appears in browser DevTools Network —
 *     even offline.
 */

import { browserAdapter, memoryAdapter, type LocalAdapter } from '@flamme-graphql/local';
import type {
  FetchLike,
  TransportFn,
  TransportRequest,
  TransportResponse,
} from '@flamme-graphql/runtime';
import { createDocsClient, LOCAL_SNAPSHOT_KEY } from '../client.js';
import { PROOF_CALL_HEADER, PROOF_CLIENT_HEADER, PROOF_ENDPOINT_PREFIX } from '../sw-protocol.js';
import { createLocalTransport, transportLogs } from '../transport.js';
import { registerProofHttpHandler } from './sw-bridge.js';
import type { ProofClient, ProofClientOptions, ProofHost, ProofTraceEntry } from './types.js';

/** Optional configuration when building a {@link ProofHost}. */
export interface ProofHostOptions {
  readonly onTrace?: (entry: ProofTraceEntry) => void;
  /** Route proof traffic through `window.fetch` + the service worker loopback endpoint. */
  readonly serviceWorkerHttp?: boolean;
}

interface PendingProofCall {
  readonly request: TransportRequest;
  readonly signal: AbortSignal;
  response?: TransportResponse;
  responseBody?: string;
  error?: unknown;
}

let bridgeSequence = 0;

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

function serializeGraphqlBody(request: TransportRequest): string {
  const persisted = request.persistedQuery;
  const payload: Record<string, unknown> = {
    operationName: request.operationName,
    variables: request.variables,
  };
  if (persisted === undefined || persisted.sendDocument) {
    payload['query'] = request.artifact.raw;
  }
  if (persisted !== undefined) {
    payload['extensions'] = {
      persistedQuery: { version: 1, sha256Hash: persisted.hash },
    };
  }
  return JSON.stringify(payload);
}

/** Builds a host for one environment. `createProofHost('browser')` is what the page's button uses. */
export function createProofHost(
  environment: 'browser' | 'ci',
  optionsOrTrace?: ProofHostOptions | ((entry: ProofTraceEntry) => void),
): ProofHost {
  const hostOptions: ProofHostOptions =
    typeof optionsOrTrace === 'function' ? { onTrace: optionsOrTrace } : (optionsOrTrace ?? {});
  const onTrace = hostOptions.onTrace;
  const useServiceWorkerHttp = environment === 'browser' && hostOptions.serviceWorkerHttp === true;
  const adapterOf = (): LocalAdapter =>
    environment === 'browser' ? browserAdapter() : memoryAdapter();
  function tracedQuery(execute: TransportFn, transport: ProofTraceEntry['transport']): TransportFn {
    if (!onTrace || transport === 'http-sw') return execute;
    return async (request: TransportRequest, signal: AbortSignal) => {
      const requestBody = serializeGraphqlBody(request);
      try {
        const result = await execute(request, signal);
        onTrace({
          operationName: request.operationName,
          rootType: request.artifact.rootType,
          variables: request.variables,
          transport,
          status: 200,
          requestBody,
          responseBody: JSON.stringify({ ...result, patches: undefined }),
        });
        return result;
      } catch (error) {
        onTrace({
          operationName: request.operationName,
          rootType: request.artifact.rootType,
          variables: request.variables,
          transport,
          status: 0,
          requestBody,
          responseBody: JSON.stringify({
            error: error instanceof Error ? error.message : String(error),
          }),
        });
        throw error;
      }
    };
  }
  function tracedSubscribe<Context, Result>(
    execute: (request: TransportRequest, context: Context) => Result,
    transport: ProofTraceEntry['transport'],
  ) {
    if (!onTrace || transport === 'http-sw') return execute;
    return (request: TransportRequest, context: Context) => {
      onTrace({
        operationName: request.operationName,
        rootType: request.artifact.rootType,
        variables: request.variables,
        transport,
        status: 200,
        requestBody: serializeGraphqlBody(request),
      });
      return execute(request, context);
    };
  }
  let clients = 0;
  const sseFetch: ProofHost['sseFetch'] = useServiceWorkerHttp
    ? (events, onRequest): FetchLike =>
        async (_input, init) => {
          onRequest(init);
          const requestBody = typeof init.body === 'string' ? init.body : '{}';
          const payload: unknown = JSON.parse(requestBody);
          const variables = isObjectRecord(payload) ? payload['variables'] : null;
          let status = 0;
          let responseBody: string | undefined;
          bridgeSequence += 1;
          const sseClientId = `flm-sse-${String(bridgeSequence)}`;
          const unregister = registerProofHttpHandler(sseClientId, async () => ({
            status: 200,
            headers: {
              'content-type': 'text/event-stream',
              'cache-control': 'no-cache',
            },
            body: events,
          }));
          try {
            const headers = new Headers(init.headers);
            headers.set(PROOF_CLIENT_HEADER, sseClientId);
            const response = await fetch(`${PROOF_ENDPOINT_PREFIX}sse?op=ProofFrames`, {
              method: init.method ?? 'POST',
              headers,
              ...(init.body === undefined ? {} : { body: init.body }),
              ...(init.signal === undefined ? {} : { signal: init.signal }),
            });
            status = response.status;
            if (onTrace) responseBody = await response.clone().text();
            return response;
          } finally {
            unregister();
            onTrace?.({
              operationName: 'ProofFrames',
              rootType: 'Subscription',
              variables: isObjectRecord(variables) ? variables : {},
              transport: 'http-sw',
              status,
              requestBody,
              ...(responseBody === undefined ? {} : { responseBody }),
            });
          }
        }
    : undefined;
  return {
    environment,
    adapter: adapterOf,
    memoryAdapter,
    ...(sseFetch === undefined ? {} : { sseFetch }),
    async createClient(options: ProofClientOptions = {}): Promise<ProofClient> {
      clients += 1;
      const innerTransport = options.transport ?? createLocalTransport();
      const logs = transportLogs(innerTransport);
      let unregisterBridge: (() => void) | null = null;
      let disposed = false;
      let inFlight = 0;
      const releaseBridge = (): void => {
        if (disposed && inFlight === 0 && unregisterBridge !== null) {
          const stop = unregisterBridge;
          unregisterBridge = null;
          stop();
        }
      };
      let transportImpl: TransportFn = innerTransport;
      const transportKind: ProofTraceEntry['transport'] = useServiceWorkerHttp
        ? 'http-sw'
        : options.transport === undefined
          ? 'in-browser'
          : 'custom';

      if (useServiceWorkerHttp) {
        bridgeSequence += 1;
        const proofClientId = `flm-proof-${String(bridgeSequence)}`;
        const pendingCalls = new Map<string, PendingProofCall>();
        let callSequence = 0;
        unregisterBridge = registerProofHttpHandler(proofClientId, async (httpRequest) => {
          const callId = httpRequest.headers[PROOF_CALL_HEADER];
          const pending = callId === undefined ? undefined : pendingCalls.get(callId);
          if (pending === undefined) {
            return {
              status: 404,
              headers: { 'content-type': 'application/json; charset=utf-8' },
              body: JSON.stringify({ errors: [{ message: 'Proof call not found' }] }),
            };
          }
          try {
            const response = await innerTransport(pending.request, pending.signal);
            pending.response = response;
            const body = JSON.stringify({ ...response, patches: undefined });
            return {
              status: 200,
              headers: { 'content-type': 'application/json; charset=utf-8' },
              body,
            };
          } catch (error) {
            pending.error = error;
            return {
              status: 0,
              headers: {},
              body: '',
              networkError: true,
            };
          }
        });

        transportImpl = async (request, signal): Promise<TransportResponse> => {
          const requestBody = serializeGraphqlBody(request);
          callSequence += 1;
          inFlight += 1;
          const callId = String(callSequence);
          const pending: PendingProofCall = { request, signal };
          pendingCalls.set(callId, pending);
          const url = `${PROOF_ENDPOINT_PREFIX}graphql?op=${encodeURIComponent(request.operationName)}`;
          let status = 0;
          try {
            const httpResponse = await fetch(url, {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                [PROOF_CLIENT_HEADER]: proofClientId,
                [PROOF_CALL_HEADER]: callId,
              },
              body: requestBody,
            });
            status = httpResponse.status;
            const text = await httpResponse.text();
            pending.responseBody = text;
            const parsed: unknown = text.length > 0 ? JSON.parse(text) : null;
            const payload = parseTransportResponse(parsed);
            return payload
              ? { ...pending.response, ...payload }
              : (pending.response ?? { data: null });
          } catch (error) {
            if ('error' in pending) {
              throw pending.error;
            }
            throw error;
          } finally {
            pendingCalls.delete(callId);
            inFlight -= 1;
            releaseBridge();
            onTrace?.({
              operationName: request.operationName,
              rootType: request.artifact.rootType,
              variables: request.variables,
              transport: 'http-sw',
              status,
              requestBody,
              ...(pending.responseBody === undefined ? {} : { responseBody: pending.responseBody }),
            });
          }
        };
      }

      const transport = tracedQuery(transportImpl, transportKind);
      let flamme: ReturnType<typeof createDocsClient>;
      try {
        flamme = createDocsClient({
          transport,
          adapter: options.adapter ?? adapterOf(),
          key: options.key ?? `${LOCAL_SNAPSHOT_KEY}.proof.${environment}.${clients}`,
          ...(options.online === undefined ? {} : { online: options.online }),
          ...(options.hydrate === undefined ? {} : { hydrate: options.hydrate }),
          ...(options.local === undefined ? {} : { local: options.local }),
          ...(options.subscribe === undefined
            ? {}
            : {
                subscribe: tracedSubscribe(
                  options.subscribe,
                  useServiceWorkerHttp && options.usesSseFetch ? 'http-sw' : 'custom',
                ),
              }),
          ...(options.plugins === undefined ? {} : { plugins: options.plugins }),
          ...(options.persistedQueries === undefined
            ? {}
            : { persistedQueries: options.persistedQueries }),
        });
        await flamme.ready;
      } catch (error) {
        disposed = true;
        releaseBridge();
        throw error;
      }
      return {
        client: flamme.client,
        local: flamme.local,
        transport,
        requests: () => logs?.requests ?? [],
        writes: () => logs?.writes ?? [],
        dispose: () => {
          disposed = true;
          releaseBridge();
          flamme.dispose();
        },
      };
    },
  };
}
