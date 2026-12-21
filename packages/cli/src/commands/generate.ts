/**
 * `project.generate` (`flamme generate`): load config, compile documents, and
 * write generated artifacts or declarations.
 */

import { rm } from 'node:fs/promises';
import { join, relative } from 'node:path';

import { fail, ok, type Result } from '@acid-cat/core-ts';
import {
  CompileError,
  ConfigError,
  createDiagnostic,
  emitDeclarations,
  generate,
  runtimeDirRelative,
  toPosix,
  type Diagnostic,
  type ResolvedConfig,
} from '@flamme-graphql/core';

import type {
  FailureCompileFailed,
  FailureConfigError,
  FailureSchemaError,
  ProjectGenerateInput,
  ProjectGenerateOutput,
} from '../acidcatgen/catalog.js';
import { assertClientName } from '../client-scope.js';
import { errorText, mapCoreError, schemaFailureMessage } from '../errors.js';
import { loadProjectConfig } from './project.js';
import { hasSchemaFailure, jsonDiagnostics, runDiagnosticsOf } from './report.js';

/** True when a diagnostic reports a failure to write the generated tree (`FLM2003`). */
function isWriteFailure(diagnostic: Diagnostic): boolean {
  return diagnostic.code === 'FLM2003';
}

/** Deletes the generated directory for `--force`, refusing to leave the project root. */
async function clearRuntimeDir(config: ResolvedConfig): Promise<void> {
  const relativeDir = toPosix(relative(config.projectDir, config.runtimeDir));
  if (relativeDir === '' || relativeDir.startsWith('..')) {
    throw new ConfigError(
      'FLM2001',
      `refusing to --force a runtimeDir outside the project directory: "${config.runtimeDir}"`,
    );
  }
  try {
    await rm(config.runtimeDir, { recursive: true, force: true });
  } catch (error) {
    throw new CompileError([
      createDiagnostic({
        code: 'FLM2003',
        severity: 'error',
        message: `cannot clear ${relativeDir}: ${errorText(error)}`,
        location: { file: 'flamme.config.ts', line: 1, column: 1, length: 1 },
      }),
    ]);
  }
}

/** Runs `project.generate` and returns its AcidCat outcome. */
export async function executeGenerate(
  cwd: string,
  input: ProjectGenerateInput,
): Promise<
  Result<ProjectGenerateOutput, FailureConfigError | FailureSchemaError | FailureCompileFailed>
> {
  try {
    const config = await loadProjectConfig(cwd, input.config);
    assertClientName(config, input.client);
    if (input.force === true) {
      await clearRuntimeDir(config);
    }
    if (input.declarations === true) {
      const decls = await emitDeclarations(config);
      return ok({
        written: [...decls.written],
        declarations: true,
        diagnostics: [],
      });
    }
    const result = await generate(config, { update: true, persisted: input.persisted === true });
    const run = runDiagnosticsOf(result, config);
    const diagnostics = jsonDiagnostics(result.diagnostics, run.rows);
    if (hasSchemaFailure(result.diagnostics)) {
      return fail({
        _tag: 'SchemaError',
        code: 'FLM2002',
        message: schemaFailureMessage(result.diagnostics),
      });
    }
    const errors = result.diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
    if (errors.length > 0) {
      let detail = 'nothing was written.';
      if (result.written.length > 0) {
        detail = 'the generated tree was written, but a plugin failed afterwards.';
      } else if (result.diagnostics.some(isWriteFailure)) {
        detail = 'the generated tree may be incomplete.';
      }
      return fail({
        _tag: 'CompileFailed',
        message: `${errors.length} error diagnostic(s); ${detail}`,
        diagnostics,
      });
    }
    const directory = runtimeDirRelative(config);
    return ok({
      written: result.written.map((file) => toPosix(join(directory, file))),
      diagnostics,
    });
  } catch (error) {
    return fail(mapCoreError(error));
  }
}
