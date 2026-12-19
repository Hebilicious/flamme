/**
 * Running one check: the seam the page's button and the CI suite share.
 *
 * Online, browser runs use the cached `/api/graphql` server availability and share the website's
 * own live Flamme client (`appClient`) and HTTP transport so cache hits emit zero network requests
 * and cache misses issue the exact `POST /api/graphql` requests the website uses. Offline or in CI,
 * runs honestly use the bundled local executor with zero fake HTTP calls.
 */

import type { Client } from '@flamme-graphql/runtime';

import { observeAppTransport, probeGraphqlServer } from '../http-transport.js';
import { createProofHost } from './host.js';
import { checkNamed } from './registry.js';
import type { ProofHost, ProofMetric, ProofStep, ProofTraceEntry } from './types.js';

export { probeGraphqlServer };

/** Whether proof requests executed against the live HTTP GraphQL server or the local executor. */
export type ProofTransportMode = 'http-server' | 'offline-local';

/** What one run produced: the verdict, the observation, structured telemetry, and how long it took. */
export interface ProofRunResult {
  readonly ok: boolean;
  /** The observation, or the reason there is none: an unknown check, or a thrown error. */
  readonly observed: string;
  /** Key metrics captured during the run. */
  readonly metrics: readonly ProofMetric[];
  /** Ordered verification steps captured during the run. */
  readonly steps: readonly ProofStep[];
  /** GraphQL operations executed during the run (HTTP server, local executor, or test harness). */
  readonly trace: readonly ProofTraceEntry[];
  /** How transport calls executed during this run. */
  readonly transportMode: ProofTransportMode;
  readonly durationMs: number;
  /** The check could not run here and says why: not a pass, and not a failure of the claim. */
  readonly skipped: boolean;
}

/**
 * Runs the check `name` against `host` (default: this environment's host). Never rejects: a check
 * that throws is a failed proof with the error as its observation, because a button that does nothing
 * is worse than a button that says what broke.
 */
export async function runProof(
  name: string,
  host?: ProofHost,
  appClient?: Client,
): Promise<ProofRunResult> {
  const check = checkNamed(name);
  if (check === null) {
    return {
      ok: false,
      observed: `No verification check is registered under "${name}".`,
      metrics: [],
      steps: [],
      trace: [],
      transportMode: 'offline-local',
      durationMs: 0,
      skipped: false,
    };
  }
  const trace: ProofTraceEntry[] = [];
  const isBrowser = typeof window !== 'undefined';
  const httpServer = host === undefined && isBrowser ? await probeGraphqlServer() : false;
  const transportMode: ProofTransportMode = httpServer ? 'http-server' : 'offline-local';
  const recordTrace = (entry: ProofTraceEntry): void => {
    trace.push(entry);
  };
  const target =
    host ??
    createProofHost(isBrowser ? 'browser' : 'ci', {
      httpServer,
      onTrace: recordTrace,
      ...(appClient === undefined ? {} : { appClient }),
    });
  const stopObserving = host === undefined && isBrowser ? observeAppTransport(recordTrace) : null;
  const started = performance.now();
  try {
    const outcome = await check(target);
    return {
      ok: outcome.ok,
      observed: outcome.observed,
      metrics: outcome.metrics ?? [],
      steps: outcome.steps ?? [],
      trace,
      transportMode,
      durationMs: Math.round(performance.now() - started),
      skipped: outcome.skipped === true,
    };
  } catch (error) {
    return {
      ok: false,
      observed: `Check threw an error: ${error instanceof Error ? error.message : String(error)}`,
      metrics: [],
      steps: [],
      trace,
      transportMode,
      durationMs: Math.round(performance.now() - started),
      skipped: false,
    };
  } finally {
    stopObserving?.();
  }
}
