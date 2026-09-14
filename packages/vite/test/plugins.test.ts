/**
 * The `flamme()` host seam (`docs/plugins.md`).
 *
 * `flamme()` is not a fixed pair of plugins: anything registered through
 * `options.plugins` may contribute a compiler plugin, a Vite plugin, or both. The
 * compiler half joins the resolved config's `plugins` (so it runs in every codegen
 * pass, and in a `flamme generate` of the same config file), and the Vite half is
 * appended to the array `flamme()` returns.
 */

import { createCompilerHost, definePlugin, resolveConfig } from '@flamme/core';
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

describe('flammeRoutesPlugin', () => {
  it('lets a planning failure fail the run, unless onError is ignore', async () => {
    // A `runtimeDir` that is a file, not a directory: the plugin cannot write the
    // route table, which is the planning failure the host's error contract covers.
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'blocked', content: 'not a directory\n' },
      { path: 'src/pages/index.vue', content: '<template><p>home</p></template>\n' },
    ]);
    try {
      const config = resolveConfig(
        { schemaPath: './schema.graphql', include: ['src/**/*'], runtimeDir: './blocked' },
        project.dir,
      );
      // the host's own context: the plugin contract receives a `PluginContext`
      const context = createCompilerHost(config).context;

      expect(() => {
        flammeRoutesPlugin().afterEmit?.(context);
      }).toThrow();
      expect(() => {
        flammeRoutesPlugin({ onError: 'ignore' }).afterEmit?.(context);
      }).not.toThrow();
    } finally {
      await project.cleanup();
    }
  });
});
