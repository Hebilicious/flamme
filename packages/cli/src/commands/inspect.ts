/**
 * `project.inspect` (`flamme inspect --capabilities`): on-demand attribution of
 * enabled and pruned `FLAMME_CAP_*` runtime capabilities.
 */

import { fail, ok, type Result } from '@acid-cat/core-ts';
import { inspectRuntimeCapabilities } from '@flamme-graphql/core';

import type {
  FailureCompileFailed,
  FailureConfigError,
  FailureSchemaError,
  ProjectInspectInput,
  ProjectInspectOutput,
} from '../acidcatgen/catalog.js';
import { clientScopeOf } from '../client-scope.js';
import { mapCoreError, schemaFailureOf } from '../errors.js';
import { loadProjectConfig } from './project.js';
import { jsonDiagnostics } from './report.js';

/** Runs `project.inspect` and returns its AcidCat outcome. */
export async function executeInspect(
  cwd: string,
  input: ProjectInspectInput,
): Promise<
  Result<ProjectInspectOutput, FailureConfigError | FailureSchemaError | FailureCompileFailed>
> {
  try {
    const project = await loadProjectConfig(cwd, input.config);
    const scope = clientScopeOf(project, input.client);
    const report = await inspectRuntimeCapabilities(scope);
    const diagnostics = jsonDiagnostics(report.diagnostics);
    const schemaFailure = schemaFailureOf(report.diagnostics);
    if (schemaFailure !== undefined) {
      return fail(schemaFailure);
    }
    const errors = report.diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
    if (errors.length > 0) {
      return fail({
        _tag: 'CompileFailed',
        message: `${errors.length} error diagnostic(s).`,
        diagnostics,
      });
    }
    return ok({
      usesVirtualRuntime: report.usesVirtualRuntime,
      ...(report.virtualRuntimeFile === undefined
        ? {}
        : { virtualRuntimeFile: report.virtualRuntimeFile }),
      enabledCount: report.enabledCount,
      prunedCount: report.prunedCount,
      capabilities: [...report.capabilities],
      diagnostics,
      ...(input.client === undefined ? {} : { client: input.client }),
    });
  } catch (error) {
    return fail(mapCoreError(error));
  }
}
