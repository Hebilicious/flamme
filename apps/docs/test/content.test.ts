/**
 * The content pipeline and the content it produced.
 *
 * Two halves. The first asserts the *shipped* module (`.content/content.ts`, which the app imports)
 * is coherent: unique slugs, a pager that walks the reading order, headings with unique anchors, and
 * the proofs the app's own pages declare. The second runs `renderMarkdown` on a fixture and asserts
 * the authoring conventions still work - callouts, figures, the syntax switch, proof extraction and
 * the failures (an unknown fence language, a malformed proof block) that must not ship quietly.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { installCodeCopy } from '../src/code-copy.js';
import { installFilesSwitch } from '../src/files-switch.js';
import { installPmSwitch, PM_KEY } from '../src/pm-switch.js';

import { backlinksFor, docs } from '../src/content.js';
import { render as renderServerRoute } from '../src/entry-server.js';
import { headFor } from '../src/head.js';
import {
  appDir,
  buildLlmsTxt,
  buildRobotsTxt,
  buildSitemapXml,
  llmsFullTxtPublicPath,
  llmsTxtPublicPath,
  renderFilesMarkdown,
  renderMarkdown,
  robotsTxtPublicPath,
  searchTextOf,
  SITE_ORIGIN,
  sitemapXmlPublicPath,
} from '../scripts/build-content.ts';
import { labeled } from './labeled.js';

function stripMarkdownFences(text: string): string {
  return text.replaceAll(/^`{3,}[\s\S]*?^`{3,}/gm, '');
}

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

  it('walks the reading order with prev and next scoped within Docs and Guides', () => {
    const first = docs.pages[0];
    expect(first?.prev).toBeNull();
    expect(first?.next?.slug).toBe(docs.pages[1]?.slug);
    const last = docs.pages.at(-1);
    expect(last?.next).toBeNull();
    const firstGuide = docs.pages.find((page) => page.group === 'Guides');
    expect(firstGuide?.prev).toBeNull();
    for (const page of docs.pages) {
      labeled(page.slug, () => {
        expect(page.prev?.slug ?? null).not.toBe(page.slug);
        expect(page.next?.slug ?? null).not.toBe(page.slug);
        expect(
          page.prev === null || (page.prev.group === 'Guides') === (page.group === 'Guides'),
        ).toBe(true);
        expect(
          page.next === null || (page.next.group === 'Guides') === (page.group === 'Guides'),
        ).toBe(true);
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
        expect(proof.id).toBe(proof.check);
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

  it('generates llms.txt covering every navigation section and page with complete summaries', () => {
    const llms = buildLlmsTxt(docs);
    expect(llms).toContain(`# ${docs.site.name}`);
    expect(llms).toContain(`> ${docs.site.description}`);
    expect(llms).toContain(`Source repository: ${docs.site.repo}`);
    expect(llms).toContain(`${SITE_ORIGIN}/llms-full.txt`);
    expect(llms).toContain('Accept: text/markdown');
    for (const section of docs.site.nav) {
      expect(llms).toContain(`## ${section.title}`);
      for (const item of section.items) {
        const expectedUrl = item.path === '/' ? `${SITE_ORIGIN}/` : `${SITE_ORIGIN}${item.path}`;
        const prefix = `- [${item.title}](${expectedUrl}): `;
        const line = llms.split('\n').find((candidate) => candidate.startsWith(prefix));
        expect(line, `missing summary line for ${item.slug}`).toBeDefined();
        const summary = (line ?? '').slice(prefix.length).trim();
        expect(summary.length, `summary too short for ${item.slug}`).toBeGreaterThan(20);
        expect(
          summary.endsWith(':'),
          `summary truncated at colon for ${item.slug}: ${summary}`,
        ).toBe(false);
        expect(summary, `spacing glitch before possessive in ${item.slug}`).not.toMatch(/\s's\b/);
        expect(summary, `missing space before dot-path in ${item.slug}`).not.toContain('under.');
      }
    }
    for (const pkg of docs.apiPackages) {
      expect(llms).toContain(`- [${pkg.packageName}](${SITE_ORIGIN}/api-reference/${pkg.slug}.md)`);
    }
    expect(docs.apiPackages.map((pkg) => pkg.slug)).toEqual(
      expect.arrayContaining([
        'core',
        'runtime',
        'vue',
        'router',
        'vite',
        'cli',
        'local',
        'nuxt',
        'effect',
        'content-mapper',
      ]),
    );
    expect(readFileSync(llmsTxtPublicPath, 'utf8')).toBe(llms);
  });

  it('writes clean UTF-8 per-page Markdown files, llms-full.txt, robots.txt, and sitemap.xml', () => {
    const rawHtmlPattern = /<(?:div|span|ul|li|img|small)\b/i;

    for (const page of docs.pages) {
      const mdPath = resolve(appDir, 'public', `${page.slug}.md`);
      expect(existsSync(mdPath), `missing public/${page.slug}.md`).toBe(true);
      const md = readFileSync(mdPath, 'utf8');
      expect(md.startsWith('# ')).toBe(true);
      expect(md).not.toContain('globalThis.flammeHydrateRoute');
      expect(md).not.toContain('class="highlights');
      expect(md).not.toContain('::: error-index');
      expect(stripMarkdownFences(md), `raw HTML in public/${page.slug}.md`).not.toMatch(
        rawHtmlPattern,
      );
    }

    const benchMd = readFileSync(resolve(appDir, 'public/client-benchmarks.md'), 'utf8');
    expect(benchMd).toMatch(/\| Flamme \([0-9a-f]+\) \|/);
    expect(benchMd).toMatch(/\d+\.\d+ \(\d+\.\d+–\d+\.\d+\)/);

    const proofsMd = readFileSync(resolve(appDir, 'public/proofs.md'), 'utf8');
    expect(proofsMd).toContain('- `warm-cache-paints`: Cold fetch issues 1 request');
    expect(proofsMd).toContain('`<Deferred>` renders fallback while pending');

    const errorsMd = readFileSync(resolve(appDir, 'public/errors.md'), 'utf8');
    expect(errorsMd).toContain('/errors/FLM1062.md');

    const pokedexMd = readFileSync(resolve(appDir, 'public/tutorial-pokedex.md'), 'utf8');
    expect(pokedexMd).not.toContain('::: files');
    expect(pokedexMd).toContain('`src/components/DexRow/DexRow.gql`');
    expect(pokedexMd).toContain('`src/components/SpeciesTile.vue (excerpt)`');

    const llmsFull = readFileSync(llmsFullTxtPublicPath, 'utf8');
    expect(llmsFull.startsWith(`# ${docs.site.name}`)).toBe(true);
    expect(llmsFull).toContain(`${SITE_ORIGIN}/getting-started`);
    expect(llmsFull).toContain(`${SITE_ORIGIN}/errors/FLM1062.md`);
    const sampleError = docs.errorCodes.find((entry) => entry.code === 'FLM1062');
    expect(sampleError).toBeDefined();
    expect(llmsFull).toContain(`# FLM1062: ${sampleError?.title ?? ''}`);
    expect(llmsFull).not.toContain('globalThis.flammeHydrateRoute');
    expect(llmsFull).not.toContain('class="highlights');
    expect(stripMarkdownFences(llmsFull), 'raw HTML in llms-full.txt').not.toMatch(rawHtmlPattern);

    const robots = readFileSync(robotsTxtPublicPath, 'utf8');
    expect(robots).toBe(buildRobotsTxt());
    expect(robots).toContain(`Sitemap: ${SITE_ORIGIN}/sitemap.xml`);

    const sitemap = readFileSync(sitemapXmlPublicPath, 'utf8');
    expect(sitemap).toBe(buildSitemapXml(docs));
    expect(sitemap).toContain(`<loc>${SITE_ORIGIN}/</loc>`);
    expect(sitemap).toContain(`<loc>${SITE_ORIGIN}/getting-started</loc>`);
    expect(sitemap).toContain(`<loc>${SITE_ORIGIN}/errors/FLM1062</loc>`);
  });

  it('produces per-page meta descriptions and canonical URLs and omits the backlinks loading placeholder during SSR', async () => {
    const homeHead = headFor('/');
    const gsHead = headFor('/getting-started');
    const errorHead = headFor('/errors/FLM1062');

    expect(homeHead.canonical).toBe(`${SITE_ORIGIN}/`);
    expect(gsHead.canonical).toBe(`${SITE_ORIGIN}/getting-started`);
    expect(errorHead.canonical).toBe(`${SITE_ORIGIN}/errors/FLM1062`);
    expect(gsHead.description).not.toBe(
      `${docs.pages.find((p) => p.slug === 'getting-started')?.title} - ${docs.site.name} documentation`,
    );
    expect(gsHead.description.length).toBeGreaterThan(20);

    const rendered = await renderServerRoute('/getting-started');
    expect(rendered.canonical).toBe(`${SITE_ORIGIN}/getting-started`);
    expect(rendered.description).toBe(gsHead.description);
    expect(rendered.html).not.toContain('Looking for pages that link here');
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

  it('auto-links FLM error codes with tooltip metadata and styles directives and files', async () => {
    const errorMetaByCode = new Map([
      [
        'FLM1062',
        {
          code: 'FLM1062',
          title: '@list on a non-list field',
          group: 'Compiler',
          channel: 'error',
          label: 'Error',
          summary: '@list placed on a field that is neither a list nor a connection.',
        },
      ],
    ]);
    const { html } = await renderMarkdown(
      'See `FLM1062`, bare FLM1062, `@list(name: "Feed")`, and `src/pages/+page.gql`.\n',
      {
        origin: 'test/fixture.md',
        linkFor: (slug) => `/${slug}`,
        errorMetaByCode,
      },
    );
    expect(html.match(/class="flm-code-link"/g)).toHaveLength(2);
    expect(html).toContain('href="/errors/FLM1062"');
    expect(html).toContain('data-flm-title="@list on a non-list field"');
    expect(html).toContain('class="inline-directive twoslash-hover"');
    expect(html).toContain('class="inline-file"');
  });

  it('guards FLM error linking inside headings, existing links, skipErrorCode, and linked directives', async () => {
    const errorMetaByCode = new Map([
      [
        'FLM1062',
        {
          code: 'FLM1062',
          title: '@list on a non-list field',
          group: 'Compiler',
          channel: 'error',
          label: 'Error',
          summary: '@list placed on a field that is neither a list nor a connection.',
        },
      ],
    ]);
    const { html } = await renderMarkdown(
      '## Heading FLM1062\n\nLink [`FLM1062`](/errors/FLM1062) and [`@list`](/directives).\n',
      {
        origin: 'test/fixture.md',
        linkFor: (slug) => `/${slug}`,
        errorMetaByCode,
      },
    );
    expect(html).toMatch(/<h2[^>]*>Heading FLM1062<a class="doc-anchor"/);
    expect(html.match(/class="flm-code-link"/g)).toHaveLength(1);
    expect(html).not.toMatch(/<a[^>]*>[^<]*<a /);
    expect(html).toContain(
      '<a href="/directives"><code class="inline-directive twoslash-hover" data-twoslash-type=',
    );

    const selfPage = await renderMarkdown('Self FLM1062 and `FLM1062`.\n', {
      origin: 'apps/docs/content/errors/FLM1062.md',
      linkFor: (slug) => `/${slug}`,
      errorMetaByCode,
      skipErrorCode: 'FLM1062',
    });
    expect(selfPage.html).not.toContain('flm-code-link');
  });

  it('wraps user-facing pnpm install and exec fences in a four-tab package manager switcher', async () => {
    const { html } = await render(
      '```bash\npnpm add @flamme-graphql/vue\npnpm add -D @flamme-graphql/vite\npnpm exec flamme check\n```\n',
    );
    expect(html).toContain('class="pm-switch"');
    expect(html).toContain('data-pm="pnpm"');
    expect(html).toContain('data-pm="npm"');
    expect(html).toContain('data-pm="yarn"');
    expect(html).toContain('data-pm="bun"');
    const plain = html.replaceAll(/<[^>]*>/g, '');
    expect(plain).toContain('npm install @flamme-graphql/vue');
    expect(plain).toContain('npm install -D @flamme-graphql/vite');
    expect(plain).toContain('bun add -d @flamme-graphql/vite');
    expect(plain).toContain('npx flamme check');
    expect(plain).toContain('bunx flamme check');
  });

  it('renders ::: files into an accessible tabbed viewer with clean copy and keyboard reset', async () => {
    const tsSource = [
      "import { defineConfig } from '@flamme-graphql/core';",
      'const cfg = defineConfig({ schemaPath: "./schema.graphql" });',
    ].join('\n');
    const { html } = await render(
      [
        '::: files Paired fragment',
        '```graphql:src/SpriteInfo.gql',
        'fragment SpriteInfo on Species @loading {',
        '  name',
        '}',
        '```',
        '',
        '```ts:src/config.ts (excerpt)',
        tsSource,
        '//    ^?',
        '```',
        ':::',
        '',
      ].join('\n'),
    );

    expect(html).toContain('role="tablist" aria-label="Paired fragment"');
    expect(html).toContain('--hls-light');
    expect(html).toContain('class="twoslash-query-line"');

    const { host, writeText } = clipboard(html);
    const stopFiles = installFilesSwitch();
    onTestFinished(() => stopFiles());

    const tabs = host.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    const panels = host.querySelectorAll<HTMLElement>('[role="tabpanel"]');
    const copyBtns = host.querySelectorAll<HTMLButtonElement>('.code-copy-btn');
    expect(tabs).toHaveLength(2);
    expect(tabs[1]?.textContent?.trim()).toBe('config.ts');
    expect(panels[0]?.hidden).toBe(false);
    expect(panels[1]?.hidden).toBe(true);

    copyBtns[0]?.click();
    await Promise.resolve();
    expect(writeText).toHaveBeenLastCalledWith(
      'fragment SpriteInfo on Species @loading {\n  name\n}',
    );
    expect(copyBtns[0]?.hasAttribute('data-copied')).toBe(true);

    tabs[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('false');
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('true');
    expect(panels[0]?.hidden).toBe(true);
    expect(panels[1]?.hidden).toBe(false);
    expect(copyBtns[0]?.hasAttribute('data-copied')).toBe(false);

    copyBtns[1]?.click();
    await Promise.resolve();
    expect(writeText).toHaveBeenLastCalledWith(tsSource);

    tabs[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true');
    expect(panels[0]?.hidden).toBe(false);
    expect(copyBtns[1]?.hasAttribute('data-copied')).toBe(false);
  });

  it('exports backtick, tilde, and indented fences inside ::: files cleanly to Markdown', () => {
    const exported = renderFilesMarkdown([
      '~~~graphql:src/a.gql',
      'query A { id }',
      '~~~',
      '',
      '  ```ts:src/b.ts',
      '  const x = 1;',
      '  ```',
    ]).join('\n');
    expect(exported).toContain('`src/a.gql`\n\n```graphql\nquery A { id }\n```');
    expect(exported).toContain('`src/b.ts`\n\n```ts\nconst x = 1;\n```');
  });

  it('rejects malformed ::: files containers', async () => {
    await expect(render('::: files\n\n:::\n')).rejects.toThrow('at least one fenced code block');
    await expect(render('::: files\n```ts\nconst x = 1;\n```\n:::\n')).rejects.toThrow(
      'must include a file path',
    );
    await expect(render('::: files\nJust prose.\n:::\n')).rejects.toThrow(
      'may only contain fenced code blocks',
    );
  });
});

function clipboard(html: string) {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const host = document.createElement('div');
  document.body.append(host);
  host.innerHTML = html;
  const stop = installCodeCopy();
  onTestFinished(() => {
    stop();
    host.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  return { host, writeText };
}

describe('copying documentation examples', () => {
  it('copies only the selected package manager’s commands, including line breaks', async () => {
    const { html } = await renderFixture(
      '```bash\npnpm add @flamme-graphql/vue\npnpm exec flamme check\n```\n',
    );
    expect(searchTextOf(html)).not.toContain('Copy');
    const { host, writeText } = clipboard(html);
    const stop = installPmSwitch();
    onTestFinished(() => {
      stop();
      delete document.documentElement.dataset['pm'];
      localStorage.removeItem(PM_KEY);
    });
    host.querySelector<HTMLButtonElement>('.pm-switch-tab[data-pm="npm"]')?.click();
    host.querySelector<HTMLButtonElement>('.code-copy-btn:not([data-agent-prompt])')?.click();
    expect(writeText).toHaveBeenCalledWith('npm install @flamme-graphql/vue\nnpx flamme check');
  });

  it('copies the highlighted source without its filename and reports the clipboard result', async () => {
    const source = '{\n  "value": "a < b && b > 0"\n}';
    const { html } = await renderFixture('```json:example.json\n' + source + '\n```\n');
    const { host, writeText } = clipboard(html);
    const copy = host.querySelector<HTMLButtonElement>('.code-copy-btn');
    vi.useFakeTimers();
    writeText.mockRejectedValueOnce(new Error('Clipboard denied'));
    copy?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(copy?.querySelector('[role="status"]')?.textContent).toBe('Failed');
    expect(copy?.hasAttribute('data-copied')).toBe(false);
    copy?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(writeText).toHaveBeenLastCalledWith(source);
    expect(copy?.querySelector('[role="status"]')?.textContent).toBe('Copied');
    await vi.advanceTimersByTimeAsync(1800);
    expect(copy?.textContent).toBe('Copy');
  });

  it('copies the same step-by-step setup prompt from the hero and section-level agent-prompt card, never inside command blocks', async () => {
    const home = await renderServerRoute('/');
    const section = await renderFixture(
      '::: agent-prompt\n\n```bash\npnpm add @flamme-graphql/vue\n```\n\n```bash\npnpm exec flamme check\n```\n',
    );
    expect(searchTextOf(section.html)).not.toContain('Let your agent set up Flamme');
    const { host, writeText } = clipboard(home.html + section.html);
    host.querySelector<HTMLButtonElement>('.hero [data-agent-prompt]')?.click();
    const prompt = writeText.mock.calls[0]?.[0];
    expect(prompt).toContain(`${SITE_ORIGIN}/llms.txt`);
    expect(prompt).toContain(`${SITE_ORIGIN}/getting-started.md`);
    expect(prompt).toContain('tsc --runExternalCode --noEmit');
    expect(prompt).toContain('https://github.com/Hebilicious/flamme/tree/main/apps/pokedex');
    expect(host.querySelectorAll('.pm-switch [data-agent-prompt]')).toHaveLength(0);
    host.querySelector<HTMLButtonElement>('.agent-prompt-card [data-agent-prompt]')?.click();
    expect(writeText.mock.calls[1]?.[0]).toBe(prompt);
    const gsPage = docs.pages.find((page) => page.slug === 'getting-started');
    expect(gsPage?.html).toContain('class="agent-prompt-card"');
    const gsMd = readFileSync(resolve(appDir, 'public/getting-started.md'), 'utf8');
    expect(gsMd).not.toContain('agent-prompt');
  });

  it('resets copied state on style switch, superseded copy clicks, and cleanup', async () => {
    const { html } = await renderFixture(
      '```graphql:a.gql {style=gql}\nquery A { site { name } }\n```\n\n```ts:a.ts {style=ts}\nconst a = 1;\n```\n',
    );
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const host = document.createElement('div');
    document.body.append(host);
    host.innerHTML = html;
    const stop = installCodeCopy();
    onTestFinished(() => {
      host.remove();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    });

    vi.useFakeTimers();
    const [firstBtn, secondBtn] = host.querySelectorAll<HTMLButtonElement>('.code-copy-btn');
    firstBtn?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(firstBtn?.hasAttribute('data-copied')).toBe(true);

    host.querySelector<HTMLButtonElement>('.style-switch-tab[data-style="ts"]')?.click();
    expect(firstBtn?.hasAttribute('data-copied')).toBe(false);
    expect(firstBtn?.querySelector('[role="status"]')?.textContent).toBe('Copy');

    let resolveFirst!: () => void;
    writeText.mockImplementationOnce(
      () =>
        new Promise<void>((done) => {
          resolveFirst = done;
        }),
    );
    firstBtn?.click();
    secondBtn?.click();
    await vi.advanceTimersByTimeAsync(0);
    resolveFirst();
    await vi.advanceTimersByTimeAsync(0);
    expect(firstBtn?.hasAttribute('data-copied')).toBe(false);
    expect(secondBtn?.hasAttribute('data-copied')).toBe(true);

    stop();
    expect(secondBtn?.hasAttribute('data-copied')).toBe(false);
    expect(secondBtn?.querySelector('[role="status"]')?.textContent).toBe('Copy');
  });
});
