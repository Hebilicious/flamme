/**
 * `flamme explain <Document|--fragment Name>` (`research/answers-report.md` Q1):
 * the compiler's own view of one document as text.
 *
 * Read-only, like `check`: it compiles the project, writes nothing, prints the
 * diagnostics it found, and then either the explanation or a "no such document"
 * line naming what does exist.
 */

import { explainDocumentOf } from '@flamme/core';

import { formatCliDiagnostics } from '../diagnostics-output.js';
import { EXIT_CODES, type ExitCode } from '../exit-codes.js';
import { formatExplanation } from '../inspect-output.js';
import type { ResolvedIo } from '../io.js';
import { loadProjectConfig } from './project.js';

/** Everything `explain` needs from the parsed command line. */
export interface ExplainContext {
  /** Resolved output sinks and working directory. */
  readonly io: ResolvedIo;
  /** Explicit `--config` path, if any. */
  readonly configFile: string | undefined;
  /** Document name given positionally, or `undefined` with `--fragment`. */
  readonly document: string | undefined;
  /** Fragment name given through `--fragment`, or `undefined`. */
  readonly fragment: string | undefined;
}

/** Runs `flamme explain` and returns its exit code. */
export async function runExplain(context: ExplainContext): Promise<ExitCode> {
  const config = await loadProjectConfig(context.io, context.configFile);
  const name = context.fragment ?? context.document ?? '';
  const result = await explainDocumentOf(config, name, {
    fragment: context.fragment !== undefined,
  });

  for (const diagnostic of formatCliDiagnostics(result.diagnostics)) {
    context.io.stdout(diagnostic);
  }
  if (result.diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
    const errors = result.diagnostics.filter((entry) => entry.severity === 'error').length;
    context.io.stdout(`flamme: ${errors} error diagnostic(s).`);
    return EXIT_CODES.compileError;
  }

  if (result.explanation === undefined) {
    const what = context.fragment === undefined ? 'document' : 'fragment';
    context.io.stderr(`flamme: no ${what} named "${name}".`);
    context.io.stderr(`flamme: ${what}s: ${result.names.length === 0 ? '(none)' : result.names.join(', ')}`);
    return EXIT_CODES.configError;
  }
  for (const text of formatExplanation(result.explanation)) {
    context.io.stdout(text);
  }
  return EXIT_CODES.success;
}
