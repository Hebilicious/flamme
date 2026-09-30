#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { runBin } from './bin-main.js';
import { ignoreBrokenPipes } from './pipe.js';

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  ignoreBrokenPipes();
  process.exitCode = await runBin(process.argv.slice(2));
}
