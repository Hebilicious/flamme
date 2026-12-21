/**
 * `document.explain` (`flamme explain`): read-only compiler inspection of one
 * operation or fragment.
 */

import { fail, ok, type Result } from '@acid-cat/core-ts';
import {
  explainDocumentOf,
  type DocumentExplanation as CoreDocumentExplanation,
  type ExplainSelection as CoreExplainSelection,
} from '@flamme-graphql/core';

import type {
  DocumentExplainInput,
  DocumentExplainOutput,
  DocumentExplanation,
  ExplainSelection,
  FailureCompileFailed,
  FailureConfigError,
  FailureNotFound,
  FailureSchemaError,
} from '../acidcatgen/catalog.js';
import { clientScopeOf } from '../client-scope.js';
import { mapCoreError, schemaFailureOf } from '../errors.js';
import { loadProjectConfig } from './project.js';
import { jsonDiagnostics } from './report.js';

/** Converts a core selection row into the AcidCat `ExplainSelection` shape. */
function toSelection(row: CoreExplainSelection): ExplainSelection {
  const { arguments: args, loading, list, pagination, fields, ...rest } = row;
  return {
    ...rest,
    ...(args === undefined ? {} : { arguments: { ...args } }),
    ...(loading === undefined ? {} : { loading: { ...loading } }),
    ...(list === undefined ? {} : { list: { ...list } }),
    ...(pagination === undefined ? {} : { pagination: { ...pagination } }),
    ...(fields === undefined ? {} : { fields: fields.map(toSelection) }),
  };
}

/** Converts a core explanation into the AcidCat `DocumentExplanation` shape. */
function toExplanation(explanation: CoreDocumentExplanation): DocumentExplanation {
  const { selection, refetch, ...rest } = explanation;
  return {
    ...rest,
    selection: selection.map(toSelection),
    ...(refetch === undefined ? {} : { refetch: { ...refetch } }),
  };
}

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
      document: toExplanation(result.explanation),
      diagnostics,
      ...(input.client === undefined ? {} : { client: input.client }),
    });
  } catch (error) {
    return fail(mapCoreError(error));
  }
}
