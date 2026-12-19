/**
 * The host a check runs against: the app's client factory, with the environment's own storage.
 *
 * The two environments differ in two things:
 *
 *   - **storage:** a reader's browser gets `browserAdapter()` (IndexedDB, then `localStorage`, then
 *     memory), and the CI suite gets a memory map;
 *   - **transport & live client:** online in the browser, proof clients share the exact same
 *     `POST /api/graphql` HTTP transport as the live website, and cache/navigation proofs can read
 *     directly from `appClient` (the website's mounted Flamme client). Offline or in CI, checks
 *     honestly run against the local in-bundle executor with zero fake HTTP calls.
 */

import { browserAdapter, memoryAdapter, type LocalAdapter } from '@flamme-graphql/local';
import type { Client, TransportFn, TransportRequest } from '@flamme-graphql/runtime';
import { createDocsClient, LOCAL_SNAPSHOT_KEY } from '../client.js';
import { createHttpTransport, extractWireParts } from '../http-transport.js';
import { createLocalTransport, transportLogs, type TransportRequestRecord } from '../transport.js';
import type { ProofClient, ProofClientOptions, ProofHost, ProofTraceEntry } from './types.js';

/** Optional configuration when building a {@link ProofHost}. */
export interface ProofHostOptions {
  readonly onTrace?: (entry: ProofTraceEntry) => void;
  /** Route proof traffic to the live HTTP GraphQL server at `/api/graphql` and `/api/graphql/sse`. */
  readonly httpServer?: boolean;
  /** The mounted website's live Flamme client, when running inside the browser app. */
  readonly appClient?: Client;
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

  const buildHttpTransport = (extraHeaders: Readonly<Record<string, string>> = {}): TransportFn =>
    createHttpTransport({
      headers: extraHeaders,
      ...(onTrace === undefined ? {} : { onTrace }),
      onRequest: (request) => {
        httpTracedRequests.add(request);
      },
    });

  const sharedHttpTransport = useHttpServer ? buildHttpTransport() : undefined;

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
    ...(hostOptions.appClient === undefined ? {} : { appClient: hostOptions.appClient }),
    ...(sharedHttpTransport === undefined ? {} : { httpTransport: sharedHttpTransport }),
    ...(useHttpServer
      ? { createHttpTransport: buildHttpTransport, sseUrl: '/api/graphql/sse' }
      : {}),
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
