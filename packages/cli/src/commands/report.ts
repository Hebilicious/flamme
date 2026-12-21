/**
 * Diagnostic normalization and multi-client attribution shared across commands.
 */

import {
  isMultiClient,
  sortDiagnostics,
  type CodegenResult,
  type Diagnostic,
  type ResolvedConfig,
} from '@flamme-graphql/core';

import { attributeClient, type ClientDiagnostic } from '../client-scope.js';

/** One diagnostic in the machine-readable JSON shape; `hint` is `null` when absent. */
export interface JsonDiagnostic {
  readonly code: string;
  readonly severity: 'error' | 'warning' | 'info';
  readonly message: string;
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly hint: string | null;
  readonly client?: string | null;
}

/** True when the diagnostics carry the schema load failure `FLM2002`. */
export function hasSchemaFailure(diagnostics: readonly Diagnostic[]): boolean {
  return diagnostics.some((diagnostic) => diagnostic.code === 'FLM2002');
}

/** A run's diagnostics, and the client each one was reported for. */
export interface RunDiagnostics {
  readonly diagnostics: readonly Diagnostic[];
  readonly rows: readonly ClientDiagnostic[] | undefined;
}

/** The run's diagnostics, tagged per client when the project declares clients. */
export function runDiagnosticsOf(result: CodegenResult, config: ResolvedConfig): RunDiagnostics {
  return {
    diagnostics: result.diagnostics,
    rows: isMultiClient(config) ? attributeClient(config, result.diagnostics) : undefined,
  };
}

/** One JSON record for a single-schema run. */
function jsonDiagnosticRecord(diagnostic: Diagnostic): JsonDiagnostic {
  return {
    code: diagnostic.code,
    severity: diagnostic.severity,
    message: diagnostic.message,
    file: diagnostic.location.file,
    line: diagnostic.location.line,
    column: diagnostic.location.column,
    hint: diagnostic.hint ?? null,
  };
}

/** Maps the diagnostics of one run to the sorted machine-readable shape. */
export function jsonDiagnostics(
  diagnostics: readonly Diagnostic[],
  rows?: readonly ClientDiagnostic[],
): JsonDiagnostic[] {
  const sorted = sortDiagnostics(diagnostics);
  if (rows === undefined) {
    return sorted.map((diagnostic) => jsonDiagnosticRecord(diagnostic));
  }
  const owners = new Map(rows.map((row) => [row.diagnostic, row.client ?? null] as const));
  return sorted.map((diagnostic) =>
    Object.assign(jsonDiagnosticRecord(diagnostic), {
      client: owners.get(diagnostic) ?? null,
    }),
  );
}
