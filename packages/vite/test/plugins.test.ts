/**
 * The `flamme()` host seam (`apps/docs/content/plugins.md`).
 *
 * `flamme()` is not a fixed pair of plugins: anything registered through
 * `options.plugins` may contribute a compiler plugin, a Vite plugin, or both. The
 * compiler half joins the resolved config's `plugins` (so it runs in every codegen
 * pass, and in a `flamme generate` of the same config file), and the Vite half is
 * appended to the array `flamme()` returns.
 */

import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import {
  CompileError,
  generate,
  resolveConfig,
  definePlugin,
  type CompilerPlugin,
  type ResolvedConfig,
} from '@flamme/core';
import { describe, expect, it } from 'vitest';
import type { Plugin } from 'vite';

import {
  CODEGEN_PLUGIN_NAME,
  TRANSFORM_PLUGIN_NAME,
  createPluginState,
  flamme,
  flammeRoutesPlugin,
  runBuildStart,
  runConfig,
  runConfigResolved,
} from '../src/index.js';
import { loadProjectConfig } from '../src/options.js';
import { FIXTURE_CONFIG, FIXTURE_SCHEMA, createTempProject } from './helpers/fixtures.js';

/** A resolved-config stand-in with the fields `configResolved` reads. */
function resolvedConfig(root: string, plugins: readonly string[]) {
  return {
    root,
    command: 'build' as const,
    isProduction: true,
    plugins: plugins.map((name) => ({ name })),
    logger: { warn: () => undefined, info: () => undefined },
  };
}

/** A plugin-context stand-in with the members `buildStart` touches. */
function pluginContext() {
  return {
    warn: () => undefined,
    error: (message: string): never => {
      throw new Error(message);
    },
    addWatchFile: () => undefined,
    getModuleIds: () => [][Symbol.iterator](),
  };
}

describe('a throwing config hook', () => {
  /** A config file that loads, whose one plugin throws in `config`. */
  const BROKEN_CONFIG = `export default {
  schema: './schema.graphql',
  plugins: [{ name: 'broken-config', config() { throw new Error('kaboom') } }],
};
`;

  it('surfaces as FLM2005 naming the plugin, not as a missing config file', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'flamme.config.ts', content: BROKEN_CONFIG },
    ]);
    try {
      const failure = await loadProjectConfig(project.dir, {}).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(CompileError);
      const diagnostics = failure instanceof CompileError ? failure.diagnostics : [];
      expect(diagnostics.map((entry) => entry.code)).toEqual(['FLM2005']);
      expect(diagnostics[0]?.message).toContain('broken-config');
      expect(diagnostics[0]?.message).toContain('config');
      expect(diagnostics[0]?.message).toContain('kaboom');

      // and the plugin path keeps it: the config file exists, so "No flamme.config.ts could be
      // loaded" would send the reader to the wrong place
      const state = createPluginState({});
      await runConfig(state, { root: project.dir });
      const error = await runConfigResolved(state, resolvedConfig(project.dir, [])).catch(
        (thrown: unknown) => thrown,
      );
      expect(error).toBeInstanceOf(CompileError);
      const message = error instanceof Error ? error.message : '';
      expect(message).toContain('FLM2005');
      expect(message).toContain('broken-config');
      expect(message).not.toContain('No flamme.config.ts');
    } finally {
      await project.cleanup();
    }
  });
});

describe('the flamme() plugin host', () => {
  it('returns the two built-ins, then the contributed Vite plugins', () => {
    expect(flamme().map((plugin) => plugin.name)).toEqual([
      TRANSFORM_PLUGIN_NAME,
      CODEGEN_PLUGIN_NAME,
    ]);

    const contributed: Plugin = { name: 'contributed:vite' };
    const returned = flamme({
      plugins: [
        { name: 'contributing-host-plugin', vite: contributed },
        { name: 'compiler-only', compiler: definePlugin({ name: 'compiler-only' }) },
      ],
    });
    expect(returned.map((plugin) => plugin.name)).toEqual([
      TRANSFORM_PLUGIN_NAME,
      CODEGEN_PLUGIN_NAME,
      'contributed:vite',
    ]);
    expect(returned[2]).toBe(contributed);
  });

  it('registers a contributed compiler plugin in the config and runs it in the pass', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'flamme.config.ts', content: FIXTURE_CONFIG },
      { path: 'src/Info.gql', content: 'query Info { species(id: 1) { id name } }\n' },
    ]);
    try {
      const state = createPluginState({
        plugins: [
          {
            name: 'contributing-host-plugin',
            compiler: definePlugin({
              name: 'host:extra',
              beforeEmit: (context) => {
                context.emit.add('host/extra.ts', '// from the host plugin\n');
              },
            }),
          },
        ],
      });
      await runConfig(state, { root: project.dir });
      expect(state.config?.plugins.map((plugin) => plugin.name)).toEqual(['host:extra']);

      await runConfigResolved(state, resolvedConfig(project.dir, [CODEGEN_PLUGIN_NAME]));
      await runBuildStart(state, pluginContext());

      expect(await project.read('.flamme/host/extra.ts')).toBe('// from the host plugin\n');
      expect(await project.exists('.flamme/artifacts/Info.ts')).toBe(true);
    } finally {
      await project.cleanup();
    }
  });
});

/** A project whose page tree has one retired named document (`FLM3007`). */
const WARNED_FILES = [
  { path: 'schema.graphql', content: FIXTURE_SCHEMA },
  { path: 'src/pages/index.vue', content: '<template><p>home</p></template>\n' },
  { path: 'src/pages/index/+page.types.gql', content: 'query Types { favorites { id } }\n' },
];

/** The resolved config of {@link WARNED_FILES}, with the plugin under test. */
function warnedConfig(project: { readonly dir: string }, plugin: CompilerPlugin): ResolvedConfig {
  // a narrow include: the compiler never names the retired spelling, so the warning can only come
  // from the planner's own walk of the pages directory
  return resolveConfig(
    { schemaPath: './schema.graphql', include: ['src/**/*.vue'], plugins: [plugin] },
    project.dir,
  );
}

describe('flammeRoutesPlugin', () => {
  it('reports the planner warnings as warnings, and still writes the route table, by default', async () => {
    const project = await createTempProject(WARNED_FILES);
    try {
      const config = warnedConfig(project, flammeRoutesPlugin());
      const result = await generate(config);

      const warning = result.diagnostics.find((entry) => entry.code === 'FLM3007');
      expect(warning?.severity).toBe('warning');
      expect(warning?.location.file).toBe('src/pages/index/+page.types.gql');
      expect(result.diagnostics.some((entry) => entry.severity === 'error')).toBe(false);
      expect(result.written).toContain('routes.ts');
      await expect(project.read('.flamme/routes.ts')).resolves.toContain('export const records');
    } finally {
      await project.cleanup();
    }
  });

  it('reports the same warning under onError: report', async () => {
    const project = await createTempProject(WARNED_FILES);
    try {
      const config = warnedConfig(project, flammeRoutesPlugin({ onError: 'report' }));
      const result = await generate(config);

      expect(result.diagnostics.map((entry) => entry.code)).toContain('FLM3007');
      expect(result.diagnostics.some((entry) => entry.severity === 'error')).toBe(false);
      expect(result.written).toContain('routes.ts');
    } finally {
      await project.cleanup();
    }
  });

  it('fails the run with the planner warnings as errors under onError: fail', async () => {
    const project = await createTempProject(WARNED_FILES);
    try {
      const config = warnedConfig(project, flammeRoutesPlugin({ onError: 'fail' }));
      const result = await generate(config);

      const warning = result.diagnostics.find((entry) => entry.code === 'FLM3007');
      expect(warning?.severity).toBe('error');
      expect(result.written).toEqual([]);
      await expect(project.exists('.flamme/routes.ts')).resolves.toBe(false);
    } finally {
      await project.cleanup();
    }
  });

  it('reports nothing under onError: ignore', async () => {
    const project = await createTempProject(WARNED_FILES);
    try {
      const config = warnedConfig(project, flammeRoutesPlugin({ onError: 'ignore' }));
      const result = await generate(config);

      expect(result.diagnostics).toEqual([]);
      expect(result.written).toContain('routes.ts');
      await expect(project.read('.flamme/routes.ts')).resolves.toContain('export const records');
    } finally {
      await project.cleanup();
    }
  });

  it('shows the planner warnings in check mode too, without failing the run', async () => {
    const project = await createTempProject(WARNED_FILES);
    try {
      const config = warnedConfig(project, flammeRoutesPlugin());
      const result = await generate(config, { check: true });

      const warning = result.diagnostics.find((entry) => entry.code === 'FLM3007');
      expect(warning?.severity).toBe('warning');
      expect(result.written).toEqual([]);
      await expect(project.exists('.flamme/routes.ts')).resolves.toBe(false);
    } finally {
      await project.cleanup();
    }
  });

  it('fails check mode under onError: fail', async () => {
    const project = await createTempProject(WARNED_FILES);
    try {
      const config = warnedConfig(project, flammeRoutesPlugin({ onError: 'fail' }));
      const result = await generate(config, { check: true });

      expect(result.diagnostics.map((entry) => entry.code)).toContain('FLM3007');
      expect(result.diagnostics.some((entry) => entry.severity === 'error')).toBe(true);
      expect(result.written).toEqual([]);
    } finally {
      await project.cleanup();
    }
  });

  it('reports a planner warning once in the Vite pass when the plugin is registered', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'flamme.config.ts', content: FIXTURE_CONFIG },
      { path: 'src/pages/index.vue', content: '<template><p>home</p></template>\n' },
      { path: 'src/pages/index/+page.types.gql', content: 'query Types { favorites { id } }\n' },
    ]);
    try {
      const state = createPluginState({
        plugins: [{ name: 'routes', compiler: flammeRoutesPlugin() }],
      });
      await runConfig(state, { root: project.dir });
      await runConfigResolved(state, resolvedConfig(project.dir, [CODEGEN_PLUGIN_NAME]));

      // only the codegen pass: `configResolved` plans and reports the same finding on its own
      const warnings: string[] = [];
      const context = { ...pluginContext(), warn: (message: string) => warnings.push(message) };
      await runBuildStart(state, context);

      const reported = warnings.filter((message) => message.includes('FLM3007'));
      expect(reported).toHaveLength(1);
      expect(reported[0]).toContain('warning FLM3007');
    } finally {
      await project.cleanup();
    }
  });

  it('writes both route modules or neither', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'src/pages/index.vue', content: '<template><p>home</p></template>\n' },
    ]);
    try {
      const config = warnedConfig(project, flammeRoutesPlugin());
      const first = await generate(config);
      expect(first.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
      expect(first.written).toContain('routes.ts');
      expect(first.written).toContain('auto-routes.ts');
      expect(await project.read('.flamme/routes.ts')).not.toContain("name: 'about'");

      // a new page changes `routes.ts`, and the shim's own write is blocked by a directory
      await project.write('src/pages/about.vue', '<template><p>about</p></template>\n');
      await rm(join(config.runtimeDir, 'auto-routes.ts'), { force: true });
      await mkdir(join(config.runtimeDir, 'auto-routes.ts'), { recursive: true });

      const second = await generate(config);
      expect(second.diagnostics.map((entry) => entry.code)).toContain('FLM2003');
      expect(second.written).toEqual([]);
      // neither module is half of the new tree: the rollback removed the new `routes.ts`
      await expect(project.read('.flamme/routes.ts')).rejects.toThrow(Error);
    } finally {
      await project.cleanup();
    }
  });
});
