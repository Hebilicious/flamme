/**
 * `project.typecheck` (`flamme typecheck`): runs TypeScript 7.1 `--noEmit`
 * diagnostics and default-on `FLM1079` selected-but-unread fragment field
 * warnings in one shared `typescript/async` session.
 */

import { fail, ok, type Result } from '@acid-cat/core-ts';
import { findConfigFile } from '@flamme-graphql/core';

import type {
  Diagnostic as CatalogDiagnostic,
  FailureConfigError,
  FailureSchemaError,
  FailureTypeScriptUnavailable,
  ProjectTypecheckInput,
  ProjectTypecheckOutput,
  TsDiagnostic,
  UnreadFieldsSummary,
} from '../acidcatgen/catalog.js';
import { clientScopeOf } from '../client-scope.js';
import { mapConfigOrSchemaError } from '../errors.js';
import { loadProjectConfig } from './project.js';
import { openTs7Session, TypeScriptUnavailableError } from '../typecheck/ts7-adapter.js';
import { analyzeUnreadFragmentFields } from '../typecheck/unread-fields.js';

/** Runs `project.typecheck` and returns its AcidCat outcome. */
export async function executeTypecheck(
  cwd: string,
  input: ProjectTypecheckInput,
): Promise<
  Result<
    ProjectTypecheckOutput,
    FailureConfigError | FailureSchemaError | FailureTypeScriptUnavailable
  >
> {
  const failOn = input.failOn ?? 'error';
  const runTsDiagnostics = input.unreadFieldsOnly !== true;
  const runUnreadFields = input.noUnreadFields !== true;
  const includeKeys = input.includeKeys === true;

  if (!runTsDiagnostics && !runUnreadFields) {
    return fail({
      _tag: 'ConfigError',
      code: 'FLM2001',
      message: 'Cannot combine --no-unread-fields with --unread-fields-only.',
    });
  }

  let session;
  try {
    session = await openTs7Session(cwd, input.project);
  } catch (error) {
    if (error instanceof TypeScriptUnavailableError) {
      return fail({
        _tag: 'TypeScriptUnavailable',
        code: error.code,
        message: error.message,
      });
    }
    throw error;
  }

  try {
    const tsDiagnostics: readonly TsDiagnostic[] = runTsDiagnostics
      ? await session.collectDiagnostics()
      : [];

    let unreadDiagnostics: readonly CatalogDiagnostic[] = [];
    let unreadSummary: UnreadFieldsSummary = {
      enabled: false,
      skipped: true,
      skipReason: 'Disabled via --no-unread-fields.',
      fragmentsAnalyzed: 0,
      fragmentsSkipped: 0,
      warnings: 0,
      suppressed: 0,
    };

    if (runUnreadFields) {
      const hasFlammeConfig = input.config !== undefined || findConfigFile(cwd) !== undefined;
      if (!hasFlammeConfig) {
        unreadSummary = {
          enabled: true,
          skipped: true,
          skipReason: 'No flamme.config.ts found in workspace.',
          fragmentsAnalyzed: 0,
          fragmentsSkipped: 0,
          warnings: 0,
          suppressed: 0,
        };
      } else {
        const project = await loadProjectConfig(cwd, input.config);
        const scope = clientScopeOf(project, input.client);
        const unreadResult = await analyzeUnreadFragmentFields({
          cwd,
          config: scope,
          session,
          includeKeys,
          client: input.client,
        });
        unreadDiagnostics = unreadResult.diagnostics;
        unreadSummary = unreadResult.summary;
        if (
          input.unreadFieldsOnly === true &&
          unreadSummary.skipped &&
          unreadSummary.fragmentsSkipped > 0 &&
          !session.hasVueContentMapper
        ) {
          return fail({
            _tag: 'TypeScriptUnavailable',
            code: 'FLM2016',
            message:
              unreadSummary.skipReason ?? 'No tsconfig in this run configures @vue/content-mapper.',
          });
        }
      }
    }

    const tsErrors = tsDiagnostics.filter((diag) => diag.category === 'error').length;
    const flammeErrors = unreadDiagnostics.filter((diag) => diag.severity === 'error').length;
    const warningCount =
      tsDiagnostics.filter((diag) => diag.category === 'warning').length +
      unreadDiagnostics.filter((diag) => diag.severity === 'warning').length;

    const failed = tsErrors > 0 || flammeErrors > 0 || (failOn === 'warning' && warningCount > 0);

    const report: ProjectTypecheckOutput = {
      ok: !failed,
      failOn,
      projects: session.projects.map((entry) => entry.relativeTsconfigPath),
      tsDiagnostics: [...tsDiagnostics],
      diagnostics: [...unreadDiagnostics],
      unreadFields: unreadSummary,
      ...(input.client === undefined ? {} : { client: input.client }),
    };

    return failed ? ok(report, { verdict: 'negative' }) : ok(report);
  } catch (error) {
    if (error instanceof TypeScriptUnavailableError) {
      return fail({
        _tag: 'TypeScriptUnavailable',
        code: error.code,
        message: error.message,
      });
    }
    return fail(mapConfigOrSchemaError(error));
  } finally {
    await session.close();
  }
}
