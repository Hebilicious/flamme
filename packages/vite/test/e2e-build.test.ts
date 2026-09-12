import { readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import vue from '@vitejs/plugin-vue';
import { loadConfig, generate } from '@houdini-vue/core';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';

import { houdiniVue } from '../src/index.js';

import {
  FIXTURE_CONFIG,
  FIXTURE_SCHEMA,
  createTempProject,
  type TempProject,
} from './helpers/fixtures.js';

/** The directory of the workspace's `vue` package, for the fixture's alias. */
function vueDirectory(): string {
  const entry = createRequire(import.meta.url).resolve('vue');
  return dirname(entry).endsWith('dist') ? dirname(dirname(entry)) : dirname(entry);
}

/** Reads the single JS chunk a fixture build produced. */
async function readBundle(project: TempProject): Promise<string> {
  const assets = await readdir(join(project.dir, 'dist/assets')).catch(() => [] as string[]);
  const files = await readdir(join(project.dir, 'dist')).catch(() => [] as string[]);
  const candidates = [
    ...files.filter((file) => file.endsWith('.js')).map((file) => join(project.dir, 'dist', file)),
    ...assets.filter((file) => file.endsWith('.js')).map((file) => join(project.dir, 'dist/assets', file)),
  ];
  const first = candidates[0];
  if (first === undefined) {
    throw new Error('the fixture build produced no JS chunk');
  }
  return project.read(first.slice(project.dir.length + 1));
}

/** How often `needle` occurs in `haystack`. */
function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/** The hash of a generated artifact, read from disk. */
function hashOf(artifact: string): string {
  const match = /"hash": "(?<hash>[0-9a-f]+)"/.exec(artifact);
  if (match?.groups?.['hash'] === undefined) {
    throw new Error('the artifact has no hash');
  }
  return match.groups['hash'];
}

/** One app that exercises the `.gql`, `graphql()` and `<gql>` surfaces at once. */
async function buildFixtureProject(): Promise<TempProject> {
  const project = await createTempProject([
    { path: 'schema.graphql', content: FIXTURE_SCHEMA },
    { path: 'houdini-vue.config.ts', content: FIXTURE_CONFIG },
    { path: 'index.html', content: '<div id="app"></div>\n' },
    { path: 'src/Info.gql', content: 'query Info { species(id: 1) { id name } }\n' },
    {
      path: 'src/App.vue',
      content: [
        '<template>',
        '  <div>{{ label }}</div>',
        '</template>',
        '',
        '<script setup lang="ts">',
        "import { graphql } from '$houdini-vue'",
        "const inline = graphql`query Inline { species(id: 1) { id } }`",
        'const label = inline.name',
        '</script>',
        '',
        '<gql>',
        'query Second {',
        '  species(id: 1) {',
        '    flavorText',
        '  }',
        '}',
        '</gql>',
        '',
      ].join('\n'),
    },
    {
      path: 'src/main.ts',
      content: [
        "import { createApp } from 'vue'",
        "import { graphql } from '$houdini-vue'",
        "import Info from './Info.gql'",
        "import App from './App.vue'",
        'const other = graphql`query Other { species(id: 1) { name } }`',
        'console.log(Info, other)',
        "createApp(App).mount('#app')",
        '',
      ].join('\n'),
    },
  ]);

  await build({
    root: project.dir,
    configFile: false,
    logLevel: 'silent',
    plugins: [houdiniVue({ config: { schema: './schema.graphql' } }), vue()],
    resolve: { alias: { vue: vueDirectory() } },
    build: {
      outDir: 'dist',
      minify: false,
      rollupOptions: { input: join(project.dir, 'src/main.ts') },
    },
  });

  return project;
}

describe('a real vite build', () => {
  it('bundles the generated artifacts and rewrites every document surface', async () => {
    const project = await buildFixtureProject();
    try {
      const bundle = await readBundle(project);
      const info = await project.read('.houdini-vue/artifacts/Info.ts');
      const second = await project.read('.houdini-vue/artifacts/Second.ts');
      const inline = await project.read('.houdini-vue/artifacts/Inline.ts');
      const other = await project.read('.houdini-vue/artifacts/Other.ts');

      // The artifacts are real files written next to the source, not emitted
      // through `this.emitFile` (which is a warned no-op in the dev server).
      await expect(project.exists('.houdini-vue/artifacts/Info.ts')).resolves.toBe(true);
      await expect(project.exists('.houdini-vue/manifest.json')).resolves.toBe(true);

      // Every surface ended up in the bundle as the artifact module.
      expect(bundle).toContain(hashOf(info));
      expect(bundle).toContain(hashOf(second));
      expect(bundle).toContain(hashOf(inline));
      expect(bundle).toContain(hashOf(other));
      expect(bundle).toContain('"name": "Info"');

      // The tag was compiled away: no tagged template survives in the bundle,
      // and each document text appears exactly once, as the artifact's `raw`
      // payload, never inlined again as a plain string at the call site.
      expect(bundle).not.toContain('graphql`');
      expect(countOccurrences(bundle, 'query Inline')).toBe(1);
      expect(countOccurrences(bundle, 'query Other')).toBe(1);
      expect(countOccurrences(bundle, 'query Second')).toBe(1);
      expect(bundle).not.toContain('"query Inline');
      expect(bundle).not.toContain('"query Other');
      expect(bundle).toContain('"name": "Inline"');

      // The component's `<gql>` block was served through our own virtual module.
      expect(bundle).not.toContain('<gql>');
    } finally {
      await project.cleanup();
    }
  }, 120_000);

  it('writes the same tree the CLI driver writes', async () => {
    const project = await buildFixtureProject();
    try {
      const config = await loadConfig(project.dir);
      const result = await generate(config);

      expect(result.written).toEqual([]);
      expect(result.artifacts.map((artifact) => artifact.name).toSorted()).toEqual([
        'Info',
        'Inline',
        'Other',
        'Second',
      ]);
    } finally {
      await project.cleanup();
    }
  }, 120_000);
});
