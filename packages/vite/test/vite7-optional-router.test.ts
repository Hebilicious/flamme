/**
 * Integration tests verifying `@flamme-graphql/vite` loads and compiles documents under Vite 7
 * (`transformWithEsbuild`, no `transformWithOxc`) and without `@flamme-graphql/router` installed.
 */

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

describe('Vite 7 fallback and optional @flamme-graphql/router', () => {
  afterEach(() => {
    vi.doUnmock('vite');
    vi.doUnmock('@flamme-graphql/router/codegen');
    vi.resetModules();
  });

  it('compiles documents and virtual TS modules with transformWithEsbuild when transformWithOxc and @flamme-graphql/router are absent', async () => {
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
        return { code: `/* esbuild */ ${code}` };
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

      const warnings: string[] = [];
      await actions.runBuildStart(state, {
        warn: (message) => warnings.push(message),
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
      expect(loadedRuntime).toContain('/* esbuild */');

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
      expect(loadedArtifact).toContain('/* esbuild */');
      expect(esbuildCalls.length).toBeGreaterThanOrEqual(2);
      expect(esbuildCalls.every((call) => call.options?.loader === 'ts')).toBe(true);
    } finally {
      await project.cleanup();
    }
  });

  it('fails with an actionable error when flammeRoutesPlugin runs without @flamme-graphql/router installed', async () => {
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
      expect(errors.some((entry) => entry.message.includes('@flamme-graphql/router'))).toBe(true);
    } finally {
      await project.cleanup();
    }
  });
});
