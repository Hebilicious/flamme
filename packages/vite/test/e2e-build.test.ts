import { loadConfig, generate } from '@flamme-graphql/core';
import { describe, expect, it } from 'vitest';

import { buildProject, countOccurrences, hashOf, readBundle } from './helpers/build.js';
import {
  FIXTURE_CONFIG,
  FIXTURE_SCHEMA,
  createTempProject,
  type TempProject,
} from './helpers/fixtures.js';

/** One app that exercises the `.gql` and `graphql()` surfaces at once. */
async function buildFixtureProject(): Promise<TempProject> {
  const project = await createTempProject([
    { path: 'schema.graphql', content: FIXTURE_SCHEMA },
    { path: 'flamme.config.ts', content: FIXTURE_CONFIG },
    { path: 'index.html', content: '<div id="app"></div>\n' },
    { path: 'src/Info.gql', content: 'query Info { species(id: 1) { id ...Label } }\n' },
    {
      path: 'src/Second.gql',
      content: 'query Second { species(id: 1) { flavorText } }\n',
    },
    {
      path: 'src/App.vue',
      content: [
        '<template>',
        '  <div>{{ label }}</div>',
        '</template>',
        '',
        '<script setup lang="ts">',
        "import { graphql } from '$flamme'",
        "import Second from './Second.gql'",
        'const labelFragment = graphql`fragment Label on Species { name }`',
        'const inline = graphql`mutation Inline { favorite(id: 1) { id } }`',
        'const label = labelFragment.name + inline.name + Second.name',
        '</script>',
        '',
      ].join('\n'),
    },
    {
      path: 'src/main.ts',
      content: [
        "import { createApp } from 'vue'",
        "import { graphql } from '$flamme'",
        "import Info from './Info.gql'",
        "import App from './App.vue'",
        'const other = graphql`query Other { species(id: 1) { name } }`',
        'console.log(Info, other)',
        "createApp(App).mount('#app')",
        '',
      ].join('\n'),
    },
  ]);

  await buildProject(project, {
    pluginOptions: {
      virtual: false,
      config: { schema: './schema.graphql', include: ['src/**/*.{vue,ts,gql}'] },
    },
  });

  return project;
}

describe('a real vite build', () => {
  it('bundles the generated artifacts and rewrites every document surface', async () => {
    const project = await buildFixtureProject();
    try {
      const bundle = await readBundle(project);
      const info = await project.read('.flamme/artifacts/Info.ts');
      const second = await project.read('.flamme/artifacts/Second.ts');
      const inline = await project.read('.flamme/artifacts/Inline.ts');
      const other = await project.read('.flamme/artifacts/Other.ts');
      const label = await project.read('.flamme/artifacts/Label.ts');
      const infoArtifact = await project.read('.flamme/artifacts/Info.ts');

      await expect(project.exists('.flamme/artifacts/Info.ts')).resolves.toBe(true);
      await expect(project.exists('.flamme/manifest.json')).resolves.toBe(true);

      expect(bundle).toContain(hashOf(info));
      expect(bundle).toContain(hashOf(second));
      expect(bundle).toContain(hashOf(inline));
      expect(bundle).toContain(hashOf(other));
      expect(bundle).toContain('"name": "Info"');
      expect(bundle).toContain(hashOf(label));
      expect(infoArtifact).toContain('fragment Label on Species');

      expect(bundle).not.toContain('graphql`');
      expect(countOccurrences(bundle, 'mutation Inline')).toBe(1);
      expect(countOccurrences(bundle, 'query Other')).toBe(1);
      expect(countOccurrences(bundle, 'query Second')).toBe(1);
      expect(bundle).not.toContain('"mutation Inline');
      expect(bundle).not.toContain('"query Other');
      expect(bundle).toContain('"name": "Inline"');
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
        'Label',
        'Other',
        'Second',
      ]);
    } finally {
      await project.cleanup();
    }
  }, 120_000);
});
