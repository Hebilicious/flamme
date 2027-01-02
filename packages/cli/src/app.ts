/**
 * The AcidCat application for `@flamme-graphql/cli`: binds every generated
 * capability declaration in `src/acidcatgen/catalog.ts` to its handler.
 *
 * Handlers import their command module when called, so `--version`, `--help` and
 * `mcp` start without loading `@flamme-graphql/core`.
 */

import type { Readable, Writable } from 'node:stream';

import { capabilitiesFor, defineApp, ok, runMcpStdio, type App } from '@acid-cat/core-ts';

import * as catalog from './acidcatgen/catalog.js';
import { FLAMME_SKILL_NAME, flammeSkill } from './generated/skill-bundle.js';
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
  run: async (input, { context }) => {
    const { executeCheck } = await import('./commands/check.js');
    return await executeCheck(context.cwd, input);
  },
});

/** `project.typecheck` (`flamme typecheck`). */
export const projectTypecheck = capability({
  ...catalog.projectTypecheck,
  run: async (input, { context }) => {
    const { executeTypecheck } = await import('./commands/typecheck.js');
    return await executeTypecheck(context.cwd, input);
  },
});

/** `project.fix` (`flamme fix`). */
export const projectFix = capability({
  ...catalog.projectFix,
  run: async (input, { context }) => {
    const { executeFix } = await import('./commands/fix.js');
    return await executeFix(context.cwd, input);
  },
});

/** `project.generate` (`flamme generate`). */
export const projectGenerate = capability({
  ...catalog.projectGenerate,
  finishAfterCancel: true,
  run: async (input, { context, signal }) => {
    const { executeGenerate } = await import('./commands/generate.js');
    return await executeGenerate(context.cwd, input, signal);
  },
});

/** `document.explain` (`flamme explain`). */
export const documentExplain = capability({
  ...catalog.documentExplain,
  run: async (input, { context }) => {
    const { executeExplain } = await import('./commands/explain.js');
    return await executeExplain(context.cwd, input);
  },
});

/** `document.fixture` (`flamme fixture`). */
export const documentFixture = capability({
  ...catalog.documentFixture,
  run: async (input, { context }) => {
    const { executeFixture } = await import('./commands/fixture.js');
    return await executeFixture(context.cwd, input);
  },
});

/** `fragment.refs` (`flamme refs`). */
export const fragmentRefs = capability({
  ...catalog.fragmentRefs,
  run: async (input, { context }) => {
    const { executeRefs } = await import('./commands/refs.js');
    return await executeRefs(context.cwd, input);
  },
});

/** `schema.usage` (`flamme usage`). */
export const schemaUsage = capability({
  ...catalog.schemaUsage,
  run: async (input, { context }) => {
    const { executeUsage } = await import('./commands/usage.js');
    return await executeUsage(context.cwd, input);
  },
});

/** `schema.impact` (`flamme impact`). */
export const schemaImpact = capability({
  ...catalog.schemaImpact,
  run: async (input, { context }) => {
    const { executeImpact } = await import('./commands/impact.js');
    return await executeImpact(context.cwd, input);
  },
});

/** `operations.diff` (`flamme diff`). */
export const operationsDiff = capability({
  ...catalog.operationsDiff,
  run: async (input, { context }) => {
    const { executeDiff } = await import('./commands/diff.js');
    return await executeDiff(context.cwd, input);
  },
});

/** `project.inspect` (`flamme inspect`). */
export const projectInspect = capability({
  ...catalog.projectInspect,
  run: async (input, { context }) => {
    const { executeInspect } = await import('./commands/inspect.js');
    return await executeInspect(context.cwd, input);
  },
});

/** `project.init` (`flamme init`). */
export const projectInit = capability({
  ...catalog.projectInit,
  run: async (input, { context }) => {
    const { executeInit } = await import('./commands/init.js');
    return await executeInit(context.cwd, input);
  },
});

/** `lsp.serve` (`flamme lsp`). */
export const lspServe = capability({
  ...catalog.lspServe,
  finishAfterCancel: true,
  run: async (input, { context, signal }) => {
    const { executeLsp } = await import('./commands/lsp.js');
    return await executeLsp(
      {
        cwd: context.cwd,
        signal,
        input: context.input,
        output: context.output,
      },
      input,
    );
  },
});

/** `mcp.serve` (`flamme mcp`). */
export const mcpServe = capability({
  ...catalog.mcpServe,
  finishAfterCancel: true,
  run: async (_input, { application, context, signal }) => {
    const output = context.output ?? process.stdout;
    await runMcpStdio(
      application,
      { name: 'flamme', version: cliVersion(), signal },
      {
        input: context.input ?? process.stdin,
        write: (text) => {
          output.write(text);
        },
      },
    );
    return ok(null);
  },
});

/** The Flamme AcidCat application serving both the `cli` and `mcp` targets. */
export const flamme: App<FlammeCliContext> = defineApp<FlammeCliContext>({
  ...catalog.application,
  skills: {
    [FLAMME_SKILL_NAME]: flammeSkill,
  },
  capabilities: [
    documentExplain,
    documentFixture,
    fragmentRefs,
    lspServe,
    mcpServe,
    operationsDiff,
    projectCheck,
    projectFix,
    projectGenerate,
    projectInit,
    projectInspect,
    projectTypecheck,
    schemaImpact,
    schemaUsage,
  ],
});
