/**
 * `houdini-vue check`: the generate pipeline in check mode, which writes
 * nothing and reports every diagnostic.
 */

import { generate } from '@houdini-vue/core';

import type { ExitCode } from '../exit-codes.js';
import type { ResolvedIo } from '../io.js';
import { reportResult } from './report.js';
import { loadProjectConfig } from './project.js';

/** Everything `check` needs from the parsed command line. */
export interface CheckContext {
  /** Resolved output sinks and working directory. */
  readonly io: ResolvedIo;
  /** Explicit `--config` path, if any. */
  readonly configFile: string | undefined;
}

/** Runs `houdini-vue check` and returns its exit code. */
export async function runCheck(context: CheckContext): Promise<ExitCode> {
  const config = await loadProjectConfig(context.io, context.configFile);
  const result = await generate(config, { check: true });
  return reportResult(result, config, context.io, 'check', false);
}
