#!/usr/bin/env node
/**
 * Flamme documentation site generator.
 *
 * Renders the markdown pages in `docs/` into a static, offline HTML site under
 * `docs/site/dist/`. No network access, no framework, no remote assets: the only
 * dependency is `marked` (pinned in the root package.json) plus one local
 * stylesheet in `docs/site/assets/`.
 *
 * Usage:  node docs/site/build.mjs        (or: pnpm docs:site)
 *
 * Every page is rendered from the existing markdown verbatim. The only
 * transformations are structural: heading anchors, a `.md` -> `.html` link
 * rewrite, task-list-free GFM tables, and a wrapper div so wide tables scroll.
 */

import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Marked } from 'marked';

const here = dirname(fileURLToPath(import.meta.url));
const docsDir = resolve(here, '..');
const repoRoot = resolve(docsDir, '..');
const distDir = join(here, 'dist');
const assetsDir = join(here, 'assets');

const rootPackage = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
const SITE = {
  name: 'Flamme',
  version: rootPackage.version,
  tagline: 'GraphQL for Vue',
};

/** Reading order of the sidebar. `file` is relative to `docs/`. */
const PAGES = [
  { file: 'README.md', out: 'index.html', nav: 'Overview' },
  { file: 'getting-started.md', out: 'getting-started.html', nav: 'Getting started' },
  { file: 'fragments.md', out: 'fragments.html', nav: 'Fragments' },
  { file: 'cache.md', out: 'cache.html', nav: 'Cache' },
  { file: 'directives.md', out: 'directives.html', nav: 'Directives' },
  { file: 'router.md', out: 'router.html', nav: 'Router' },
  { file: 'ssr.md', out: 'ssr.html', nav: 'SSR' },
  { file: 'errors.md', out: 'errors.html', nav: 'Errors' },
  { file: 'api-reference.md', out: 'api-reference.html', nav: 'API reference' },
  { file: 'limitations.md', out: 'limitations.html', nav: 'Limitations' },
  { file: 'tutorial-pokedex.md', out: 'tutorial-pokedex.html', nav: 'Pokedex tutorial' },
];

const escapeHtml = (value) =>
  String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const escapeAttr = (value) => escapeHtml(value).replace(/"/g, '&quot;');

const decodeEntities = (value) =>
  value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');

const plainText = (html) => decodeEntities(html.replace(/<[^>]*>/g, '')).trim();

/** GitHub-style anchor slug. */
const slugify = (text) =>
  plainText(text)
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-');

/** `foo.md` -> `foo.html`, keeping any fragment. Everything else is untouched. */
const rewriteHref = (href) => href.replace(/^([^#?]*?)\.md(?=([#?]|$))/, '$1.html');

/**
 * Count the table rows a markdown source promises: every line that starts a
 * table row (header rows and body rows; separator rows are not `<tr>`).
 */
const expectedTableRows = (markdown) =>
  markdown
    .split('\n')
    .filter((line) => /^\s*\|/.test(line))
    .filter((line) => !/^\s*\|[\s:|-]+\|\s*$/.test(line)).length;

const expectedTables = (markdown) =>
  markdown.split('\n').filter((line) => /^\s*\|[\s:|-]+\|\s*$/.test(line)).length;

function renderMarkdown(markdown) {
  const headings = [];
  const usedSlugs = new Map();
  const marked = new Marked({ gfm: true, pedantic: false, breaks: false });

  marked.use({
    renderer: {
      heading(token) {
        const inner = this.parser.parseInline(token.tokens);
        const base = slugify(inner) || `section-${headings.length + 1}`;
        const seen = usedSlugs.get(base) ?? 0;
        usedSlugs.set(base, seen + 1);
        const id = seen === 0 ? base : `${base}-${seen}`;
        if (token.depth === 2 || token.depth === 3) {
          headings.push({ depth: token.depth, id, html: inner });
        }
        const level = Math.min(Math.max(token.depth, 1), 6);
        return `<h${level} id="${escapeAttr(id)}">${inner}</h${level}>\n`;
      },
      // The docs use `<name>`-style placeholders as literal text. None of the
      // pages rely on raw HTML, and `docs/errors.md` has one malformed table
      // row whose inline code spans do not close, so a raw `<script src="…">`
      // would otherwise land in the page as a real element.
      html(token) {
        return escapeHtml(token.text);
      },
      link(token) {
        const href = rewriteHref(token.href ?? '');
        const title = token.title ? ` title="${escapeAttr(token.title)}"` : '';
        const inner = this.parser.parseInline(token.tokens ?? []);
        return `<a href="${escapeAttr(href)}"${title}>${inner}</a>`;
      },
    },
  });

  let html = marked.parse(markdown);
  const tables = (html.match(/<table>/g) ?? []).length;
  html = html.replace(/<table>/g, '<div class="table-wrap"><table>');
  html = html.replace(/<\/table>/g, '</table></div>');

  return { html, headings, tables };
}

function sidebarHtml(current) {
  const items = PAGES.map((page) => {
    const isCurrent = page.file === current.file;
    const current_ = isCurrent ? ' class="nav-link is-current" aria-current="page"' : ' class="nav-link"';
    return `        <li><a href="./${page.out}"${current_}>${escapeHtml(page.nav)}</a></li>`;
  }).join('\n');
  return `      <nav class="sidebar" aria-label="Documentation">
        <p class="sidebar-heading">Documentation</p>
        <ul class="nav-list">
${items}
        </ul>
      </nav>`;
}

function tocHtml(headings) {
  if (headings.length === 0) {
    return `      <aside class="toc" aria-label="On this page">
        <p class="toc-heading">On this page</p>
        <p class="toc-empty">No sections.</p>
      </aside>`;
  }
  const items = headings
    .map(
      (heading) =>
        `          <li class="toc-h${heading.depth}"><a href="#${escapeAttr(heading.id)}">${heading.html}</a></li>`,
    )
    .join('\n');
  return `      <aside class="toc" aria-label="On this page">
        <p class="toc-heading">On this page</p>
        <ul class="toc-list">
${items}
        </ul>
      </aside>`;
}

function pageHtml(page, body, headings) {
  const title = `${page.nav} · ${SITE.name}`;
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(title)}</title>
    <link rel="icon" href="data:," />
    <link rel="stylesheet" href="./assets/style.css" />
  </head>
  <body>
    <a class="skip-link" href="#content">Skip to content</a>
    <header class="topbar">
      <div class="topbar-inner">
        <a class="brand" href="./index.html">${escapeHtml(SITE.name)}</a>
        <span class="brand-version">v${escapeHtml(SITE.version)}</span>
        <span class="brand-tagline">${escapeHtml(SITE.tagline)}</span>
      </div>
    </header>
    <div class="layout">
${sidebarHtml(page)}
      <main class="main" id="content">
        <article class="prose">
${body}        </article>
        <footer class="page-footer">
          <p>Rendered from <code>docs/${escapeHtml(page.file)}</code> · ${escapeHtml(SITE.name)} v${escapeHtml(SITE.version)}</p>
        </footer>
      </main>
${tocHtml(headings)}
    </div>
  </body>
</html>
`;
}

function main() {
  rmSync(distDir, { recursive: true, force: true });
  mkdirSync(join(distDir, 'assets'), { recursive: true });
  copyFileSync(join(assetsDir, 'style.css'), join(distDir, 'assets', 'style.css'));

  const failures = [];
  const summary = [];

  for (const page of PAGES) {
    const markdown = readFileSync(join(docsDir, page.file), 'utf8');
    const { html, headings, tables } = renderMarkdown(markdown);
    const out = pageHtml(page, html, headings);
    writeFileSync(join(distDir, page.out), out, 'utf8');

    // Self-checks: the site must not silently drop content.
    const rows = (out.match(/<tr>/g) ?? []).length;
    const wantRows = expectedTableRows(markdown);
    const wantTables = expectedTables(markdown);
    if (rows !== wantRows) {
      failures.push(`${page.file}: rendered ${rows} table rows, markdown has ${wantRows}`);
    }
    if (tables !== wantTables) {
      failures.push(`${page.file}: rendered ${tables} tables, markdown has ${wantTables}`);
    }
    if (!/<h1 id="/.test(out)) {
      failures.push(`${page.file}: no <h1> in the rendered page`);
    }
    const leaked = out.replace(/<pre>[\s\S]*?<\/pre>/g, '').match(/href="[^"]*\.md[^"]*"/g);
    if (leaked) {
      failures.push(`${page.file}: unrewritten markdown links: ${leaked.join(', ')}`);
    }
    summary.push({ page: page.out, headings: headings.length, tables, rows });
  }

  if (failures.length > 0) {
    console.error('docs site build FAILED:');
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exitCode = 1;
    return;
  }

  const totalRows = summary.reduce((sum, entry) => sum + entry.rows, 0);
  console.log(`Flamme docs site v${SITE.version} -> ${distDir}`);
  for (const entry of summary) {
    console.log(
      `  ${entry.page.padEnd(24)} ${String(entry.tables).padStart(2)} tables ${String(entry.rows).padStart(4)} rows ${String(entry.headings).padStart(3)} toc entries`,
    );
  }
  console.log(`  ${PAGES.length} pages, ${totalRows} table rows`);
}

main();
