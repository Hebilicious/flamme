/**
 * `project.check` (`flamme check`): validate documents and schema without writing
 * generated files, returning a negative AcidCat verdict when any error diagnostic
 * is present.
 */

import { fail, ok, type Result } from '@acid-cat/core-ts';
import { clientsOf, CompileError, generate, isMultiClient } from '@flamme-graphql/core';

import type {
  FailureConfigError,
  FailureSchemaError,
  ProjectCheckInput,
  ProjectCheckOutput,
} from '../acidcatgen/catalog.js';
import { clientScopeOf } from '../client-scope.js';
import { mapConfigOrSchemaError } from '../errors.js';
import { loadProjectConfig } from './project.js';
import { jsonDiagnostics, runDiagnosticsOf } from './report.js';

/** Runs `project.check` and returns its AcidCat outcome. */
export async function executeCheck(
  cwd: string,
  input: ProjectCheckInput,
): Promise<Result<ProjectCheckOutput, FailureConfigError | FailureSchemaError>> {
  try {
    const project = await loadProjectConfig(cwd, input.config);
    const scope = clientScopeOf(project, input.client);
    const result = await generate(scope, { check: true, persisted: input.persisted === true });
    const run = runDiagnosticsOf(result, project);
    const diagnostics = jsonDiagnostics(result.diagnostics, run.rows);
    const hasError = result.diagnostics.some((diagnostic) => diagnostic.severity === 'error');
    const report: ProjectCheckOutput = {
      ok: !hasError,
      documents: result.artifacts.length,
      diagnostics,
      ...(input.client === undefined ? {} : { client: input.client }),
      ...(isMultiClient(project) && input.client === undefined
        ? { clients: clientsOf(project).map((entry) => entry.name) }
        : {}),
    };
    return hasError ? ok(report, { verdict: 'negative' }) : ok(report);
  } catch (error) {
    if (error instanceof CompileError) {
      return ok(
        {
          ok: false,
          documents: 0,
          diagnostics: jsonDiagnostics(error.diagnostics),
          ...(input.client === undefined ? {} : { client: input.client }),
        },
        { verdict: 'negative' },
      );
    }
    return fail(mapConfigOrSchemaError(error));
  }
}
