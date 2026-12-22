#!/usr/bin/env node
import { enableCompileCache } from 'node:module';

import { ignoreBrokenPipes } from './pipe.js';

function runCliProcess(): void {
  ignoreBrokenPipes();
  enableCompileCache();
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Node loads the sibling ESM bin-main module
  const { runProcess } = require('../bin-main.js') as {
    readonly runProcess: (args: readonly string[]) => void;
  };
  runProcess(process.argv.slice(2));
}

if (typeof __filename === 'string' && require.main === module) {
  runCliProcess();
}
