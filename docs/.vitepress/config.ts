/**
 * Flamme documentation site: VitePress configuration.
 *
 * The site is fully offline. VitePress bundles Shiki (build-time highlighting) and minisearch
 * (the local search index), so neither a CDN nor a hosted search service is involved, and
 * `themeConfig.search.provider` is `local` rather than Algolia. The only network reference in
 * the repository is the GitHub link in the nav.
 *
 * Three things are deliberately not default VitePress:
 *
 *   - `markdown.config` registers the plugins that keep the documentation's own syntax working:
 *     `:::` callouts and diagrams, the fence renderer that carries both Shiki themes, and the
 *     syntax switch whose control lives in the nav bar. See `plugins/` for each one.
 *   - `markdown.highlight` answers with a block that was already highlighted: every fence in
 *     `docs/` is rendered to Shiki HTML once, at config load, and the hook is a map lookup. See
 *     `plugins/shiki.mjs` for why the work happens before the build rather than during it.
 *   - `theme/index.ts` re-exports the default theme. The palette, the typography and the chrome
 *     are CSS variable overrides in `theme/custom.css`, not a second theme.
 */

import { resolve } from 'node:path';

import { defineConfig } from 'vitepress';

import { NAV, PAGES, SITE, SRC_EXCLUDE, docsDir, pageDescription, pageTitle } from './site.mjs';
import { containersPlugin, figureNumberPlugin } from './plugins/containers.mjs';
import { escapeBlocksPlugin, landingPageHtmlPlugin } from './plugins/escape.mjs';
import { fenceRendererPlugin, prepareCodeCache } from './plugins/shiki.mjs';
import { switchPlugin } from './plugins/switch.mjs';
import { tableWrapPlugin } from './plugins/tables.mjs';

/**
 * The remembered reading style, mirrored onto `<html data-flamme-style>` before the first paint.
 *
 * The key is `theme/switch.ts`'s `STORAGE_KEY` and the attribute is the one `theme/switch.css`
 * selects on; both are repeated here because this string is inlined into every page's head and
 * cannot import a module. The value is checked against the two known styles, so a hand-edited
 * `localStorage` entry cannot select a variant that does not exist.
 */
const STYLE_HEAD_SCRIPT =
  "try{var s=localStorage.getItem('flamme-doc-style');" +
  "if(s==='gql'||s==='ts'){document.documentElement.dataset.flammeStyle=s}}catch(e){}";

/**
 * The syntax control is a button group, and a button that cannot do anything is worse than no
 * button: with JavaScript off the first variant of every group is what the build left visible, so
 * the control is hidden rather than displayed inert.
 */
const NOSCRIPT_STYLE = '<style>.flamme-navswitch{display:none !important}</style>';

/** The sidebar: the same four groups, in the same order, as the hand-written site had. */
function sidebar() {
  const groups = [];
  for (const page of PAGES) {
    let group = groups.find((entry) => entry.text === page.group);
    if (group === undefined) {
      group = { text: page.group, collapsed: false, items: [] };
      groups.push(group);
    }
    group.items.push({
      text: page.nav,
      // `cleanUrls` is on, so a link points at the extensionless path VitePress serves. The
      // built page is still written as `<name>.html`, which is what the previous site served
      // and what every existing `./page.html` link in the prose resolves to.
      link: page.hero ? '/' : `/${page.file.replace(/\.md$/, '')}`,
    });
  }
  return groups;
}

export default defineConfig({
  title: SITE.name,
  description: SITE.description,
  lang: 'en-GB',
  // The site has no canonical host yet; this keeps VitePress from warning about a missing one.
  // `base` stays `/` so every existing link and the preview URL work unchanged.
  cleanUrls: true,
  // `plan.md` is the internal execution plan, not user documentation; the landing page is
  // `index.md`. Nothing else in `docs/` is excluded: `docs/site/checks/coverage.mjs` fails the check
  // run when a markdown file under `docs/` (outside `docs/site/`) is neither a page nor in
  // `SRC_EXCLUDE`.
  srcExclude: SRC_EXCLUDE,
  // The built site lives where the hand-written generator put it, so `serve.mjs`, the checks and
  // anything that reads the built HTML keep one path. VitePress resolves `outDir` against the
  // project root rather than against this file, so it is given as an absolute path.
  //
  // `FLAMME_DOCS_OUT` moves the build somewhere else, which is what lets several agents build the
  // site at once without writing over each other. The checks read the matching directory through
  // `FLAMME_DOCS_DIST`; both are documented in `docs/site/README.md`.
  outDir: process.env.FLAMME_DOCS_OUT || resolve(docsDir, 'site/dist'),
  // `lastUpdated` is off: it needs a git call per page and the repository's history is not the
  // document's history. A date next to a page would be a claim the build cannot make honestly.
  lastUpdated: false,
  metaChunk: true,
  markdown: {
    // Both themes are rendered at build time into `--shiki-light` and `--shiki-dark` on every
    // token; `theme/custom.css` selects one per theme. The page ships no highlighting runtime.
    theme: { light: 'github-light', dark: 'github-dark' },
    lineNumbers: false,
    // The docs are plain prose and code: no `:emoji:` shortcodes, so the plugin that would turn
    // them into text is off. It rewrites text nodes after the fact, which is one source of
    // surprise in a page whose raw HTML is a landing page.
    emoji: undefined,

    // The docs quote tag-like tokens in prose (`<Name>`, `<file>:<line>`, `<Deferred :result>`).
    // With `html: true` markdown-it passes them through as inline HTML and Vue's template parser
    // reads `<Name>` as an element, failing the build with "Element is missing end tag". Turning
    // raw HTML off makes markdown-it escape `<` in text, which is exactly the desired output: the
    // escape is a character reference the parser reads as text, and the browser renders the `<`
    // the author wrote. The `:::` containers are unaffected: they emit their HTML from a plugin
    // renderer, not from the source. The one page that IS raw HTML, the landing page, turns the
    // option back on for its own parse in `plugins/escape.mjs`.
    html: false,

    // `docs/` contains no math and no footnotes; leaving them off keeps the bundle and the
    // dependency surface smaller.
    math: false,
    // markdown-it-attrs is off. It claims `{style=ts}` as an attribute of the fence's element and
    // takes it out of the info string before the switch plugin can read it, and the tag is the
    // documentation's own syntax: nothing else should be interpreting it.
    attrs: { disable: true },
    config(md) {
      // The containers first, so their bodies are tokenized by the same instance, then
      // `switchPlugin`, which groups the fence tokens every other plugin has produced.
      containersPlugin(md);
      figureNumberPlugin(md);
      switchPlugin(md);
      // Claims every fence once `switch.mjs` has said which ones form a group, and reads the
      // already-highlighted body from the build-time index.
      fenceRendererPlugin(md);
      // Every table gets its own scroll frame, so a wide one cannot widen the document.
      tableWrapPlugin(md);
      // Raw HTML blocks are hoisted into the template verbatim, so their `{{` is escaped too.
      escapeBlocksPlugin(md);
      // The landing page is the one page that is raw HTML; see the plugin for why it is a
      // per-page switch rather than a second renderer.
      landingPageHtmlPlugin(md);
    },
  },
  themeConfig: {
    // The released version is a chip beside the title, so the header does not say it twice; the
    // nav's first entry is where the releases live. See `NAV` in `site.mjs`.
    siteTitle: `${SITE.name} <span class="site-version">v${SITE.version}</span>`,
    // The sidebar is the navigation spine. The header carries only what the sidebar cannot: the
    // released version, the repository, and the local search button. See `NAV` in `site.mjs`.
    nav: NAV,
    sidebar: { '/': sidebar() },
    outline: { level: [2, 3], label: 'On this page' },
    docFooter: { prev: 'Previous', next: 'Next' },
    // Local search: VitePress builds a minisearch index into the bundle at build time. There is
    // no Algolia app id, no api key and no request to a third party.
    search: { provider: 'local' },
    darkModeSwitchLabel: 'Colour theme',
    lightModeSwitchTitle: 'Switch to the light theme',
    darkModeSwitchTitle: 'Switch to the dark theme',
    returnToTopLabel: 'Back to top',
    sidebarMenuLabel: 'Menu',
    editLink: undefined,
    footer: {
      message: `Rendered from <code>docs/</code> at build time &middot; every code block is highlighted before it is served.`,
      copyright: `${SITE.name} v${SITE.version}`,
    },
  },
  head: [
    ['link', { rel: 'icon', href: 'data:,' }],
    ['noscript', {}, NOSCRIPT_STYLE],
    ['meta', { name: 'theme-color', content: '#fbfaf8', media: '(prefers-color-scheme: light)' }],
    ['meta', { name: 'theme-color', content: '#121212', media: '(prefers-color-scheme: dark)' }],
    // The one script in the site's own markup, and the only thing that runs before the bundle:
    // it mirrors the remembered reading style (`flamme-doc-style`) onto
    // `<html data-flamme-style>`, which `theme/switch.css` reads to select the variant group's
    // panel before the first paint. Without it a reader who chose the module spelling on one page
    // would see the document-file variant flash on the next one. With JavaScript off nothing runs,
    // no attribute is set, and every group keeps the first variant the build left visible.
    ['script', {}, STYLE_HEAD_SCRIPT],
  ],
});

// Every fenced block in `docs/` is highlighted before the first page is rendered, into the index
// the fence renderer reads from. Highlighting is asynchronous and a markdown-it renderer is not,
// so the work happens here, once per process, and the pages only look it up. A failure to build
// the index is a build failure: shipping an unhighlighted block silently is the one outcome the
// documentation's own checks exist to prevent.
await prepareCodeCache(docsDir);
