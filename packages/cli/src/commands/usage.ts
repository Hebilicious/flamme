/**
 * `schema.usage` (`flamme usage`): read-only schema-coordinate usage index and
 * optional same-client Query root-field overlap report.
 */

import { fail, ok, type Result } from '@acid-cat/core-ts';
import { analyzeSchemaUsage } from '@flamme-graphql/core';

import type {
  FailureCompileFailed,
  FailureConfigError,
  FailureNotFound,
  FailureSchemaError,
  SchemaUsageInput,
  SchemaUsageOutput,
} from '../acidcatgen/catalog.js';
import { clientScopeOf } from '../client-scope.js';
import { mapCoreError, schemaFailureOf } from '../errors.js';
import { loadProjectConfig } from './project.js';
import { jsonDiagnostics } from './report.js';

/** Runs `schema.usage` and returns its AcidCat outcome. */
export async function executeUsage(
  cwd: string,
  input: SchemaUsageInput,
): Promise<
  Result<
    SchemaUsageOutput,
    FailureConfigError | FailureSchemaError | FailureCompileFailed | FailureNotFound
  >
> {
  try {
    const project = await loadProjectConfig(cwd, input.config);
    const scope = clientScopeOf(project, input.client);
    const report = await analyzeSchemaUsage(scope, {
      type: input.type,
      unused: input.unused,
      overlaps: input.overlaps,
      client: input.client,
    });
    const diagnostics = jsonDiagnostics(report.diagnostics, project);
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
    if (!report.typeFilterMatched && input.type !== undefined) {
      return fail({
        _tag: 'NotFound',
        kind: 'type',
        name: input.type,
        available: [...report.availableTypes],
      });
    }
    return ok({
      ...(report.client === undefined ? {} : { client: report.client }),
      ...(report.clients === undefined ? {} : { clients: report.clients }),
      documents: report.documents,
      unusedOnly: report.unusedOnly,
      ...(report.unusedNote === undefined ? {} : { unusedNote: report.unusedNote }),
      entries: report.entries,
      ...(report.overlaps === undefined ? {} : { overlaps: report.overlaps }),
      diagnostics,
    });
  } catch (error) {
    return fail(mapCoreError(error));
  }
}
