/**
 * Executable body for the `flamme` binary, split out of `bin.ts` so `bin.ts`
 * can enable Node's compile cache before this entry and its imports load.
 */

import { cliMain } from '@acid-cat/core-ts';

import { flamme } from './app.js';
import { flammeCliOutput } from './human.js';
import { cliVersion } from './version.js';

/** Runs the CLI as the live process entry point (with `SIGINT` handling and TTY pretty JSON). */
export function runProcess(argv: readonly string[]): void {
  cliMain(
    flamme,
    {
      name: 'flamme',
      version: cliVersion(),
      context: { cwd: process.cwd() },
      output: flammeCliOutput,
    },
    argv,
  );
}
