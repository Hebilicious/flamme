/**
 * Proof: `flamme check --json` prints machine-readable diagnostics with a code, a severity and a
 * position.
 *
 * The check reads the JSON channel a CI job or an agent parses: one array on stdout, one record per
 * diagnostic, and every record carrying `code`, `severity`, `file`, `line` and `column`. The position
 * is compared with the line the broken document puts the error on, so a record that lost its location
 * (or defaulted it to `1:1`) fails rather than passing on shape alone.
 */

import { available, firstError, runCheckCommands, UNAVAILABLE } from './project.js';
import type { ProofCheck, ProofOutcome } from '../types.js';

/** The line the broken fixture document puts the anonymous operation on. */
const EXPECTED_LINE = 2;

export const flammeCheckJsonDiagnostic: ProofCheck = async (): Promise<ProofOutcome> => {
  if (!available()) {
    return { ok: false, skipped: true, observed: `${UNAVAILABLE}; CI holds this claim` };
  }
  const run = await runCheckCommands();
  const error = firstError(run);
  const ok =
    run.jsonCode === 1 &&
    run.jsonParsed &&
    error !== null &&
    error.code.startsWith('FLM1') &&
    error.severity === 'error' &&
    error.file.endsWith('src/Page.gql') &&
    error.line === EXPECTED_LINE &&
    error.column > 0;
  return {
    ok,
    observed:
      `--json exited ${String(run.jsonCode)}; ${String(run.diagnostics.length)} record(s): ` +
      (error === null
        ? 'no error record'
        : `${error.code} ${error.severity} at ${error.file}:${String(error.line)}:${String(error.column)}`),
  };
};
