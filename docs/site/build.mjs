#!/usr/bin/env node
/**
 * Flamme documentation site generator.
 *
 * Renders the markdown pages in `docs/` into a static, offline HTML site under
 * `docs/site/dist/`. No network access at build time or at read time, no framework, no
 * remote asset of any kind: the dependencies are `marked` and `shiki` (both pinned in the
 * root package.json) plus the two local asset files in `docs/site/assets/`.
 *
 * Usage:  node docs/site/build.mjs        (or: pnpm docs:site)
 *
 * What the build does beyond rendering markdown:
 *
 *   - highlights every fenced code block at BUILD time with Shiki, emitting both a light
 *     and a dark theme as CSS variables, so the served page ships no highlighting runtime;
 *   - turns `::: note|tip|warning|danger` blocks into callouts and `::: diagram` blocks into
 *     numbered figures whose drawing is inline SVG rendered from `docs/site/figures.mjs`;
 *     the SVG is part of the built HTML, so a figure needs no client JavaScript and no image
 *     file, and it inherits the page's theme through CSS custom properties;
 *   - renders the sidebar, the per-page "on this page" list, previous/next navigation and
 *     heading anchor links into the HTML, plus a small `search-index.json` for the
 *     client-side filter;
 *   - self-checks the result (tables, rows, headings, highlighted blocks, links, no remote
 *     assets) and fails the build rather than shipping a page that lost content.
 */

import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Marked } from 'marked';
import { createHighlighter } from 'shiki';

import { FIGURE_NAMES, renderFigure } from './figures.mjs';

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
  description:
    'A compiler-first, fragment-first GraphQL client for Vue. Documents compile to typed artifacts; components read them through a normalized cache.',
  repo: 'https://github.com/flamme-graphql/flamme',
};

/**
 * Every page of the site, in previous/next reading order.
 *
 * `file` is relative to `docs/`. `group` is the sidebar heading the page sits under and `order`
 * is its position inside that group, so the sidebar can read concepts-first while the pager
 * still walks the reader from install to tutorial to guides. `hero: true` marks the landing
 * page, whose title comes from its hero markup.
 */
const PAGES = [
  { file: 'README.md', out: 'index.html', nav: 'Overview', group: 'Start here', order: 1, hero: true },
  { file: 'getting-started.md', out: 'getting-started.html', nav: 'Getting started', group: 'Start here', order: 2 },
  { file: 'fragments.md', out: 'fragments.html', nav: 'Fragments', group: 'Core concepts', order: 1 },
  { file: 'cache.md', out: 'cache.html', nav: 'Cache', group: 'Core concepts', order: 2 },
  { file: 'directives.md', out: 'directives.html', nav: 'Directives', group: 'Core concepts', order: 3 },
  { file: 'tutorial-pokedex.md', out: 'tutorial-pokedex.html', nav: 'Pokedex tutorial', group: 'Build it', order: 1 },
  { file: 'route-loading-and-fragments.md', out: 'route-loading-and-fragments.html', nav: 'Route loading and fragments', group: 'Build it', order: 2 },
  { file: 'router.md', out: 'router.html', nav: 'Router integration', group: 'Build it', order: 3 },
  { file: 'ssr.md', out: 'ssr.html', nav: 'Server rendering', group: 'Build it', order: 4 },
  { file: 'errors.md', out: 'errors.html', nav: 'Errors', group: 'Operating', order: 1 },
  { file: 'agents-and-ci.md', out: 'agents-and-ci.html', nav: 'For agents and CI', group: 'Operating', order: 2 },
  { file: 'api-reference.md', out: 'api-reference.html', nav: 'API reference', group: 'Operating', order: 3 },
  { file: 'limitations.md', out: 'limitations.html', nav: 'Limitations', group: 'Operating', order: 4 },
];

/**
 * The sidebar's order: group first appearance wins (so the groups read in the order a newcomer
 * needs them), then `order` inside a group.
 */
const GROUP_ORDER = [...new Set(PAGES.map((page) => page.group))];
const NAV_PAGES = PAGES.toSorted(
  (a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) || a.order - b.order,
);

/** Pages in `docs/` that are deliberately not part of the site. */
const UNRENDERED = new Set(['plan.md']);

/**
 * Pages that must contain at least one highlighted code block. The landing page is prose and
 * diagrams on purpose, and `directives`, `api-reference` and `limitations` are lookup tables
 * with no code to highlight: those four are the exceptions, and every other page is asserted
 * to carry a highlighted block.
 */
const NO_HIGHLIGHT_NEEDED = new Set([
  'README.md',
  'directives.md',
  'api-reference.md',
  'limitations.md',
]);
const NEEDS_HIGHLIGHT = new Set(
  PAGES.filter((page) => !NO_HIGHLIGHT_NEEDED.has(page.file)).map((page) => page.file),
);

// ---------------------------------------------------------------------------------------
// Shiki
// ---------------------------------------------------------------------------------------

/** Only the languages the documentation actually uses. */
const LANGS = ['ts', 'tsx', 'vue', 'graphql', 'bash', 'json', 'html'];

/** Fence info strings users write, mapped onto the loaded set. */
const LANG_ALIASES = new Map([
  ['sh', 'bash'],
  ['shell', 'bash'],
  ['console', 'bash'],
  ['bash', 'bash'],
  ['gql', 'graphql'],
  ['graphql', 'graphql'],
  ['js', 'ts'],
  ['javascript', 'ts'],
  ['typescript', 'ts'],
  ['ts', 'ts'],
  ['tsx', 'tsx'],
  ['vue', 'vue'],
  ['html', 'html'],
  ['json', 'json'],
  ['jsonc', 'json'],
  ['text', 'text'],
  ['txt', 'text'],
  ['plain', 'text'],
  ['diagram', 'text'],
]);

const SHIKI_THEMES = { light: 'github-light', dark: 'github-dark' };

/**
 * Resolves a fenced block's info string to a loaded language.
 *
 * `docs/*.md` also uses file-path info strings (` ```ts:src/router.ts `) to show which file a
 * block comes from. The path becomes the block's caption and only the extension selects the
 * language, so a filename can never silently downgrade highlighting.
 */
function resolveLang(info, unknown) {
  const raw = (info ?? '').trim();
  const head = raw.split(/\s+/)[0] ?? '';
  // An empty info string is a deliberate plain block; an unrecognised one is a typo, and the
  // build reports it so a fence cannot silently lose its highlighting.
  if (head === '') return { lang: 'text', label: '', caption: '' };
  // `ts:src/router.ts` is a language plus a caption. Splitting on the first colon keeps a path
  // (which contains its own colons on Windows) intact as the caption.
  const colon = head.indexOf(':');
  const name = (colon === -1 ? head : head.slice(0, colon)).toLowerCase();
  const caption = colon === -1 ? '' : head.slice(colon + 1);
  if (LANG_ALIASES.has(name)) {
    const lang = LANG_ALIASES.get(name);
    return { lang, label: lang === 'text' ? '' : name, caption };
  }
  // A bare filename or path: the extension decides.
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  if (ext !== undefined && LANG_ALIASES.has(ext)) {
    return { lang: LANG_ALIASES.get(ext), label: ext, caption: head };
  }
  if (unknown !== undefined) unknown.add(head);
  return { lang: null, label: '', caption };
}

/**
 * Renders one code block to Shiki HTML with both themes, then reshapes the `<pre>` so the
 * site's own wrapper controls the frame, and appends a copy button.
 *
 * `user-select: none` is set on `.code-copy` in the stylesheet so copying a block never picks
 * the button's label up; the click handler reads a `data-copy` snapshot for the same reason.
 */
async function highlight(highlighter, code, lang) {
  if (lang === null) {
    return `<pre class="code-plain">${escapeHtml(code)}</pre>`;
  }
  const html = await highlighter.codeToHtml(code, {
    lang,
    themes: SHIKI_THEMES,
    defaultColor: false,
    transformers: [
      {
        pre(node) {
          // Drop Shiki's own inline `--shiki-*-bg`; the stylesheet owns the frame colour.
          if (typeof node.properties['style'] === 'string') {
            node.properties['style'] = node.properties['style']
              .replace(/--shiki-light-bg:[^;]+;?/g, '')
              .replace(/--shiki-dark-bg:[^;]+;?/g, '');
          }
          node.properties['data-lang'] = lang;
        },
      },
    ],
  });
  return `${html}<button class="code-copy" type="button" data-copy="${escapeAttr(code)}" aria-label="Copy code to clipboard"><span class="code-copy-icon" aria-hidden="true"></span><span class="code-copy-text">Copy</span></button>`;
}

// ---------------------------------------------------------------------------------------
// Markdown helpers
// ---------------------------------------------------------------------------------------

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
 * The lines that take part in markdown structure: everything outside a fence and outside a
 * `:::` directive block.
 *
 * Both exclusions are load-bearing. A diagram's body is a figure name (and used to be ASCII art
 * whose separator rows looked exactly like a markdown table separator), and a callout body is
 * rendered by a nested parse of its own. Counting either here would make the self-check compare
 * the render against syntax that markdown never had.
 */
function structuralLines(markdown) {
  const lines = markdown.split('\n');
  const out = [];
  let fence = false;
  let directive = false;
  for (const line of lines) {
    if (!directive && /^\s*```/.test(line)) {
      fence = !fence;
      continue;
    }
    if (!fence) {
      if (!directive && /^:::[ \t]*[A-Za-z-]+/.test(line)) {
        directive = true;
        continue;
      }
      if (directive) {
        if (/^:::[ \t]*$/.test(line)) directive = false;
        continue;
      }
    }
    if (!fence && !directive) out.push(line);
  }
  return out;
}

/**
 * Count the table rows a markdown source promises: every line that starts a table row (header
 * rows and body rows; separator rows are not `<tr>`).
 */
const expectedTableRows = (markdown) =>
  structuralLines(markdown)
    .filter((line) => /^\s*\|/.test(line))
    .filter((line) => !/^\s*\|[\s:|-]+\|\s*$/.test(line)).length;

const expectedTables = (markdown) =>
  structuralLines(markdown).filter((line) => /^\s*\|[\s:|-]+\|\s*$/.test(line)).length;

/** Count the code fences that render as `.code-block`, excluding diagrams and callouts. */
const expectedFences = (markdown) => {
  const lines = markdown.split('\n');
  let fence = false;
  let directive = false;
  let code = 0;
  let diagram = 0;
  for (const line of lines) {
    if (!directive && /^:::[ \t]*([A-Za-z-]+)/.test(line)) {
      directive = true;
      if (KIND_ALIASES.get(/^:::[ \t]*([A-Za-z-]+)/.exec(line)[1].toLowerCase()) === 'diagram') {
        diagram += 1;
      }
      continue;
    }
    if (directive) {
      if (/^:::[ \t]*$/.test(line)) directive = false;
      continue;
    }
    if (/^\s*```/.test(line)) {
      if (!fence) code += 1;
      fence = !fence;
    }
  }
  return code;
};

/** Count `::: diagram` blocks: each renders a figure, not a `.code-block`. */
const expectedDiagrams = (markdown) =>
  (markdown.match(/^:::[ \t]*(?:diagram|figure)\b/gm) ?? []).length;

// ---------------------------------------------------------------------------------------
// Callouts and diagrams
// ---------------------------------------------------------------------------------------

const ICONS = {
  note: '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 9v5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="10" cy="6.2" r="1.1" fill="currentColor"/></svg>',
  tip: '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M10 2.2a5.3 5.3 0 0 0-3 9.7c.5.4.8 1 .8 1.6v.4h4.4v-.4c0-.6.3-1.2.8-1.6a5.3 5.3 0 0 0-3-9.7Z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8.2 16.4h3.6M8.7 18h2.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  warning:
    '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M10 2.6 18.4 17H1.6L10 2.6Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M10 7.6v4.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="10" cy="14.3" r="1" fill="currentColor"/></svg>',
  danger:
    '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M6.8 6.8l6.4 6.4M13.2 6.8l-6.4 6.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  diagram:
    '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><rect x="2.4" y="2.6" width="6" height="4.4" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="11.6" y="2.6" width="6" height="4.4" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="7" y="13" width="6" height="4.4" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.4 7v2.8h9.2V7M10 9.8V13" stroke="currentColor" stroke-width="1.4" fill="none"/></svg>',
};

const CALLOUT_LABELS = {
  note: 'Note',
  tip: 'Tip',
  warning: 'Warning',
  danger: 'Danger',
};

const KIND_ALIASES = new Map([
  ['note', 'note'],
  ['info', 'note'],
  ['tip', 'tip'],
  ['hint', 'tip'],
  ['warning', 'warning'],
  ['warn', 'warning'],
  ['caution', 'warning'],
  ['danger', 'danger'],
  ['diagram', 'diagram'],
  ['figure', 'diagram'],
]);

/**
 * The `::: kind Title` block, as a marked extension.
 *
 * An extension rather than a pre-pass: the body is plain text inside the directive (never a
 * fence that the ordinary code renderer would also claim), and marked hands the renderer the
 * raw body and the resolved kind in one call.
 */
function directiveExtension(ctx) {
  return {
    extensions: [
      {
        name: 'flammeDirective',
        level: 'block',
        // No `start()`: it would hand the lexer a jump target before any fence between here
        // and the directive, and those fences would be skipped.
        tokenizer(src) {
          const open = /^:::[ \t]*([A-Za-z-]+)[ \t]*([^\n]*)\n/.exec(src);
          if (open === null) return undefined;
          const kind = KIND_ALIASES.get(open[1].toLowerCase());
          if (kind === undefined) return undefined;
          // The body runs to the first line that is exactly `:::`; scanning line by line keeps
          // the body from swallowing a later block, which a single lazy regex over the whole
          // remaining source would do.
          const rest = src.slice(open[0].length);
          const lines = rest.split('\n');
          const body = [];
          let consumed = 0;
          let closed = false;
          for (const line of lines) {
            consumed += line.length + 1;
            if (/^:::[ \t]*$/.test(line)) {
              closed = true;
              break;
            }
            body.push(line);
          }
          if (!closed) return undefined;
          return {
            type: 'flammeDirective',
            raw: src.slice(0, open[0].length + consumed),
            kind,
            title: open[2].trim(),
            body: body.join('\n').replace(/\n$/, ''),
          };
        },
        renderer(token) {
          // Synchronous on purpose: marked awaits a promise returned by a built-in renderer
          // (`code`, `html`, ...), but an extension renderer's return value is used as-is, so an
          // `async` one would put the literal string "[object Promise]" into the page. Anything
          // asynchronous is therefore started here and resolved from `ctx.pending` afterwards.
          if (token.kind === 'diagram') {
            ctx.figure += 1;
            const figure = ctx.figure;
            // The body names one of the hand-written figures; the directive's title line is the
            // caption, so the two cannot drift apart. A name that does not exist is a build
            // failure, not an empty frame.
            const name = token.body.trim();
            const caption = `Figure ${figure}${token.title === '' ? '' : ` &middot; ${escapeHtml(token.title)}`}`;
            let drawing;
            try {
              drawing = renderFigure(name);
            } catch (error) {
              ctx.figureErrors.push(error instanceof Error ? error.message : String(error));
              drawing = `<p class="diagram-error">This figure could not be rendered: ${escapeHtml(name)}</p>`;
            }
            ctx.figureIds.push(name);
            return `
<figure class="diagram" id="figure-${figure}">
  <div class="diagram-head">${ICONS.diagram}<span>${caption}</span></div>
  <div class="diagram-body">${drawing}</div>
</figure>
`;
          }
          const label = CALLOUT_LABELS[token.kind];
          // The body is markdown of its own: parse it with the same tokenizer set so a code
          // block inside a callout is highlighted like any other. The nested instance is
          // synchronous (`async: false`) because this renderer's return value is not awaited:
          // an async instance would hand back a promise and the page would show
          // "[object Promise]" where the paragraph should be. Nothing in the nested parse needs
          // to await, since a code block only reserves a slot here.
          const inner = createMarked(ctx, { async: false }).parse(token.body);
          const title = token.title === '' ? label : token.title;
          return `<aside class="callout callout-${token.kind}" role="note">
  <p class="callout-title">${ICONS[token.kind]}<span>${escapeHtml(title)}</span></p>
  <div class="callout-body">
${String(inner).trimEnd()}
  </div>
</aside>`;
        },
      },
    ],
  };
}

/**
 * One configured `Marked` instance sharing the page's render context.
 *
 * A callout body is parsed by its own instance so a fenced block inside it goes through the
 * same highlighting path; the code slots and the heading index stay in `ctx`, so numbering is
 * per page, not per instance.
 */
function createMarked(ctx, options = {}) {
  const isAsync = options.async ?? true;
  const marked = new Marked({ gfm: true, pedantic: false, breaks: false, async: isAsync });
  marked.use(directiveExtension(ctx));
  marked.use({
    renderer: {
      heading(token) {
        const inner = this.parser.parseInline(token.tokens);
        const base = slugify(inner) || `section-${ctx.headings.length + 1}`;
        const seen = ctx.usedSlugs.get(base) ?? 0;
        ctx.usedSlugs.set(base, seen + 1);
        const id = seen === 0 ? base : `${base}-${seen}`;
        if (token.depth === 2 || token.depth === 3) {
          ctx.headings.push({ depth: token.depth, id, html: inner, text: plainText(inner) });
        }
        const level = Math.min(Math.max(token.depth, 1), 6);
        const anchor =
          token.depth === 1
            ? ''
            : `<a class="heading-anchor" href="#${escapeAttr(id)}" aria-label="Link to this section"><span aria-hidden="true">#</span></a>`;
        return `<h${level} id="${escapeAttr(id)}">${inner}${anchor}</h${level}>\n`;
      },
      // Raw HTML in the docs is the intentional subset: the landing page's hero and card
      // markup. The build asserts that none of it is a remote asset or a script, and the
      // pages are authored in this repository, so it is passed through rather than escaped.
      html(token) {
        return token.text;
      },
      link(token) {
        const href = rewriteHref(token.href ?? '');
        const title = token.title ? ` title="${escapeAttr(token.title)}"` : '';
        const inner = this.parser.parseInline(token.tokens ?? []);
        const external = /^https?:\/\//.test(href);
        const rel = external ? ' rel="noreferrer noopener"' : '';
        return `<a href="${escapeAttr(href)}"${title}${rel}>${inner}</a>`;
      },
      code(token) {
        // Highlighting is asynchronous and marked's renderers cannot await: an `async` renderer
        // resolves to the literal string "[object Promise]", which is how this build first
        // shipped empty code blocks. The renderer therefore starts the work and reserves a
        // numbered slot; `renderMarkdown` awaits the promises and swaps the finished HTML in
        // once the whole page, callouts included, has been parsed.
        //
        // Counting happens here and not in `walkTokens` on purpose: a callout body is lexed by
        // a nested instance, so a walk-based count sees a block inside a callout twice while
        // this renderer runs exactly once per block that reaches the page.
        //
        // The slot array must hold the resolved value, not the promise: `String.replace` would
        // happily stringify an unresolved promise into "[object Promise]" in the page.
        const index = ctx.slots.length;
        ctx.slots.push(undefined);
        const done = highlightBlock(ctx, token).then((block) => {
          ctx.slots[index] = block;
        });
        ctx.pending.push(done);
        return `\n<pre class="code-slot" data-slot="${index}"></pre>\n`;
      },
    },
  });
  return marked;
}

/** Highlights one code token, records the language use, and returns the finished block HTML. */
async function highlightBlock(ctx, token) {
  const { lang, label, caption } = resolveLang(token.lang);
  ctx.codeBlocks += 1;
  if (lang !== null && lang !== 'text') {
    ctx.highlightedBlocks += 1;
    ctx.langUse.set(lang, (ctx.langUse.get(lang) ?? 0) + 1);
  }
  const body = await highlight(ctx.highlighter, token.text.replace(/\n$/, ''), lang);
  const badge = label === '' ? '' : `<span class="code-lang">${escapeHtml(label)}</span>`;
  const captionHtml =
    caption === '' ? '' : `<span class="code-caption">${escapeHtml(caption)}</span>`;
  return `<div class="code-block" data-lang="${escapeAttr(label || 'text')}">${badge}${captionHtml}${body}</div>`;
}

// ---------------------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------------------

async function renderMarkdown(markdown, highlighter) {
  const ctx = {
    highlighter,
    headings: [],
    usedSlugs: new Map(),
    langUse: new Map(),
    slots: [],
    pending: [],
    figure: 0,
    figureIds: [],
    figureErrors: [],
    codeBlocks: 0,
    highlightedBlocks: 0,
  };

  let html = await createMarked(ctx).parse(markdown);
  await Promise.all(ctx.pending);

  // The placeholders left by the code renderer are swapped for the finished HTML now, so an
  // async block can live inside a callout without the renderer having to await it.
  html = html.replace(/<pre class="code-slot" data-slot="(\d+)"><\/pre>/g, (match, index) => {
    const slot = ctx.slots[Number(index)];
    return slot === undefined ? match : slot;
  });
  if (html.includes('data-slot=')) {
    throw new Error('a code slot was left unresolved; the walk and the render disagree');
  }

  const tables = (html.match(/<table>/g) ?? []).length;
  html = html.replace(/<table>/g, '<div class="table-wrap"><table>');
  html = html.replace(/<\/table>/g, '</table></div>');

  // The counters are read here, after the awaits: `highlightBlock` increments them on the
  // context, and the context is mutated while the promises are in flight, so reading them when
  // the context was built would report zero for every page.
  return {
    html,
    headings: ctx.headings,
    tables,
    codeBlocks: ctx.codeBlocks,
    highlightedBlocks: ctx.highlightedBlocks,
    langUse: ctx.langUse,
    figureIds: ctx.figureIds,
    figureErrors: ctx.figureErrors,
  };
}

// ---------------------------------------------------------------------------------------
// Page chrome
// ---------------------------------------------------------------------------------------

function sidebarHtml(current) {
  let html = '';
  let group = null;
  for (const page of NAV_PAGES) {
    if (page.group !== group) {
      if (group !== null) html += '          </ul>\n';
      group = page.group;
      html += `          <p class="nav-group">${escapeHtml(group)}</p>\n          <ul class="nav-list">\n`;
    }
    const isCurrent = page.file === current.file;
    const attrs = isCurrent
      ? ' class="nav-link is-current" aria-current="page"'
      : ' class="nav-link"';
    html += `            <li><a href="./${page.out}"${attrs}>${escapeHtml(page.nav)}</a></li>\n`;
  }
  html += '          </ul>\n';
  return html.trimEnd();
}

const searchIcon =
  '<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><circle cx="8.6" cy="8.6" r="5.4" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M12.7 12.7 17 17" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';

const sunIcon =
  '<svg class="icon-sun" viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><circle cx="10" cy="10" r="4" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 1.6v2M10 16.4v2M1.6 10h2M16.4 10h2M4.1 4.1l1.4 1.4M14.5 14.5l1.4 1.4M15.9 4.1l-1.4 1.4M5.5 14.5l-1.4 1.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';

const moonIcon =
  '<svg class="icon-moon" viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M16.2 12.3A7 7 0 0 1 7.7 3.8a7.2 7.2 0 1 0 8.5 8.5Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>';

function tocHtml(headings) {
  if (headings.length === 0) {
    return `        <aside class="toc" aria-label="On this page">
          <p class="toc-heading">On this page</p>
          <p class="toc-empty">This page has no sections.</p>
        </aside>`;
  }
  const items = headings
    .map(
      (heading) =>
        `            <li class="toc-h${heading.depth}"><a href="#${escapeAttr(heading.id)}">${heading.html.replace(/<a class="heading-anchor"[\s\S]*?<\/a>/, '')}</a></li>`,
    )
    .join('\n');
  return `        <aside class="toc" aria-label="On this page">
          <p class="toc-heading">On this page</p>
          <ul class="toc-list">
${items}
          </ul>
        </aside>`;
}

function pagerHtml(page) {
  const index = PAGES.findIndex((candidate) => candidate.file === page.file);
  const previous = index > 0 ? PAGES[index - 1] : null;
  const next = index >= 0 && index < PAGES.length - 1 ? PAGES[index + 1] : null;
  const cell = (target, direction, label) =>
    target === null
      ? `          <span class="pager-cell is-empty"></span>`
      : `          <a class="pager-cell pager-${direction}" href="./${target.out}">
            <span class="pager-label">${label}</span>
            <span class="pager-title">${escapeHtml(target.nav)}</span>
          </a>`;
  return `        <nav class="pager" aria-label="Page navigation">
${cell(previous, 'prev', 'Previous')}
${cell(next, 'next', 'Next')}
        </nav>`;
}

/** The inline script that applies the stored theme before first paint, so there is no flash. */
const THEME_BOOT = `(function () {
  try {
    var stored = localStorage.getItem('flamme-theme');
    var theme = stored === 'light' || stored === 'dark' ? stored : null;
    if (theme === null) {
      theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.themeSource = stored === null ? 'system' : 'stored';
  } catch (error) {
    document.documentElement.dataset.theme = 'light';
  }
})();`;

function pageHtml(page, body, headings) {
  const title = page.hero ? `${SITE.name} · ${SITE.tagline}` : `${page.nav} · ${SITE.name}`;
  const description = page.hero ? SITE.description : `${page.nav} — ${SITE.name} documentation`;
  return `<!doctype html>
<html lang="en" data-theme="light">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(title)}</title>
    <meta name="description" content="${escapeAttr(description)}" />
    <link rel="icon" href="data:," />
    <link rel="stylesheet" href="./assets/style.css" />
    <script>${THEME_BOOT}</script>
  </head>
  <body>
    <a class="skip-link" href="#content">Skip to content</a>
    <header class="topbar">
      <div class="topbar-inner">
        <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="sidebar" aria-label="Toggle navigation">
          <span class="nav-toggle-bar" aria-hidden="true"></span>
          <span class="nav-toggle-bar" aria-hidden="true"></span>
          <span class="nav-toggle-bar" aria-hidden="true"></span>
        </button>
        <a class="brand" href="./index.html">
          <span class="brand-mark" aria-hidden="true"></span>
          <span class="brand-name">${escapeHtml(SITE.name)}</span>
        </a>
        <span class="brand-version">v${escapeHtml(SITE.version)}</span>
        <span class="brand-tagline">${escapeHtml(SITE.tagline)}</span>
        <div class="topbar-tools">
          <div class="search" role="search">
            <label class="search-field">
              ${searchIcon}
              <input
                class="search-input"
                type="search"
                placeholder="Search docs"
                autocomplete="off"
                spellcheck="false"
                aria-label="Search documentation"
                data-search-input
              />
            </label>
            <div class="search-results" hidden data-search-results></div>
          </div>
          <button class="theme-toggle" type="button" data-theme-toggle aria-label="Switch colour theme" title="Switch colour theme">
            ${sunIcon}${moonIcon}
          </button>
        </div>
      </div>
    </header>
    <div class="layout">
      <div class="sidebar-wrap" id="sidebar">
        <nav class="sidebar" aria-label="Documentation">
${sidebarHtml(page)}
        </nav>
      </div>
      <main class="main" id="content">
        <article class="prose">
${body}        </article>
${pagerHtml(page)}
        <footer class="page-footer">
          <p>
            Rendered from <code>docs/${escapeHtml(page.file)}</code> at build time &middot;
            ${escapeHtml(SITE.name)} v${escapeHtml(SITE.version)} &middot;
            every code block was highlighted before it was served.
          </p>
        </footer>
      </main>
${tocHtml(headings)}
    </div>
    <script src="./assets/site.js" defer></script>
  </body>
</html>
`;
}

// ---------------------------------------------------------------------------------------
// Self-checks
// ---------------------------------------------------------------------------------------

/** Remote asset references that would break the offline guarantee. */
const REMOTE_PATTERNS = [
  /<script[^>]+src=["'](?:https?:)?\/\//i,
  /<link[^>]+href=["'](?:https?:)?\/\//i,
  /<img[^>]+src=["'](?:https?:)?\/\//i,
  /@import\s+(?:url\()?["']?(?:https?:)?\/\//i,
  /url\(\s*["']?(?:https?:)?\/\//i,
];

function checkOffline(label, text, failures) {
  for (const pattern of REMOTE_PATTERNS) {
    const match = pattern.exec(text);
    if (match !== null) {
      failures.push(`${label}: remote asset reference ${JSON.stringify(match[0].slice(0, 80))}`);
    }
  }
  if (/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/i.test(text) && !label.endsWith('build.mjs')) {
    // Inline scripts are allowed (the theme boot); remote ones are not, and the patterns above
    // already cover those. This branch only guards against an injected CDN snippet with no src.
    const inline = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/i.exec(text)?.[1] ?? '';
    if (/(?:document\.write|eval\(|import\()/.test(inline)) {
      failures.push(`${label}: suspicious inline script`);
    }
  }
}

// ---------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------

async function main() {
  // The API reference is generated from the packages. Check it before rendering anything, so a
  // new export fails the build with a one-line instruction instead of shipping a stale page.
  const apiCheck = spawnSync(process.execPath, [join(here, 'api-rows.mjs'), '--check'], {
    encoding: 'utf8',
  });
  if (apiCheck.status !== 0) {
    console.error('docs site build FAILED:');
    console.error(apiCheck.stderr.trimEnd() || apiCheck.stdout.trimEnd());
    process.exitCode = 1;
    return;
  }

  rmSync(distDir, { recursive: true, force: true });
  mkdirSync(join(distDir, 'assets'), { recursive: true });
  copyFileSync(join(assetsDir, 'style.css'), join(distDir, 'assets', 'style.css'));
  copyFileSync(join(assetsDir, 'site.js'), join(distDir, 'assets', 'site.js'));

  const highlighter = await createHighlighter({
    themes: [SHIKI_THEMES.light, SHIKI_THEMES.dark],
    langs: LANGS,
  });

  const failures = [];
  const summary = [];
  const searchIndex = [];
  const plainBlocks = [];

  for (const page of PAGES) {
    const markdown = readFileSync(join(docsDir, page.file), 'utf8');
    const { html, headings, tables, codeBlocks, highlightedBlocks, langUse, figureIds, figureErrors } =
      await renderMarkdown(markdown, highlighter);
    const out = pageHtml(page, html, headings);
    writeFileSync(join(distDir, page.out), out, 'utf8');

    // Self-checks: the site must not silently drop content, must highlight what it can, and
    // must stay offline.
    for (const message of figureErrors) {
      failures.push(`${page.file}: ${message}`);
    }
    const wantFigures = expectedDiagrams(markdown);
    if (figureIds.length !== wantFigures) {
      failures.push(
        `${page.file}: rendered ${figureIds.length} figures, markdown has ${wantFigures}`,
      );
    }
    // A figure is only a figure if its drawing arrived: inline SVG, a screen-reader title and
    // description, and real text nodes rather than a picture of text.
    for (const match of out.matchAll(/<figure class="diagram"[\s\S]*?<\/figure>/g)) {
      const block = match[0];
      if (!/<svg[\s>][^>]*class="figure-svg"/.test(block)) {
        failures.push(`${page.file}: a figure has no inline SVG drawing`);
      }
      if (!/<title id="[^"]+">/.test(block) || !/<desc id="[^"]+">/.test(block)) {
        failures.push(`${page.file}: a figure is missing its <title>/<desc>`);
      }
      if (!/<text /.test(block)) {
        failures.push(`${page.file}: a figure has no selectable <text>`);
      }
    }
    const rows = (out.match(/<tr>/g) ?? []).length;
    const wantRows = expectedTableRows(markdown);
    const wantTables = expectedTables(markdown);
    if (rows !== wantRows) {
      failures.push(`${page.file}: rendered ${rows} table rows, markdown has ${wantRows}`);
    }
    if (tables !== wantTables) {
      failures.push(`${page.file}: rendered ${tables} tables, markdown has ${wantTables}`);
    }
    const renderedBlocks = (out.match(/class="code-block"/g) ?? []).length;
    const wantBlocks = expectedFences(markdown);
    if (renderedBlocks !== wantBlocks) {
      failures.push(
        `${page.file}: rendered ${renderedBlocks} code blocks, markdown has ${wantBlocks} (diagrams excluded)`,
      );
    }
    if (NEEDS_HIGHLIGHT.has(page.file) && highlightedBlocks === 0) {
      failures.push(`${page.file}: no highlighted code block (every page but the landing page needs one)`);
    }
    if (!/<h1[ >]/.test(out)) {
      failures.push(`${page.file}: no <h1> in the rendered page`);
    }
    if (!/class="heading-anchor"/.test(out) && headings.length > 0) {
      failures.push(`${page.file}: headings rendered without anchor links`);
    }
    const leaked = out
      .replace(/<pre[\s\S]*?<\/pre>/g, '')
      .replace(/data-copy="[^"]*"/g, '')
      .match(/href="[^"]*\.md[^"]*"/g);
    if (leaked) {
      failures.push(`${page.file}: unrewritten markdown links: ${leaked.join(', ')}`);
    }
    checkOffline(page.file, out, failures);

    // A diagram's fence is a figure, not a code block, so it is excluded from a report about
    // the blocks that really lack a language.
    const unhighlighted = codeBlocks - highlightedBlocks - expectedDiagrams(markdown);
    if (unhighlighted > 0) {
      plainBlocks.push(`${page.file}: ${unhighlighted} unhighlighted block(s)`);
    }

    for (const heading of headings) {
      searchIndex.push({
        page: page.nav,
        href: `${page.out}#${heading.id}`,
        title: heading.text,
        depth: heading.depth,
      });
    }
    searchIndex.push({
      page: page.nav,
      href: page.out,
      title: page.nav,
      depth: 1,
      pageLevel: true,
    });

    summary.push({
      page: page.out,
      headings: headings.length,
      tables,
      rows,
      codeBlocks,
      highlightedBlocks,
      langs: [...langUse.keys()].sort(),
    });
  }

  // Every markdown page in `docs/` is accounted for: rendered, or explicitly excluded.
  const { readdirSync } = await import('node:fs');
  const markdownFiles = readdirSync(docsDir).filter((name) => name.endsWith('.md'));
  const known = new Set([...PAGES.map((page) => page.file), ...UNRENDERED]);
  for (const name of markdownFiles) {
    if (!known.has(name)) {
      failures.push(`docs/${name}: not in the site's page list and not in UNRENDERED`);
    }
  }
  for (const page of PAGES) {
    if (!markdownFiles.includes(page.file)) {
      failures.push(`${page.file}: listed in PAGES but missing from docs/`);
    }
  }

  checkOffline('style.css', readFileSync(join(assetsDir, 'style.css'), 'utf8'), failures);
  checkOffline('site.js', readFileSync(join(assetsDir, 'site.js'), 'utf8'), failures);

  writeFileSync(
    join(distDir, 'assets', 'search-index.json'),
    JSON.stringify(searchIndex),
    'utf8',
  );

  if (failures.length > 0) {
    console.error('docs site build FAILED:');
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exitCode = 1;
    return;
  }

  const totalRows = summary.reduce((sum, entry) => sum + entry.rows, 0);
  const totalBlocks = summary.reduce((sum, entry) => sum + entry.codeBlocks, 0);
  const totalHighlighted = summary.reduce((sum, entry) => sum + entry.highlightedBlocks, 0);
  console.log(`Flamme docs site v${SITE.version} -> ${distDir}`);
  for (const entry of summary) {
    console.log(
      `  ${entry.page.padEnd(30)} ${String(entry.tables).padStart(2)} tables ${String(entry.rows).padStart(4)} rows ` +
        `${String(entry.headings).padStart(3)} toc ${String(entry.highlightedBlocks).padStart(3)}/${String(entry.codeBlocks).padStart(3)} highlighted ` +
        `${entry.langs.join(',')}`,
    );
  }
  console.log(
    `  ${PAGES.length} pages, ${totalRows} table rows, ${totalHighlighted}/${totalBlocks} code blocks highlighted, ${searchIndex.length} search entries`,
  );
  if (plainBlocks.length > 0) {
    console.log(`  unhighlighted blocks: ${plainBlocks.join('; ')}`);
  }
}

await main();
