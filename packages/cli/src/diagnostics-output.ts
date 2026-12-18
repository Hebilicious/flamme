/**
 * Diagnostic rendering for the CLI. The line format is the one `spec/spec.md`
 * §10.5 and §12.1 show: `file:line:col  FLMxxxx  message`, with the diagnostics
 * ordered exactly like a `CompileError` orders them.
 */

import { sortDiagnostics, type Diagnostic } from '@flamme-graphql/core';

/**
 * Renders one diagnostic as `file:line:col  FLMxxxx  message`.
 *
 * Core's `formatDiagnostic` adds the severity and a colon
 * (`file:line:col error FLM1005: …`); the CLI deliberately prints the spec's
 * terse form instead, and reports the severity through the exit code.
 *
 * `client` is the owning client of a multi-client project (`spec/spec.md` §4.10). It is inserted
 * between the code and the message rather than at the front of the line, so `file:line:col  FLMxxxx`
 * stays the line's prefix and a reader (or a log scraper) can still split on the first columns. A
 * single-schema run passes nothing and the line is byte-for-byte the one it always was.
 */
export function formatCliDiagnostic(diagnostic: Diagnostic, client?: string): string {
  const { file, line, column } = diagnostic.location;
  const owner = client === undefined ? '' : `${client}  `;
  return `${file}:${line}:${column}  ${diagnostic.code}  ${owner}${diagnostic.message}`;
}

/** Renders diagnostics sorted by `(file, line, column, code)`. */
export function formatCliDiagnostics(diagnostics: readonly Diagnostic[]): readonly string[] {
  return sortDiagnostics(diagnostics).map((diagnostic) => formatCliDiagnostic(diagnostic));
}
