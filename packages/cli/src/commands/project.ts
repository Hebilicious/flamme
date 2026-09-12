/**
 * Project setup shared by the commands: finding and loading
 * `houdini-vue.config.ts` through `@houdini-vue/core`.
 */

import { existsSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';

import { ConfigError, loadConfig, type ResolvedConfig } from '@houdini-vue/core';

import type { ResolvedIo } from '../io.js';

/**
 * Loads the project config for `io.cwd`. An explicit `--config` path that does
 * not exist is reported as `HV2004` naming that path, rather than as a generic
 * "no config file found".
 */
export async function loadProjectConfig(
  io: ResolvedIo,
  configFile: string | undefined,
): Promise<ResolvedConfig> {
  if (configFile === undefined) {
    return loadConfig(io.cwd);
  }
  const absolute = isAbsolute(configFile) ? configFile : resolve(io.cwd, configFile);
  if (!existsSync(absolute)) {
    throw new ConfigError('HV2004', `config file not found: ${configFile}`);
  }
  return loadConfig(io.cwd, { configFile });
}
