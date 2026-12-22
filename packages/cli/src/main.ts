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
  /** Aborts a `lsp` or `mcp` session so it settles cleanly. */
  readonly signal?: AbortSignal | undefined;
  /** Input stream for `flamme lsp` or `flamme mcp` (defaults to `process.stdin`). */
  readonly input?: Readable | undefined;
  /** Output stream for `flamme lsp` or `flamme mcp` (defaults to `process.stdout`). */
  readonly output?: Writable | undefined;
}

/** Runs the AcidCat-backed `flamme` CLI with `argv` and returns the process exit code. */
export async function run(
  argv: readonly string[],
  io: CliIo = {},
  options: RunOptions = {},
): Promise<number> {
  const resolved = resolveIo(io);
  const [command, id] = argv.filter((arg) => arg !== '--human' && arg !== '--json');
  const server =
    command === 'mcp' ||
    command === 'lsp' ||
    (command === 'callCapability' && (id === 'mcp.serve' || id === 'lsp.serve'));
  return await runCli(
    flamme,
    {
      name: 'flamme',
      version: cliVersion(),
      context: {
        cwd: resolved.cwd,
        serverSignal: server ? options.signal : undefined,
        input: options.input,
        output: options.output,
      },
      output: flammeCliOutput,
    },
    argv,
    {
      stdout: resolved.stdout,
      stderr: resolved.stderr,
      signal: server ? undefined : options.signal,
    },
  );
}
