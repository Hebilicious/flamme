import { spawnSync } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runBin } from './bin-main.js';
import type { CliIo } from './io.js';
import type { RunOptions } from './main.js';

const STATIC_HANDOFF_EXIT_CODE = 125;

function isExecutable(filePath: string): boolean {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export async function runStaticBin(
  argv: readonly string[],
  io: CliIo = {},
  options: RunOptions = {},
): Promise<number> {
  const override = process.env['FLAMME_STATIC_PATH'];
  const nativePath =
    override !== undefined && override.length > 0
      ? override
      : join(fileURLToPath(new URL('..', import.meta.url)), 'native', 'flamme-static');
  if (argv.length === 0 && isExecutable(nativePath)) {
    const result = spawnSync(nativePath, [], { stdio: 'inherit' });
    if (result.error === undefined && result.status !== STATIC_HANDOFF_EXIT_CODE) {
      return result.status ?? 1;
    }
  }
  return runBin(['generate', '--config', 'flamme.config.json', ...argv], io, options);
}
