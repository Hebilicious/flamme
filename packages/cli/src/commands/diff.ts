/**
 * `operations.diff` (`flamme diff`): read-only diff of current compiled GraphQL
 * operations against a git merge-base (in-memory compile or base `persisted.json`)
 * with static list-cardinality regression detection.
 */

import { fail, ok, type Result } from '@acid-cat/core-ts';
import { GitError, analyzeOperationsDiff } from '@flamme-graphql/core';

import type {
  FailureCompileFailed,
  FailureConfigError,
  FailureGitError,
  FailureSchemaError,
  OperationsDiffInput,
  OperationsDiffOutput,
} from '../acidcatgen/catalog.js';
import { clientScopeOf } from '../client-scope.js';
import { mapCoreError, schemaFailureOf } from '../errors.js';
import { loadProjectConfig } from './project.js';
import { jsonDiagnostics } from './report.js';

/** Runs `operations.diff` and returns its AcidCat outcome (negative verdict when `!report.ok`). */
export async function executeDiff(
  cwd: string,
  input: OperationsDiffInput,
): Promise<
  Result<
    OperationsDiffOutput,
    FailureConfigError | FailureSchemaError | FailureGitError | FailureCompileFailed
  >
> {
  try {
    const project = await loadProjectConfig(cwd, input.config);
    const scope = clientScopeOf(project, input.client);
    const report = await analyzeOperationsDiff(scope, {
      base: input.base,
      markdown: input.markdown,
      failOn: input.failOn,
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
    const payload: OperationsDiffOutput = {
      ok: report.ok,
      baseRef: report.baseRef,
      mergeBase: report.mergeBase,
      baseSource: report.baseSource,
      failOn: report.failOn,
      ...(report.client === undefined ? {} : { client: report.client }),
      summary: report.summary,
      operations: report.operations,
      ...(report.markdown === undefined ? {} : { markdown: report.markdown }),
      diagnostics,
    };
    return report.ok ? ok(payload) : ok(payload, { verdict: 'negative' });
  } catch (error) {
    if (error instanceof GitError) {
      return fail({ _tag: 'GitError', code: error.code, message: error.message });
    }
    return fail(mapCoreError(error));
  }
}
