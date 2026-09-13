/**
 * The per-page syntax switch: the same example in up to three styles, one at a time.
 *
 * The docs teach one idea three ways (the `.gql` document, the TypeScript module that declares it
 * with `graphql()`, and the inline document in a `.vue`), and a reader wants the one that matches
 * how their project is laid out. This plugin groups a run of adjacent fences and records which
 * group each fence belongs to.
 *
 * Authoring is fences in a row, each tagged with the style it shows:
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
 * tagged fence (prose, a heading, an untagged fence, the end of the page). A tag that repeats the
 * previous tag continues that panel, which is how one variant shows two files (the document and the
 * component that consumes it); a tag that repeats after another style starts a new group rather
 * than producing two tabs with the same name. A run holding a single tag is a group of one; a tag
 * on one fence is a group, not an error.
 *
 * The shape that reaches a reader:
 *
 *   - ONE sticky control for the whole page, at the top of the content column, ahead of every
 *     group. It is a `role="tablist"` with one `tab` button per style the page uses, each labelled
 *     in the reader's terms (`Document file`, `TypeScript module`, `Inline`) with the long form in
 *     its `title` and `aria-label`. Arrow/Home/End drive it.
 *   - one group per run: `role="tabpanel"` elements only, with no control of its own. Every group
 *     shows the variant the page control selected; a group that has no such variant (a two-style
 *     example) falls back to its own first variant rather than rendering nothing.
 *   - the first variant of every group carries no `hidden` attribute, so with JavaScript disabled
 *     the page reads as the document-file version everywhere and no variant is unavailable.
 *   - the choice is stored in `localStorage` under `flamme-doc-style` and applied on every page and
 *     reload by the theme component, which re-reads it on each client-side navigation.
 *
 * The HTML is produced by the fence renderer rather than written here. A group's panels have to be
 * ONE run of markup: markdown-it emits a fence and then the next token as siblings, and a `<div>`
 * opened in one token and closed in another is not a tree Vue's compiler will render. So this plugin
 * decides which fence belongs to which group and inserts the page control as one raw block, and the
 * renderer (`shiki.mjs`) emits a whole group when it reaches the group's first fence and nothing at
 * all for the rest.
 *
 * The labels come from a fixed table, so three authors do not invent three names for the same
 * three styles. An unknown `style=` is a build failure.
 */

/** The short label a tab shows, in the order the control lists the styles. */
export const STYLE_LABELS = {
  gql: 'Document file',
  ts: 'TypeScript module',
  inline: 'Inline',
};

/**
 * The long form of each label, used for the tab's `title` and `aria-label`.
 *
 * Each one contains its short label, so the accessible name still contains the visible text (WCAG
 * 2.5.3). The wording is the reader's: what the file is called, and where the document text sits.
 */
export const STYLE_TITLES = {
  gql: 'Document file (+page.gql)',
  ts: 'TypeScript module (graphql() in a .ts)',
  inline: 'Inline (<gql> block or graphql() in the .vue)',
};

/** The canonical order of the styles, which is the order the control lists them in. */
export const STYLE_ORDER = Object.keys(STYLE_LABELS);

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

/** The panel id of one variant of one group; the page control's `aria-controls` names these. */
export const panelId = (group, style) => `${group}-${style}`;

/** The id of a page control's tab. One control per page, so the id needs no group in it. */
export const tabId = (style) => `flamme-style-tab-${style}`;

/**
 * The page control: the one segmented control, ahead of the page's first group.
 *
 * `styles` is the ordered set of variants the page uses and `panelIds` maps a style to every panel
 * it selects, so the tablist's `aria-controls` names the real panels rather than an invented id.
 */
export function styleBarHTML(styles, panelIds) {
  const tabs = styles
    .map((style, index) => {
      const title = STYLE_TITLES[style] ?? style;
      const controls = (panelIds.get(style) ?? []).join(' ');
      return `<button class="flamme-switch-tab" type="button" role="tab" id="${tabId(style)}" aria-controls="${escapeAttr(controls)}" aria-selected="${index === 0}" tabindex="${index === 0 ? 0 : -1}" data-style="${style}" title="${escapeAttr(title)}" aria-label="${escapeAttr(title)}">${escapeHtml(STYLE_LABELS[style] ?? style)}</button>`;
    })
    .join('');
  return `<div class="flamme-stylebar" data-flamme-stylebar>
  <span class="flamme-stylebar-label" id="flamme-stylebar-label">Example style</span>
  <div class="flamme-switch-tabs" role="tablist" aria-labelledby="flamme-stylebar-label">${tabs}</div>
</div>`;
}

/** The open of one group: the panels container, and nothing else. */
export const groupOpenHTML = (group, label) =>
  `<div class="flamme-switch" data-flamme-switch="${escapeAttr(group)}" role="group" aria-label="${escapeAttr(label)}">\n<div class="flamme-switch-panels">`;

/**
 * The panel that holds one variant, as one or more code blocks.
 *
 * Each `body` is the highlighted block the fence renderer produced, so a variant is the same
 * `.code-block` a reader sees anywhere else in the docs, copy button included.
 */
export function panelHTML(group, style, index, bodies) {
  return `<div class="flamme-switch-panel" role="tabpanel" id="${panelId(group, style)}" aria-labelledby="${tabId(style)}" data-style="${style}"${index === 0 ? '' : ' hidden'}>${bodies.join('')}</div>`;
}

/** The close of the panels container and the group. */
export const SWITCH_CLOSE = '</div>\n</div>\n';

/**
 * The group each fence belongs to, filled by the core rule and read by the fence renderer.
 *
 * The value records the group's identity, its label, every panel (with the token objects it is made
 * of) and whether this token is the group's first. Tokens are held by reference rather than by
 * position: the page control is spliced into the token stream after the grouping pass, which shifts
 * every index, and a reference cannot go stale.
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
 * fence, the end of the block. That rule is what makes "fences in a row" unambiguous without an
 * author declaring group boundaries, and because markdown-it emits nothing between two adjacent
 * fenced blocks, adjacency in the source is adjacency in the token stream.
 *
 * Inside a run, a fence tagged with the style of the panel before it joins that panel (the document
 * and the component that reads it are one variant); a style that returns after another style ends
 * the run, so `gql, ts, gql` is two groups and never two tabs with the same name in one control.
 */
function findRuns(tokens) {
  const runs = [];
  let position = 0;
  while (position < tokens.length) {
    if (!isStyleTaggedFence(tokens[position])) {
      position += 1;
      continue;
    }
    const panels = [];
    const seen = new Set();
    while (position < tokens.length && isStyleTaggedFence(tokens[position])) {
      const style = styleOf(tokens[position]);
      const current = panels[panels.length - 1];
      if (current !== undefined && current.style === style) {
        current.tokens.push(tokens[position]);
        position += 1;
        continue;
      }
      if (seen.has(style)) break;
      seen.add(style);
      panels.push({ style, tokens: [tokens[position]] });
      position += 1;
    }
    runs.push({ start: panels[0].tokens[0], panels });
  }
  return runs;
}

/**
 * What the group is called: the nearest heading above the group, so the region announces the
 * example a reader is on rather than a generic "Styles". A group with no heading above it (or a
 * heading with no text) falls back to the neutral name.
 */
function labelFor(tokens, start) {
  const at = tokens.indexOf(start);
  for (let position = at - 1; position >= 0; position -= 1) {
    if (tokens[position].type !== 'heading_open') continue;
    const inline = tokens[position + 1];
    const text = (inline?.type === 'inline' ? inline.content : '').replace(/[`*]/g, '').trim();
    if (text !== '') return text;
  }
  return 'Styles';
}

/** Records one run as a group and stamps each of its fences with the group it belongs to. */
function groupRun(run, group, label) {
  const first = run.panels[0].tokens[0];
  for (const panel of run.panels) {
    for (const token of panel.tokens) {
      token.meta = {
        flammeGroup: group,
        flammeStyle: panel.style,
        flammeLabel: label,
      };
      switchGroups.set(token, {
        group,
        label,
        panels: run.panels,
        isFirst: token === first,
      });
    }
  }
}

/**
 * The markdown-it plugin.
 *
 * A core rule rather than a renderer: grouping is a property of the token stream, and the fence
 * renderer runs afterwards and reads what this recorded. One pass per page, no state a second
 * render could confuse.
 *
 * The page control is spliced in as one raw HTML block just after the page's heading, which is what
 * makes it the top of the content column and lets CSS keep it there while the page scrolls. It is
 * only inserted when the page has at least one group.
 */
export function switchPlugin(md, options = {}) {
  const report = options.report ?? (() => {});
  md.core.ruler.push('flamme_switch', (state) => {
    let group = 0;
    const groups = [];
    for (const run of findRuns(state.tokens)) {
      group += 1;
      const id = `flamme-switch-${group}`;
      const label = labelFor(state.tokens, run.start);
      groupRun(run, id, label);
      groups.push({ id, label, styles: run.panels.map((panel) => panel.style) });
      report({ group: id, label, styles: run.panels.map((panel) => panel.style) });
    }
    // A tag that names no style is a typo, not a new variant: `{style=inlien}` would otherwise
    // become a fourth tab whose label is the misspelling.
    if (unknownStyles.size > 0) {
      throw new Error(
        `unknown style tag ${[...unknownStyles].map((style) => JSON.stringify(style)).join(', ')}; known styles: ${Object.keys(STYLE_LABELS).join(', ')}`,
      );
    }
    if (group > 0) {
      const styles = STYLE_ORDER.filter((style) =>
        groups.some((entry) => entry.styles.includes(style)),
      );
      const panelIds = new Map(
        styles.map((style) => [
          style,
          groups
            .filter((entry) => entry.styles.includes(style))
            .map((entry) => panelId(entry.id, style)),
        ]),
      );
      const bar = new state.Token('html_block', '', 0);
      bar.content = styleBarHTML(styles, panelIds);
      bar.block = true;
      bar.map = [0, 0];
      const heading = state.tokens.findIndex((token) => token.type === 'heading_close');
      state.tokens.splice(heading === -1 ? 0 : heading + 1, 0, bar);
    }
    lastGroups = group;
    state.env.__flammeSwitch = group;
    if (process.env.FLAMME_DEBUG === '1' && group > 0) {
      console.error('SWITCHGROUPS', group, 'tokens now', state.tokens.length);
    }
  });
}
