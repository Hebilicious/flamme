#!/usr/bin/env node
import { writeSync } from 'node:fs';

import { tryFastGenerate } from './fast-generate.js';
import { ignoreBrokenPipes, isBrokenPipe } from './pipe.js';

function writeListing(text: string): void {
  const bytes = Buffer.from(text);
  let written = 0;
  if (process.platform !== 'win32') {
    try {
      written = writeSync(1, bytes);
    } catch (error) {
      if (isBrokenPipe(error)) {
        return;
      }
      if (!(error instanceof Error) || Reflect.get(error, 'code') !== 'EAGAIN') {
        throw error;
      }
    }
  }
  if (written < bytes.length) {
    ignoreBrokenPipes();
    process.stdout.write(bytes.subarray(written));
  }
}

async function runCli(): Promise<void> {
  const argv = process.argv.slice(2);
  const fastCode = tryFastGenerate(argv, { writeStdout: writeListing });
  if (fastCode !== undefined) {
    process.exitCode = fastCode;
    return;
  }
  ignoreBrokenPipes();
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Node 22 loads the sibling ESM bin-main module
  const { runBin } = require('../bin-main.js') as {
    readonly runBin: (args: readonly string[]) => Promise<number>;
  };
  process.exitCode = await runBin(process.argv.slice(2));
}

if (typeof __filename === 'string' && require.main === module) {
  void runCli();
}
