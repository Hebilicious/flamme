/**
 * The sidebar's order, checked against the front matter it claims to follow.
 *
 * The sidebar is a rendering of the front matter: `group` says which section a page is in, `order`
 * says where it goes inside that section, and the title breaks a tie. That was not true before this
 * file existed: the pipeline emitted the pages in file-name order, so the sections read `Operating`,
 * `Start here`, `Core concepts`, `Guides` and every item was alphabetical.
 *
 * Three assertions, from the source outwards:
 *
 *   1. the content module the app reads lists the pages in the front matter's order;
 *   2. its sections follow {@link GROUP_ORDER}, with no group missing and none invented;
 *   3. the sidebar the app *renders* - through `src/entry-server.ts`, the same entry the prerender
 *      uses - puts the sections and the items in that order in the DOM.
 *
 * The front matter is parsed here rather than imported from the pipeline, so the check is an oracle:
 * a bug in `parseFrontMatter` fails this file instead of being copied into both sides.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { GROUP_ORDER, appDir, compareReadingOrder } from '../scripts/build-content.ts';
import { docs } from '../src/content.js';
import { render } from '../src/entry-server.js';

/** One page as its front matter writes it: the four keys the sidebar reads. */
interface FrontMatterPage {
  readonly slug: string;
  readonly title: string;
  readonly group: string;
  readonly order: number;
}

/** Every page's front matter, read from `content/*.md` without the pipeline's parser. */
function frontMatterPages(): readonly FrontMatterPage[] {
  const dir = resolve(appDir, 'content');
  return readdirSync(dir)
    .filter((file) => file.endsWith('.md'))
    .map((file) => {
      const source = readFileSync(resolve(dir, file), 'utf8');
      const block = /^---\n([\s\S]*?)\n---/.exec(source)?.[1] ?? '';
      const field = (key: string): string =>
        new RegExp(`^${key}:\\s*"?([^"\\n]*)"?$`, 'm').exec(block)?.[1]?.trim() ?? '';
      const order = Number(field('order'));
      return {
        slug: field('slug'),
        title: field('title'),
        group: field('group'),
        order: Number.isFinite(order) ? order : 99,
      };
    });
}

/** The sidebar section titles and item paths, in document order. */
function sidebarOrder(html: string): readonly { readonly title: string; readonly paths: string[] }[] {
  const container = document.createElement('div');
  container.innerHTML = html;
  const nav = container.querySelector('[data-testid="site-nav"]');
  if (nav === null) {
    throw new Error('the rendered page has no sidebar');
  }
  return [...nav.querySelectorAll('section')].map((section) => ({
    title: section.querySelector('.section-title')?.textContent?.trim() ?? '',
    paths: [...section.querySelectorAll('a')].map((anchor) => anchor.getAttribute('href') ?? ''),
  }));
}

/** The route a page's slug is served at: the landing page is the root, everything else is its slug. */
function pathOf(slug: string): string {
  return slug === 'index' ? '/' : `/${slug}`;
}

describe('the sidebar order', () => {
  it('lists the pages in the front matter order', () => {
    const expected = frontMatterPages().toSorted(compareReadingOrder);
    const listed = docs.site.nav.flatMap((section) => section.items.map((item) => item.path));
    expect(listed).toEqual(expected.map((page) => pathOf(page.slug)));
  });

  it('lists the groups in reading order', () => {
    const groups = docs.site.nav.map((section) => section.title);
    // Every declared group, in `GROUP_ORDER`, and nothing a page did not declare.
    expect(groups).toEqual(GROUP_ORDER.filter((group) => groups.includes(group)));
    expect(new Set(groups)).toEqual(new Set(docs.pages.map((page) => page.group)));
  });

  it('renders the sidebar in the front matter order', async () => {
    const { html } = await render('/');
    const expected = frontMatterPages().toSorted(compareReadingOrder);
    const sections = sidebarOrder(html);

    // The sections a reader sees, in the order they see them.
    expect(sections.map((section) => section.title)).toEqual(
      GROUP_ORDER.filter((group) => sections.some((section) => section.title === group)),
    );
    // And the items inside every section, which is the order the links appear in the markup.
    expect(sections.flatMap((section) => section.paths)).toEqual(
      expected.map((page) => pathOf(page.slug)),
    );
  });
});
