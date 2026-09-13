/**
 * The fence renderer: one code block, two Shiki themes, resolved at build time.
 *
 * This is the piece of the old `docs/site/build.mjs` that is still load-bearing and is therefore
 * ported rather than deleted. VitePress highlights fences itself, but its output cannot keep the
 * two promises the documentation makes about a code fence:
 *
 *   1. the info string may name a file (` ```ts:src/main.ts `), which becomes the block's caption
 *      and never changes the language, and an unknown language is a build failure rather than a
 *      silently unhighlighted block;
 *   2. every token carries both themes (`--shiki-light` and `--shiki-dark`) and the stylesheet
 *      picks one per theme, so the page ships no highlighting runtime and the delivered HTML says
 *      the same thing in both themes.
 *
 * The hook VitePress exposes for this (`markdown.highlight`) is synchronous, and Shiki's
 * highlighter is not: `createHighlighter` returns a promise and `codeToHtml` is async. So every
 * fence in `docs/` is highlighted once, before any page is rendered, into an index the hook reads
 * from. The index is built at config load time because VitePress evaluates the config in more than
 * one process: state set during markdown rendering does not survive into the pass that writes the
 * HTML, and building the index from the files on disk works in every one of those processes.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { createHighlighter } from 'shiki';

import { SWITCH_CLOSE, groupOpenHTML, panelHTML, switchGroups } from './switch.mjs';

/** Only the languages the documentation actually uses. */
export const LANGS = ['ts', 'tsx', 'vue', 'graphql', 'bash', 'json', 'html'];

/** Fence info strings users write, mapped onto the loaded set. */
export const LANG_ALIASES = new Map([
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

export const SHIKI_THEMES = { light: 'github-light', dark: 'github-dark' };

/** The style tag a fence may carry; `switch.mjs` owns its meaning. */
const STYLE_TAG = /\{style=[^}]*\}/g;

const escapeHtml = (value) =>
  String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Escapes an attribute value, `{` included.
 *
 * A copy button carries the whole block in its `data-copy`, and a `{{ ... }}` in that attribute is
 * an interpolation to the template compiler just as it is in text. `&#123;` is the same character
 * to a reader and to `getAttribute`, and nothing to the compiler.
 */
const escapeAttr = (value) =>
  escapeHtml(value).replace(/"/g, '&quot;').replace(/\{/g, '&#123;');

/**
 * Resolves a fenced block's info string to a loaded language.
 *
 * `docs/*.md` also uses file-path info strings (` ```ts:src/router.ts `) to show which file a
 * block comes from. The path becomes the block's caption and only the extension selects the
 * language, so a filename can never silently downgrade highlighting. A `{style=...}` tag is
 * stripped first: it is page furniture, not part of the language.
 */
export function resolveLang(info, unknown) {
  const raw = (info ?? '').replace(STYLE_TAG, ' ').trim();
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

/** Every unknown fence language the build saw, so the caller can fail on a typo. */
export const unknownLanguages = new Set();

const copyButton = (code) =>
  `<button class="code-copy" type="button" data-copy="${escapeAttr(code)}" aria-label="Copy code to clipboard"><span class="code-copy-icon" aria-hidden="true"></span><span class="code-copy-text">Copy</span></button>`;

/**
 * Renders one code block's body to Shiki HTML with both themes. The frame and the copy button are
 * added by `codeFrame`, which also has the caption and the badge from the info string.
 *
 * `defaultColor: false` is what makes the output theme-aware without a runtime: Shiki writes
 * `--shiki-light` and `--shiki-dark` on every token and leaves the colour to the stylesheet.
 */
export async function highlightCode(highlighter, code, lang) {
  if (lang === null || lang === 'text') {
    // A text block is HTML this module builds itself, so it escapes its own text: without this,
    // a block that prints `<file>:<line>  <message>` would reach Vue's template parser as an
    // unclosed element and fail the build. A highlighted block needs none of it: Shiki escapes
    // the text it emits, and escaping it a second time here is what made every `<script setup>`
    // in the docs read `&lt;script`.
    return `<pre class="code-plain" v-pre>${escapeHtml(code)}</pre>`;
  }
  return highlighter.codeToHtml(code, {
    lang,
    themes: SHIKI_THEMES,
    defaultColor: false,
    transformers: [
      {
        pre(node) {
          // `v-pre` is what VitePress's own fence renderer puts on every block it highlights, and
          // it is what keeps a code block's own Vue syntax a code block's own Vue syntax: the
          // example component in `docs/switch-demo.md` prints `{{ errors[0]?.message }}`, and
          // without this the page is compiled as a template that reads `errors` at render time -
          // an SSR error that empties the page, or a block whose mustaches silently disappear.
          // Angle brackets are covered by Shiki's own escaping, which keeps them text to the
          // template parser as well as to the browser.
          node.properties['v-pre'] = '';
          // Drop Shiki's own inline `--shiki-*-bg`; the stylesheet owns the frame colour.
          if (typeof node.properties['style'] === 'string') {
            node.properties['style'] = node.properties['style']
              .replace(/--shiki-light-bg:[^;]+;?/g, '')
              .replace(/--shiki-dark-bg:[^;]+;?/g, '');
          }
        },
      },
    ],
  });
}

/**
 * The frame around a highlighted body: the badge, the caption and the copy button.
 *
 * `info` is the fence's raw info string, which is what VitePress hands the highlight hook. It
 * carries both the language and the caption (`ts:src/main.ts`), so the split happens here rather
 * than in the index: the index is keyed by the code alone, and the frame is rebuilt per fence.
 */
/** One `.code-block`, which is what a reader sees wherever a fence appears. */
export function blockHTML(code, info, mark = '') {
  const { label, caption } = resolveLang(info, unknownLanguages);
  const badge = label === '' ? '' : `<span class="code-lang">${escapeHtml(label)}</span>`;
  const captionHtml =
    caption === '' ? '' : `<span class="code-caption">${escapeHtml(caption)}</span>`;
  const body = cachedCode(code);
  return `<div class="code-block" data-flamme-mark="${escapeAttr(mark)}" data-lang="${escapeAttr(label || 'text')}">${badge}${captionHtml}${body}${copyButton(code)}</div>`;
}

/**
 * The fence renderer.
 *
 * It has to be a markdown-it plugin rather than `markdown.highlight`, for one reason: a syntax
 * switch is a group of fences, and only a renderer sees the tokens. The hook VitePress exposes
 * for highlighting is handed one fence's text at a time with no way to reach its neighbours, and
 * a control whose panels are not in the same run of markup is not a tree Vue will render. So this
 * claims every fence, asks `switch.mjs` what each one belongs to, and emits a whole group at its
 * first fence and nothing at the rest.
 *
 * It is registered from `markdown.config`, which VitePress runs after it has added its own fence
 * wrapper, so this renderer replaces that wrapper rather than being wrapped by it. The body of a
 * block still comes from the build-time index in this module.
 */
export function fenceRendererPlugin(md) {
  md.renderer.rules.fence = (tokens, idx, _options, env) => {
    if (env !== undefined) {
      env.__flammeSeen = env.__flammeSeen ?? [];
      env.__flammeSeen.push(tokens[idx].info);
    }
    const token = tokens[idx];
    const info = token.info ?? '';
    const membership = switchGroups.get(token);
    if (membership === undefined) return blockHTML(token.content, info);
    // A group is emitted whole at its first fence; every other fence of the run renders nothing,
    // because the markup for its panel is already in the page.
    if (!membership.isFirst) return '';
    const { group, label, panels } = membership;
    const rendered = panels
      .map((panel, index) =>
        panelHTML(
          group,
          panel.style,
          index,
          panel.tokens.map((member) =>
            blockHTML(member.content, member.info ?? '', `${group}:${panel.style}`),
          ),
        ),
      )
      .join('');
    return `${groupOpenHTML(group, label)}${rendered}${SWITCH_CLOSE}`;
  };
}

/**
 * The index of highlighted blocks, and why it is not a plain `Map` keyed by the fence's text.
 *
 * The text a fence holds in the file is not always the text the highlight hook receives. VitePress
 * protects a fence from Vue by swapping brace sequences for markers and restoring them after
 * highlighting, and the restore runs once per Shiki theme:
 *
 *   - an inline code span arrives doubled, `` `useQuery` `` as `` `useQueryuseQuery` ``;
 *   - a template literal's `${...}` arrives as `${}`.
 *
 * Both are mechanical, so the index holds the same highlighted HTML under each spelling a block
 * can arrive in. A fence the hook sees in any other shape falls back to a plain block, which is
 * the honest outcome: an unhighlighted block is visible on the page, whereas a block borrowing
 * another block's highlighting is not.
 */
const index = new Map();

/** The `${...}` a template literal becomes once VitePress has stripped the mustache. */
const collapseTemplateLiterals = (code) => code.replace(/\$\{[^}]*\}/g, '${}');

/** The doubled inline code spans VitePress's per-theme restore produces. */
const doubleCodeSpans = (code) =>
  code.replace(/`([^`\n]*)`/g, (_match, span) => `\`${span}${span}\``);

/** Every spelling of one fence that the highlight hook may hand over. */
function spellings(code) {
  const forms = new Set([code]);
  for (const form of [...forms]) forms.add(collapseTemplateLiterals(form));
  for (const form of [...forms]) forms.add(doubleCodeSpans(form));
  for (const form of [...forms]) forms.add(form.replace(/\s+$/, ''));
  return forms;
}

/** Adds one highlighted block to the index under every spelling it may arrive in. */
function store(html, code) {
  for (const form of spellings(code)) {
    // First writer wins, so an earlier page's block keeps its own HTML rather than being replaced
    // by a later block that happens to share a spelling.
    if (!index.has(form)) index.set(form, html);
  }
}

/** The build of that index, started once per process and awaited at the top of the config. */
let ready;

/**
 * Highlights every fence in every markdown page under `docsDir`.
 *
 * Fences alternate: a line that starts with three backticks opens a fence when none is open, and
 * a line that is exactly three backticks closes it. Counting that way (rather than toggling on
 * every fence line) is what keeps a block whose own content quotes a fence out of the scan, and
 * the info string is read only from the opening line.
 */
export async function buildCodeCache(docsDir) {
  const highlighter = await createHighlighter({
    themes: [SHIKI_THEMES.light, SHIKI_THEMES.dark],
    langs: LANGS,
  });

  for (const name of readdirSync(docsDir)) {
    if (!name.endsWith('.md')) continue;
    let info = null;
    let body = [];
    for (const line of readFileSync(join(docsDir, name), 'utf8').split('\n')) {
      const fence = /^\s*```(.*)$/.exec(line);
      if (fence !== null && info === null) {
        info = fence[1];
        body = [];
        continue;
      }
      if (fence !== null && fence[1].trim() === '') {
        const { lang } = resolveLang(info, unknownLanguages);
        const code = body.join('\n');
        store(await highlightCode(highlighter, code, lang), code);
        info = null;
        body = [];
        continue;
      }
      if (info !== null) body.push(line);
    }
    // A fence left open at the end of a page is a deliberate plain block: markdown-it closes it at
    // the end of the document and renders it, so the index stores it too. Leaving it out would
    // also leak the open state into the next page's scan.
    if (info !== null) {
      const { lang } = resolveLang(info, unknownLanguages);
      const code = body.join('\n');
      store(await highlightCode(highlighter, code, lang), code);
    }
  }

  return index;
}

/** Builds the index once, at config load, and returns the promise the config awaits. */
export function prepareCodeCache(docsDir) {
  ready ??= buildCodeCache(docsDir);
  return ready;
}

/** How many spellings the index holds, for the build's own report. */
export const cachedFenceCount = () => index.size;

/**
 * The highlighted body for one fence, or a plain block when the index does not hold it.
 *
 * The language is not part of the lookup: the same code in two languages is the same block, and
 * `codeFrame` already owns the badge and the caption. The spellings are tried in turn, which is
 * what closes the gap between the text in the file and the text the hook received.
 */
export function cachedCode(code) {
  for (const form of spellings(code)) {
    const hit = index.get(form);
    if (hit !== undefined) return hit;
  }
  return `<pre class="code-plain" v-pre>${escapeHtml(code)}</pre>`;
}
