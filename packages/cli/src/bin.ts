#!/usr/bin/env node
import { writeSync } from 'node:fs';
import { enableCompileCache } from 'node:module';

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

function runCliProcess(): void {
  const argv = process.argv.slice(2);
  const fastCode = tryFastGenerate(argv, {
    writeStdout: writeListing,
    pretty: process.stdout.isTTY,
  });
  if (fastCode !== undefined) {
    process.exitCode = fastCode;
    return;
  }
  ignoreBrokenPipes();
  enableCompileCache();
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Node loads the sibling ESM bin-main module
  const { runProcess } = require('../bin-main.js') as {
    readonly runProcess: (args: readonly string[]) => void;
  };
  runProcess(argv);
}

if (typeof __filename === 'string' && require.main === module) {
  runCliProcess();
}
