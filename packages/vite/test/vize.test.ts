import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  CODEGEN_PLUGIN_NAME,
  VIZE_NATIVE_SPECIFIER,
  VizeSeamError,
  asVizeNativeApi,
  assertBlocksServed,
  createPluginState,
  createVizeAnalyzer,
  loadVizeNative,
  registerBlocks,
  runBuildEnd,
  runBuildStart,
  runConfig,
  runConfigResolved,
  runLoad,
  runResolveId,
  runTransform,
  scriptBlocks,
  selectAnalyzer,
  blockVirtualId,
  type VizeCustomBlock,
} from '../src/index.js';
import type { PluginContextLike } from '../src/context.js';

import {
  FIXTURE_CONFIG,
  FIXTURE_SCHEMA,
  createTempProject,
  type TempProject,
} from './helpers/fixtures.js';

/** A plugin-context stand-in. */
function context() {
  return {
    warn: () => undefined,
    error: (message: string): never => {
      throw new Error(message);
    },
    addWatchFile: () => undefined,
    getModuleIds: () => [][Symbol.iterator](),
  } satisfies PluginContextLike;
}

/** Whether the optional `@vizejs/native` peer resolves in this workspace. */
const vizeInstalled = (await loadVizeNative()) !== undefined;

/** Runs `fn` and returns the error it threw; fails when it did not throw. */
function captureError(fn: () => void): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to throw');
}

/** The thrown value as a `VizeSeamError`, failing the test when it is not one. */
function asSeamError(value: unknown): VizeSeamError {
  if (!(value instanceof VizeSeamError)) {
    throw new Error(`expected a VizeSeamError, received ${String(value)}`);
  }
  return value;
}

/** A Vize API stand-in that returns the blocks given to it. */
function fakeVize(blocks: readonly VizeCustomBlock[]) {
  const calls: string[] = [];
  return {
    calls,
    api: {
      extractSfcCustomBlocks: (source: string, filename: string) => {
        calls.push(filename);
        void source;
        return blocks;
      },
    },
  };
}

const SFC = [
  '<template>',
  '  <div />',
  '</template>',
  '<script setup lang="ts">',
  'const a = 1',
  '</script>',
  '<art name="card" />',
  '<gql>',
  'query Info { species(id: 1) { id } }',
  '</gql>',
  '<gql src="./Other.graphql" />',
  '',
].join('\n');

describe('loadVizeNative', () => {
  it('returns undefined when the optional peer is absent', async () => {
    await expect(
      loadVizeNative(async () => {
        throw new Error(`Cannot find module '${VIZE_NATIVE_SPECIFIER}'`);
      }),
    ).resolves.toBeUndefined();
  });

  it('returns undefined when the module has no extractSfcCustomBlocks', async () => {
    await expect(loadVizeNative(async () => ({ parseSfc: () => undefined }))).resolves.toBeUndefined();
    await expect(loadVizeNative(async () => 'not a module')).resolves.toBeUndefined();
  });

  it('wraps the real export and normalizes its blocks', async () => {
    const api = await loadVizeNative(async () => ({
      extractSfcCustomBlocks: () => [
        { blockType: 'gql', content: 'query A { id }', attrs: [{ name: 'lang', value: 'gql' }], index: 0 },
        { blockType: 'gql', content: '', attrs: [{ name: 'src', value: './x.graphql' }], index: 1, src: './x.graphql' },
        'garbage',
        { blockType: 42 },
      ],
    }));

    expect(api).toBeDefined();
    expect(api?.extractSfcCustomBlocks('', 'App.vue')).toEqual([
      { blockType: 'gql', content: 'query A { id }', attrs: [{ name: 'lang', value: 'gql' }], index: 0 },
      {
        blockType: 'gql',
        content: '',
        attrs: [{ name: 'src', value: './x.graphql' }],
        index: 1,
        src: './x.graphql',
      },
    ]);
    expect(asVizeNativeApi(undefined)).toBeUndefined();
  });
});

describe('scriptBlocks', () => {
  it('finds both blocks with inner offsets and languages', () => {
    const blocks = scriptBlocks(SFC);

    expect(blocks.map((block) => block.kind)).toEqual(['setup']);
    const setup = blocks[0];
    expect(setup?.content).toBe('\nconst a = 1\n');
    expect(setup?.lang).toBe('ts');
    expect(SFC.slice(setup?.offset ?? 0, (setup?.offset ?? 0) + (setup?.content.length ?? 0))).toBe(
      setup?.content,
    );
  });

  it('reads a plain script block, its lang and its src', () => {
    const source = '<script lang="tsx" src="./main.tsx"></script>\n<script>const b = 2</script>\n';
    const blocks = scriptBlocks(source);

    expect(blocks.map((block) => block.kind)).toEqual(['script', 'script']);
    expect(blocks[0]?.lang).toBe('tsx');
    expect(blocks[0]?.src).toBe('./main.tsx');
    expect(blocks[1]?.content).toBe('const b = 2');
  });
});

describe('createVizeAnalyzer', () => {
  it('turns Vize blocks into the shared block shape with source offsets', () => {
    const { api, calls } = fakeVize([
      { blockType: 'art', content: '', attrs: [], index: 0 },
      { blockType: 'gql', content: '\nquery Info { species(id: 1) { id } }\n', attrs: [], index: 1 },
      { blockType: 'gql', content: '', attrs: [{ name: 'src', value: './Other.graphql' }], index: 2, src: './Other.graphql' },
    ]);
    const analyzer = createVizeAnalyzer(api);

    const analysis = analyzer.analyze(SFC, '/app/src/App.vue');

    expect(calls).toEqual(['/app/src/App.vue']);
    expect(analyzer.name).toBe('vize');
    const gql = analysis.customBlocks.filter((block) => block.type === 'gql');
    expect(gql.map((block) => block.index)).toEqual([0, 1]);
    expect(gql.map((block) => block.name)).toEqual(['Info', undefined]);
    expect(gql[0]?.src).toBeUndefined();
    expect(gql[1]?.src).toBe('./Other.graphql');
    const first = gql[0];
    expect(SFC.slice(first?.offset ?? 0, (first?.offset ?? 0) + (first?.content.length ?? 0))).toBe(
      first?.content,
    );
    // Script offsets come from the source text: Vize's parseSfc has no offsets.
    expect(analysis.scripts[0]?.offset).toBe(SFC.indexOf('\nconst a = 1\n'));
  });
});

describe('selectAnalyzer', () => {
  it('uses @vue/compiler-sfc when vize() is not in the plugin list', async () => {
    const choice = await selectAnalyzer({ hasVizePlugin: false });

    expect(choice.analyzer.name).toBe('vue-compiler-sfc');
    expect(choice.reason).toBe('vize-not-in-plugin-list');
  });

  it('falls back when the Vize peer cannot be loaded', async () => {
    const choice = await selectAnalyzer({
      hasVizePlugin: true,
      loader: async () => {
        throw new Error('missing');
      },
    });

    expect(choice.analyzer.name).toBe('vue-compiler-sfc');
    expect(choice.reason).toBe('vize-load-failed');
    expect(choice.vizeVersion).toBeUndefined();
  });

  it('fails loudly when sfc: "vize" was forced but Vize is absent', async () => {
    await expect(
      selectAnalyzer({
        sfc: 'vize',
        hasVizePlugin: true,
        loader: async () => {
          throw new Error('missing');
        },
      }),
    ).rejects.toThrow(VizeSeamError);
  });

  it('honours the forced fallback and the forced Vize backend', async () => {
    const forced = await selectAnalyzer({ sfc: 'vue-compiler', hasVizePlugin: true });
    expect(forced.reason).toBe('forced-vue-compiler');

    const vize = await selectAnalyzer({
      sfc: 'vize',
      hasVizePlugin: true,
      loader: async () => ({
        extractSfcCustomBlocks: () => [],
      }),
      versionLoader: async () => '0.419.0',
    });
    expect(vize.analyzer.name).toBe('vize');
    expect(vize.reason).toBe('forced-vize');
    expect(vize.vizeVersion).toBe('0.419.0');
  });

  it('classifies the default path by whether the optional peer resolved', async () => {
    const choice = await selectAnalyzer({ hasVizePlugin: true });

    // One unconditional assertion over the whole choice: an installed peer must
    // be classified `vize-installed`, an absent one `vize-load-failed`, and
    // nothing else is accepted either way.
    expect(choice).toMatchObject({
      reason: choice.analyzer.name === 'vize' ? 'vize-installed' : 'vize-load-failed',
      analyzer: { name: choice.analyzer.name },
    });
    expect(['vize', 'vue-compiler-sfc']).toContain(choice.analyzer.name);
  });

  it.runIf(vizeInstalled)('parses a real SFC with the installed Vize backend', async () => {
    const choice = await selectAnalyzer({ sfc: 'vize', hasVizePlugin: true });

    expect(choice.analyzer.name).toBe('vize');
    expect(typeof choice.vizeVersion).toBe('string');
    const analysis = choice.analyzer.analyze(SFC, '/app/src/App.vue');
    expect(analysis.customBlocks.filter((block) => block.type === 'gql')).toHaveLength(2);
    expect(analysis.scripts).toHaveLength(1);
  });
});

describe('assertBlocksServed', () => {
  it('throws naming the file and the Vize version', () => {
    expect(() =>
      assertBlocksServed({
        files: ['/app/src/App.vue'],
        handled: new Set<string>(),
        vizeVersion: '0.419.0',
      }),
    ).toThrow(/App\.vue/);

    const error = captureError(() =>
      assertBlocksServed({
        files: ['/app/src/App.vue'],
        handled: new Set<string>(),
        vizeVersion: '0.419.0',
      }),
    );
    expect(error).toBeInstanceOf(VizeSeamError);
    expect(error).toMatchObject({ hint: expect.stringContaining('0.419.0') });
  });

  it('stays silent when every file was handled', () => {
    expect(() =>
      assertBlocksServed({
        files: ['/app/src/App.vue'],
        handled: new Set(['/app/src/App.vue']),
        vizeVersion: undefined,
      }),
    ).not.toThrow();
  });
});

/** Prepares a project whose App.vue has one `<gql>` block. */
async function prepareGqlProject(): Promise<TempProject> {
  return createTempProject([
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
}

describe('the fail-loudly seam guard', () => {
  it('fails the build when a <gql> file in the graph was never served', async () => {
    const project = await prepareGqlProject();
    try {
      const state = createPluginState({ config: { schema: './schema.graphql' } });
      await runConfig(state, { root: project.dir });
      await runConfigResolved(state, {
        root: project.dir,
        command: 'build',
        isProduction: true,
        plugins: [{ name: CODEGEN_PLUGIN_NAME }],
        logger: { warn: () => undefined, info: () => undefined },
      });
      await runBuildStart(state, context());

      // The `.vue` module is in the graph, but the transform never ran on it:
      // exactly the silent-drop case the guard exists for.
      expect(() => runBuildEnd(state, [join(project.dir, 'src/App.vue')])).toThrow(VizeSeamError);

      await runTransform(
        state,
        context(),
        await project.read('src/App.vue'),
        join(project.dir, 'src/App.vue'),
      );
      expect(() => runBuildEnd(state, [join(project.dir, 'src/App.vue')])).not.toThrow();
    } finally {
      await project.cleanup();
    }
  });

  it('accepts the secondary .vue.ts?vue&vize module as a served path', async () => {
    const project = await prepareGqlProject();
    try {
      const state = createPluginState({ config: { schema: './schema.graphql' } });
      await runConfig(state, { root: project.dir });
      await runConfigResolved(state, {
        root: project.dir,
        command: 'build',
        isProduction: true,
        plugins: [{ name: 'vize' }, { name: CODEGEN_PLUGIN_NAME }],
        logger: { warn: () => undefined, info: () => undefined },
      });
      await runBuildStart(state, context());

      const compiled = `export default { setup() {} }\n`;
      const result = await runTransform(
        state,
        context(),
        compiled,
        `${join(project.dir, 'src/App.vue')}.ts?vue&vize`,
      );

      expect(result?.code).toContain('?vue&type=gql&index=0');
      expect(() =>
        runBuildEnd(state, [`${join(project.dir, 'src/App.vue')}.ts?vue&vize`]),
      ).not.toThrow();
    } finally {
      await project.cleanup();
    }
  });

  it('rewrites the graphql() tags that survive in the compiled module', async () => {
    const project = await prepareGqlProject();
    try {
      const state = createPluginState({ config: { schema: './schema.graphql' } });
      await runConfig(state, { root: project.dir });
      await runConfigResolved(state, {
        root: project.dir,
        command: 'build',
        isProduction: true,
        plugins: [{ name: 'vize' }, { name: CODEGEN_PLUGIN_NAME }],
        logger: { warn: () => undefined, info: () => undefined },
      });
      await runBuildStart(state, context());

      // The shape Vize's compiled module has: the `<script setup>` source with
      // the tag intact (the template is already a render function).
      const compiled = [
        'import { graphql } from "$houdini-vue";',
        'export const infoDocument = graphql(`query Info { species(id: 1) { id } }`);',
        'export default { setup() { return { infoDocument }; } };',
        '',
      ].join('\n');
      const result = await runTransform(
        state,
        context(),
        compiled,
        `${join(project.dir, 'src/App.vue')}.ts?vue&vize`,
      );

      expect(result?.code).toContain("import Info from '$houdini-vue/artifacts/Info';");
      expect(result?.code).toContain('export const infoDocument = Info;');
      expect(result?.code).not.toContain('graphql(`');
    } finally {
      await project.cleanup();
    }
  });

  it('fails loudly when a tag survives with no compiled artifact', async () => {
    const project = await prepareGqlProject();
    try {
      const state = createPluginState({ config: { schema: './schema.graphql' } });
      await runConfig(state, { root: project.dir });
      await runConfigResolved(state, {
        root: project.dir,
        command: 'build',
        isProduction: true,
        plugins: [{ name: 'vize' }, { name: CODEGEN_PLUGIN_NAME }],
        logger: { warn: () => undefined, info: () => undefined },
      });
      await runBuildStart(state, context());

      // Written after codegen: `Late` has no artifact, so rewriting cannot bind
      // the tag and the module would ship the runtime throw (D8's silent break).
      await project.write(
        'src/Late.vue',
        [
          '<script setup lang="ts">',
          'import { graphql } from "$houdini-vue";',
          'const late = graphql(`query Late { species(id: 1) { id } }`);',
          '</script>',
          '',
        ].join('\n'),
      );
      const compiled = [
        'import { graphql } from "$houdini-vue";',
        'const late = graphql(`query Late { species(id: 1) { id } }`);',
        'export default { setup() { return { late }; } };',
        '',
      ].join('\n');

      const error = await runTransform(
        state,
        context(),
        compiled,
        `${join(project.dir, 'src/Late.vue')}.ts?vue&vize`,
      ).catch((thrown: unknown) => thrown);

      expect(asSeamError(error).message).toContain('Late');
    } finally {
      await project.cleanup();
    }
  });

  it('fails loudly when a gql block has no compiled artifact', async () => {
    const project = await prepareGqlProject();
    try {
      const state = createPluginState({ config: { schema: './schema.graphql' } });
      await runConfig(state, { root: project.dir });
      await runConfigResolved(state, {
        root: project.dir,
        command: 'build',
        isProduction: true,
        plugins: [{ name: 'vize' }, { name: CODEGEN_PLUGIN_NAME }],
        logger: { warn: () => undefined, info: () => undefined },
      });
      await runBuildStart(state, context());

      await project.write(
        'src/LateBlock.vue',
        [
          '<script setup lang="ts">const a = 1</script>',
          '<gql>query LateBlock { species(id: 1) { id } }</gql>',
          '',
        ].join('\n'),
      );

      const error = await runTransform(
        state,
        context(),
        'export default {};\n',
        `${join(project.dir, 'src/LateBlock.vue')}.ts?vue&vize`,
      ).catch((thrown: unknown) => thrown);

      expect(asSeamError(error).message).toContain('LateBlock');
    } finally {
      await project.cleanup();
    }
  });

  it('serves a gql block requested with plugin-vue global index', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'houdini-vue.config.ts', content: FIXTURE_CONFIG },
      {
        path: 'src/Mixed.vue',
        content: [
          '<script setup lang="ts">',
          'const a = 1',
          '</script>',
          '<art name="card">x</art>',
          '<gql>query First { species(id: 1) { id } }</gql>',
          '<gql>query Second { species(id: 1) { name } }</gql>',
          '',
        ].join('\n'),
      },
    ]);
    try {
      const state = createPluginState({ config: { schema: './schema.graphql' } });
      await runConfig(state, { root: project.dir });
      await runConfigResolved(state, {
        root: project.dir,
        command: 'build',
        isProduction: true,
        plugins: [{ name: CODEGEN_PLUGIN_NAME }],
        logger: { warn: () => undefined, info: () => undefined },
      });
      await runBuildStart(state, context());

      const file = join(project.dir, 'src/Mixed.vue');
      // plugin-vue numbers custom blocks globally (`<art>` is 0, so `First` is
      // 1) and marks its request with `&lang.gql`; ours uses the per-type index
      // and no `lang`. The two must not be confused (review §1.3 F2).
      const globalRequest = (index: number): string =>
        `${file}?vue&type=gql&index=${index}&lang.gql`;

      await expect(
        runLoad(state, context(), runResolveId(state, globalRequest(1)) ?? ''),
      ).resolves.toBe("export { default } from '$houdini-vue/artifacts/First'");
      await expect(
        runLoad(state, context(), runResolveId(state, globalRequest(2)) ?? ''),
      ).resolves.toBe("export { default } from '$houdini-vue/artifacts/Second'");

      // Our own imports use the per-type index.
      await expect(runLoad(state, context(), blockVirtualId(file, 0))).resolves.toBe(
        "export { default } from '$houdini-vue/artifacts/First'",
      );
      await expect(runLoad(state, context(), blockVirtualId(file, 1))).resolves.toBe(
        "export { default } from '$houdini-vue/artifacts/Second'",
      );
    } finally {
      await project.cleanup();
    }
  });

  it('registers both index shapes when only the transform saw the file', () => {
    const state = createPluginState();
    const names = registerBlocks(state, '/app/src/App.vue', {
      scripts: [],
      customBlocks: [
        { type: 'art', content: '', offset: 0, index: 0, attrs: {}, name: undefined },
        {
          type: 'gql',
          content: 'query Info { id }',
          offset: 10,
          index: 0,
          attrs: {},
          name: 'Info',
        },
      ],
    });

    expect(names.byType.get(0)).toBe('Info');
    expect(names.byGlobal.get(1)).toBe('Info');
    expect(names.byGlobal.has(0)).toBe(false);
  });
});
