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
    return {
      ok: false,
      skipped: true,
      observed: UNAVAILABLE,
      metrics: [
        { label: 'Environment', value: 'Browser' },
        { label: 'Verified in', value: 'CI suite' },
      ],
      steps: [
        {
          label: 'Run flamme check CLI',
          detail:
            'Skipped in the browser because spawning the CLI requires Node.js and a filesystem.',
          ok: true,
        },
      ],
    };
  }
  const run = await runCheckCommands();
  const wroteDiagnostic = run.brokenOut.some((line) => line.includes('FLM'));
  const reportedError = run.brokenErr.some((line) => line.includes('compile error'));
  const brokenOk = run.brokenCode === 1 && wroteDiagnostic && reportedError;
  const cleanOk = run.cleanCode === 0 && run.cleanOut.length === 0 && run.cleanErr.length === 0;
  const ok = brokenOk && cleanOk;
  return {
    ok,
    observed: ok
      ? 'Running flamme check exited 1 on the invalid project with an FLM diagnostic on stdout and exited 0 with no output on the clean project.'
      : `Unexpected CLI result: invalid project exited ${String(run.brokenCode)} (${String(run.brokenOut.length)} stdout, ${String(run.brokenErr.length)} stderr) and clean project exited ${String(run.cleanCode)}.`,
    metrics: [
      { label: 'Invalid project', value: `exit ${String(run.brokenCode)}` },
      { label: 'Clean project', value: `exit ${String(run.cleanCode)}` },
      { label: 'Diagnostics printed', value: `${String(run.brokenOut.length)} line(s)` },
    ],
    steps: [
      {
        label: 'Run flamme check on a broken document',
        detail: `Exited ${String(run.brokenCode)} with ${String(run.brokenOut.length)} diagnostic line(s) on stdout and a compile error summary on stderr.`,
        ok: brokenOk,
      },
      {
        label: 'Run flamme check on a valid document',
        detail: `Exited ${String(run.cleanCode)} with clean stdout and stderr.`,
        ok: cleanOk,
      },
    ],
  };
};
