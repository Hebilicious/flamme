/**
 * Shared error helpers for mapping core exceptions into typed AcidCat failures.
 */

import { CompileError, ConfigError, SchemaError, type Diagnostic } from '@flamme-graphql/core';

import type {
  FailureCompileFailed,
  FailureConfigError,
  FailureSchemaError,
} from './acidcatgen/catalog.js';
import { jsonDiagnostics } from './commands/report.js';

/** The message of a thrown value, without claiming it is an `Error`. */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Returns a typed `SchemaError` failure when the diagnostics include `FLM2002`. */
export function schemaFailureOf(
  diagnostics: readonly Diagnostic[],
): FailureSchemaError | undefined {
  const first = diagnostics.find((diagnostic) => diagnostic.code === 'FLM2002');
  return first === undefined
    ? undefined
    : { _tag: 'SchemaError', code: 'FLM2002', message: first.message };
}

/** Maps thrown core config/schema errors into typed AcidCat failures, rethrowing defects. */
export function mapConfigOrSchemaError(error: unknown): FailureConfigError | FailureSchemaError {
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
): FailureConfigError | FailureSchemaError | FailureCompileFailed {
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
