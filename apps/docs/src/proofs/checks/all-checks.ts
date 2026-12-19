/**
 * Proof: every registered check passes here, which is the same thing CI asserts.
 *
 * This is the meta-proof: it runs the rest of the registry through the host it is given and fails if any
 * check fails, so the **Run check** button on the proofs page answers "is the documentation still
 * true?" rather than "does this one paragraph hold?". Its observation names the checks that failed, so
 * a failure on the page says which claim broke without the reader opening a terminal.
 *
 * It skips itself: a check that ran itself would recurse. CI still runs this one like every other, and
 * `test/checks.test.ts` runs each named check on its own.
 */

import { CHECKS } from '../registry.js';
import type { ProofCheck, ProofOutcome } from '../types.js';

/** The name this check is registered under, so it can leave itself out of the loop. */
const SELF = 'every-registered-check-passes';

export const everyRegisteredCheckPasses: ProofCheck = async (host): Promise<ProofOutcome> => {
  const failed: string[] = [];
  const skipped: string[] = [];
  let passed = 0;
  for (const [name, check] of CHECKS) {
    if (name === SELF || check === everyRegisteredCheckPasses) continue;
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop
      const outcome = await check(host);
      if (outcome.ok) {
        passed += 1;
      } else if (outcome.skipped === true) {
        skipped.push(name);
      } else {
        failed.push(`${name}: ${outcome.observed}`);
      }
    } catch (error) {
      failed.push(
        `${name}: the check threw: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  const total = CHECKS.size - 1;
  const ok = failed.length === 0 && passed > 0;
  const skipNote =
    skipped.length === 0
      ? ''
      : ` (${String(skipped.length)} CLI-only ${skipped.length === 1 ? 'check' : 'checks'} skipped in browser: ${skipped.join(', ')})`;
  return {
    ok,
    observed:
      failed.length === 0
        ? `All ${String(passed)} runnable checks passed out of ${String(total)} registered${skipNote}.`
        : `${String(failed.length)} of ${String(total)} checks failed: ${failed.join('; ')}`,
    metrics: [
      { label: 'Passed', value: `${String(passed)} / ${String(total)}` },
      { label: 'Failed', value: String(failed.length) },
      {
        label: 'Skipped',
        value: skipped.length === 0 ? '0' : `${String(skipped.length)} (CI-only)`,
      },
    ],
    steps: [
      {
        label: 'Execute registered proof suite',
        detail: `Ran ${String(total)} registered checks against the ${host.environment === 'browser' ? 'browser' : 'CI'} host.`,
        ok: passed > 0,
      },
      {
        label: 'Verify zero failures',
        detail:
          failed.length === 0
            ? `${String(passed)} checks passed with zero failures.`
            : `${String(failed.length)} check(s) failed.`,
        ok: failed.length === 0,
      },
      ...(skipped.length > 0
        ? [
            {
              label: 'Account for CLI-only checks',
              detail: `${String(skipped.length)} check(s) require a local filesystem and run in CI (${skipped.join(', ')}).`,
              ok: true,
            },
          ]
        : []),
    ],
  };
};
