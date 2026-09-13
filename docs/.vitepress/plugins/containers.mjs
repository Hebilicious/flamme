/**
 * The `:::` containers the documentation is written with.
 *
 * The old generator owned this syntax itself (a `marked` extension in `docs/site/build.mjs`).
 * VitePress ships a markdown-it container plugin and already gives `tip`, `info`, `warning` and
 * `danger` a default look, so the port is a set of renderers over that plugin rather than a new
 * block tokenizer. Two things are kept exactly as they were:
 *
 *   - the authored names. The pages say `::: note`, `::: tip`, `::: warning`, `::: danger` and
 *     `::: diagram`, and they keep saying it: `note` is an alias of `info` and `diagram` is its
 *     own container, so the prose did not have to change to fit the tool.
 *   - the rendered shape: `<aside class="callout callout-note" role="note">` with the icon, the
 *     title and a body that is real markdown. A fenced block inside a callout is highlighted by
 *     the same fence renderer as one at the top level, because the container body is parsed by
 *     the same markdown-it instance.
 */

import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * `docs/site/figures.mjs` is loaded at runtime rather than bundled.
 *
 * It is the documentation's own figure builder: it keeps the hand-written drawings, the
 * `#!/usr/bin/env node` shebang, and its place next to the pages it draws for. VitePress loads
 * this config through esbuild, and esbuild appends a required file's contents after its shebang
 * without a newline, which is a syntax error. Loading it through `createRequire` leaves the file
 * to Node, where a shebang is a comment. The path is built at runtime for the same reason: a
 * static specifier would be bundled again.
 */
import { container } from './tokenizer.mjs';

const require = createRequire(import.meta.url);
const figuresPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../site/figures.mjs');
const { renderFigure, FIGURE_NAMES } = require(figuresPath);

/** The four callout kinds, mapped from every name the documentation uses. */
export const CALLOUT_KINDS = new Map([
  ['note', 'note'],
  ['info', 'note'],
  ['tip', 'tip'],
  ['hint', 'tip'],
  ['warning', 'warning'],
  ['warn', 'warning'],
  ['caution', 'warning'],
  ['danger', 'danger'],
]);

const CALLOUT_LABELS = {
  note: 'Note',
  tip: 'Tip',
  warning: 'Warning',
  danger: 'Danger',
};

const ICONS = {
  note: '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 9v5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="10" cy="6.2" r="1.1" fill="currentColor"/></svg>',
  tip: '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M10 2.2a5.3 5.3 0 0 0-3 9.7c.5.4.8 1 .8 1.6v.4h4.4v-.4c0-.6.3-1.2.8-1.6a5.3 5.3 0 0 0-3-9.7Z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8.2 16.4h3.6M8.7 18h2.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  warning:
    '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M10 2.6 18.4 17H1.6L10 2.6Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M10 7.6v4.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="10" cy="14.3" r="1" fill="currentColor"/></svg>',
  danger:
    '<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M6.8 6.8l6.4 6.4M13.2 6.8l-6.4 6.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  diagram:
    '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><rect x="2.4" y="2.6" width="6" height="4.4" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="11.6" y="2.6" width="6" height="4.4" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="7" y="13" width="6" height="4.4" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.4 7v2.8h9.2V7M10 9.8V13" stroke="currentColor" stroke-width="1.4" fill="none"/></svg>',
};

export const escapeHtml = (value) =>
  String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const escapeAttr = (value) => escapeHtml(value).replace(/"/g, '&quot;');

/**
 * Registers the callout containers and the diagram container.
 *
 * VitePress's `containerPlugin` runs before this (it is part of `createMarkdownRenderer`) and has
 * already claimed `tip`, `info`, `warning` and `danger` with its own renderers. Re-registering
 * them here replaces those renderers, which is the point: the site's callouts are the existing
 * `<aside>` markup, not VitePress's `custom-block` divs. `note` is a new name for the same thing.
 */
export function containersPlugin(md) {
  for (const [name, kind] of CALLOUT_KINDS) {
    // `validate` is what keeps `::: diagram` from being seen as a callout with a title.
    container(md, name, {
      validate: (params) => params.trim().split(/\s+/)[0] === name,
      render: (tokens, idx) => {
        const token = tokens[idx];
        // The body closes before the aside: the container's children were tokenized inside
        // `.callout-body`, so the closing call has to close both elements.
        if (token.nesting === -1) return `  </div>
</aside>
`;
        const title = token.info.trim().slice(name.length).trim();
        return `<aside class="callout callout-${kind}" role="note">
  <p class="callout-title">${ICONS[kind]}<span>${escapeHtml(title === '' ? CALLOUT_LABELS[kind] : title)}</span></p>
  <div class="callout-body">
`;
      },
    });
  }

  const diagramOptions = {
    validate: (params) => /^(?:diagram|figure)\b/.test(params.trim()),
    /**
     * A `::: diagram` block names its figure in its BODY, not in its info string:
     *
     *     ::: diagram The compile pipeline
     *     compile-pipeline
     *     :::
     *
     * The info string is the caption and the body is one word from `FIGURE_NAMES`, which is what
     * keeps a caption from being mistaken for a figure name. The name is only available once the
     * body has been tokenized, which is why the drawing is built on the closing call and the
     * opening call emits just the frame: markdown-it renders `_open` first, then the children,
     * then `_close`.
     */
    render: (tokens, idx) => {
      const token = tokens[idx];
      if (token.nesting === 1) {
        // The opening call emits the drawing and then opens a hidden wrapper. The body
        // (the figure name) is rendered by markdown-it *between* this call and the closing
        // one, and without the wrapper it lands in the page as a stray paragraph. The
        // closing call below shuts the wrapper, so the name stays in the HTML for the
        // build-time checks to find and never reaches the reader.
        return `<figure class="diagram" id="figure-${token.meta?.flammeFigure ?? 0}">
  <div class="diagram-head">${ICONS.diagram}<span>${token.meta?.flammeCaption ?? ''}</span></div>
  <div class="diagram-body">${token.meta?.flammeDrawing ?? ''}</div>
</figure>
<div class="diagram-source" hidden>
`;
      }
      return '</div>\n';
    },
  };
  container(md, 'diagram', diagramOptions);
  container(md, 'figure', diagramOptions);
}

/**
 * Draws and numbers the figures.
 *
 * A core rule rather than part of the renderer, for two reasons. The figure's name is in the
 * container's body, so it is only known once the block has been tokenized, and both the opening
 * and the closing call need the same number: the `id` must match the caption. Preparing the
 * drawing here also means `renderFigure` runs during the parse, so an unknown name fails the
 * build with the list of names that do exist before any HTML is written.
 */
export function figureNumberPlugin(md) {
  md.core.ruler.push('flamme_figures', (state) => {
    let figure = 0;
    for (const [index, token] of state.tokens.entries()) {
      if (token.type !== 'container_diagram_open' && token.type !== 'container_figure_open') {
        continue;
      }
      figure += 1;
      // The info string is the caption; the body is the figure name, in the paragraph the
      // container's body was tokenized into.
      const words = token.info.trim().split(/\s+/);
      words.shift();
      const title = words.join(' ').trim();
      // The first `inline` token inside the container is the figure name. `block` has already
      // run by the time a core rule sees the stream, and a container body is tokenized into the
      // same stream, so its paragraph sits between `_open` and `_close`.
      const name = (state.tokens.slice(index).find((child) => child.type === 'inline')?.content ?? '')
        .trim();
      const caption = `Figure ${figure}${title === '' ? '' : ` &middot; ${escapeHtml(title)}`}`;
      if (!FIGURE_NAMES.includes(name)) {
        throw new Error(
          `unknown figure ${JSON.stringify(name)}; known figures: ${FIGURE_NAMES.join(', ')}`,
        );
      }
      // `meta` starts as null on a pushed token, so it is replaced rather than written into.
      token.meta = {
        flammeFigure: figure,
        flammeCaption: caption,
        flammeDrawing: renderFigure(name),
      };
    }
  });
}

