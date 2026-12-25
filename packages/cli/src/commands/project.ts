/**
 * Project setup shared by the commands: finding and loading
 * `flamme.config.ts` through `@flamme-graphql/core`.
 */

import { existsSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';

import {
  CompileError,
  ConfigError,
  hasErrors,
  loadConfig,
  type Diagnostic,
  type ResolvedConfig,
} from '@flamme-graphql/core';

/**
 * Loads the project config for `cwd`. An explicit `--config` path that does
 * not exist is reported as `FLM2001` naming that path.
 */
export async function loadProjectConfig(
  cwd: string,
  configFile: string | undefined,
): Promise<ResolvedConfig> {
  try {
    return await loadConfigFor(cwd, configFile);
  } catch (error) {
    if (error instanceof ConfigError) {
      throw new ConfigError('FLM2001', error.message);
    }
    throw error;
  }
}

/** The actual lookup; {@link loadProjectConfig} normalises its error code. */
async function loadConfigFor(cwd: string, configFile: string | undefined): Promise<ResolvedConfig> {
  const diagnostics: Diagnostic[] = [];
  let config: ResolvedConfig;
  if (configFile === undefined) {
    config = await loadConfig(cwd, { diagnostics });
  } else {
    const absolute = isAbsolute(configFile) ? configFile : resolve(cwd, configFile);
    if (!existsSync(absolute)) {
      throw new ConfigError('FLM2001', `config file not found: ${configFile}`);
    }
    config = await loadConfig(dirname(absolute), { configFile: absolute, diagnostics });
  }
  if (hasErrors(diagnostics)) {
    throw new CompileError(diagnostics);
  }
  return config;
}
