#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';

import { tryFastGenerate } from './fast-generate.js';
import { ignoreBrokenPipes } from './pipe.js';

async function runCli(): Promise<void> {
  ignoreBrokenPipes();
  const argv = process.argv.slice(2);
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
