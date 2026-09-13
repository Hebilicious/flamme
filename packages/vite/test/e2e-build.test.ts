import { loadConfig, generate } from '@flamme/core';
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
    // `Info` spreads a fragment that is colocated in the component: the only inline
    // document surface a `.vue` file still has (a `graphql()` query there is FLM1027).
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

  await buildProject(project);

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

      // The artifacts are real files written next to the source, not emitted
      // through `this.emitFile` (which is a warned no-op in the dev server).
      await expect(project.exists('.flamme/artifacts/Info.ts')).resolves.toBe(true);
      await expect(project.exists('.flamme/manifest.json')).resolves.toBe(true);

      // Every surface ended up in the bundle as the artifact module.
      expect(bundle).toContain(hashOf(info));
      expect(bundle).toContain(hashOf(second));
      expect(bundle).toContain(hashOf(inline));
      expect(bundle).toContain(hashOf(other));
      expect(bundle).toContain('"name": "Info"');
      // The component's own fragment is a first-class document with its own artifact,
      // and the operation that spreads it carries the definition in `raw`.
      expect(bundle).toContain(hashOf(label));
      expect(infoArtifact).toContain('fragment Label on Species');

      // The tag was compiled away: no tagged template survives in the bundle,
      // and each document text appears exactly once, as the artifact's `raw`
      // payload, never inlined again as a plain string at the call site.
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
