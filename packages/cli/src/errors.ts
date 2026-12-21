/**
 * Shared error helpers for mapping core exceptions into typed AcidCat failures.
 */

import { CompileError, ConfigError, SchemaError, type Diagnostic } from '@flamme-graphql/core';

import { jsonDiagnostics, type JsonDiagnostic } from './commands/report.js';

/** Typed config failure matching the AcidCat `ConfigError` schema. */
export interface CliConfigFailure {
  readonly _tag: 'ConfigError';
  readonly code: string;
  readonly message: string;
}

/** Typed schema failure matching the AcidCat `SchemaError` schema. */
export interface CliSchemaFailure {
  readonly _tag: 'SchemaError';
  readonly code: string;
  readonly message: string;
}

/** Typed compile failure matching the AcidCat `CompileFailed` schema. */
export interface CliCompileFailure {
  readonly _tag: 'CompileFailed';
  readonly message: string;
  readonly diagnostics: JsonDiagnostic[];
}

/** The message of a thrown value, without claiming it is an `Error`. */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Extracts the human message of the first `FLM2002` diagnostic, if present. */
export function schemaFailureMessage(diagnostics: readonly Diagnostic[]): string {
  const first = diagnostics.find((diagnostic) => diagnostic.code === 'FLM2002');
  return first?.message ?? 'the GraphQL schema could not be loaded (FLM2002).';
}

/** Maps thrown core config/schema errors into typed AcidCat failures, rethrowing defects. */
export function mapConfigOrSchemaError(error: unknown): CliConfigFailure | CliSchemaFailure {
  if (error instanceof ConfigError) {
    return { _tag: 'ConfigError', code: error.code, message: error.message };
  }
  if (error instanceof SchemaError) {
    return { _tag: 'SchemaError', code: 'FLM2002', message: error.message };
  }
  throw error;
}

/** Maps thrown core config, schema, or compile errors into typed AcidCat failures. */
export function mapCoreError(
  error: unknown,
): CliConfigFailure | CliSchemaFailure | CliCompileFailure {
  if (error instanceof CompileError) {
    const diagnostics = jsonDiagnostics(error.diagnostics);
    const errors = diagnostics.filter((diagnostic) => diagnostic.severity === 'error').length;
    return {
      _tag: 'CompileFailed',
      message: `${errors} error diagnostic(s); nothing was written.`,
      diagnostics,
    };
  }
  return mapConfigOrSchemaError(error);
}
