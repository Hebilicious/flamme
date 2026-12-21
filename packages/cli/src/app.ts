/**
 * The AcidCat application for `@flamme-graphql/cli`: binds every generated
 * capability declaration in `src/acidcatgen/catalog.ts` to its handler.
 */

import type { Readable, Writable } from 'node:stream';

import {
  callFailure,
  capabilitiesFor,
  defineApp,
  ok,
  runMcpStdio,
  type App,
  type McpStdioIo,
} from '@acid-cat/core-ts';

import * as catalog from './acidcatgen/catalog.js';
import { executeCheck } from './commands/check.js';
import { executeExplain } from './commands/explain.js';
import { executeGenerate } from './commands/generate.js';
import { executeInit } from './commands/init.js';
import { executeLsp } from './commands/lsp.js';
import { executeRefs } from './commands/refs.js';
import { cliVersion } from './version.js';

/** Runtime context supplied to every Flamme CLI and MCP capability handler. */
export interface FlammeCliContext {
  /** Working directory for config lookup and relative paths. */
  readonly cwd: string;
  /** Optional input stream for `flamme lsp` and `flamme mcp` (defaults to `process.stdin`). */
  readonly input?: Readable | undefined;
  /** Optional output stream for `flamme lsp` and `flamme mcp` (defaults to `process.stdout`). */
  readonly output?: Writable | undefined;
}

const capability = capabilitiesFor<FlammeCliContext>();

/** `project.check` (`flamme check`). */
export const projectCheck = capability({
  ...catalog.projectCheck,
  run: (input, { context }) => executeCheck(context.cwd, input),
});

/** `project.generate` (`flamme generate`). */
export const projectGenerate = capability({
  ...catalog.projectGenerate,
  run: (input, { context }) => executeGenerate(context.cwd, input),
});

/** `document.explain` (`flamme explain`). */
export const documentExplain = capability({
  ...catalog.documentExplain,
  run: (input, { context }) => executeExplain(context.cwd, input),
});

/** `fragment.refs` (`flamme refs`). */
export const fragmentRefs = capability({
  ...catalog.fragmentRefs,
  run: (input, { context }) => executeRefs(context.cwd, input),
});

/** `project.init` (`flamme init`). */
export const projectInit = capability({
  ...catalog.projectInit,
  run: (input, { context }) => executeInit(context.cwd, input),
});

/** `lsp.serve` (`flamme lsp`). */
export const lspServe = capability({
  ...catalog.lspServe,
  finishAfterCancel: true,
  run: (input, { context, signal }) =>
    executeLsp(
      {
        cwd: context.cwd,
        signal,
        input: context.input,
        output: context.output,
      },
      input,
    ),
});

/** `mcp.serve` (`flamme mcp`). */
export const mcpServe = capability({
  ...catalog.mcpServe,
  finishAfterCancel: true,
  run: async (_input, { application, context, signal }) => {
    if (signal.aborted) {
      return callFailure('cancelled', 'The call was cancelled.');
    }
    const stdinStream = context.input ?? process.stdin;
    const stdoutStream = context.output ?? process.stdout;
    const onAbort = (): void => {
      stdinStream.destroy();
    };
    signal.addEventListener('abort', onAbort, { once: true });
    const mcpIo: McpStdioIo = {
      input: stdinStream,
      write: (text: string) => {
        stdoutStream.write(text);
      },
    };
    try {
      await runMcpStdio(
        application,
        {
          name: 'flamme',
          version: cliVersion(),
        },
        mcpIo,
      );
    } catch (error) {
      if (!signal.aborted) {
        throw error;
      }
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
    if (signal.aborted) {
      return callFailure('cancelled', 'The call was cancelled.');
    }
    return ok(null);
  },
});

/** The Flamme AcidCat application serving both the `cli` and `mcp` targets. */
export const flamme: App<FlammeCliContext> = defineApp<FlammeCliContext>({
  ...catalog.application,
  capabilities: [
    documentExplain,
    fragmentRefs,
    lspServe,
    mcpServe,
    projectCheck,
    projectGenerate,
    projectInit,
  ],
});
