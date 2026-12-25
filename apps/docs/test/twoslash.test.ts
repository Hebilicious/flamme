import { describe, expect, it, onTestFinished } from 'vitest';

import { renderMarkdown, searchTextOf } from '../scripts/build-content.ts';
import {
  analyzeTwoslash,
  extractTwoslashQueries,
  lookupDirective,
  renderTwoslashHtml,
} from '../scripts/twoslash.ts';
import { loadPierreHighlighter, renderPierreHtml } from '../src/pierre.ts';
import { mountTwoslashPopover } from '../src/twoslash.ts';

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
    expect(html).toMatch(/<span class="twoslash-query-type"><span style="[^"]*--hls-light:/);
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
      'directive @cache(policy: CachePolicy) on QUERY | MUTATION | SUBSCRIPTION',
    );
    expect(html).toContain('directive @required on FIELD | FRAGMENT_SPREAD');
    expect(html).toContain('directive @prepend on FRAGMENT_SPREAD');
    expect(html).toContain('directive @listID(value: ID!) on FRAGMENT_SPREAD');
    expect(html).toContain('query Info');
    expect(html).toContain('spread ...SpriteInfo');
    expect(lookupDirective('cache')?.docs).not.toContain('partial-read');
    expect(lookupDirective('partial')?.docs).toContain('isComplete(data)');
  });

  it('renders interactive studio highlights with safe hover escaping, UTF-16 offsets, inline blocks, and lang filtering', async () => {
    const highlighter = await loadPierreHighlighter();

    const html = renderPierreHtml(
      highlighter,
      [
        '<fragment lang="graphql">fragment A on Species { id }</fragment><fragment lang="gql">fragment B on Species { name }</fragment>',
        '<fragment lang="graphql"></fragment>',
        '<fragment lang="other">fragment Ignored on Species { id }</fragment>',
        '<script setup vapor lang="ts">',
        'const label = "Pokédex 🔥";',
        'const value = useFragment(() => props.species, A);',
        '</script>',
      ].join('\n'),
      'vue',
      [
        {
          text: 'useFragment',
          type: 'useFragment<T extends Artifact<"fragment">>(src: () => Key & "<x>")',
          docs: 'Reads "masked" fields & keeps <template> isolated.',
        },
      ],
    );

    expect(html).toContain('fragment A on Species');
    expect(html).toContain('fragment B on Species');
    expect(html).not.toContain('fragment Ignored on Species -&gt;');
    expect(html).not.toContain('fragment Ignored on Species ->');
    expect(html).toContain(
      'data-twoslash-type="useFragment&lt;T extends Artifact&lt;&quot;fragment&quot;&gt;&gt;(src: () =&gt; Key &amp; &quot;&lt;x&gt;&quot;)"',
    );
    expect(html).toContain(
      'data-twoslash-docs="Reads &quot;masked&quot; fields &amp; keeps &lt;template&gt; isolated."',
    );
    const plainText = html
      .replaceAll(/<[^>]+>/gu, '')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&quot;', '"')
      .replaceAll('&amp;', '&');
    expect(plainText).toContain(
      '<fragment lang="graphql">fragment A on Species { id }</fragment><fragment lang="gql">fragment B on Species { name }</fragment>',
    );
    expect(plainText).toContain('<fragment lang="graphql"></fragment>');

    const streamHtml = renderPierreHtml(
      highlighter,
      'query Feed {\n  ...Details @defer(label: "details")\n  items @stream(initialCount: 2) { id }\n}',
      'graphql',
    );
    expect(streamHtml).toContain('directive @defer(');
    expect(streamHtml).toContain('directive @stream(');
  });

  it('deduplicates page tooltip signatures and mounts syntax-highlighted popover spans', async () => {
    const { html } = await renderMarkdown(
      'Use `@partial` with `@partial` and `@cache`.\n\n```graphql\nquery Q @partial @cache(policy: CacheOnly) {\n  id\n}\n```\n',
      {
        origin: 'test/tooltips.md',
        linkFor: (slug) => `/${slug}`,
      },
    );

    expect(searchTextOf(html)).not.toContain('directive @partial');

    const host = document.createElement('div');
    host.innerHTML = html;
    document.body.append(host);
    const cleanup = mountTwoslashPopover();
    onTestFinished(() => {
      cleanup();
      host.remove();
    });

    const sigTemplates = host.querySelectorAll<HTMLTemplateElement>('template.twoslash-sigs');
    expect(sigTemplates).toHaveLength(1);
    const partialEntries = [
      ...(sigTemplates[0]?.content.querySelectorAll('[data-twoslash-sig]') ?? []),
    ].filter((el) => el.textContent?.includes('directive @partial'));
    expect(partialEntries).toHaveLength(1);

    const directives = host.querySelectorAll<HTMLElement>('.inline-directive.twoslash-hover');
    expect(directives.length).toBeGreaterThanOrEqual(3);

    directives[0]?.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    const popup = document.body.querySelector<HTMLElement>('[role="tooltip"]');
    expect(popup?.hidden).toBe(false);
    const highlightedTokens =
      popup?.querySelectorAll('span[style*="--hls-light:"][style*="--hls-dark:"]') ?? [];
    expect(highlightedTokens.length).toBeGreaterThan(1);
    expect(popup?.querySelector('code')?.textContent).toBe(
      'directive @partial on QUERY | FRAGMENT_DEFINITION',
    );
  });

  it('resolves $flamme aliases and runtime/vue subpath exports to real TypeScript types', () => {
    const snippet = [
      "import { createMockClient, mockFragment, mountWithFlamme } from '@flamme-graphql/vue/testing';",
      "import { extractDevtoolsSnapshot } from '@flamme-graphql/vue/devtools';",
      "import { SpeciesCard, SpeciesDetail } from '$flamme';",
      "import type { ClientName } from '$flamme/clients';",
      "import { records } from '$flamme/routes';",
      'const mock = createMockClient();',
      'const result = await mock.client.query(SpeciesDetail, { variables: { id: 25 } });',
      'const name = result.data?.species?.name;',
      '//    ^?',
      'const key = mockFragment(mock, SpeciesCard, { id: 25, name: "Pikachu", sprites: { front: "a" } });',
      '//    ^?',
      'const clientName: ClientName = "shop";',
      'const snap = extractDevtoolsSnapshot([]);',
      'void mountWithFlamme;',
      'void records;',
      'void clientName;',
      'void snap;',
    ].join('\n');

    const analysis = analyzeTwoslash(snippet, 'typescript');
    expect(analysis.queries).toHaveLength(2);
    expect(analysis.queries[0]?.text).toContain('string | undefined');
    expect(analysis.queries[1]?.text).toContain('SpeciesCard$key');
    expect(analysis.hovers.some((h) => h.text.includes('MockClient'))).toBe(true);
    expect(analysis.hovers.some((h) => h.text.includes('DevtoolsSnapshot'))).toBe(true);
    expect(analysis.hovers.some((h) => h.text.includes('FlammeRoute'))).toBe(true);
  });
});
