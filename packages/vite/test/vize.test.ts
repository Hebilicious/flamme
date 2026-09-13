import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  CODEGEN_PLUGIN_NAME,
  VIZE_NATIVE_SPECIFIER,
  VizeSeamError,
  createPluginState,
  createVizeAnalyzer,
  loadVizeNative,
  runBuildStart,
  runConfig,
  runConfigResolved,
  runTransform,
  scriptBlocks,
  selectAnalyzer,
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
const vizeInstalled = await loadVizeNative();

/** The thrown value as a `VizeSeamError`, failing the test when it is not one. */
function asSeamError(value: unknown): VizeSeamError {
  if (!(value instanceof VizeSeamError)) {
    throw new Error(`expected a VizeSeamError, received ${String(value)}`);
  }
  return value;
}

const SFC = [
  '<template>',
  '  <div />',
  '</template>',
  '<script setup lang="ts">',
  'const a = 1',
  '</script>',
  '<art name="card" />',
  '',
].join('\n');

describe('loadVizeNative', () => {
  it('is false when the optional peer is absent', async () => {
    await expect(
      loadVizeNative(async () => {
        throw new Error(`Cannot find module '${VIZE_NATIVE_SPECIFIER}'`);
      }),
    ).resolves.toBe(false);
  });

  it('is true for whatever the specifier resolves to', async () => {
    await expect(loadVizeNative(async () => ({ parseSfc: () => undefined }))).resolves.toBe(true);
    await expect(loadVizeNative(async () => 'not a module')).resolves.toBe(true);
  });
});

describe('scriptBlocks', () => {
  it('finds the script setup block with inner offsets and language', () => {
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

  it('ignores an unterminated script tag', () => {
    expect(scriptBlocks('<script setup>const a = 1')).toEqual([]);
  });

  it('orders the setup block before a plain script block', () => {
    const blocks = scriptBlocks('<script>const a = 1</script>\n<script setup>const b = 2</script>');

    expect(blocks.map((block) => block.kind)).toEqual(['setup', 'script']);
  });
});

describe('createVizeAnalyzer', () => {
  it('analyzes an SFC into its script blocks with source offsets', () => {
    const analyzer = createVizeAnalyzer();

    const analysis = analyzer.analyze(SFC, '/app/src/App.vue');

    expect(analyzer.name).toBe('vize');
    expect(analysis.scripts.map((block) => block.kind)).toEqual(['setup']);
    expect(analysis.scripts[0]?.content).toBe('\nconst a = 1\n');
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
      loader: async () => ({}),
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
    expect(analysis.scripts).toHaveLength(1);
  });
});

/** Prepares a project whose App.vue declares one mutation and one document file. */
async function prepareDocumentProject(): Promise<TempProject> {
  return createTempProject([
    { path: 'schema.graphql', content: FIXTURE_SCHEMA },
    { path: 'flamme.config.ts', content: FIXTURE_CONFIG },
    { path: 'src/Info.gql', content: 'query Info { species(id: 1) { id } }\n' },
    {
      path: 'src/App.vue',
      content: [
        '<script setup lang="ts">',
        "import { graphql } from '$flamme'",
        'const mark = graphql`mutation Mark { favorite(id: 1) { id } }`',
        'void mark',
        '</script>',
        '',
      ].join('\n'),
    },
  ]);
}

describe('the compiled-module rewrite seam', () => {
  it('rewrites the graphql() tags that survive in the compiled module', async () => {
    const project = await prepareDocumentProject();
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
        'import { graphql } from "$flamme";',
        'export const markDocument = graphql(`mutation Mark { favorite(id: 1) { id } }`);',
        'export default { setup() { return { markDocument }; } };',
        '',
      ].join('\n');
      const result = await runTransform(
        state,
        context(),
        compiled,
        `${join(project.dir, 'src/App.vue')}.ts?vue&vize`,
      );

      expect(result?.code).toContain("import Mark from '$flamme/artifacts/Mark';");
      expect(result?.code).toContain('export const markDocument = Mark;');
      expect(result?.code).not.toContain('graphql(`');
    } finally {
      await project.cleanup();
    }
  });

  it('fails loudly when a tag survives with no compiled artifact', async () => {
    const project = await prepareDocumentProject();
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
          'import { graphql } from "$flamme";',
          'const late = graphql(`fragment Late on Species { id }`);',
          '</script>',
          '',
        ].join('\n'),
      );
      const compiled = [
        'import { graphql } from "$flamme";',
        'const late = graphql(`fragment Late on Species { id }`);',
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
});
