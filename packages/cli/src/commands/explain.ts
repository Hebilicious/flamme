/**
 * `document.explain` (`flamme explain`): read-only compiler inspection of one
 * operation or fragment.
 */

import { fail, ok, type Result } from '@acid-cat/core-ts';
import { explainDocumentOf } from '@flamme-graphql/core';

import type {
  DocumentExplainInput,
  DocumentExplainOutput,
  FailureCompileFailed,
  FailureConfigError,
  FailureNotFound,
  FailureSchemaError,
} from '../acidcatgen/catalog.js';
import { clientScopeOf } from '../client-scope.js';
import { mapCoreError, schemaFailureOf } from '../errors.js';
import { loadProjectConfig } from './project.js';
import { jsonDiagnostics } from './report.js';

/** Runs `document.explain` and returns its AcidCat outcome. */
export async function executeExplain(
  cwd: string,
  input: DocumentExplainInput,
): Promise<
  Result<
    DocumentExplainOutput,
    FailureConfigError | FailureSchemaError | FailureCompileFailed | FailureNotFound
  >
> {
  try {
    const project = await loadProjectConfig(cwd, input.config);
    const scope = clientScopeOf(project, input.client);
    const isFragment = input.fragment === true;
    const result = await explainDocumentOf(scope, input.name, { fragment: isFragment });
    const diagnostics = jsonDiagnostics(result.diagnostics);
    const schemaFailure = schemaFailureOf(result.diagnostics);
    if (schemaFailure !== undefined) {
      return fail(schemaFailure);
    }
    const errors = result.diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
    if (errors.length > 0) {
      return fail({
        _tag: 'CompileFailed',
        message: `${errors.length} error diagnostic(s).`,
        diagnostics,
      });
    }
    if (result.explanation === undefined) {
      return fail({
        _tag: 'NotFound',
        kind: isFragment ? 'fragment' : 'document',
        name: input.name,
        available: [...result.names],
      });
    }
    return ok({
      document: result.explanation,
      diagnostics,
      ...(input.client === undefined ? {} : { client: input.client }),
    });
  } catch (error) {
    return fail(mapCoreError(error));
  }
}
