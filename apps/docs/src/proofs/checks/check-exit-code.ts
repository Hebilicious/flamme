/**
 * Proof: `flamme check` exits 1 on a project with a broken document and 0 on a clean one.
 *
 * The exit code is the whole contract a CI job reads, so it is what this check asserts, together with
 * where the output went: `check` is the read-only report, so the diagnostics are on **stdout**, and
 * stderr carries the one line naming the failure. The project is written to a temporary directory and
 * the published binary is run in it, so the code observed is the code a shell would see.
 */

import { available, runCheckCommands, UNAVAILABLE } from './project.js';
import type { ProofCheck, ProofOutcome } from '../types.js';

export const flammeCheckExitCode: ProofCheck = async (): Promise<ProofOutcome> => {
  if (!available()) {
    return { ok: false, skipped: true, observed: `${UNAVAILABLE}; CI holds this claim` };
  }
  const run = await runCheckCommands();
  const wroteDiagnostic = run.brokenOut.some((line) => line.includes('FLM'));
  const ok =
    run.brokenCode === 1 &&
    wroteDiagnostic &&
    run.brokenErr.some((line) => line.includes('compile error')) &&
    run.cleanCode === 0 &&
    run.cleanOut.length === 0 &&
    run.cleanErr.length === 0;
  return {
    ok,
    observed:
      `the broken project exited ${String(run.brokenCode)} with ` +
      `${String(run.brokenOut.length)} stdout line(s) and ${String(run.brokenErr.length)} stderr ` +
      `line(s); the clean project exited ${String(run.cleanCode)} with ` +
      `${String(run.cleanOut.length)} stdout line(s) and ${String(run.cleanErr.length)} stderr line(s)`,
  };
};
