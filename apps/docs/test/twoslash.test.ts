import { describe, expect, it } from 'vitest';

import {
  analyzeTwoslash,
  extractTwoslashQueries,
  renderTwoslashHtml,
} from '../scripts/twoslash.ts';

describe('build-time Twoslash over @pierre/highlights', () => {
  it('extracts // ^? query lines and preserves clean source lines', () => {
    const input = ['const count = 42;', '      ^?', '//    ^?', 'const name = "pikachu";'].join(
      '\n',
    );
    const result = extractTwoslashQueries(input);
    expect(result.querySites).toEqual([{ line: 1, column: 6 }]);
    expect(result.code).toBe('const count = 42;\n      ^?\nconst name = "pikachu";');
  });

  it('attaches real TypeScript hover signatures and inline ^? callouts with Pierre dual-theme styles', () => {
    const snippet = [
      "import { defineConfig } from '@flamme-graphql/core';",
      'const cfg = defineConfig({ schemaPath: "./schema.graphql" });',
      '//    ^?',
    ].join('\n');

    const analysis = analyzeTwoslash(snippet, 'typescript');
    expect(analysis.hovers.some((h) => h.text.includes('defineConfig'))).toBe(true);
    expect(analysis.queries).toHaveLength(1);
    expect(analysis.queries[0]?.text).toContain('FlammeConfig');

    const html = renderTwoslashHtml(snippet, 'typescript');
    expect(html).toContain('class="highlights pierre-twoslash"');
    expect(html).toContain('--hls-light');
    expect(html).toContain('--hls-dark');
    expect(html).toContain('class="twoslash-hover"');
    expect(html).toContain('data-twoslash-type=');
    expect(html).toContain('class="twoslash-query-line"');
    expect(html).not.toContain('//    ^?');
  });

  it('annotates Vue SFCs across both <fragment lang="graphql"> and <script setup>', () => {
    const sfc = `<fragment lang="graphql">
fragment SpriteInfo on Species @loading {
  name
}
</fragment>

<script setup vapor lang="ts">
import { fragmentProp, useFragment } from '@flamme-graphql/vue';

const props = defineProps({ species: fragmentProp(SpriteInfo) });
const { data } = useFragment(() => props.species, SpriteInfo);
</script>`;

    const html = renderTwoslashHtml(sfc, 'vue');
    expect(html).toContain('directive @loading');
    expect(html).toContain('fragment SpriteInfo on Species');
    expect(html).toContain('data-twoslash-type=');
    expect(html).toContain('fragmentProp');
    expect(html).toContain('#ff678d');
  });

  it('annotates canonical GraphQL directives safely and ignores prototype property names', () => {
    const gql = `query Info($id: Int!) @cache(policy: CacheOrNetwork) {
  species(id: $id) {
    id @required
    ...SpriteInfo @prepend @listID(value: "1") @constructor @toString
  }
}`;
    const html = renderTwoslashHtml(gql, 'graphql');
    expect(html).toContain(
      'directive @cache(policy: CachePolicy, partial: Boolean) on QUERY | MUTATION | SUBSCRIPTION',
    );
    expect(html).toContain('directive @required on FIELD | FRAGMENT_SPREAD');
    expect(html).toContain('directive @prepend on FRAGMENT_SPREAD');
    expect(html).toContain('directive @listID(value: ID!) on FRAGMENT_SPREAD');
    expect(html).toContain('query Info');
    expect(html).toContain('spread ...SpriteInfo');
  });
});
