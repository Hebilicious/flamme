/**
 * `schema.impact` (`flamme impact`): read-only schema-to-schema impact analysis
 * across workspace source documents and deployed `persisted.json` manifests.
 */

import { fail, ok, type Result } from '@acid-cat/core-ts';
import { ManifestError, analyzeSchemaImpact } from '@flamme-graphql/core';

import type {
  FailureConfigError,
  FailureManifestError,
  FailureSchemaError,
  SchemaImpactInput,
  SchemaImpactOutput,
} from '../acidcatgen/catalog.js';
import { clientScopeOf } from '../client-scope.js';
import { mapConfigOrSchemaError, schemaFailureOf } from '../errors.js';
import { loadProjectConfig } from './project.js';
import { jsonDiagnostics } from './report.js';

/** Runs `schema.impact` and returns its AcidCat outcome (negative verdict when `!report.ok`). */
export async function executeImpact(
  cwd: string,
  input: SchemaImpactInput,
): Promise<
  Result<SchemaImpactOutput, FailureConfigError | FailureSchemaError | FailureManifestError>
> {
  try {
    const project = await loadProjectConfig(cwd, input.config);
    const scope = clientScopeOf(project, input.client);
    const report = await analyzeSchemaImpact(scope, {
      nextSchema: input.nextSchema,
      manifests: input.manifest,
      failOn: input.failOn,
      client: input.client,
      cwd,
    });
    const schemaFailure = schemaFailureOf(report.diagnostics);
    if (schemaFailure !== undefined) {
      return fail(schemaFailure);
    }
    const payload: SchemaImpactOutput = {
      ok: report.ok,
      failOn: report.failOn,
      ...(report.client === undefined ? {} : { client: report.client }),
      summary: report.summary,
      changes: report.changes,
      diagnostics: jsonDiagnostics(report.diagnostics, project),
    };
    return report.ok ? ok(payload) : ok(payload, { verdict: 'negative' });
  } catch (error) {
    if (error instanceof ManifestError) {
      return fail({ _tag: 'ManifestError', code: error.code, message: error.message });
    }
    return fail(mapConfigOrSchemaError(error));
  }
}
