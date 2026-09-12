#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { runBin } from './bin-main.js';

// Run only when this file is the process entry point, so importing the shim
// (tests, embedders) is side-effect free. `realpathSync` keeps the comparison
// true when the executable is reached through a `node_modules/.bin` symlink.
const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runBin(process.argv.slice(2));
}
