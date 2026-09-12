/**
 * One-shot migration: the thirteen pages move from the hand-written generator's layout into
 * VitePress's, with the smallest edit that keeps every link working.
 *
 * What it changes, and nothing else:
 *
 *   1. `docs/README.md` becomes `docs/index.md` (VitePress's landing page) and gets the
 *      frontmatter the home layout needs. Its duplicate `# Flamme` heading goes: the hero's own
 *      `<h1 class="hero-title">` is the page's heading.
 *   2. every markdown link to a sibling page becomes an absolute path (`routing.md` -> `/routing`),
 *      because `cleanUrls` is on and VitePress serves `routing`, not `routing.html`. A fragment is
 *      kept. VitePress also rewrites `.md` links itself, but doing it here means the built HTML
 *      contains no `.md` href at all, which is one of the post-build assertions.
 *   3. hand-written HTML links on the landing page (`href="./cache.html"`) become the same
 *      absolute, extensionless form.
 *   4. every page gets a frontmatter `title` taken from the sidebar label, so the browser title
 *      and the sidebar agree without an `# H1` having to be rewritten. The one exception is the
 *      landing page: `layout: home` plus a title from the site config.
 *
 * The prose is not touched. Not one sentence, heading or code block changes.
 *
 * Run once, from the repository root:
 *   node docs/site/port-content.mjs
 */

import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PAGES } from '../.vitepress/site.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const docsDir = resolve(here, '..');

/** The pages the site keeps, by their new path. */
const MOVES = new Map([['README.md', 'index.md']]);

/** `./cache.html#x`, `./cache.md#x` and `cache.md#x` all become `/cache#x`. */
const rewriteHref = (href) => {
  if (/^[a-z]+:/i.test(href) || href.startsWith('#') || href.startsWith('/')) return href;
  const match = /^\.?\/?([A-Za-z0-9._-]+)\.(?:md|html)(#[^?]*)?$/.exec(href);
  if (match === null) return href;
  const page = match[1] === 'README' || match[1] === 'index' ? '' : `/${match[1]}`;
  return `${page === '' ? '/' : page}${match[2] ?? ''}`;
};

/** `[text](target)`, which is the only link form the docs use in markdown. */
const rewriteMarkdownLinks = (text) =>
  text.replace(/\]\(([^)\s]+)\)/g, (match, href) => `](${rewriteHref(href)})`);

/** Hand-written HTML links, which only the landing page has. */
const rewriteHtmlLinks = (text) =>
  text.replace(/href="([^"]+)"/g, (match, href) => `href="${rewriteHref(href)}"`);

for (const page of PAGES) {
  // `PAGES` names the landing page `index.md`; on disk it is still the repository's README,
  // which is the file a reader of the repository opens. The move is the first thing that
  // happens here, and it is also the only path change: every other page keeps its name, so every
  // existing URL keeps working.
  const from = join(docsDir, page.hero ? 'README.md' : page.file);
  const to = join(docsDir, MOVES.get(page.file) ?? page.file);
  let text = readFileSync(from, 'utf8');

  const titleLine = page.hero ? `title: ""\nlayout: home\n` : `title: ${JSON.stringify(page.nav)}\n`;
  text = `---\n${titleLine}---\n\n${text}`;
  if (page.hero) {
    // The hero's own `<h1 class="hero-title">` is the page's heading; the markdown `# Flamme`
    // beside it would be a second one, and VitePress would put both on the page.
    text = text.replace(/^# Flamme\n\n/m, '');
  }

  text = rewriteMarkdownLinks(text);
  text = rewriteHtmlLinks(text);
  if (MOVES.has(page.file)) renameSync(from, to);
  writeFileSync(to, text, 'utf8');
  console.log(`${page.hero ? 'README.md' : page.file} -> ${MOVES.get(page.file) ?? page.file}`);
}
