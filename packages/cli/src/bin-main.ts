/**
 * Executable body for the `flamme` binary, split out of `bin.ts` so `bin.ts`
 * can stay CommonJS for the `tryFastGenerate` hot path and load this ESM entry
 * on demand.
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
