import { describe, expect, it } from 'vitest';

import { createHmrRunner } from '../src/hmr.js';
import { createArtifactIndex } from '../src/indexes.js';
import { rewriteFile } from '../src/rewrite.js';

describe('Vite SFC <fragment> block rewrite and HMR', () => {
  it('strips <fragment lang="graphql"> and injects the exact artifact binding into <script setup>', () => {
    const source = `<fragment lang="graphql">
fragment SpriteInfo on Species {
  id
  sprites {
    front
  }
}
</fragment>

<script setup lang="ts" vapor>
import { useFragment } from '@flamme-graphql/vue';

const props = defineProps<{ species: SpriteInfo$key }>();
const data = useFragment(SpriteInfo, () => props.species);
</script>

<template>
  <img v-if="data?.sprites?.front" :src="data.sprites.front" />
</template>
`;
    const index = createArtifactIndex([
      {
        name: 'SpriteInfo',
        artifactFile: 'artifacts/SpriteInfo.ts',
        file: '/app/src/components/Sprite.vue',
        kind: 'fragment',
      },
    ]);

    const result = rewriteFile(source, {
      filename: '/app/src/components/Sprite.vue',
      relativePath: 'src/components/Sprite.vue',
      index,
      preserveDocumentImports: true,
    });

    expect(result.changed).toBe(true);
    expect(result.code).not.toContain('<fragment');
    expect(result.code).not.toContain('</fragment>');
    expect(result.code).toContain("import SpriteInfo from '$flamme/artifacts/SpriteInfo';");
    expect(result.code).not.toContain('SpriteInfo$artifact');
    expect(result.documents).toEqual([
      { name: 'SpriteInfo', local: 'SpriteInfo', surface: 'sfc-fragment' },
    ]);
  });

  it('classifies .vue files containing <fragment> blocks as owned by HMR', async () => {
    const runner = createHmrRunner({
      projectDir: '/app',
      runtimeDir: '/app/.flamme',
      include: ['src/**/*.{gql,graphql,vue}'],
      regenerate: async () => [],
      readFile: async (file) =>
        file.endsWith('Sprite.vue')
          ? '<fragment lang="gql">\nfragment SpriteInfo on Species { id }\n</fragment>\n'
          : '<template><div /></template>\n',
      isKnownDocumentFile: () => false,
      isOwnWrite: () => false,
      onDelete: () => {},
      invalidate: () => {},
      send: () => {},
    });

    expect(await runner.ownership('/app/src/components/Sprite.vue')).toBe('owned');
    expect(await runner.ownership('/app/src/components/Plain.vue')).toBe('other');
  });
});
