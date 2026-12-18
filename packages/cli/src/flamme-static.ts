#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { runStaticBin } from './flamme-static-main.js';
import { ignoreBrokenPipes } from './pipe.js';

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  ignoreBrokenPipes();
  process.exitCode = await runStaticBin(process.argv.slice(2));
}
