/**
 * The proof harness's types: what a claim is checked by, and what a check is given.
 *
 * A check is one function, and it runs in two places: the page's **Run check** button and the CI
 * suite (`test/checks.test.ts`). That is why nothing here imports Vue, a DOM global or a test
 * framework: a check builds clients, reads documents and reports what it observed.
 */

import type { LocalAdapter, LocalFirst } from '@flamme/local';
import type { Client, SerializedCache, TransportFn } from '@flamme/runtime';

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
  /** The transport. Default: a fresh `createLocalTransport()`, the app's own. */
  readonly transport?: TransportFn;
  /** Connectivity the store reads. Default: the platform's. */
  readonly online?: () => boolean;
  /** A cache payload to hydrate with, before the store restores its snapshot. */
  readonly hydrate?: SerializedCache;
  /** `false` builds a plain client with no durable store (the masked-read proof wants none). */
  readonly local?: boolean;
}

/** Everything a check is allowed to touch. */
export interface ProofHost {
  /** Where this run happens: `browser` (the reader's) or `ci` (the check suite's). */
  readonly environment: 'browser' | 'ci';
  /** A fresh adapter for this environment: the reader's own storage, or a memory map in CI. */
  adapter(): LocalAdapter;
  /** Builds a client exactly as `src/client.ts` builds the app's, and awaits its restore. */
  createClient(options?: ProofClientOptions): Promise<ProofClient>;
}

/** What a check reports: whether the claim held, and what it saw. */
export interface ProofOutcome {
  readonly ok: boolean;
  /** The observation, in the reader's words. Rendered beside the claim, pass or fail. */
  readonly observed: string;
}

/** One check. The name is the `check:` line of a `proof` block in the content. */
export type ProofCheck = (host: ProofHost) => Promise<ProofOutcome>;
