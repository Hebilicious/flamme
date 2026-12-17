/**
 * Static launcher body for `flamme-static`.
 *
 * Resolves a local native `flamme-static` binary relative to this package (or
 * `FLAMME_STATIC_PATH`) when invoked with no arguments, propagates its exit code
 * unless it returns `125` (hand-off), and otherwise runs the regular CLI
 * `generate --config flamme.config.json` in-process.
 */

import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { accessSync, constants, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runBin } from './bin-main.js';
import type { CliIo } from './io.js';
import type { RunOptions } from './main.js';

/** Exit code returned by the native static binary to request a full CLI run. */
export const STATIC_HANDOFF_EXIT_CODE = 125;

/** Injectable seam for testing `runStaticBin` without spawning real processes. */
export interface StaticBinOptions extends RunOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly platform?: NodeJS.Platform;
  readonly packageRoot?: string;
  readonly isExecutable?: (filePath: string) => boolean;
  readonly spawnNative?: (filePath: string) => Pick<SpawnSyncReturns<Buffer>, 'status' | 'error'>;
}

/** True when `filePath` exists and can be executed on `platform`. */
export function isExecutableFile(
  filePath: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (!existsSync(filePath)) {
    return false;
  }
  if (platform === 'win32') {
    return true;
  }
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Resolves the candidate native static binary path from env or package root. */
export function resolveStaticBinaryPath(
  packageRoot: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  const override = env['FLAMME_STATIC_PATH'];
  if (override !== undefined && override.length > 0) {
    return override;
  }
  const binaryName = platform === 'win32' ? 'flamme-static.exe' : 'flamme-static';
  return join(packageRoot, 'native', binaryName);
}

/** Runs `flamme-static`, using the native fast path when eligible and falling back cleanly to `runBin`. */
export async function runStaticBin(
  argv: readonly string[],
  io: CliIo = {},
  options: StaticBinOptions = {},
): Promise<number> {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const packageRoot = options.packageRoot ?? fileURLToPath(new URL('..', import.meta.url));
  const nativePath = resolveStaticBinaryPath(packageRoot, env, platform);
  const checkExecutable =
    options.isExecutable ?? ((candidate: string) => isExecutableFile(candidate, platform));

  if (argv.length === 0 && checkExecutable(nativePath)) {
    const runNative =
      options.spawnNative ??
      ((candidate: string) => spawnSync(candidate, [], { stdio: 'inherit' }));
    const result = runNative(nativePath);
    if (result.error === undefined && result.status !== STATIC_HANDOFF_EXIT_CODE) {
      return result.status ?? 1;
    }
  }

  return runBin(['generate', '--config', 'flamme.config.json', ...argv], io, options);
}
