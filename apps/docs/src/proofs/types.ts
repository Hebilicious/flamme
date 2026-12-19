/**
 * The proof harness's types: what a claim is checked by, and what a check is given.
 *
 * A check is one function, and it runs in two places: the page's **Run check** button and the CI
 * suite (`test/checks.test.ts`). That is why nothing here imports Vue, a DOM global or a test
 * framework: a check builds clients, reads documents and reports what it observed.
 */

import type { LocalAdapter, LocalFirst } from '@flamme-graphql/local';
import type {
  Client,
  ClientPlugin,
  PersistedQueryConfig,
  SerializedCache,
  SubscribeFn,
  TransportFn,
} from '@flamme-graphql/runtime';

import type { TransportLogs, TransportRequestRecord } from '../transport.js';

/** A client a check built, with the logs it may read and the teardown it must run. */
export interface ProofClient {
  readonly client: Client;
  /** The durable store, when the client was built with one (the default). */
  readonly local: LocalFirst | null;
  /** The transport the client answers with: the app's own, unless the check supplied one. */
  readonly transport: TransportFn;
  /** Every request the transport answered, in order. Empty for a transport a check built itself. */
  readonly requests: () => readonly TransportRequestRecord[];
  /** Every write the transport recorded, in order. Empty for a network transport. */
  readonly writes: () => TransportLogs['writes'];
  /** Disposes the client and its scope. A check that builds clients must call this. */
  dispose(): void;
}

/** What {@link ProofHost.createClient} accepts; the defaults are the app's own. */
export interface ProofClientOptions {
  /** The local-first adapter key. Default: one per client, so two checks cannot collide. */
  readonly key?: string;
  /** Where the durable snapshot lives. Default: the host's environment adapter. */
  readonly adapter?: LocalAdapter;
  /** The transport. Default: real HTTP `/api/graphql` online, or `createLocalTransport()` offline/CI. */
  readonly transport?: TransportFn;
  /**
   * The subscription transport. Default: none, because the app has no live push socket. The
   * subscription proofs supply one (`createSseTransport` over `/api/graphql/sse` or a local harness).
   */
  readonly subscribe?: SubscribeFn;
  /** The subscription calls the real HTTP SSE endpoint (`/api/graphql/sse`) directly. */
  readonly usesSseEndpoint?: boolean;
  /**
   * Client plugins, appended to the default pipeline. The client-plugin proof passes a recorder and
   * reads what it saw; an app passes its own through the same option.
   */
  readonly plugins?: readonly ClientPlugin[];
  /** Connectivity the store reads. Default: the platform's. */
  readonly online?: () => boolean;
  /** A cache payload to hydrate with, before the store restores its snapshot. */
  readonly hydrate?: SerializedCache;
  /** `false` builds a plain client with no durable store (the masked-read proof wants none). */
  readonly local?: boolean;
  /**
   * Persisted queries, applied through the client factory the way an app applies them. The
   * persisted-query proof turns them on and talks to the server's APQ session store when online.
   */
  readonly persistedQueries?: PersistedQueryConfig;
}

/** Everything a check is allowed to touch. */
export interface ProofHost {
  /** Where this run happens: `browser` (the reader's) or `ci` (the check suite's). */
  readonly environment: 'browser' | 'ci';
  /** The environment's own storage: the reader's device, or a memory map in CI. */
  adapter(): LocalAdapter;
  /**
   * An empty, throwaway store, whatever the environment.
   *
   * A check whose claim is about a *cold* cache cannot use the reader's device: a reader has already
   * loaded the page they are on, so their snapshot would answer the first read. This is the adapter a
   * check that says "from nothing" uses, and it is what makes the observation the same in both hosts.
   */
  memoryAdapter(): LocalAdapter;
  /** Builds a client exactly as `src/client.ts` builds the app's, and awaits its restore. */
  createClient(options?: ProofClientOptions): Promise<ProofClient>;
  /**
   * The live documentation website's own Flamme client when running inside the mounted app.
   * Cache and navigation proofs use this client so reads hit the website's real normalized cache
   * and cold misses send the exact `/api/graphql` request the website uses. `undefined` in CI.
   */
  readonly appClient?: Client;
  /**
   * Real HTTP GraphQL transport (`POST /api/graphql`) when running online against the docs server.
   * `undefined` in CI or when offline.
   */
  readonly httpTransport?: TransportFn;
  /**
   * Builds a real HTTP transport carrying extra headers (such as `x-flamme-apq-session`) when
   * running online against `/api/graphql`.
   */
  readonly createHttpTransport?: (headers: Readonly<Record<string, string>>) => TransportFn;
  /** Real HTTP GraphQL-over-SSE endpoint (`/api/graphql/sse`) when online, or `undefined`. */
  readonly sseUrl?: string;
  /** Records one trace entry when a check issues a direct HTTP SSE fetch. */
  readonly recordTrace?: (entry: ProofTraceEntry) => void;
}

/** One GraphQL operation executed during a proof run. */
export interface ProofTraceEntry {
  readonly operationName: string;
  readonly rootType: string;
  readonly variables: Readonly<Record<string, unknown>>;
  /** Multi-line GraphQL document text when sent on the wire (omitted for hash-only APQ requests). */
  readonly query?: string;
  /** GraphQL request extensions (for example APQ `persistedQuery`). */
  readonly extensions?: Readonly<Record<string, unknown>>;
  /**
   * Where the request actually executed:
   * - `http`: real HTTP request to `/api/graphql` or `/api/graphql/sse` (visible in DevTools Network).
   * - `local`: in-bundle local docs executor (used when offline or in CI).
   * - `harness`: deliberate in-memory client test harness (e.g. `@defer` latch or error injection).
   */
  readonly transport: 'http' | 'local' | 'harness';
  readonly endpoint?: string;
  readonly status?: number;
  readonly responseBody?: string;
}

/** One concise metric measured by a proof run for human display. */
export interface ProofMetric {
  readonly label: string;
  readonly value: string;
}

/** One human-readable step recorded while executing a proof check. */
export interface ProofStep {
  readonly label: string;
  readonly detail: string;
  readonly ok: boolean;
}

/** What a check reports: whether the claim held, and what it saw. */
export interface ProofOutcome {
  readonly ok: boolean;
  /** The observation, in plain language for a human reader. Rendered beside the claim, pass or fail. */
  readonly observed: string;
  /** Concise key metrics observed during the run (e.g. request counts, cache hits). */
  readonly metrics?: readonly ProofMetric[];
  /** Ordered verification steps showing what ran and what was verified. */
  readonly steps?: readonly ProofStep[];
  /**
   * The check could not run here, and says why.
   *
   * One claim needs a filesystem and a process (`flamme check`), which a browser does not have. The
   * check reports this rather than a pass, because a reader pressing a button must not be told a claim
   * holds when nothing was measured; the same function measures it in CI.
   */
  readonly skipped?: boolean;
}

/** One check. The name is the `check:` line of a `proof` block in the content. */
export type ProofCheck = (host: ProofHost) => Promise<ProofOutcome>;
