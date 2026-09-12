import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  BLOCK_VIRTUAL_PREFIX,
  CODEGEN_PLUGIN_NAME,
  MANIFEST_RESOLVED_ID,
  MANIFEST_VIRTUAL_ID,
  TRANSFORM_PLUGIN_NAME,
  createPluginState,
  houdiniVue,
  injectAliases,
  runBuildStart,
  runConfig,
  runConfigResolved,
  runLoad,
  runResolveId,
  runTransform,
  warnOnPluginOrder,
  type HoudiniVuePluginOptions,
  type PluginState,
} from '../src/index.js';
import type { PluginContextLike } from '../src/context.js';

import {
  FIXTURE_CONFIG,
  FIXTURE_SCHEMA,
  createTempProject,
  type TempProject,
} from './helpers/fixtures.js';

/** A plugin-context stand-in: only the members the plugin actually touches. */
function context(moduleIds: readonly string[] = []) {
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
    getModuleIds: () => moduleIds[Symbol.iterator](),
  } satisfies PluginContextLike & { warnings: string[]; watched: string[] };
}

/** A resolved-config stand-in with the fields the hook reads. */
function resolvedConfig(root: string, plugins: readonly string[]) {
  const warnings: string[] = [];
  return {
    warnings,
    root,
    command: 'build' as const,
    isProduction: true,
    plugins: plugins.map((name) => ({ name })),
    logger: {
      warn: (message: string) => {
        warnings.push(message);
      },
      info: () => undefined,
    },
  };
}

/** Creates a state and runs the codegen plugin's prepare hooks. */
async function prepare(
  project: TempProject,
  options: HoudiniVuePluginOptions = { config: { schema: './schema.graphql' } },
): Promise<{ readonly state: PluginState; readonly ctx: ReturnType<typeof context> }> {
  const state = createPluginState(options);
  const ctx = context();
  await runConfig(state, { root: project.dir });
  await runConfigResolved(state, resolvedConfig(project.dir, [CODEGEN_PLUGIN_NAME]));
  await runBuildStart(state, ctx);
  return { state, ctx };
}

describe('houdiniVue', () => {
  it('returns exactly two plugins with the documented names and order', () => {
    const returned = houdiniVue();

    expect(returned).toHaveLength(2);
    expect(returned[0]?.name).toBe(TRANSFORM_PLUGIN_NAME);
    expect(returned[0]?.enforce).toBe('pre');
    expect(returned[1]?.name).toBe(CODEGEN_PLUGIN_NAME);
    expect(returned[1]?.enforce).toBeUndefined();
  });

  it('declares no handleHotUpdate, only hotUpdate', () => {
    const [transform, codegen] = houdiniVue();

    expect(transform?.hotUpdate).toBeUndefined();
    expect(transform?.handleHotUpdate).toBeUndefined();
    expect(codegen?.hotUpdate).toBeTypeOf('function');
    expect(codegen?.handleHotUpdate).toBeUndefined();
  });
});

describe('injectAliases', () => {
  it('merges with the object form of resolve.alias', () => {
    expect(injectAliases({ resolve: { alias: { '@': '/app/src' } } }, '/app/.houdini-vue')).toEqual({
      '@': '/app/src',
      '$houdini-vue': '/app/.houdini-vue',
      '$houdini-vue/*': join('/app/.houdini-vue', '*'),
    });
  });

  it('merges with the array form of resolve.alias', () => {
    expect(
      injectAliases({ resolve: { alias: [{ find: '@', replacement: '/app/src' }] } }, '/app/.houdini-vue'),
    ).toEqual([
      { find: '@', replacement: '/app/src' },
      { find: '$houdini-vue', replacement: '/app/.houdini-vue' },
      { find: '$houdini-vue/*', replacement: join('/app/.houdini-vue', '*') },
    ]);
  });

  it('injects when the user configured no alias at all', () => {
    expect(injectAliases({}, '/app/.houdini-vue')).toEqual({
      '$houdini-vue': '/app/.houdini-vue',
      '$houdini-vue/*': join('/app/.houdini-vue', '*'),
    });
  });
});

describe('warnOnPluginOrder', () => {
  it('warns when the Vue compiler is listed before us', () => {
    const warnings: string[] = [];

    warnOnPluginOrder([{ name: 'vize' }, { name: TRANSFORM_PLUGIN_NAME }], (message) =>
      warnings.push(message),
    );

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('houdiniVue()');
    expect(warnings[0]).toContain('before');
  });

  it('stays silent when we are first', () => {
    const warnings: string[] = [];

    warnOnPluginOrder([{ name: TRANSFORM_PLUGIN_NAME }, { name: 'vite:vue' }], (message) =>
      warnings.push(message),
    );

    expect(warnings).toEqual([]);
  });
});

describe('the config hook', () => {
  it('injects aliases, ignores the generated directory and writes the tsconfig', async () => {
    const project = await createTempProject([{ path: 'src/main.ts', content: 'export {}\n' }]);
    try {
      const state = createPluginState({ config: { schema: './schema.graphql' } });

      const result = await runConfig(state, { root: project.dir });

      expect(result.resolve?.alias).toEqual({
        '$houdini-vue': join(project.dir, '.houdini-vue'),
        '$houdini-vue/*': join(project.dir, '.houdini-vue', '*'),
      });
      expect(result.server?.watch?.ignored).toContain('**/.houdini-vue/**');
      const tsconfig = await project.read('.houdini-vue/tsconfig.json');
      expect(tsconfig).toContain('"$houdini-vue/*"');
      expect(tsconfig).toContain('"./*"');
    } finally {
      await project.cleanup();
    }
  });
});

describe('configResolved', () => {
  it('resolves a config passed through plugin options without a config file', async () => {
    const project = await createTempProject([{ path: 'src/main.ts', content: 'export {}\n' }]);
    try {
      const state = createPluginState({ config: { schema: './schema.graphql' } });
      const config = resolvedConfig(project.dir, [CODEGEN_PLUGIN_NAME]);

      await runConfig(state, { root: project.dir });
      await runConfigResolved(state, config);

      expect(config.warnings).toEqual([]);
      expect(state.config?.projectDir).toBe(project.dir);
      expect(state.analyzer.name).toBe('vue-compiler-sfc');
    } finally {
      await project.cleanup();
    }
  });

  it('fails with a clear error when no config can be found', async () => {
    const project = await createTempProject([{ path: 'src/main.ts', content: 'export {}\n' }]);
    try {
      const state = createPluginState();
      const config = resolvedConfig(project.dir, [CODEGEN_PLUGIN_NAME]);

      await runConfig(state, { root: project.dir });

      await expect(runConfigResolved(state, config)).rejects.toThrow(/houdini-vue\.config\.ts/);
      await expect(runConfigResolved(state, config)).rejects.toThrow(/houdini-vue init/);
    } finally {
      await project.cleanup();
    }
  });

  it('picks the Vize analyzer when vize() is in the plugin list', async () => {
    const project = await createTempProject([{ path: 'src/main.ts', content: 'export {}\n' }]);
    try {
      const state = createPluginState({ config: { schema: './schema.graphql' } });
      const config = resolvedConfig(project.dir, [CODEGEN_PLUGIN_NAME, 'vize']);

      await runConfig(state, { root: project.dir });
      await runConfigResolved(state, config);

      // The Vize backend wins when `@vizejs/native` resolves; when the optional
      // peer is absent the documented fallback is selected instead, so the same
      // suite passes in a workspace without Vize installed.
      expect(state.hasVizePlugin).toBe(true);
      expect(['vize', 'vue-compiler-sfc']).toContain(state.analyzer.name);
      expect(state.analyzerReason).toBe(
        state.analyzer.name === 'vize' ? 'vize-installed' : 'vize-load-failed',
      );
    } finally {
      await project.cleanup();
    }
  });
});

describe('buildStart and the transform pipeline', () => {
  it('generates the tree and then rewrites a document surface', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'houdini-vue.config.ts', content: FIXTURE_CONFIG },
      { path: 'src/Info.gql', content: 'query Info { species(id: 1) { id name } }\n' },
      {
        path: 'src/main.ts',
        content: [
          "import { graphql } from '$houdini-vue'",
          "import Info from './Info.gql'",
          'export const a = graphql`query Other { species(id: 1) { name } }`',
          'export const b = Info',
          '',
        ].join('\n'),
      },
    ]);
    try {
      const { state, ctx } = await prepare(project);

      await expect(project.exists('.houdini-vue/artifacts/Info.ts')).resolves.toBe(true);
      await expect(project.exists('.houdini-vue/manifest.json')).resolves.toBe(true);

      const result = await runTransform(
        state,
        ctx,
        await project.read('src/main.ts'),
        join(project.dir, 'src/main.ts'),
      );

      expect(result?.code).toContain("import Info from '$houdini-vue/artifacts/Info'");
      expect(result?.code).toContain("import Other from '$houdini-vue/artifacts/Other'");
      expect(result?.code).toContain('export const a = Other');
      expect(result?.code).not.toContain('graphql`query Other');
      expect(ctx.watched).toContain(join(project.dir, '.houdini-vue/artifacts/Info.ts'));
    } finally {
      await project.cleanup();
    }
  });

  it('skipCodegen writes nothing but still rewrites through the manifest', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'houdini-vue.config.ts', content: FIXTURE_CONFIG },
      {
        path: 'src/main.ts',
        content: [
          "import { graphql } from '$houdini-vue'",
          'export const a = graphql`query Info { species(id: 1) { id } }`',
          '',
        ].join('\n'),
      },
    ]);
    try {
      await prepare(project);
      const before = await project.tree();

      const state = createPluginState({
        config: { schema: './schema.graphql' },
        skipCodegen: true,
      });
      const ctx = context();
      await runConfig(state, { root: project.dir });
      await runConfigResolved(state, resolvedConfig(project.dir, [CODEGEN_PLUGIN_NAME]));
      await runBuildStart(state, ctx);

      const after = await project.tree();
      expect([...after.keys()].toSorted()).toEqual([...before.keys()].toSorted());

      const result = await runTransform(
        state,
        ctx,
        await project.read('src/main.ts'),
        join(project.dir, 'src/main.ts'),
      );
      expect(result?.code).toContain('export const a = Info');
    } finally {
      await project.cleanup();
    }
  });
});

describe('virtual modules', () => {
  it('claims gql block requests and serves the artifact re-export', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'houdini-vue.config.ts', content: FIXTURE_CONFIG },
      {
        path: 'src/App.vue',
        content: [
          '<script setup lang="ts">',
          'const after = 1',
          '</script>',
          '<gql>query Info { species(id: 1) { id } }</gql>',
          '',
        ].join('\n'),
      },
    ]);
    try {
      const { state, ctx } = await prepare(project);

      const request = `${join(project.dir, 'src/App.vue')}?vue&type=gql&index=0`;
      // plugin-vue's own request carries `&lang.gql`, which selects the global
      // custom-block index; ours (below) has no `lang` and the per-type index.
      const resolved = runResolveId(state, `${request}&lang.gql`);
      expect(resolved).toBe(
        `${BLOCK_VIRTUAL_PREFIX}${join(project.dir, 'src/App.vue')}&index=0&global`,
      );
      expect(runResolveId(state, request)).toBe(
        `${BLOCK_VIRTUAL_PREFIX}${join(project.dir, 'src/App.vue')}&index=0`,
      );

      expect(await runLoad(state, ctx, resolved ?? '')).toBe(
        "export { default } from '$houdini-vue/artifacts/Info'",
      );

      // The transform appended that request to the SFC's script block.
      const rewritten = await runTransform(
        state,
        ctx,
        await project.read('src/App.vue'),
        join(project.dir, 'src/App.vue'),
      );
      expect(rewritten?.code).toContain(request);
      expect(rewritten?.code).toContain("import Info from '");
    } finally {
      await project.cleanup();
    }
  });

  it('serves the manifest as a virtual module', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'houdini-vue.config.ts', content: FIXTURE_CONFIG },
      { path: 'src/Info.gql', content: 'query Info { species(id: 1) { id } }\n' },
    ]);
    try {
      const { state, ctx } = await prepare(project);

      expect(runResolveId(state, MANIFEST_VIRTUAL_ID)).toBe(MANIFEST_RESOLVED_ID);

      const loaded = await runLoad(state, ctx, MANIFEST_RESOLVED_ID);
      expect(loaded).toContain('export default');
      expect(loaded).toContain('"Info"');
    } finally {
      await project.cleanup();
    }
  });

  it('fails loudly when a block request cannot be served', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'houdini-vue.config.ts', content: FIXTURE_CONFIG },
      {
        path: 'src/App.vue',
        content: '<script setup>const a = 1</script>\n<gql>query Info { species(id: 1) { id } }</gql>\n',
      },
    ]);
    try {
      const { state, ctx } = await prepare(project);
      const bogus = `${BLOCK_VIRTUAL_PREFIX}${join(project.dir, 'src/App.vue')}&index=7`;

      await expect(runLoad(state, ctx, bogus)).rejects.toThrow(/No <gql> block with index 7/);
    } finally {
      await project.cleanup();
    }
  });
});
