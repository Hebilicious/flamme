#!/usr/bin/env node
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

import { tryFastGenerate } from './fast-generate.js';

function ignoreBrokenPipes(): void {
  for (const stream of [process.stdout, process.stderr]) {
    stream.on('error', (error: unknown) => {
      if (typeof error !== 'object' || error === null || Reflect.get(error, 'code') !== 'EPIPE') {
        throw error;
      }
    });
  }
}

async function runCli(): Promise<void> {
  ignoreBrokenPipes();
  const argv = process.argv.slice(2);
  if (argv.length === 1 && (argv[0] === '--version' || argv[0] === '-v')) {
    const manifest: unknown = JSON.parse(
      readFileSync(join(__dirname, '../../package.json'), 'utf8'),
    );
    const version: unknown =
      typeof manifest === 'object' && manifest !== null
        ? Reflect.get(manifest, 'version')
        : undefined;
    if (typeof version === 'string' && version.length > 0) {
      process.stdout.write(`${version}\n`);
      process.exitCode = 0;
      return;
    }
  }
  const fastCode = tryFastGenerate(argv);
  if (fastCode !== undefined) {
    process.exitCode = fastCode;
    return;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Node 22 loads the sibling ESM bin-main module
  const { runBin } = createRequire(__filename)('../bin-main.js') as {
    readonly runBin: (args: readonly string[]) => Promise<number>;
  };
  process.exitCode = await runBin(process.argv.slice(2));
}

const invoked = process.argv[1];
if (
  invoked !== undefined &&
  typeof __filename === 'string' &&
  realpathSync(invoked) === realpathSync(__filename)
) {
  void runCli();
}
