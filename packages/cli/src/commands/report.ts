/**
 * Turning a codegen result into output and an exit code. `generate` logs to
 * stderr because it fails builds; `check` reports to stdout because it is a
 * read-only report.
 */

import { join } from 'node:path';
import {
  runtimeDirRelative,
  sortDiagnostics,
  toPosix,
  type CodegenResult,
  type ResolvedConfig,
} from '@houdini-vue/core';

import { formatCliDiagnostics } from '../diagnostics-output.js';
import { EXIT_CODES, type ExitCode } from '../exit-codes.js';
import type { ResolvedIo } from '../io.js';

/** Which command is reporting; it decides the destination of the diagnostics. */
export type ReportMode = 'generate' | 'check';

/**
 * Prints every diagnostic and returns the exit code: `3` for a schema failure
 * (`HV2002`), `1` for any other error diagnostic, `0` otherwise. In `generate`
 * mode a clean run also lists the written files, unless `silent`.
 */
export function reportResult(
  result: CodegenResult,
  config: ResolvedConfig,
  io: ResolvedIo,
  mode: ReportMode,
  silent: boolean,
): ExitCode {
  const diagnostics = sortDiagnostics(result.diagnostics);
  const sink = mode === 'check' ? io.stdout : io.stderr;
  for (const line of formatCliDiagnostics(diagnostics)) {
    sink(line);
  }

  if (diagnostics.some((diagnostic) => diagnostic.code === 'HV2002')) {
    io.stderr('houdini-vue: the GraphQL schema could not be loaded (HV2002).');
    return EXIT_CODES.schemaError;
  }

  const errors = diagnostics.filter((diagnostic) => diagnostic.severity === 'error').length;
  if (errors > 0) {
    sink(
      mode === 'generate'
        ? `houdini-vue: ${errors} error diagnostic(s); nothing was written.`
        : `houdini-vue: ${errors} error diagnostic(s).`,
    );
    return EXIT_CODES.compileError;
  }

  if (mode === 'generate' && !silent) {
    const directory = runtimeDirRelative(config);
    for (const file of result.written) {
      io.stdout(toPosix(join(directory, file)));
    }
  }
  return EXIT_CODES.success;
}
