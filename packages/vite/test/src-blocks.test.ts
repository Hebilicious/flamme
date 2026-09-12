/**
 * `<gql src="…">` blocks (`research/review-slice25-adversarial.md` §1.3 F1):
 * `@vitejs/plugin-vue` emits the block's sub-request for the **target** file
 * (`<target>?vue&type=gql&index=<global>&src=true&lang.gql`), and the rewrite
 * emits one for the target too. Both are served from the target document's
 * artifact (spec §4.3); the `.gql` text is never SFC-parsed, and a target that
 * was not compiled gets a diagnostic naming the target.
 */

import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  CODEGEN_PLUGIN_NAME,
  VizeSeamError,
  createArtifactIndex,
  createPluginState,
  rewriteFile,
  runConfig,
  runConfigResolved,
  runLoad,
  type PluginState,
} from '../src/index.js';
import type { PluginContextLike } from '../src/context.js';

import { buildProject, countOccurrences, hashOf, readBundle } from './helpers/build.js';
import {
  FIXTURE_CONFIG,
  FIXTURE_SCHEMA,
  createTempProject,
  record as artifactRecord,
  type TempProject,
} from './helpers/fixtures.js';

/** The sub-request plugin-vue emits for a `<gql src="…">` block of an SFC. */
function pluginVueRequest(target: string, globalIndex: number): string {
  return `${target}?vue&type=gql&index=${globalIndex}&src=true&lang.gql`;
}

/** The message of whatever a rejected promise produced. */
function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** A plugin-context stand-in that records nothing and warns about nothing. */
function context(): PluginContextLike {
  return {
    warn: () => undefined,
    error: (message: string): never => {
      throw new Error(message);
    },
    addWatchFile: () => undefined,
    getModuleIds: () => [][Symbol.iterator](),
  };
}

/** A state with the config/analyzer hooks already run, and no codegen pass. */
async function stateFor(root: string): Promise<PluginState> {
  const state = createPluginState({ config: { schema: './schema.graphql' } });
  await runConfig(state, { root });
  await runConfigResolved(state, {
    root,
    command: 'build',
    isProduction: true,
    plugins: [{ name: CODEGEN_PLUGIN_NAME }],
    logger: { warn: () => undefined, info: () => undefined },
  });
  return state;
}

/** One src target: where it lives, what document it holds and how the SFC points at it. */
interface SrcTarget {
  /** Project-relative path of the target document. */
  readonly path: string;
  /** The GraphQL text it holds, whose definition names the document. */
  readonly content: string;
  /** The `src` attribute the `.vue` file writes. */
  readonly src: string;
  /** The `./x.gql` specifier a `main.ts` would use, when it imports the target. */
  readonly specifier?: string;
}

/**
 * An app whose `.vue` surface is a `<gql src="…">` block. The document is
 * reached through the block (or through an ordinary `.gql` import, for the
 * case where the target is inside `include`), never through the typed
 * `$houdini-vue` binding: a temp project has no `node_modules` for the
 * generated runtime index to resolve `@houdini-vue/runtime` from.
 */
async function srcProject(target: SrcTarget): Promise<TempProject> {
  return createTempProject([
    { path: 'schema.graphql', content: FIXTURE_SCHEMA },
    { path: 'houdini-vue.config.ts', content: FIXTURE_CONFIG },
    { path: 'index.html', content: '<div id="app"></div>\n' },
    { path: target.path, content: target.content },
    {
      path: 'src/App.vue',
      content: [
        '<template>',
        '  <div>{{ label }}</div>',
        '</template>',
        '',
        '<script setup lang="ts">',
        'const label = "static"',
        '</script>',
        '',
        `<gql src="${target.src}" />`,
        '',
      ].join('\n'),
    },
    {
      path: 'src/main.ts',
      content: [
        "import { createApp } from 'vue'",
        "import App from './App.vue'",
        ...(target.specifier === undefined
          ? []
          : [`import Document from '${target.specifier}'`, 'console.log(Document.name)']),
        "createApp(App).mount('#app')",
        '',
      ].join('\n'),
    },
  ]);
}

/** The code our plugin served for the `<gql src>` request of a build. */
function servedSrcModule(record: {
  readonly ids: readonly string[];
  readonly code: ReadonlyMap<string, string>;
}): string | undefined {
  const id = record.ids.find((candidate) => /[?&]src(?:=|$)/.test(candidate));
  return id === undefined ? undefined : record.code.get(id);
}

describe('<gql src> blocks', () => {
  it('serves the block from the target document artifact', async () => {
    const project = await srcProject({
      path: 'src/Something.gql',
      content: 'query Something { species(id: 1) { id name } }\n',
      src: './Something.gql',
      specifier: './Something.gql',
    });
    try {
      const record = await buildProject(project);

      const artifact = await project.read('.houdini-vue/artifacts/Something.ts');
      const bundle = await readBundle(project);

      // The block's own module is the target document's artifact re-export:
      // no SFC parse, no `export default null`, no second copy of the document.
      expect(servedSrcModule(record)).toBe(
        "export { default } from '$houdini-vue/artifacts/Something'",
      );
      expect(bundle).toContain(hashOf(artifact));
      expect(bundle).toContain('"name": "Something"');
      expect(countOccurrences(bundle, 'query Something')).toBe(1);
      expect(bundle).not.toContain('src=true');
      expect(bundle).not.toContain('<gql');
    } finally {
      await project.cleanup();
    }
  }, 120_000);

  it('follows a src target that include does not match', async () => {
    // §4.2/§4.3 gate `src` targets on the project directory only: `include`
    // decides which files are *discovered*, and HV1017 applies to `.gql`
    // imports, not to a `<gql src>` block, so the target still compiles and the
    // block still resolves to its artifact.
    const project = await srcProject({
      path: 'documents/Excluded.gql',
      content: 'query Something { species(id: 1) { flavorText } }\n',
      src: '../documents/Excluded.gql',
    });
    try {
      const record = await buildProject(project, {
        pluginOptions: { config: { schema: './schema.graphql', include: ['src/**/*.{vue,ts}'] } },
      });

      await expect(project.exists('.houdini-vue/artifacts/Something.ts')).resolves.toBe(true);
      expect(servedSrcModule(record)).toBe(
        "export { default } from '$houdini-vue/artifacts/Something'",
      );
    } finally {
      await project.cleanup();
    }
  }, 120_000);

  it('fails with the codegen diagnostic when the target is missing', async () => {
    const project = await srcProject({
      path: 'src/Other.gql',
      content: 'query Other { species(id: 1) { id } }\n',
      src: './Missing.gql',
    });
    try {
      const error = await buildProject(project).then(
        () => undefined,
        (cause: unknown) => cause,
      );
      const message = messageOf(error);

      expect(message).toContain('HV1011');
      expect(message).toContain('Missing.gql');
      expect(message).toContain('cannot be read');
      expect(message).not.toContain('SFC could not be analyzed');
    } finally {
      await project.cleanup();
    }
  }, 120_000);

  it('reports a target with no artifact instead of SFC-parsing the .gql text', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'houdini-vue.config.ts', content: FIXTURE_CONFIG },
      { path: 'src/Something.gql', content: 'query Something { species(id: 1) { id name } }\n' },
    ]);
    try {
      const state = await stateFor(project.dir);
      const target = join(project.dir, 'src/Something.gql');
      const analyzed: string[] = [];
      state.analyzer = {
        name: 'vue-compiler-sfc',
        analyze: (_source, filename) => {
          analyzed.push(filename);
          throw new Error('the .gql target must never be SFC-analyzed');
        },
      };

      const error = await runLoad(state, context(), pluginVueRequest(target, 0)).then(
        () => undefined,
        (cause: unknown) => cause,
      );

      expect(error).toBeInstanceOf(VizeSeamError);
      expect(messageOf(error)).toContain(target);
      expect(messageOf(error)).toMatch(/no compiled artifact/i);
      expect(messageOf(error)).not.toContain('SFC could not be analyzed');
      expect(analyzed).toEqual([]);
    } finally {
      await project.cleanup();
    }
  });

  it('refuses a src target outside the project directory', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'houdini-vue.config.ts', content: FIXTURE_CONFIG },
    ]);
    try {
      const state = await stateFor(project.dir);
      const outside = resolve(project.dir, '..', 'houdini-vue-outside.gql');
      state.analyzer = {
        name: 'vue-compiler-sfc',
        analyze: () => {
          throw new Error('an outside target must never reach the analyzer');
        },
      };

      const error = await runLoad(state, context(), pluginVueRequest(outside, 0)).then(
        () => undefined,
        (cause: unknown) => cause,
      );

      expect(error).toBeInstanceOf(VizeSeamError);
      expect(messageOf(error)).toContain(outside);
      expect(messageOf(error)).toMatch(/outside the project/i);
      expect(messageOf(error)).not.toContain('SFC could not be analyzed');
    } finally {
      await project.cleanup();
    }
  });

  it('points the transform import at the target document', () => {
    const index = createArtifactIndex([
      artifactRecord('SpeciesInfo', {
        file: '/app/src/queries/species.gql',
        source: 'src/queries/species.gql',
      }),
    ]);
    const source = [
      '<script setup lang="ts">',
      'const a = 1',
      '</script>',
      '<gql src="./queries/species.gql" />',
      '',
    ].join('\n');

    const result = rewriteFile(source, {
      filename: '/app/src/App.vue',
      relativePath: 'src/App.vue',
      index,
    });

    expect(result.code).toContain(
      "import SpeciesInfo from '/app/src/queries/species.gql?vue&type=gql&index=0&src=true'",
    );
    expect(result.blocks).toEqual([{ index: 0, name: undefined, empty: true }]);
    expect(result.documents.map((document) => document.name)).toEqual(['SpeciesInfo']);
  });
});
