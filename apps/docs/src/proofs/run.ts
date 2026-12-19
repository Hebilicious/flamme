/**
 * Running one check: the seam the page's button and the CI suite share.
 *
 * When the docs HTTP server is reachable online (`GET /api/graphql`), browser runs execute real
 * HTTP requests against `/api/graphql` and `/api/graphql/sse` so every operation and response body
 * is genuinely visible in browser DevTools Network. When offline or in CI, runs honestly use the
 * local in-bundle executor with zero fake HTTP calls.
 */

import { createProofHost } from './host.js';
import { checkNamed } from './registry.js';
import type { ProofHost, ProofMetric, ProofStep, ProofTraceEntry } from './types.js';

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

/** Checks whether the live `/api/graphql` endpoint is reachable without hanging offline. */
export async function probeGraphqlServer(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return false;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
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
    if (!response.ok) return false;
    const type = response.headers.get('content-type') ?? '';
    return type.includes('application/json');
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs the check `name` against `host` (default: this environment's host). Never rejects: a check
 * that throws is a failed proof with the error as its observation, because a button that does nothing
 * is worse than a button that says what broke.
 */
export async function runProof(name: string, host?: ProofHost): Promise<ProofRunResult> {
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
  const target =
    host ??
    createProofHost(isBrowser ? 'browser' : 'ci', {
      httpServer,
      onTrace: (entry) => {
        trace.push(entry);
      },
    });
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
  }
}
