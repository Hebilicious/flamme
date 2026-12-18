/**
 * Running one check: the seam the page's button and the CI suite share.
 *
 * The page passes a browser host (routed through `/__flamme-proof/**` over the service worker so
 * DevTools Network shows genuine GraphQL HTTP requests even offline), the suite passes a CI host,
 * and everything else - timing, the unknown-name case, a check that throws - is here, once, so the
 * two runs cannot disagree about what a failure looks like.
 */

import { createProofHost } from './host.js';
import { checkNamed } from './registry.js';
import { ensureProofServiceWorker } from './sw-bridge.js';
import type { ProofHost, ProofMetric, ProofStep, ProofTraceEntry } from './types.js';

/** Whether proof requests traversed real `window.fetch` + Service Worker HTTP or direct execution. */
export type ProofTransportMode = 'service-worker-http' | 'in-browser';

/** What one run produced: the verdict, the observation, structured telemetry, and how long it took. */
export interface ProofRunResult {
  readonly ok: boolean;
  /** The observation, or the reason there is none: an unknown check, or a thrown error. */
  readonly observed: string;
  /** Key metrics captured during the run. */
  readonly metrics: readonly ProofMetric[];
  /** Ordered verification steps captured during the run. */
  readonly steps: readonly ProofStep[];
  /** Real GraphQL operations executed through the proof host's transport during the run. */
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
export async function runProof(name: string, host?: ProofHost): Promise<ProofRunResult> {
  const check = checkNamed(name);
  if (check === null) {
    return {
      ok: false,
      observed: `No verification check is registered under "${name}".`,
      metrics: [],
      steps: [],
      trace: [],
      transportMode: 'in-browser',
      durationMs: 0,
      skipped: false,
    };
  }
  const trace: ProofTraceEntry[] = [];
  const isBrowser = typeof window !== 'undefined';
  const serviceWorkerHttp =
    host === undefined && isBrowser ? await ensureProofServiceWorker() : false;
  const transportMode: ProofTransportMode = serviceWorkerHttp
    ? 'service-worker-http'
    : 'in-browser';
  const target =
    host ??
    createProofHost(isBrowser ? 'browser' : 'ci', {
      serviceWorkerHttp,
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
