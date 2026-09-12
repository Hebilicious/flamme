/**
 * Project setup shared by the commands: finding and loading
 * `houdini-vue.config.ts` through `@houdini-vue/core`.
 */

import { existsSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';

import { ConfigError, loadConfig, type ResolvedConfig } from '@houdini-vue/core';

import type { ResolvedIo } from '../io.js';

/**
 * Loads the project config for `io.cwd`. An explicit `--config` path that does
 * not exist is reported as `HV2001` naming that path, rather than as a generic
 * "no config file found".
 *
 * The project directory is the directory of the **resolved config file**, not
 * `io.cwd`: `generate --config <other project>` must generate the project the
 * file belongs to, with every relative `schemaPath`, `include` and `runtimeDir`
 * resolved beside it. `io.cwd` only decides how a relative `--config` is found.
 *
 * Every config-file failure is reported as `HV2001`: `spec/spec.md` §10.5 makes
 * exit code 2 a config/usage error and names `HV2001` for it, while core's
 * internal `HV2004` covers the Vize seam (§10.3). A schema failure (`HV2002`,
 * exit 3) passes through untouched.
 */
export async function loadProjectConfig(
  io: ResolvedIo,
  configFile: string | undefined,
): Promise<ResolvedConfig> {
  try {
    return await loadConfigFor(io, configFile);
  } catch (error) {
    if (error instanceof ConfigError && error.code !== 'HV2002') {
      throw new ConfigError('HV2001', error.message);
    }
    throw error;
  }
}

/** The actual lookup; {@link loadProjectConfig} normalises its error code. */
async function loadConfigFor(
  io: ResolvedIo,
  configFile: string | undefined,
): Promise<ResolvedConfig> {
  if (configFile === undefined) {
    return loadConfig(io.cwd);
  }
  const absolute = isAbsolute(configFile) ? configFile : resolve(io.cwd, configFile);
  if (!existsSync(absolute)) {
    throw new ConfigError('HV2001', `config file not found: ${configFile}`);
  }
  return loadConfig(dirname(absolute), { configFile: absolute });
}
