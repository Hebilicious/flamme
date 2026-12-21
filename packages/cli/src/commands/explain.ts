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
import { mapCoreError, schemaFailureMessage } from '../errors.js';
import { loadProjectConfig } from './project.js';
import { hasSchemaFailure, jsonDiagnostics } from './report.js';

/** Converts a core selection row into a mutable catalog selection object. */
function toSelection(row: CoreExplainSelection): ExplainSelection {
  return {
    key: row.key,
    kind: row.kind,
    type: row.type,
    modifiers: row.modifiers,
    visible: row.visible,
    nullable: row.nullable,
    ...(row.isKey === undefined ? {} : { isKey: row.isKey }),
    ...(row.fragment === undefined ? {} : { fragment: row.fragment }),
    ...(row.inlined === undefined ? {} : { inlined: row.inlined }),
    ...(row.arguments === undefined ? {} : { arguments: { ...row.arguments } }),
    ...(row.loading === undefined ? {} : { loading: { ...row.loading } }),
    ...(row.list === undefined ? {} : { list: { ...row.list } }),
    ...(row.pagination === undefined ? {} : { pagination: { ...row.pagination } }),
    ...(row.updates === undefined ? {} : { updates: [...row.updates] }),
    ...(row.fields === undefined ? {} : { fields: row.fields.map(toSelection) }),
  };
}

/** Converts a core explanation into the AcidCat `DocumentExplanation` shape. */
function toExplanation(explanation: CoreDocumentExplanation): DocumentExplanation {
  return {
    name: explanation.name,
    kind: explanation.kind,
    rootType: explanation.rootType,
    hash: explanation.hash,
    source: explanation.source,
    raw: explanation.raw,
    selection: explanation.selection.map(toSelection),
    keys: explanation.keys.map((entry) => ({
      path: [...entry.path],
      type: entry.type,
      fields: [...entry.fields],
      injected: entry.injected,
    })),
    ...(explanation.loading === undefined ? {} : { loading: explanation.loading }),
    ...(explanation.policy === undefined ? {} : { policy: explanation.policy }),
    ...(explanation.partial === undefined ? {} : { partial: explanation.partial }),
    lists: explanation.lists.map((entry) => ({
      name: entry.name,
      type: entry.type,
      connection: entry.connection,
    })),
    paginated: explanation.paginated.map((path) => [...path]),
    ...(explanation.refetch === undefined ? {} : { refetch: { ...explanation.refetch } }),
    variables: explanation.variables.map((entry) => ({
      name: entry.name,
      type: entry.type,
      hasDefault: entry.hasDefault,
    })),
    types: [...explanation.types],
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
    if (hasSchemaFailure(result.diagnostics)) {
      return fail({
        _tag: 'SchemaError',
        code: 'FLM2002',
        message: schemaFailureMessage(result.diagnostics),
      });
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
