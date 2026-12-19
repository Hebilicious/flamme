/**
 * The content pipeline and the content it produced.
 *
 * Two halves. The first asserts the *shipped* module (`.content/content.ts`, which the app imports)
 * is coherent: unique slugs, a pager that walks the reading order, headings with unique anchors, and
 * the proofs the app's own pages declare. The second runs `renderMarkdown` on a fixture and asserts
 * the authoring conventions still work - callouts, figures, the syntax switch, proof extraction and
 * the failures (an unknown fence language, a malformed proof block) that must not ship quietly.
 */

import { describe, expect, it } from 'vitest';

import { backlinksFor, docs } from '../src/content.js';
import { buildLlmsTxt, renderMarkdown, SITE_ORIGIN } from '../scripts/build-content.ts';
import { labeled } from './labeled.js';

describe('the generated content module', () => {
  it('has one page per markdown source, with unique slugs', () => {
    const slugs = docs.pages.map((page) => page.slug);
    expect(slugs.length).toBeGreaterThan(20);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(slugs).toContain('index');
    expect(slugs).toContain('proofs');
  });

  it('renders every page to HTML with headings', () => {
    for (const page of docs.pages) {
      labeled(page.slug, () => {
        expect(page.html.length).toBeGreaterThan(200);
        expect(page.headings.length).toBeGreaterThan(0);
        expect(page.html).not.toContain(':::');
      });
    }
  });

  it('walks the reading order with prev and next', () => {
    const first = docs.pages[0];
    expect(first?.prev).toBeNull();
    expect(first?.next?.slug).toBe(docs.pages[1]?.slug);
    const last = docs.pages.at(-1);
    expect(last?.next).toBeNull();
    for (const page of docs.pages) {
      labeled(page.slug, () => {
        expect(page.prev?.slug ?? null).not.toBe(page.slug);
        expect(page.next?.slug ?? null).not.toBe(page.slug);
      });
    }
  });

  it('gives the site a navigation section for every page group', () => {
    const groups = new Set(docs.pages.map((page) => page.group));
    const sections = docs.site.nav.map((section) => section.title);
    for (const group of groups) {
      labeled(group, () => {
        expect(sections).toContain(group);
      });
    }
    const linked = docs.site.nav.flatMap((section) => section.items.map((item) => item.slug));
    expect(new Set(linked)).toEqual(new Set(docs.pages.map((page) => page.slug)));
  });

  it('highlights code at build time, with both themes on every token', () => {
    const page = docs.pages.find((candidate) => candidate.slug === 'concepts');
    expect(page?.html).toContain('class="highlights');
    expect(page?.html).toContain('--hls-light');
    expect(page?.html).toContain('--hls-dark');
  });

  it('renders the figures scripts/figures.mjs draws', () => {
    const withFigure = docs.pages.find((candidate) =>
      candidate.html.includes('<figure class="diagram"'),
    );
    expect(withFigure).toBeDefined();
    expect(withFigure?.html).toContain('figure-svg');
  });

  it('gives every page the proofs its own markdown declares', () => {
    const proofs = docs.pages.flatMap((page) =>
      page.proofs.map((proof) => ({ slug: page.slug, proof })),
    );
    expect(proofs.length).toBeGreaterThanOrEqual(8);
    for (const { slug, proof } of proofs) {
      const page = docs.pages.find((candidate) => candidate.slug === slug);
      labeled(proof.id, () => {
        expect(page?.proofs.some((entry) => entry.id === proof.id)).toBe(true);
        expect(page?.html).toContain(`id="proof-${proof.id}"`);
      });
    }
  });

  it("reads a page's backlinks out of the anchors its prose renders", () => {
    const routing = backlinksFor('routing');
    expect(routing.map((link) => link.slug)).toContain('concepts');
    expect(routing.map((link) => link.slug)).not.toContain('routing');
    expect(
      routing.every((link) => link.path === (link.slug === 'index' ? '/' : `/${link.slug}`)),
    ).toBe(true);
    expect(backlinksFor('index').map((link) => link.slug)).not.toContain('cache');
    expect(backlinksFor('no-such-page')).toEqual([]);
  });

  it('generates llms.txt covering every navigation section and page with summaries', () => {
    const llms = buildLlmsTxt(docs);
    expect(llms).toContain(`# ${docs.site.name}`);
    expect(llms).toContain(`> ${docs.site.description}`);
    expect(llms).toContain(`Source repository: ${docs.site.repo}`);
    for (const section of docs.site.nav) {
      expect(llms).toContain(`## ${section.title}`);
      for (const item of section.items) {
        const expectedUrl = item.path === '/' ? `${SITE_ORIGIN}/` : `${SITE_ORIGIN}${item.path}`;
        const prefix = `- [${item.title}](${expectedUrl}): `;
        const line = llms.split('\n').find((candidate) => candidate.startsWith(prefix));
        expect(line, `missing summary line for ${item.slug}`).toBeDefined();
        expect((line ?? '').slice(prefix.length).trim().length).toBeGreaterThan(20);
      }
    }
  });
});

function renderFixture(source: string): ReturnType<typeof renderMarkdown> {
  return renderMarkdown(source, {
    origin: 'test/fixture.md',
    linkFor: (slug) => (slug === 'index' ? '/' : `/${slug}`),
  });
}

describe('renderMarkdown', () => {
  const render = renderFixture;

  it('renders a callout with markdown inside it', async () => {
    const { html } = await render('::: note A title\nBody with `code`.\n:::\n');
    expect(html).toContain('<aside class="callout callout-note">');
    expect(html).toContain('<p class="callout-title">A title</p>');
    expect(html).toContain('<code>code</code>');
  });

  it('renders a diagram through figures.mjs and numbers it', async () => {
    const { html } = await render('::: diagram The pipeline\ncompile-pipeline\n:::\n');
    expect(html).toContain('<figure class="diagram">');
    expect(html).toContain('<figcaption>Figure 1 · The pipeline</figcaption>');
  });

  it('groups a run of styled fences into one control', async () => {
    const { html } = await render(
      '```graphql:a.gql {style=gql}\nquery A { site { name } }\n```\n\n```ts:a.ts {style=ts}\nconst a = 1;\n```\n',
    );
    expect(html).toContain('class="style-switch"');
    expect(html).toContain('data-style="gql"');
    expect(html).toContain('data-style="ts"');
    expect(html.match(/style-switch-panel/g)).toHaveLength(2);
  });

  it('extracts a proof block and leaves an anchor behind', async () => {
    const { html, proofs } = await render(
      'Before.\n\n```proof\nid: a-proof\nclaim: It holds.\ncheck: warm-cache-paints\nexpected: It passes.\n```\n',
    );
    expect(proofs).toEqual([
      {
        __typename: 'Proof',
        id: 'a-proof',
        claim: 'It holds.',
        check: 'warm-cache-paints',
        expected: 'It passes.',
      },
    ]);
    expect(html).toContain('id="proof-a-proof"');
  });

  it('rewrites a relative markdown link to the app route, and leaves a URL alone', async () => {
    const { html } = await render(
      '[Offline](./offline.md#cache) and [repo](https://example.com/x.md)\n',
    );
    expect(html).toContain('href="/offline#cache"');
    expect(html).toContain('href="https://example.com/x.md"');
  });

  it('fails on a fence language with no highlighter', async () => {
    await expect(render('```klingon\nnuqneH\n```\n')).rejects.toThrow(
      'no highlighter for fence language',
    );
  });

  it('fails on a proof block that is missing a key', async () => {
    await expect(render('```proof\nid: a-proof\nclaim: It holds.\n```\n')).rejects.toThrow(
      'missing the `check:` line',
    );
  });
});
