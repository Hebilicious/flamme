/**
 * `fragment.refs` (`flamme refs`): reverse spread index for a GraphQL fragment.
 */

import { fail, ok, type Result } from '@acid-cat/core-ts';
import { findReferences } from '@flamme-graphql/core';

import type {
  FailureCompileFailed,
  FailureConfigError,
  FailureNotFound,
  FailureSchemaError,
  FragmentRefsInput,
  FragmentRefsOutput,
} from '../acidcatgen/catalog.js';
import { clientScopeOf } from '../client-scope.js';
import { mapCoreError, schemaFailureMessage } from '../errors.js';
import { loadProjectConfig } from './project.js';
import { hasSchemaFailure, jsonDiagnostics } from './report.js';

/** Runs `fragment.refs` and returns its AcidCat outcome. */
export async function executeRefs(
  cwd: string,
  input: FragmentRefsInput,
): Promise<
  Result<
    FragmentRefsOutput,
    FailureConfigError | FailureSchemaError | FailureCompileFailed | FailureNotFound
  >
> {
  try {
    const project = await loadProjectConfig(cwd, input.config);
    const scope = clientScopeOf(project, input.client);
    const result = await findReferences(scope, input.fragment);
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
    if (result.definition === undefined) {
      return fail({
        _tag: 'NotFound',
        kind: 'fragment',
        name: input.fragment,
        available: [],
      });
    }
    return ok({
      fragment: result.fragment,
      definition: {
        file: result.definition.file,
        line: result.definition.line,
        column: result.definition.column,
        onType: result.definition.onType,
      },
      references: result.references.map((entry) => ({
        document: entry.document,
        kind: entry.kind,
        file: entry.file,
        line: entry.line,
        column: entry.column,
      })),
      diagnostics,
      ...(input.client === undefined ? {} : { client: input.client }),
    });
  } catch (error) {
    return fail(mapCoreError(error));
  }
}
