/**
 * Programmatic CLI entry point over AcidCat's `runCli`.
 */

import type { Readable, Writable } from 'node:stream';

import { runCli } from '@acid-cat/core-ts';

import { flamme } from './app.js';
import { flammeCliOutput } from './human.js';
import { resolveIo, type CliIo } from './io.js';
import { cliVersion } from './version.js';

/** Optional behaviour of a programmatic run; supports cancellation and stdio streams. */
export interface RunOptions {
  /** Cancels the call. A running `lsp` or `mcp` handler can finish cleanly. */
  readonly signal?: AbortSignal | undefined;
  /** Input stream for `flamme lsp` or `flamme mcp` (defaults to `process.stdin`). */
  readonly input?: Readable | undefined;
  /** Output stream for `flamme lsp` or `flamme mcp` (defaults to `process.stdout`). */
  readonly output?: Writable | undefined;
}

/** Expands `-p` / `-p=<path>` shorthand to `--project` for `flamme typecheck`. */
function normalizeCliArgv(argv: readonly string[]): readonly string[] {
  if (argv[0] !== 'typecheck') {
    return argv;
  }
  const normalized: string[] = [];
  for (const arg of argv) {
    if (arg === '-p') {
      normalized.push('--project');
    } else if (arg.startsWith('-p=')) {
      normalized.push(`--project=${arg.slice(3)}`);
    } else {
      normalized.push(arg);
    }
  }
  return normalized;
}

/** Runs the AcidCat-backed `flamme` CLI with `argv` and returns the process exit code. */
export async function run(
  argv: readonly string[],
  io: CliIo = {},
  options: RunOptions = {},
): Promise<number> {
  const resolved = resolveIo(io);
  return await runCli(
    flamme,
    {
      name: 'flamme',
      version: cliVersion(),
      context: {
        cwd: resolved.cwd,
        input: options.input,
        output: options.output,
      },
      output: flammeCliOutput,
    },
    normalizeCliArgv(argv),
    {
      stdout: resolved.stdout,
      stderr: resolved.stderr,
      signal: options.signal,
    },
  );
}
