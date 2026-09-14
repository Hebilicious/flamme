/**
 * Running one check: the seam the page's button and the CI suite share.
 *
 * The page passes a browser host, the suite passes a CI host, and everything else - timing, the
 * unknown-name case, a check that throws - is here, once, so the two runs cannot disagree about what
 * a failure looks like.
 */

import { createProofHost } from './host.js';
import { checkNamed } from './registry.js';
import type { ProofHost } from './types.js';

/** What one run produced: the verdict, the observation, and how long it took. */
export interface ProofRunResult {
  readonly ok: boolean;
  /** The observation, or the reason there is none: an unknown check, or a thrown error. */
  readonly observed: string;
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
      observed: `no check is registered under the name ${JSON.stringify(name)}`,
      durationMs: 0,
      skipped: false,
    };
  }
  const target = host ?? createProofHost(typeof window === 'undefined' ? 'ci' : 'browser');
  const started = performance.now();
  try {
    const outcome = await check(target);
    return {
      ok: outcome.ok,
      observed: outcome.observed,
      durationMs: Math.round(performance.now() - started),
      skipped: outcome.skipped === true,
    };
  } catch (error) {
    return {
      ok: false,
      observed: `the check threw: ${error instanceof Error ? error.message : String(error)}`,
      durationMs: Math.round(performance.now() - started),
      skipped: false,
    };
  }
}
