/**
 * The per-page syntax switch: the same example in up to three styles, one at a time.
 *
 * The docs teach one idea three ways (the `.gql` document, the TypeScript module that imports it,
 * and the inline document in a component), and a reader wants the one that matches how their
 * project is laid out. This plugin groups a run of adjacent fences and renders a segmented control
 * before them.
 *
 * Authoring is three fences in a row, each tagged with the style it shows:
 *
 *     ```graphql {style=gql}
 *     query Species { name }
 *     ```
 *
 *     ```ts {style=ts}
 *     import Species from './Species.gql';
 *     ```
 *
 *     ```ts {style=inline}
 *     const Species = graphql(`query Species { name }`);
 *     ```
 *
 * A group is a maximal run of consecutive fenced blocks that each carry a `{style=...}` tag. There
 * is no container and nothing to keep in step: the run ends at the first token that is not a
 * tagged fence (prose, a heading, an untagged fence, the end of the page), and a repeated style
 * inside one run starts a new group rather than producing two tabs with the same name. A run
 * holding a single tag is a group of one; a tag on one fence is a group, not an error.
 *
 * The shape that reaches a reader:
 *
 *   - ONE control per group, ahead of the variants, `role="tablist"` with one `tab` button per
 *     style, `aria-selected`, `aria-controls` and a roving `tabindex`, driven by Arrow/Home/End.
 *   - every variant is a `role="tabpanel"` in the HTML; `hidden` is what selects one, so with
 *     JavaScript disabled the first variant is what a reader sees and no variant is unavailable.
 *   - the choice is stored in `localStorage` under `flamme-doc-style` and applied on every page
 *     and reload by the theme component, which re-reads it on each client-side navigation.
 *
 * The HTML is produced by the fence renderer rather than written here. A group's control and its
 * panels have to be ONE run of markup: markdown-it emits a fence and then the next token as
 * siblings, and a `<div>` opened in one token and closed in another is not a tree Vue's compiler
 * will render. So this plugin only decides which fence belongs to which group, and the renderer
 * (`shiki.mjs`) emits the whole switch when it reaches the first fence of a group and nothing at
 * all for the rest.
 *
 * The labels come from a fixed table, so three authors do not invent three names for the same
 * three styles. An unknown `style=` is a build failure.
 */

/** The style names a fence may be tagged with, in the order the control shows them. */
export const STYLE_LABELS = {
  gql: 'Document file',
  ts: 'TypeScript module',
  inline: 'Inline',
};

/** `style=` tags that mean the same variant under two names. */
const STYLE_ALIASES = new Map([
  ['gql', 'gql'],
  ['document', 'gql'],
  ['graphql', 'gql'],
  ['ts', 'ts'],
  ['module', 'ts'],
  ['typescript', 'ts'],
  ['inline', 'inline'],
]);

/** Styles the build saw that are not in the table, so the caller can fail on a typo. */
export const unknownStyles = new Set();

const STYLE_TAG = /\{style=([A-Za-z0-9_-]+)\}/;

const escapeHtml = (value) =>
  String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const escapeAttr = (value) => escapeHtml(value).replace(/"/g, '&quot;');

/** A `style=` tag on a fence token, canonicalised, or `null` for an ordinary fence. */
export function styleOf(token) {
  const match = STYLE_TAG.exec(token.info ?? '');
  if (match === null) return null;
  const written = match[1].toLowerCase();
  const canonical = STYLE_ALIASES.get(written);
  if (canonical === undefined) {
    unknownStyles.add(written);
    return written;
  }
  return canonical;
}

/** The labelled buttons of one control. */
export function controlHTML(group, label, styles) {
  const tabs = styles
    .map((style, index) => {
      const id = `${group}-${index}`;
      return `<button class="flamme-switch-tab" type="button" role="tab" id="${id}-tab" aria-controls="${id}-panel" aria-selected="${index === 0}" tabindex="${index === 0 ? 0 : -1}" data-style="${style}">${escapeHtml(STYLE_LABELS[style] ?? style)}</button>`;
    })
    .join('');
  return `<div class="flamme-switch" data-flamme-switch="${escapeAttr(group)}">
<div class="flamme-switch-tabs" role="tablist" aria-label="${escapeAttr(label)}">${tabs}</div>
<div class="flamme-switch-panels">`;
}

/**
 * The panel that holds one variant.
 *
 * `body` is the highlighted block the fence renderer produced, so a variant is the same
 * `.code-block` a reader sees anywhere else in the docs, copy button included.
 */
export function panelHTML(group, style, index, body) {
  const id = `${group}-${index}`;
  return `<div class="flamme-switch-panel" role="tabpanel" id="${id}-panel" aria-labelledby="${id}-tab" data-style="${style}"${index === 0 ? '' : ' hidden'}>${body}</div>`;
}

/** The close of the panels container and the group. */
export const SWITCH_CLOSE = '</div>\n</div>\n';

/**
 * The group each fence belongs to, filled by the core rule and read by the fence renderer.
 *
 * markdown-it's core rules run before rendering and the renderer runs after, so this is the one
 * place both can reach. The value records the group's identity, the styles in author order, and
 * how many variants it holds, which is everything the renderer needs.
 */
export const switchGroups = new WeakMap();

/** How many groups the last parsed page had, for the build's own diagnostics. */
export const groupCount = () => lastGroups;
let lastGroups = 0;

const isStyleTaggedFence = (token) =>
  token.type === 'fence' &&
  // A fence already claimed by an earlier pass keeps its group, so a second render cannot wrap
  // the same run twice.
  !switchGroups.has(token) &&
  styleOf(token) !== null;

/**
 * Finds the runs of style-tagged fences in a token list.
 *
 * A run ends at the first token that is not a style-tagged fence: prose, a heading, an untagged
 * fence, the end of the block. That rule is what makes "three fences in a row" unambiguous
 * without an author declaring group boundaries, and because markdown-it emits nothing between two
 * adjacent fenced blocks, adjacency in the source is adjacency in the token stream. A repeated
 * style inside one run starts a new group instead of producing two tabs with the same name.
 */
function findRuns(tokens) {
  const runs = [];
  let position = 0;
  while (position < tokens.length) {
    if (!isStyleTaggedFence(tokens[position])) {
      position += 1;
      continue;
    }
    const start = position;
    const styles = [];
    while (position < tokens.length && isStyleTaggedFence(tokens[position])) {
      const style = styleOf(tokens[position]);
      if (styles.includes(style)) break;
      styles.push(style);
      position += 1;
    }
    runs.push({ start, end: position, styles });
  }
  return runs;
}

/**
 * What the control is called: the nearest heading above the group, so the tablist announces the
 * example a reader is on rather than a generic "Styles". A group with no heading above it (or a
 * heading with no text) falls back to the neutral name.
 */
function labelFor(tokens, start) {
  for (let position = start - 1; position >= 0; position -= 1) {
    if (tokens[position].type !== 'heading_open') continue;
    const inline = tokens[position + 1];
    const text = (inline?.type === 'inline' ? inline.content : '').replace(/[`*]/g, '').trim();
    if (text !== '') return text;
  }
  return 'Styles';
}

/** Records one run as a group and stamps each of its fences with the group it belongs to. */
function groupRun(tokens, run, group, label) {
  run.styles.forEach((style, index) => {
    const token = tokens[run.start + index];
    token.meta = { flammeGroup: group, flammeStyle: style, flammeIndex: index, flammeLabel: label };
    switchGroups.set(token, { group, label, styles: run.styles, index });
  });
}

/**
 * The markdown-it plugin.
 *
 * A core rule rather than a renderer: grouping is a property of the token stream, and the fence
 * renderer runs afterwards and reads what this recorded. One pass per page, no state a second
 * render could confuse.
 */
export function switchPlugin(md, options = {}) {
  const report = options.report ?? (() => {});
  md.core.ruler.push('flamme_switch', (state) => {
    let group = 0;
    for (const run of findRuns(state.tokens)) {
      group += 1;
      const id = `flamme-switch-${group}`;
      const label = labelFor(state.tokens, run.start);
      groupRun(state.tokens, run, id, label);
      report({ group: id, label, styles: run.styles });
    }
    // A tag that names no style is a typo, not a new variant: `{style=inlien}` would otherwise
    // become a fourth tab whose label is the misspelling.
    if (unknownStyles.size > 0) {
      throw new Error(
        `unknown style tag ${[...unknownStyles].map((style) => JSON.stringify(style)).join(', ')}; known styles: ${Object.keys(STYLE_LABELS).join(', ')}`,
      );
    }
    lastGroups = group;
    state.env.__flammeSwitch = group;
    if (process.env.FLAMME_DEBUG === '1' && group > 0) {
      console.error('SWITCHGROUPS', group, 'tokens now', state.tokens.length);
    }
  });
}
