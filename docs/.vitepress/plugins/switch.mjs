/**
 * The per-page syntax switch: the same example in up to three styles, one at a time.
 *
 * The docs teach one idea three ways (the `.gql` document, the TypeScript module that imports it,
 * and the inline document in a component), and a reader wants the one that matches how their
 * project is laid out. This plugin groups a run of sibling fences and renders a segmented control
 * over them.
 *
 * Authoring, both forms:
 *
 *     ::: example Where the document lives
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
 *     :::
 *
 * Consecutive fences tagged with `{style=...}` and nothing else are grouped the same way, so an
 * example can be three fenced blocks in a row with no container at all.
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

import { container } from './tokenizer.mjs';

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
  // A fence a container already claimed keeps its group: a `::: example` block is one idea, and a
  // second pass over the flattened stream would wrap it a second time.
  !switchGroups.has(token) &&
  styleOf(token) !== null;

/**
 * Finds the runs of style-tagged fences in a token list.
 *
 * A run ends at the first token that is not a style-tagged fence: prose, a heading, an untagged
 * fence, the end of the block. That rule is what makes "three fences in a row" unambiguous
 * without an author declaring group boundaries. A repeated style inside one run starts a new
 * group instead of producing two tabs with the same name.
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
    state.env.__flammeSwitch = 0;
    let group = 0;
    const nextGroup = () => {
      group += 1;
      return `flamme-switch-${group}`;
    };
    const claim = (tokens, label) => {
      for (const run of findRuns(tokens).reverse()) {
        const id = nextGroup();
        groupRun(tokens, run, id, label);
        report({ group: id, label, styles: run.styles });
      }
    };

    // A `::: example` container becomes its body, so its fences are grouped by the same code path
    // as fences at the top level. markdown-it puts a container's body in the same stream as its
    // own open and close tokens, not in `token.children`.
    const flat = [];
    for (let position = 0; position < state.tokens.length; position += 1) {
      const token = state.tokens[position];
      const opening = token.type === 'container_example_open' || token.type === 'container_styles_open';
      if (opening) {
        const close = state.tokens.findIndex(
          (candidate, index) =>
            index > position &&
            (candidate.type === 'container_example_close' ||
              candidate.type === 'container_styles_close'),
        );
        const body = state.tokens.slice(position + 1, close === -1 ? undefined : close);
        const content = token.info.trim().split(/\s+/).slice(1).join(' ').trim();
        const label = content === '' ? 'Styles' : content;
        if (!body.some((child) => child.type === 'fence')) {
          throw new Error(
            `::: example "${label}" has no fenced variants; give it fences tagged {style=gql|ts|inline}`,
          );
        }
        // A container holding one untagged fence is the shorthand form: `::: example ts` says the
        // single block it holds is the TypeScript variant.
        if (body.length === 1 && body[0].type === 'fence' && styleOf(body[0]) === null) {
          body[0].info = `${body[0].info} {style=ts}`.trim();
        }
        claim(body, label);
        flat.push(...body);
        position = close === -1 ? state.tokens.length : close;
        continue;
      }
      if (token.type === 'container_example_close' || token.type === 'container_styles_close') {
        continue;
      }
      flat.push(token);
    }
    if (state.env.__flammeInfo === undefined) state.env.__flammeInfo = [];
    state.env.__flammeInfo.push(...flat.filter((t) => t.type === 'fence').map((t) => t.info));
    claim(flat, 'Styles');
    // In place: markdown-it's renderer is handed the array `state.tokens` held when parsing began,
    // so replacing the property would leave the renderer looking at the tokens before this rule.
    state.tokens.splice(0, state.tokens.length, ...flat);
    lastGroups = group;
    state.env.__flammeSwitch = group;
    if (process.env.FLAMME_DEBUG === '1' && group > 0) {
      console.error('SWITCHGROUPS', group, 'tokens now', state.tokens.length);
    }
  });
}

/**
 * The container the short form uses, registered as `::: example`.
 *
 * It never renders itself: `switchPlugin` claims it and replaces it with the control and the
 * panels. Registering it only gives markdown-it a token to hand over, and keeps VitePress's
 * default container renderer from wrapping the variants in a callout.
 */
export function exampleContainerPlugin(md) {
  const claim = {
    validate: (params) => /^(example|styles)\b/.test(params.trim()),
    render: () => '',
  };
  container(md, 'example', claim);
  container(md, 'styles', claim);
}
