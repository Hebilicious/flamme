/**
 * Diagnostic rendering for the CLI `--human` surface:
 * `file:line:col  FLMxxxx  message` (with optional client marker).
 */

import { sortDiagnostics, type Diagnostic } from '@flamme-graphql/core';

import type { Diagnostic as CatalogDiagnostic } from './acidcatgen/catalog.js';

/** Renders one JSON diagnostic record in `file:line:col  FLMxxxx  message` form. */
export function formatDiagnosticRecord(diagnostic: CatalogDiagnostic): string {
  const owner =
    diagnostic.client === undefined || diagnostic.client === null ? '' : `${diagnostic.client}  `;
  return `${diagnostic.file}:${diagnostic.line}:${diagnostic.column}  ${diagnostic.code}  ${owner}${diagnostic.message}`;
}

/** Renders one core diagnostic as `file:line:col  FLMxxxx  message`. */
export function formatCliDiagnostic(diagnostic: Diagnostic, client?: string): string {
  const { file, line, column } = diagnostic.location;
  const owner = client === undefined ? '' : `${client}  `;
  return `${file}:${line}:${column}  ${diagnostic.code}  ${owner}${diagnostic.message}`;
}

/** Renders diagnostics sorted by `(file, line, column, code)`. */
export function formatCliDiagnostics(diagnostics: readonly Diagnostic[]): readonly string[] {
  return sortDiagnostics(diagnostics).map((diagnostic) => formatCliDiagnostic(diagnostic));
}
