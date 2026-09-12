/**
 * One-shot migration: carve the documentation's own presentation rules out of the hand-written
 * `docs/site/assets/style.css` and re-anchor them for VitePress.
 *
 * Only the rules the documentation actually uses are carried over. Everything that was page
 * chrome on the old site (topbar, sidebar, "on this page" list, pager, search field, theme
 * toggle, nav toggle, skip link) is dropped deliberately: VitePress owns those components, and
 * they are re-skinned through `--vp-*` token overrides in `custom.css` rather than by porting a
 * second implementation of each one.
 *
 * What is carried over, and where it lands in `styles.css`:
 *
 *   1. the token sets, as `.flamme-tokens` and `.dark .flamme-tokens`;
 *   2. the prose rules, re-anchored from `.prose` to `.vp-doc`, with `.heading-anchor` renamed
 *      to VitePress's `.header-anchor`;
 *   3. the code block frame, callouts, figures, tables and the landing-page grids, unchanged,
 *      because those class names are still the ones the markdown and the plugins emit.
 *
 * Run once, from the repository root:
 *   node docs/site/port-style.mjs
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import postcss from '/home/heb/GitHub/houdini-vue/node_modules/.pnpm/postcss@8.5.28/node_modules/postcss/lib/postcss.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../..');
const source = readFileSync(join(here, 'assets/style.css'), 'utf8');
const root = postcss.parse(source);

/** Rules that belong to the old site's chrome, not to the documentation's presentation. */
const CHROME = [
  '.topbar',
  '.topbar-inner',
  '.topbar-tools',
  '.brand',
  '.brand-mark',
  '.brand-name',
  '.brand-version',
  '.brand-tagline',
  '.search',
  '.search-field',
  '.search-input',
  '.search-results',
  '.search-result',
  '.search-page',
  '.search-title',
  '.search-empty',
  '.theme-toggle',
  '.icon-sun',
  '.icon-moon',
  '.nav-toggle',
  '.nav-toggle-bar',
  '.skip-link',
  '.layout',
  '.sidebar-wrap',
  '.sidebar',
  '.nav-group',
  '.nav-list',
  '.nav-link',
  '.toc',
  '.toc-heading',
  '.toc-list',
  '.toc-h3',
  '.toc-empty',
  '.pager',
  '.pager-cell',
  '.pager-next',
  '.pager-label',
  '.pager-title',
  '.page-footer',
  'html',
  'body',
  '*',
];

const isChrome = (selector) =>
  CHROME.some(
    (name) =>
      selector === name ||
      selector.startsWith(`${name} `) ||
      selector.startsWith(`${name}.`) ||
      selector.startsWith(`${name}:`) ||
      selector.startsWith(`${name}[`) ||
      selector.startsWith(`${name}::`) ||
      selector.startsWith(`${name},`),
  );

/** The token sets are handled separately, and the Shiki rules only apply to the old markup. */
const isTokens = (selector) => selector.startsWith(':root') || selector.startsWith("[data-theme='dark']");
const isShiki = (selector) => selector.includes('.shiki');

const kept = [];
for (const node of root.nodes) {
  if (node.type === 'comment') continue;
  if (node.type !== 'rule') continue;
  const selectors = node.selectors.map((selector) => selector.trim());
  if (selectors.some((selector) => isTokens(selector) || isShiki(selector))) continue;
  if (selectors.every((selector) => isChrome(selector))) continue;
  kept.push(node);
}

const transform = (selector) =>
  selector
    // The prose scope is VitePress's `.vp-doc` (the `<Content class="vp-doc">` element).
    .replace(/^\.prose\b/g, '.vp-doc')
    .replace(/^\.heading-anchor\b/g, '.vp-doc .header-anchor')
    // The old site's sticky topbar height no longer exists; VitePress has its own offsets.
    .replace(/var\(--topbar-h\)/g, 'var(--vp-nav-height)')
    // The old layout tokens, re-declared against the VitePress palette in `custom.css`.
    .replace(/var\(--content-max\)/g, 'var(--flamme-content-max)');

const render = (nodes) =>
  nodes
    .map((node) => {
      const selectors = node.selectors.map((selector) => transform(selector.trim()));
      const body = node.nodes
        .map((decl) => (decl.type === 'decl' ? `  ${decl.prop}: ${decl.value};` : ''))
        .filter(Boolean)
        .join('\n');
      return `${selectors.join(',\n')} {\n${body}\n}`;
    })
    .join('\n\n');

const tokenBlock = (selector, extra) => {
  const node = root.nodes.find(
    (candidate) => candidate.type === 'rule' && candidate.selectors[0].trim() === selector,
  );
  const decls = node.nodes
    .filter((decl) => decl.type === 'decl' && decl.prop !== 'color-scheme' && !decl.prop.startsWith('--shadow'))
    .map((decl) => `  ${decl.prop}: ${decl.value};`)
    .join('\n');
  return `${extra} {\n${decls}\n}`;
};

const header = `/*
 * Flamme documentation presentation.
 *
 * Generated once from the hand-written \`docs/site/assets/style.css\` by
 * \`docs/site/port-style.mjs\`, then edited by hand. The rules are the ones the documentation
 * itself uses: prose typography (re-anchored from \`.prose\` to VitePress's \`.vp-doc\`), the
 * code block frame, tables, callouts, the inline-SVG figures, the syntax switch and the landing
 * page's hero/grids.
 *
 * The old site's chrome is NOT here. The topbar, sidebar, outline, pager, search UI and theme
 * toggle are VitePress components now, and they are re-skinned through \`--vp-*\` overrides in
 * \`custom.css\`. The shared token set is declared on \`html.flamme-tokens\` in that same file.
 *
 * The Shiki token rules are not here either: VitePress emits \`--shiki-light\` and
 * \`--shiki-dark\` on every token with \`defaultColor: false\`, and one rule per theme in
 * \`custom.css\` picks the set.
 */

`;

const output = `${header}${render(kept)}\n`;

writeFileSync(join(repoRoot, 'docs/.vitepress/theme/styles.css'), output, 'utf8');
console.log(`ported ${kept.length} rules to docs/.vitepress/theme/styles.css (${output.length} bytes)`);

// The token sets are printed so the mapping into `custom.css` can be checked against them.
console.log(tokenBlock(':root', 'light (source)').slice(0, 200));
