/**
 * Diagnostic normalization and multi-client attribution shared across commands.
 */

import {
  isMultiClient,
  sortDiagnostics,
  type Diagnostic as CoreDiagnostic,
  type ResolvedConfig,
} from '@flamme-graphql/core';

import type { Diagnostic as CatalogDiagnostic } from '../acidcatgen/catalog.js';
import { attributeClient } from '../client-scope.js';

/** Strips a leading `file:line:column ` prefix when it duplicates the diagnostic's own location. */
function stripDuplicateLocationPrefix(diagnostic: CoreDiagnostic): string {
  const prefix = `${diagnostic.location.file}:${diagnostic.location.line}:${diagnostic.location.column} `;
  return diagnostic.message.startsWith(prefix)
    ? diagnostic.message.slice(prefix.length)
    : diagnostic.message;
}

/** One JSON record for a single-schema run. */
function jsonDiagnosticRecord(diagnostic: CoreDiagnostic): CatalogDiagnostic {
  return {
    code: diagnostic.code,
    severity: diagnostic.severity,
    message: stripDuplicateLocationPrefix(diagnostic),
    file: diagnostic.location.file,
    line: diagnostic.location.line,
    column: diagnostic.location.column,
    hint: diagnostic.hint ?? null,
  };
}

/** Maps the diagnostics of one run to the sorted machine-readable shape. */
export function jsonDiagnostics(
  diagnostics: readonly CoreDiagnostic[],
  config?: ResolvedConfig,
): CatalogDiagnostic[] {
  const sorted = sortDiagnostics(diagnostics);
  if (config === undefined || !isMultiClient(config)) {
    return sorted.map((diagnostic) => jsonDiagnosticRecord(diagnostic));
  }
  const owners = new Map(
    attributeClient(config, diagnostics).map(
      (row) => [row.diagnostic, row.client ?? null] as const,
    ),
  );
  return sorted.map((diagnostic) =>
    Object.assign(jsonDiagnosticRecord(diagnostic), {
      client: owners.get(diagnostic) ?? null,
    }),
  );
}
