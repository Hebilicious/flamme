import { rm } from 'node:fs/promises';
import { join } from 'node:path';

import { CompileError } from '@houdini-vue/core';
import { describe, expect, it } from 'vitest';

import {
  CODEGEN_PLUGIN_NAME,
  MANIFEST_RESOLVED_ID,
  VizeSeamError,
  blockVirtualId,
  createArtifactIndex,
  createPluginState,
  formatCompileError,
  formatDiagnosticList,
  runCodegen,
  indexFromManifest,
  isOwnWrite,
  registerBlocks,
  runBuildEnd,
  runBuildStart,
  runConfig,
  runConfigResolved,
  runConfigureServer,
  runHotUpdate,
  runLoad,
  runResolveId,
  runTransform,
  type PluginState,
} from '../src/index.js';
import type { DevServerLike, PluginContextLike } from '../src/context.js';

import {
  FIXTURE_CONFIG,
  FIXTURE_SCHEMA,
  createTempProject,
} from './helpers/fixtures.js';

/** A plugin-context stand-in that records warnings and watches. */
function context() {
  const warnings: string[] = [];
  const watched: string[] = [];
  return {
    warnings,
    watched,
    warn: (message: string) => {
      warnings.push(message);
    },
    error: (message: string): never => {
      throw new Error(message);
    },
    addWatchFile: (id: string) => {
      watched.push(id);
    },
    getModuleIds: () => [][Symbol.iterator](),
  } satisfies PluginContextLike & { warnings: string[]; watched: string[] };
}

/** A dev-server stand-in that can hold module-graph nodes. */
function fakeServer(modules: Map<string, ReadonlySet<unknown>> = new Map()) {
  const sent: unknown[] = [];
  const invalidated: unknown[] = [];
  return {
    sent,
    invalidated,
    server: {
      watcher: { on: () => undefined },
      moduleGraph: {
        invalidateModule: (module: unknown) => {
          invalidated.push(module);
        },
        getModulesByFile: (file: string) => modules.get(file),
      },
      ws: {
        send: (payload: unknown) => {
          sent.push(payload);
        },
      },
    } satisfies DevServerLike,
  };
}

/** Creates a state with the config/analyzer hooks already run. */
async function stateFor(
  root: string,
  options: Parameters<typeof createPluginState>[0] = { config: { schema: './schema.graphql' } },
  command: 'build' | 'serve' = 'build',
): Promise<PluginState> {
  const state = createPluginState(options);
  await runConfig(state, { root });
  await runConfigResolved(state, {
    root,
    command,
    isProduction: command === 'build',
    plugins: [{ name: CODEGEN_PLUGIN_NAME }],
    logger: { warn: () => undefined, info: () => undefined },
  });
  return state;
}

/** The files every edge-case project starts from. */
const BASE_FILES = [
  { path: 'schema.graphql', content: FIXTURE_SCHEMA },
  { path: 'houdini-vue.config.ts', content: FIXTURE_CONFIG },
  { path: 'src/Info.gql', content: 'query Info { species(id: 1) { id } }\n' },
] as const;

describe('config resolution edges', () => {
  it('merges a string and an array server.watch.ignored', async () => {
    const project = await createTempProject([{ path: 'src/main.ts', content: 'export {}\n' }]);
    try {
      const state = createPluginState({ config: { schema: './schema.graphql' } });

      const asString = await runConfig(state, {
        root: project.dir,
        server: { watch: { ignored: 'keep-me' } },
      });
      expect(asString.server?.watch?.ignored).toContain('keep-me');

      const asArray = await runConfig(state, {
        root: project.dir,
        server: { watch: { ignored: ['one', 2, 'two'] } },
      });
      expect(asArray.server?.watch?.ignored).toEqual(
        expect.arrayContaining(['one', 'two', '**/.houdini-vue/**']),
      );
    } finally {
      await project.cleanup();
    }
  });

  it('loads a real config file in the config hook and short-circuits later', async () => {
    const project = await createTempProject([
      ...BASE_FILES,
      { path: 'src/main.ts', content: 'export {}\n' },
    ]);
    try {
      const state = createPluginState();
      await runConfig(state, { root: project.dir });
      expect(state.configError).toBeUndefined();
      expect(state.config?.projectDir).toBe(project.dir);

      const resolved = {
        root: project.dir,
        command: 'build' as const,
        isProduction: true,
        plugins: [{ name: CODEGEN_PLUGIN_NAME }],
        logger: { warn: () => undefined, info: () => undefined },
      };
      await runConfigResolved(state, resolved);
      const first = state.config;
      await runConfigResolved(state, resolved);
      expect(state.config).toBe(first);
    } finally {
      await project.cleanup();
    }
  });

  it('honours config.projectDir for the runtime directory', async () => {
    const project = await createTempProject([{ path: 'src/main.ts', content: 'export {}\n' }]);
    try {
      const state = createPluginState({
        config: { schema: './schema.graphql', projectDir: 'app', runtimeDir: 'generated' },
      });

      const result = await runConfig(state, { root: project.dir });

      expect(result.resolve?.alias).toEqual({
        '$houdini-vue': join(project.dir, 'app', 'generated'),
        '$houdini-vue/*': join(project.dir, 'app', 'generated', '*'),
      });
    } finally {
      await project.cleanup();
    }
  });

  it('tolerates a missing config when codegen is skipped', async () => {
    const project = await createTempProject([{ path: 'src/main.ts', content: 'export {}\n' }]);
    try {
      const state = createPluginState({ skipCodegen: true });
      const warnings: string[] = [];

      await runConfig(state, { root: project.dir });
      await runConfigResolved(state, {
        root: project.dir,
        command: 'build',
        isProduction: true,
        plugins: [{ name: CODEGEN_PLUGIN_NAME }],
        logger: { warn: (message) => warnings.push(message), info: () => undefined },
      });

      expect(state.config?.runtimeDir).toBe(join(project.dir, '.houdini-vue'));
      expect(warnings).toEqual([]);
    } finally {
      await project.cleanup();
    }
  });
});

describe('codegen failure edges', () => {
  it('reports a CompileError through the plugin context in buildStart', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'houdini-vue.config.ts', content: FIXTURE_CONFIG },
      { path: 'src/Broken.gql', content: 'query Broken { species(id: 1) { nope } }\n' },
    ]);
    try {
      const state = await stateFor(project.dir);
      const ctx = context();

      await expect(runBuildStart(state, ctx)).rejects.toThrow(/houdini-vue codegen failed/);
      await expect(runBuildStart(state, ctx)).rejects.toThrow(/HV1007|Cannot query field/);
    } finally {
      await project.cleanup();
    }
  });

  it('diagnoses the same failure from configureServer without killing the dev server', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'houdini-vue.config.ts', content: FIXTURE_CONFIG },
      { path: 'src/Broken.gql', content: 'query Broken { species(id: 1) { nope } }\n' },
    ]);
    try {
      const state = await stateFor(project.dir, { config: { schema: './schema.graphql' } }, 'serve');
      const { server, sent } = fakeServer();
      const ctx = context();

      // A broken project must not throw the dev server away: the diagnostics go
      // through the logger and the error overlay, and the server keeps running
      // so the next edit recovers (review C4).
      await expect(runConfigureServer(state, server, ctx)).resolves.toBeUndefined();
      expect(ctx.warnings.join('\n')).toContain('houdini-vue codegen failed');
      expect(ctx.warnings.join('\n')).toContain('HV1007');
      expect(sent[0]).toMatchObject({ type: 'error' });
      expect(state.runner).toBeDefined();
    } finally {
      await project.cleanup();
    }
  });

  it('formats a compile error with the diagnostic list', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'houdini-vue.config.ts', content: FIXTURE_CONFIG },
      { path: 'src/Broken.gql', content: 'query Broken { species(id: 1) { nope } }\n' },
    ]);
    try {
      const state = await stateFor(project.dir);
      if (state.config === undefined) {
        throw new Error('expected a resolved config');
      }
      const failure = await runCodegen({
        config: state.config,
        analyze: (source, filename) => state.analyzer.analyze(source, filename),
      }).catch((error: unknown) => error);

      if (!(failure instanceof CompileError)) {
        throw new Error('expected a CompileError');
      }
      const message = formatCompileError(failure);
      expect(message).toContain('houdini-vue codegen failed');
      expect(message).toContain('src/Broken.gql:1:');
      expect(formatDiagnosticList(failure.diagnostics)).toContain('HV1007');
    } finally {
      await project.cleanup();
    }
  });
});

describe('buildStart and buildEnd edges', () => {
  it('does nothing in dev and writes nothing without a document change', async () => {
    const project = await createTempProject([...BASE_FILES]);
    try {
      const state = await stateFor(project.dir, { config: { schema: './schema.graphql' } }, 'serve');

      await runBuildStart(state, context());

      await expect(project.exists('.houdini-vue/artifacts/Info.ts')).resolves.toBe(false);
    } finally {
      await project.cleanup();
    }
  });

  it('skips the seam guard when serving or when no file has a <gql> block', async () => {
    const project = await createTempProject([...BASE_FILES]);
    try {
      const state = await stateFor(project.dir, { config: { schema: './schema.graphql' } }, 'serve');
      expect(() => runBuildEnd(state, [join(project.dir, 'src/Info.gql')])).not.toThrow();

      const build = await stateFor(project.dir);
      await runBuildStart(build, context());
      expect(() => runBuildEnd(build, [join(project.dir, 'src/main.ts')])).not.toThrow();
      expect(() => runBuildEnd(build, ['\0houdini-vue:manifest'])).not.toThrow();
    } finally {
      await project.cleanup();
    }
  });
});

describe('transform edges', () => {
  it('serves a .gql module that reached the bundler directly', async () => {
    const project = await createTempProject([...BASE_FILES]);
    try {
      const state = await stateFor(project.dir);
      await runBuildStart(state, context());
      const ctx = context();

      const result = await runTransform(
        state,
        ctx,
        'query Info { species(id: 1) { id } }\n',
        join(project.dir, 'src/Info.gql'),
      );

      expect(result?.code).toBe("export { default } from '$houdini-vue/artifacts/Info'");
      expect(ctx.watched).toContain(join(project.dir, '.houdini-vue/artifacts/Info.ts'));
    } finally {
      await project.cleanup();
    }
  });

  it('returns null for unknown .gql files, other extensions and query ids', async () => {
    const project = await createTempProject([...BASE_FILES]);
    try {
      const state = await stateFor(project.dir);
      await runBuildStart(state, context());
      const ctx = context();

      expect(await runTransform(state, ctx, '', join(project.dir, 'src/Unknown.gql'))).toBeNull();
      expect(await runTransform(state, ctx, 'body {}', join(project.dir, 'src/style.css'))).toBeNull();
      expect(
        await runTransform(state, ctx, '', `${join(project.dir, 'src/Info.gql')}?raw`),
      ).toBeNull();
      expect(await runTransform(state, ctx, '', '\0houdini-vue:manifest')).toBeNull();
    } finally {
      await project.cleanup();
    }
  });

  it('leaves a broken SFC to the Vue compiler instead of throwing', async () => {
    const project = await createTempProject([...BASE_FILES]);
    try {
      const state = await stateFor(project.dir);
      await runBuildStart(state, context());

      const result = await runTransform(
        state,
        context(),
        '<template><div></template>\n',
        join(project.dir, 'src/Broken.vue'),
      );

      expect(result).toBeNull();
    } finally {
      await project.cleanup();
    }
  });

  it('ignores the secondary path when the SFC is gone or has no block', async () => {
    const project = await createTempProject([
      ...BASE_FILES,
      { path: 'src/Plain.vue', content: '<script setup>const a = 1</script>\n' },
    ]);
    try {
      const state = await stateFor(project.dir);
      await runBuildStart(state, context());

      expect(
        await runTransform(state, context(), 'export default {}', '/nowhere/Missing.vue.ts?vue&vize'),
      ).toBeNull();
      expect(
        await runTransform(
          state,
          context(),
          'export default {}',
          `${join(project.dir, 'src/Plain.vue')}.ts?vue&vize`,
        ),
      ).toBeNull();
    } finally {
      await project.cleanup();
    }
  });
});

describe('virtual module edges', () => {
  it('re-analyzes a file from disk when the registry lost it', async () => {
    const project = await createTempProject([
      ...BASE_FILES,
      {
        path: 'src/App.vue',
        content: '<script setup>const a = 1</script>\n<gql>query Second { species(id: 1) { name } }</gql>\n',
      },
    ]);
    try {
      const state = await stateFor(project.dir);
      await runBuildStart(state, context());
      state.blocks.clear();

      const loaded = await runLoad(
        state,
        context(),
        blockVirtualId(join(project.dir, 'src/App.vue'), 0),
      );

      expect(loaded).toBe("export { default } from '$houdini-vue/artifacts/Second'");
    } finally {
      await project.cleanup();
    }
  });

  it('fails loudly for a file that cannot be analyzed', async () => {
    const project = await createTempProject([...BASE_FILES]);
    try {
      const state = await stateFor(project.dir);

      await expect(
        runLoad(state, context(), blockVirtualId(join(project.dir, 'src/Missing.vue'), 0)),
      ).rejects.toThrow(/cannot be served/);

      state.analyzer = {
        name: 'vue-compiler-sfc',
        analyze: () => {
          throw new Error('boom');
        },
      };
      await expect(
        runLoad(state, context(), blockVirtualId(join(project.dir, 'src/Missing.vue'), 0)),
      ).rejects.toThrow(VizeSeamError);
    } finally {
      await project.cleanup();
    }
  });

  it('returns an empty module for an unnamed block and fails loudly for an uncompiled one', async () => {
    const project = await createTempProject([
      ...BASE_FILES,
      { path: 'src/Empty.vue', content: '<script setup>const a = 1</script>\n' },
    ]);
    try {
      const state = await stateFor(project.dir);
      const file = join(project.dir, 'src/Empty.vue');
      registerBlocks(state, file, {
        scripts: [],
        customBlocks: [{ type: 'gql', content: '', offset: 0, index: 0, attrs: {}, name: undefined }],
      });

      expect(await runLoad(state, context(), blockVirtualId(file, 0))).toBe('export default null');

      state.index = createArtifactIndex([]);
      const named = join(project.dir, 'src/Named.vue');
      registerBlocks(state, named, {
        scripts: [],
        customBlocks: [
          {
            type: 'gql',
            content: 'query Ghost { species(id: 1) { id } }',
            offset: 0,
            index: 0,
            attrs: {},
            name: 'Ghost',
          },
        ],
      });
      // F3: a named block with no artifact must not be served as `null` (a green
      // build shipping an uncompiled document); it is a seam error instead.
      await expect(runLoad(state, context(), blockVirtualId(named, 0))).rejects.toThrow(
        /has no compiled artifact/,
      );
    } finally {
      await project.cleanup();
    }
  });

  it('serves a .gql id and an absent manifest gracefully', async () => {
    const project = await createTempProject([...BASE_FILES]);
    try {
      const state = await stateFor(project.dir);
      await runBuildStart(state, context());
      const ctx = context();

      const loaded = await runLoad(state, ctx, join(project.dir, 'src/Info.gql'));
      expect(loaded).toBe("export { default } from '$houdini-vue/artifacts/Info'");

      await rm(join(project.dir, '.houdini-vue/manifest.json'));
      expect(await runLoad(state, ctx, MANIFEST_RESOLVED_ID)).toBe('export default null');
      expect(runResolveId(state, 'lodash')).toBeNull();
    } finally {
      await project.cleanup();
    }
  });
});

describe('HMR edges', () => {
  it('invalidates the artifact module that is in the graph', async () => {
    const project = await createTempProject([...BASE_FILES]);
    try {
      const state = await stateFor(project.dir, { config: { schema: './schema.graphql' } }, 'serve');
      const modules = new Map<string, ReadonlySet<unknown>>();
      const { server, invalidated, sent } = fakeServer(modules);
      await runConfigureServer(state, server, context());

      const artifactPath = join(project.dir, '.houdini-vue/artifacts/Info.ts');
      const node = { url: '/src/Info.gql' };
      modules.set(artifactPath, new Set([node]));

      await project.write('src/Info.gql', 'query Info { species(id: 1) { id name } }\n');
      state.runner?.enqueue({ file: join(project.dir, 'src/Info.gql'), type: 'update' });
      await state.runner?.flush();

      expect(invalidated).toEqual([node]);
      expect(sent).toHaveLength(2);
    } finally {
      await project.cleanup();
    }
  });

  it('has no runner before configureServer and ignores .vue updates', async () => {
    const project = await createTempProject([
      ...BASE_FILES,
      { path: 'src/App.vue', content: '<script setup>const a = 1</script>\n' },
    ]);
    try {
      const bare = await stateFor(project.dir, { config: { schema: './schema.graphql' } }, 'serve');
      expect(
        await runHotUpdate(bare, {
          type: 'update',
          file: join(project.dir, 'src/Info.gql'),
          timestamp: 1,
          read: async () => '',
        }),
      ).toBeUndefined();

      const state = await stateFor(project.dir, { config: { schema: './schema.graphql' } }, 'serve');
      await runConfigureServer(state, fakeServer().server, context());
      expect(
        await runHotUpdate(state, {
          type: 'update',
          file: join(project.dir, 'src/App.vue'),
          timestamp: 2,
          read: async () => '',
        }),
      ).toBeUndefined();
    } finally {
      await project.cleanup();
    }
  });
});

describe('small helpers', () => {
  it('formats a VizeSeamError with and without a hint', () => {
    expect(new VizeSeamError('plain').format()).toBe('HV2004  plain');
    expect(new VizeSeamError('with hint', { hint: 'do this' }).format()).toContain('do this');
  });

  it('tracks the own-write guard window', async () => {
    const project = await createTempProject([...BASE_FILES]);
    try {
      const state = await stateFor(project.dir);
      expect(isOwnWrite(state, join(project.dir, '.houdini-vue/artifacts/Info.ts'))).toBe(false);
      await runBuildStart(state, context());
      expect(isOwnWrite(state, join(project.dir, '.houdini-vue/artifacts/Info.ts'))).toBe(true);
    } finally {
      await project.cleanup();
    }
  });

  it('reads an index from a manifest with missing fields', async () => {
    const project = await createTempProject([
      {
        path: '.houdini-vue/manifest.json',
        content: JSON.stringify({
          documents: [{ name: 'Info', file: 'artifacts/Info.ts', sources: ['src/Info.gql'] }, {}, 7],
        }),
      },
    ]);
    try {
      const index = await indexFromManifest(project.dir, join(project.dir, '.houdini-vue'));

      expect(index.size).toBe(1);
      expect(index.byName('Info')?.artifactFile).toBe('artifacts/Info.ts');
      expect(index.byFile(join(project.dir, 'src/Info.gql'))?.name).toBe('Info');

      await project.write('.houdini-vue/broken.json', 'not json');
      await expect(
        indexFromManifest(project.dir, join(project.dir, '.houdini-vue')),
      ).resolves.toBeDefined();
    } finally {
      await project.cleanup();
    }
  });
});

describe('diagnostic reporting', () => {
  it('prints codegen warnings through the plugin logger', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'houdini-vue.config.ts', content: FIXTURE_CONFIG },
      {
        path: 'src/App.vue',
        content: [
          '<script setup lang="ts">',
          'const a = 1',
          '</script>',
          '<gql>query Info { species(id: 1) { id } }</gql>',
          '',
        ].join('\n'),
      },
    ]);
    try {
      const state = await stateFor(project.dir);
      const ctx = context();

      await runBuildStart(state, ctx);

      // HV1018: the block compiles, but no file imports the document name.
      expect(ctx.warnings.join('\n')).toContain('HV1018');
      expect(ctx.warnings.join('\n')).toContain('src/App.vue');
    } finally {
      await project.cleanup();
    }
  });
});
