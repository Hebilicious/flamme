/**
 * `flamme check`: the generate pipeline in check mode, which writes
 * nothing and reports every diagnostic.
 *
 * Three additive modes: `--json` prints the diagnostics as a JSON array instead of
 * the human `file:line:col  FLMxxxx  message` lines (the human format is
 * untouched without the flag), `--persisted` additionally fails when a committed
 * `<runtimeDir>/<client>/persisted.json` is missing or stale, and `--client <name>`
 * checks one client of a multi-client project.
 */

import { generate } from '@flamme/core';

import { clientScopeOf } from '../client-scope.js';
import type { ExitCode } from '../exit-codes.js';
import type { ResolvedIo } from '../io.js';
import { reportJson, reportResult, runDiagnosticsOf } from './report.js';
import { loadProjectConfig } from './project.js';

/** Everything `check` needs from the parsed command line. */
export interface CheckContext {
  /** Resolved output sinks and working directory. */
  readonly io: ResolvedIo;
  /** Explicit `--config` path, if any. */
  readonly configFile: string | undefined;
  /** `--json`: machine-readable diagnostics instead of the human lines. */
  readonly json: boolean;
  /** `--persisted`: report `FLM1025` when the committed manifest is stale. */
  readonly persisted: boolean;
  /** `--client <name>`: check one client of a multi-client project only. */
  readonly client: string | undefined;
}

/** Runs `flamme check` and returns its exit code. */
export async function runCheck(context: CheckContext): Promise<ExitCode> {
  const project = await loadProjectConfig(context.io, context.configFile);
  // The client's own config is what compiles: its schema, its globs, its generated directory. The
  // project config stays the reporting scope, because ownership (`FLM2006`/`FLM2007`) and the
  // declared client list are project-level facts a narrowed config no longer carries.
  const scope = clientScopeOf(project, context.client);
  const result = await generate(scope, { check: true, persisted: context.persisted });
  const run = runDiagnosticsOf(result, project);
  if (context.json) {
    return reportJson(result, context.io, run);
  }
  return reportResult(result, project, context.io, 'check', false, context.client, run);
}
