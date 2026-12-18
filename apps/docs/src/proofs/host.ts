/**
 * The host a check runs against: the app's client factory, with the environment's own storage.
 *
 * The two environments differ in exactly one thing, the adapter: a reader's browser gets
 * `browserAdapter()` (IndexedDB, then `localStorage`, then memory), and the CI suite gets a memory
 * map, because a check must not inherit a snapshot from the machine that ran the previous one. The
 * client, the transport, the documents and the schema are the app's own in both.
 */

import { browserAdapter, memoryAdapter, type LocalAdapter } from '@flamme-graphql/local';
import type { TransportRequest } from '@flamme-graphql/runtime';
import { createDocsClient, LOCAL_SNAPSHOT_KEY } from '../client.js';
import { createLocalTransport, transportLogs } from '../transport.js';
import type { ProofClient, ProofClientOptions, ProofHost, ProofTraceEntry } from './types.js';

/** Builds a host for one environment. `createProofHost('browser')` is what the page's button uses. */
export function createProofHost(
  environment: 'browser' | 'ci',
  onTrace?: (entry: ProofTraceEntry) => void,
): ProofHost {
  const adapterOf = (): LocalAdapter =>
    environment === 'browser' ? browserAdapter() : memoryAdapter();
  function traced<Context, Result>(
    execute: (request: TransportRequest, context: Context) => Result,
    transport: ProofTraceEntry['transport'],
  ) {
    if (!onTrace) return execute;
    return (request: TransportRequest, context: Context) => {
      onTrace({
        operationName: request.operationName,
        rootType: request.artifact.rootType,
        variables: request.variables,
        transport,
      });
      return execute(request, context);
    };
  }
  let clients = 0;
  return {
    environment,
    adapter: adapterOf,
    memoryAdapter,
    async createClient(options: ProofClientOptions = {}): Promise<ProofClient> {
      clients += 1;
      const transportKind = options.transport === undefined ? 'in-browser' : 'custom';
      const innerTransport = options.transport ?? createLocalTransport();
      const logs = transportLogs(innerTransport);
      const transport = traced(innerTransport, transportKind);
      const flamme = createDocsClient({
        transport,
        adapter: options.adapter ?? adapterOf(),
        key: options.key ?? `${LOCAL_SNAPSHOT_KEY}.proof.${environment}.${clients}`,
        ...(options.online === undefined ? {} : { online: options.online }),
        ...(options.hydrate === undefined ? {} : { hydrate: options.hydrate }),
        ...(options.local === undefined ? {} : { local: options.local }),
        ...(options.subscribe === undefined
          ? {}
          : { subscribe: traced(options.subscribe, 'custom') }),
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
        requests: () => logs?.requests ?? [],
        writes: () => logs?.writes ?? [],
        dispose: () => {
          flamme.dispose();
        },
      };
    },
  };
}
