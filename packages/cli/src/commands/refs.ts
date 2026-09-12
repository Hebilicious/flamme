/**
 * `flamme refs <Fragment>` (`research/answers-report.md` Q1): the reverse spread
 * index, the "go to references" an agent cannot get from an LSP.
 *
 * Read-only: it compiles the project, writes nothing, and prints every document
 * and position that spreads the fragment, plus where the fragment is defined.
 */

import { findReferences } from '@flamme/core';

import { formatCliDiagnostics } from '../diagnostics-output.js';
import { EXIT_CODES, type ExitCode } from '../exit-codes.js';
import { formatReferences } from '../inspect-output.js';
import type { ResolvedIo } from '../io.js';
import { loadProjectConfig } from './project.js';

/** Everything `refs` needs from the parsed command line. */
export interface RefsContext {
  /** Resolved output sinks and working directory. */
  readonly io: ResolvedIo;
  /** Explicit `--config` path, if any. */
  readonly configFile: string | undefined;
  /** The fragment name to find spreaders of. */
  readonly fragment: string;
}

/** Runs `flamme refs` and returns its exit code. */
export async function runRefs(context: RefsContext): Promise<ExitCode> {
  const config = await loadProjectConfig(context.io, context.configFile);
  const result = await findReferences(config, context.fragment);

  for (const diagnostic of formatCliDiagnostics(result.diagnostics)) {
    context.io.stdout(diagnostic);
  }
  if (result.diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
    const errors = result.diagnostics.filter((entry) => entry.severity === 'error').length;
    context.io.stdout(`flamme: ${errors} error diagnostic(s).`);
    return EXIT_CODES.compileError;
  }

  if (result.definition === undefined) {
    context.io.stderr(`flamme: no fragment named "${context.fragment}".`);
    return EXIT_CODES.configError;
  }
  for (const text of formatReferences(result)) {
    context.io.stdout(text);
  }
  return EXIT_CODES.success;
}
