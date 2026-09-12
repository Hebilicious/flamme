/**
 * Build-mode source maps (`research/review-slice25-correctness.md` C3): the
 * rewrite inserts the artifact imports **without adding lines** in front of
 * mapped script content, so a position after the insertion maps back to its
 * exact `.vue` line in a `vite build` too, not only in the dev server (§10.2,
 * §13.1). `rewrite.test.ts` inspects the plugin's own map; this file is the
 * end-to-end build assertion the review asked for.
 */

import { originalPositionFor } from '@jridgewell/trace-mapping';
import { describe, expect, it } from 'vitest';

import { buildProject, readBundleWithMap } from './helpers/build.js';
import { FIXTURE_CONFIG, FIXTURE_SCHEMA, createTempProject } from './helpers/fixtures.js';

/** The marker the emitted bundle is searched for, inside `App.vue`. */
const MARKER = 'SOURCE_MARKER';

/**
 * `App.vue` with two documents, so the rewrite appends **two** artifact imports
 * (`Inline` from the tag, `Second` from the block): the exact shape that used
 * to shift every later line by one per import.
 */
const APP_LINES = [
  '<template>',
  '  <div>{{ label }}</div>',
  '</template>',
  '',
  '<script setup lang="ts">',
  "import { graphql } from '$houdini-vue'",
  "const inline = graphql`query Inline { species(id: 1) { id } }`",
  `const label = inline.name + '${MARKER}'`,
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
];

/** The 1-based line and 0-based column of the marker literal in `App.vue`. */
function markerPosition(): { readonly line: number; readonly column: number } {
  for (const [index, text] of APP_LINES.entries()) {
    const at = text.indexOf(`'${MARKER}'`);
    if (at !== -1) {
      // The map resolves the token inside the literal to the literal's start.
      return { line: index + 1, column: at };
    }
  }
  throw new Error('the fixture has no marker');
}

/** The 1-based line and 0-based column of `index` inside `code`. */
function positionOf(code: string, index: number): { readonly line: number; readonly column: number } {
  const before = code.slice(0, index);
  const lines = before.split('\n');
  return { line: lines.length, column: lines[lines.length - 1]?.length ?? 0 };
}

describe('the build source map of a rewritten .vue file', () => {
  it('keeps a position after the inserted artifact imports on its original line', async () => {
    const project = await createTempProject([
      { path: 'schema.graphql', content: FIXTURE_SCHEMA },
      { path: 'houdini-vue.config.ts', content: FIXTURE_CONFIG },
      { path: 'index.html', content: '<div id="app"></div>\n' },
      { path: 'src/App.vue', content: APP_LINES.join('\n') },
      {
        path: 'src/main.ts',
        content: [
          "import { createApp } from 'vue'",
          "import App from './App.vue'",
          "createApp(App).mount('#app')",
          '',
        ].join('\n'),
      },
    ]);
    try {
      await buildProject(project, { sourcemap: true });

      const { code, map } = await readBundleWithMap(project);
      const at = code.indexOf(MARKER);
      expect(at).toBeGreaterThan(-1);

      const original = originalPositionFor(map, positionOf(code, at));

      expect(original.source?.endsWith('App.vue')).toBe(true);
      expect({ line: original.line, column: original.column }).toEqual(markerPosition());
    } finally {
      await project.cleanup();
    }
  }, 120_000);
});
