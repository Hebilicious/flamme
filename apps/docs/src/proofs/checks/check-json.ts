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
          label: 'Run flamme check --json',
          detail:
            'Skipped in the browser because spawning the CLI requires Node.js and a filesystem.',
          ok: true,
        },
      ],
    };
  }
  const run = await runCheckCommands();
  const error = firstError(run);
  const codeAndSeverityOk =
    error !== null && error.code.startsWith('FLM1') && error.severity === 'error';
  const locationOk =
    error !== null &&
    error.file.endsWith('src/Page.gql') &&
    error.line === EXPECTED_LINE &&
    error.column > 0;
  const ok = run.jsonCode === 1 && run.jsonParsed && codeAndSeverityOk && locationOk;
  return {
    ok,
    observed:
      error === null
        ? `flamme check --json exited ${String(run.jsonCode)} without an error diagnostic record.`
        : `flamme check --json exited ${String(run.jsonCode)} and emitted ${error.code} (${error.severity}) at ${error.file}:${String(error.line)}:${String(error.column)}.`,
    metrics: [
      { label: 'Exit code', value: String(run.jsonCode) },
      { label: 'Diagnostic', value: error === null ? 'none' : `${error.code} (${error.severity})` },
      {
        label: 'Location',
        value:
          error === null ? 'none' : `${error.file}:${String(error.line)}:${String(error.column)}`,
      },
    ],
    steps: [
      {
        label: 'Parse JSON output from flamme check --json',
        detail: run.jsonParsed
          ? `Received a valid JSON array with ${String(run.diagnostics.length)} diagnostic record(s) and exit code ${String(run.jsonCode)}.`
          : 'stdout did not contain a valid non-empty JSON diagnostic array.',
        ok: run.jsonCode === 1 && run.jsonParsed,
      },
      {
        label: 'Verify code, severity, and source coordinates',
        detail:
          error === null
            ? 'No error diagnostic was found.'
            : `Reported ${error.code} (${error.severity}) pointing to ${error.file} line ${String(error.line)}, column ${String(error.column)}.`,
        ok: codeAndSeverityOk && locationOk,
      },
    ],
  };
};
