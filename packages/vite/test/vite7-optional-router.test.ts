/**
 * Integration tests verifying `@flamme-graphql/vite` loads and compiles documents under Vite 7
 * (`transformWithEsbuild`, no `transformWithOxc`) and without `@flamme-graphql/router` installed.
 */

import { rm } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createTempProject } from './helpers/fixtures.js';

const SCHEMA = `
type Query {
  ping: String!
}
`;

const QUERY = `query Ping { ping }`;

function missingRouterError(): NodeJS.ErrnoException {
  const error: NodeJS.ErrnoException = new Error(
    "Cannot find package '@flamme-graphql/router' imported from @flamme-graphql/vite",
  );
  error.code = 'ERR_MODULE_NOT_FOUND';
  return error;
}

async function expectResolvedMissingRouter(message: string): Promise<void> {
  vi.resetModules();
  vi.doMock('@flamme-graphql/router/codegen', () => {
    const error: NodeJS.ErrnoException = new Error(message);
    error.code = 'ERR_MODULE_NOT_FOUND';
    throw error;
  });
  const { tryLoadRouterCodegen } = await import('../src/router-codegen.js');
  await expect(tryLoadRouterCodegen()).resolves.toBeUndefined();
}

describe('Vite 7 fallback and optional @flamme-graphql/router', () => {
  afterEach(() => {
    vi.doUnmock('vite');
    vi.doUnmock('@flamme-graphql/router/codegen');
    vi.resetModules();
  });

  it('compiles documents and virtual TS modules into stripped JS with transformWithEsbuild when transformWithOxc and @flamme-graphql/router are absent', async () => {
    const esbuildCalls: Array<{
      readonly filename: string;
      readonly options: { readonly loader?: string } | undefined;
    }> = [];

    vi.resetModules();
    vi.doMock('vite', () => ({
      transformWithEsbuild: async (
        code: string,
        filename: string,
        options?: { readonly loader?: string },
      ) => {
        esbuildCalls.push({ filename, options });
        return { code: stripTypeScriptTypes(code, { mode: 'strip' }) };
      },
    }));
    vi.doMock('@flamme-graphql/router/codegen', () => {
      throw missingRouterError();
    });

    const project = await createTempProject([
      { path: 'schema.graphql', content: SCHEMA },
      { path: 'src/Ping.gql', content: QUERY },
      {
        path: 'flamme.config.ts',
        content: `export default { schemaPath: './schema.graphql', include: ['src/**/*.gql'] };`,
      },
    ]);

    try {
      const vitePluginEntry = await import('../src/index.js');
      const actions = await import('../src/actions.js');

      expect(typeof vitePluginEntry.flamme).toBe('function');

      const state = actions.createPluginState({ virtual: true });
      await actions.runConfig(state, { root: project.dir });
      await actions.runConfigResolved(state, {
        root: project.dir,
        command: 'build',
        isProduction: true,
        plugins: [],
        logger: { info: () => undefined, warn: () => undefined },
      });

      await actions.runBuildStart(state, {
        warn: () => undefined,
        error: (message) => {
          throw new Error(message);
        },
      });

      expect(state.index.byName('Ping')).toBeDefined();

      const runtimeId = actions.runResolveId(state, 'virtual:flamme/runtime');
      expect(runtimeId).toBe('\0flamme:runtime.ts');
      const loadedRuntime = await actions.runLoad(
        state,
        {
          warn: () => undefined,
          error: (message) => {
            throw new Error(message);
          },
          addWatchFile: () => undefined,
        },
        runtimeId ?? '',
      );
      expect(loadedRuntime).toContain('export const cacheKeys');
      expect(loadedRuntime).not.toContain('import type');

      const artifactId = actions.runResolveId(state, '$flamme/artifacts/Ping');
      expect(artifactId).toBe('\0flamme:mem:artifacts/Ping.ts');
      const loadedArtifact = await actions.runLoad(
        state,
        {
          warn: () => undefined,
          error: (message) => {
            throw new Error(message);
          },
          addWatchFile: () => undefined,
        },
        artifactId ?? '',
      );
      expect(loadedArtifact).toMatchObject({ map: null, moduleSideEffects: false });
      const artifactCode =
        typeof loadedArtifact === 'object' && loadedArtifact !== null
          ? loadedArtifact.code
          : loadedArtifact;
      expect(artifactCode).toContain('export default');
      expect(artifactCode).not.toContain('import type');
      expect(esbuildCalls.length).toBeGreaterThanOrEqual(2);
      expect(esbuildCalls.every((call) => call.options?.loader === 'ts')).toBe(true);
    } finally {
      await project.cleanup();
    }
  });

  it('propagates missing transitive dependency errors from inside @flamme-graphql/router instead of silently disabling routing', async () => {
    vi.resetModules();
    vi.doMock('@flamme-graphql/router/codegen', () => {
      const error: NodeJS.ErrnoException = new Error(
        "Cannot find package 'graphql' imported from /app/node_modules/@flamme-graphql/router/dist/codegen.js",
      );
      error.code = 'ERR_MODULE_NOT_FOUND';
      throw error;
    });

    const { tryLoadRouterCodegen } = await import('../src/router-codegen.js');
    const caught: unknown = await tryLoadRouterCodegen().then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(caught).toBeInstanceOf(Error);
    const cause: unknown =
      typeof caught === 'object' && caught !== null ? Reflect.get(caught, 'cause') : undefined;
    expect(cause instanceof Error ? cause.message : '').toContain("Cannot find package 'graphql'");
  });

  it('treats resolved-path ERR_MODULE_NOT_FOUND for @flamme-graphql/router as absent, propagates broken internal chunks, and skips loading router when pagesDir is absent', async () => {
    await expectResolvedMissingRouter(
      "Cannot find module '/app/node_modules/@flamme-graphql/router/dist/codegen.js' imported from /app/node_modules/@flamme-graphql/vite/dist/router-codegen.js",
    );
    await expectResolvedMissingRouter(
      "Cannot find module 'C:\\app\\node_modules\\@flamme-graphql\\router\\dist\\codegen.js'",
    );

    vi.resetModules();
    vi.doMock('@flamme-graphql/router/codegen', () => {
      const error: NodeJS.ErrnoException = new Error(
        "Cannot find module '/app/node_modules/@flamme-graphql/router/dist/internal-chunk.js' imported from /app/node_modules/@flamme-graphql/router/dist/codegen.js",
      );
      error.code = 'ERR_MODULE_NOT_FOUND';
      throw error;
    });
    const { tryLoadRouterCodegen } = await import('../src/router-codegen.js');
    const caught: unknown = await tryLoadRouterCodegen().then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(caught).toBeInstanceOf(Error);
    const cause: unknown =
      typeof caught === 'object' && caught !== null ? Reflect.get(caught, 'cause') : undefined;
    expect(cause instanceof Error ? cause.message : '').toContain('internal-chunk.js');

    vi.resetModules();
    vi.doMock('@flamme-graphql/router/codegen', () => {
      throw new Error('router codegen must not load when pagesDir is absent');
    });

    const project = await createTempProject([
      { path: 'schema.graphql', content: SCHEMA },
      { path: 'src/Ping.gql', content: QUERY },
      {
        path: 'flamme.config.ts',
        content: `export default { schemaPath: './schema.graphql', include: ['src/**/*.gql'] };`,
      },
    ]);

    try {
      const actions = await import('../src/actions.js');
      const state = actions.createPluginState({ virtual: false });
      await actions.runConfig(state, { root: project.dir });
      await actions.runConfigResolved(state, {
        root: project.dir,
        command: 'build',
        isProduction: true,
        plugins: [],
        logger: { info: () => undefined, warn: () => undefined },
      });
      await actions.runBuildStart(state, {
        warn: () => undefined,
        error: (message) => {
          throw new Error(message);
        },
      });
      expect(state.index.byName('Ping')).toBeDefined();
    } finally {
      await project.cleanup();
    }
  });

  it('clears stale generated route tables when pagesDir is removed after initial generation', async () => {
    vi.resetModules();
    const project = await createTempProject([
      { path: 'schema.graphql', content: SCHEMA },
      { path: 'src/pages/index/+page.vue', content: '<template><p>home</p></template>\n' },
      { path: 'src/pages/index/+page.gql', content: QUERY },
      {
        path: 'flamme.config.ts',
        content: `export default { schemaPath: './schema.graphql', include: ['src/**/*.{vue,gql}'] };`,
      },
    ]);

    try {
      const { loadConfig } = await import('@flamme-graphql/core');
      const { runCodegen } = await import('../src/codegen.js');
      const { writeRoutes } = await import('../src/routes.js');
      const config = await loadConfig(project.dir);

      const first = await runCodegen({ config });
      await writeRoutes(first.routes, config.runtimeDir);
      expect(await project.read('.flamme/routes.ts')).toContain('src/pages/index/+page.vue');
      expect(await project.exists('.flamme/records/index.ts')).toBe(true);

      await rm(join(project.dir, 'src/pages'), { recursive: true, force: true });
      const second = await runCodegen({ config });
      await writeRoutes(second.routes, config.runtimeDir);
      const updatedRoutes = await project.read('.flamme/routes.ts');
      expect(updatedRoutes).not.toContain('src/pages/index/+page.vue');
      expect(await project.exists('.flamme/records/index.ts')).toBe(false);
      expect(second.routes.plan.routes).toEqual([]);

      await rm(config.runtimeDir, { recursive: true, force: true });
      const actions = await import('../src/actions.js');
      const state = actions.createPluginState({ virtual: true });
      await actions.runConfig(state, { root: project.dir });
      await actions.runConfigResolved(state, {
        root: project.dir,
        command: 'build',
        isProduction: true,
        plugins: [],
        logger: { info: () => undefined, warn: () => undefined },
      });
      state.emittedFiles.set('routes.ts', 'stale');
      state.emittedFiles.set('records/index.ts', 'stale');
      await actions.runBuildStart(state, {
        warn: () => undefined,
        error: (message) => {
          throw new Error(message);
        },
      });
      expect(state.emittedFiles.has('routes.ts')).toBe(false);
      expect(state.emittedFiles.has('records/index.ts')).toBe(false);
    } finally {
      await project.cleanup();
    }
  });

  it('fails with installation guidance when flammeRoutesPlugin runs without @flamme-graphql/router installed', async () => {
    vi.resetModules();
    vi.doMock('@flamme-graphql/router/codegen', () => {
      throw missingRouterError();
    });

    const project = await createTempProject([
      { path: 'schema.graphql', content: SCHEMA },
      { path: 'src/Ping.gql', content: QUERY },
    ]);

    try {
      const { generate, resolveConfig } = await import('@flamme-graphql/core');
      const { flammeRoutesPlugin } = await import('../src/index.js');
      const config = resolveConfig(
        {
          schemaPath: './schema.graphql',
          include: ['src/**/*.gql'],
          plugins: [flammeRoutesPlugin()],
        },
        project.dir,
      );

      const result = await generate(config, { memory: true });
      const errors = result.diagnostics.filter((entry) => entry.severity === 'error');
      expect(
        errors.some((entry) => entry.message.includes('pnpm add @flamme-graphql/router')),
      ).toBe(true);
    } finally {
      await project.cleanup();
    }
  });
});
