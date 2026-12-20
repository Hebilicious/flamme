/**
 * The markdown pipeline: `content/**` in, one typed content module out.
 *
 * The documentation app has no server, so the content is compiled at build time into
 * `.content/content.ts`, whose value is a `ContentModule` (`src/content-model.ts`). The app reads it
 * through Flamme: `schema.graphql` describes the same shapes and `src/transport.ts` resolves every
 * compiled document against this module. Nothing here runs in the browser.
 *
 * What the pipeline does, in one pass per page:
 *
 *   - lexes the markdown with `marked`;
 *   - highlights every fenced block with `@pierre/highlights`, **at build time**, both themes in one
 *     pass (`--hls-light` / `--hls-dark` on every token), so a page ships no markdown highlighter;
 *   - renders the site's three authoring conventions that are not markdown: `::: note|tip|warning|
 *     danger` callouts, `::: diagram <figure>` figures (the SVG comes from `scripts/figures.mjs`) and
 *     a run of `{style=gql}` / `{style=ts}` fences, which becomes one panel group;
 *   - extracts ```proof blocks into the page's `proofs`, which is what the proof harness renders;
 *   - rewrites relative `*.md` links to the app's routes, so a page links to a route instead of to a
 *     file the browser cannot open.
 *
 * An unknown fence language, an unknown figure or a malformed `proof` block fails the build, which is
 * what keeps a typo from shipping as a silently plain code block.
 *
 * Every page is this app's own: the markdown in `content`, whose front matter carries the title, the
 * group, the order and the slug. The site facts come from `content-source/site.mjs`. The retired
 * VitePress site was deleted at the cutover, so there is no second page table to agree with.
 */

import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  Marked,
  type RendererObject,
  type RendererThis,
  type Token,
  type TokenizerAndRendererExtension,
  type TokenizerThis,
  type Tokens,
} from 'marked';
import { format, type FormatConfig } from 'oxfmt';
import { codeToHtml, pierreDark, pierreLight } from '@pierre/highlights';

import { SITE } from '../content-source/site.mjs';
import { renderFigure } from './figures.mjs';
import type {
  ContentModule,
  HeadingContent,
  NavItemContent,
  NavSectionContent,
  PageContent,
  ProofContent,
  SiteContent,
} from '../src/content-model.ts';

const here = dirname(fileURLToPath(import.meta.url));
/** `apps/docs`. */
export const appDir = resolve(here, '..');
/** The repository root. */
export const repoRoot = resolve(appDir, '../..');
const appContentDir = resolve(appDir, 'content');
/** Where the generated module is written; gitignored, and the `content` moon task's output. */
export const contentModulePath = resolve(appDir, '.content/content.ts');
/** Where the search index is written. `scripts/prerender.ts` copies it into `dist/`. */
export const searchIndexPath = resolve(appDir, '.content/search-index.json');
/** Vite's `public/`, so `vite dev` serves the index at `/search-index.json` too. Gitignored. */
export const searchIndexPublicPath = resolve(appDir, 'public/search-index.json');
/** Where the generated `llms.txt` index is written alongside the content module. */
export const llmsTxtPath = resolve(appDir, '.content/llms.txt');
/** Vite's `public/`, so dev and production builds serve `/llms.txt`. Gitignored. */
export const llmsTxtPublicPath = resolve(appDir, 'public/llms.txt');
/** Canonical production URL of the documentation site used in `llms.txt`. */
export const SITE_ORIGIN = 'https://flamme.hebilicious.workers.dev';

/** Languages allowed in markdown fences. The alias table below maps fence names onto them. */
const HIGHLIGHT_LANGS = [
  'typescript',
  'javascript',
  'vue',
  'graphql',
  'bash',
  'json',
  'html',
] as const;

/** The supported grammar names, as a set, so a fence's language is checked without an assertion. */
const HIGHLIGHT_LANG_NAMES: ReadonlySet<string> = new Set<string>(HIGHLIGHT_LANGS);

const utf8Decoder = new TextDecoder();

/** Fence language → Pierre grammar. `text` and an empty info string are deliberate plain blocks. */
const LANG_ALIASES = new Map<string, string>([
  ['ts', 'typescript'],
  ['tsx', 'typescript'],
  ['js', 'javascript'],
  ['mjs', 'javascript'],
  ['jsx', 'javascript'],
  ['gql', 'graphql'],
  ['sh', 'bash'],
  ['shell', 'bash'],
  ['console', 'bash'],
  ['jsonc', 'json'],
]);

/** The two syntax-switch styles, with the labels a reader saw on the retired site. */
const STYLE_LABELS = new Map<string, string>([
  ['gql', 'Document file'],
  ['ts', 'TypeScript module'],
]);

/** The long form, for a button's `title` (the retired site's `STYLE_TITLES`). */
const STYLE_TITLES = new Map<string, string>([
  ['gql', 'Document file (+page.gql or +layout.gql)'],
  ['ts', 'TypeScript module (+page.ts exporting Page)'],
]);

const STYLE_ALIASES = new Map<string, string>([
  ['gql', 'gql'],
  ['document', 'gql'],
  ['graphql', 'gql'],
  ['ts', 'ts'],
  ['module', 'ts'],
  ['typescript', 'ts'],
]);

const STYLE_TAG = /\{style=([A-Za-z0-9_-]+)\}/;

/** `true` for the ```proof fence, which carries a proof rather than code to highlight. */
function isProofFence(info: string): boolean {
  return info.split(/[\s:]/)[0] === 'proof';
}

/** The proof fence's four required keys, in the order a reader sees them in the source. */
const PROOF_KEYS = ['id', 'claim', 'check', 'expected'] as const;

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function escapeAttr(value: string): string {
  return escapeHtml(value).replaceAll('"', '&quot;');
}

/**
 * The anchor id a heading gets, using the retired VitePress site's rules so an in-page link that
 * resolved there keeps working: lowercase, `_` becomes `-`, spaces become `-`, everything that is
 * not a word character or `-` is dropped, and a leading digit is prefixed with `_`.
 */
export function anchorId(text: string): string {
  const slug = text
    .trim()
    .toLowerCase()
    .replaceAll('_', '-')
    .replaceAll(/\s+/g, '-')
    .replaceAll(/[^\w-]/g, '');
  return /^\d/.test(slug) ? `_${slug}` : slug;
}

/** Plain text of an inline HTML fragment, for a heading's outline entry and its anchor id. */
function plainText(html: string): string {
  return html
    .replaceAll(/<[^>]*>/g, '')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .trim();
}

/** One page's render state: the highlighter's cache, the facts collected, and the warnings. */
interface PageRender {
  readonly source: string;
  readonly highlighted: Map<string, string>;
  readonly warnings: string[];
  readonly headings: HeadingContent[];
  readonly proofs: ProofContent[];
  readonly anchorCounts: Map<string, number>;
  figures: number;
}

interface FenceSpec {
  readonly lang: string | null;
  readonly label: string;
  readonly caption: string;
  readonly style: string | null;
}

/** The info string of a fence: `ts:src/main.ts {style=ts}` → grammar, caption and style. */
function parseInfo(info: string, page: PageRender, raw: string): FenceSpec {
  const styleMatch = STYLE_TAG.exec(info);
  const written = styleMatch?.[1]?.toLowerCase();
  const style = written === undefined ? null : (STYLE_ALIASES.get(written) ?? null);
  if (written !== undefined && style === null) {
    throw new Error(`${page.source}: unknown style=${written} on a fence`);
  }
  const head = info.replace(STYLE_TAG, '').trim();
  const colon = head.indexOf(':');
  const writtenLang = (colon === -1 ? head : head.slice(0, colon)).trim().toLowerCase();
  const caption = colon === -1 ? '' : head.slice(colon + 1).trim();
  if (writtenLang === '' || writtenLang === 'text') {
    return { lang: null, label: 'text', caption, style };
  }
  const lang = LANG_ALIASES.get(writtenLang) ?? writtenLang;
  if (!HIGHLIGHT_LANG_NAMES.has(lang)) {
    throw new Error(
      `${page.source}: no highlighter for fence language ${JSON.stringify(writtenLang)}; ` +
        `known: ${HIGHLIGHT_LANGS.join(', ')}, text. Block starts: ${raw.slice(0, 40)}`,
    );
  }
  return { lang, label: writtenLang, caption, style };
}

/** One fenced block as HTML: the frame, the caption and Pierre's own body (both themes in it). */
function highlight(page: PageRender, code: string, spec: FenceSpec): string {
  const lang = spec.lang ?? 'text';
  const key = `${lang}\u0000${code}`;
  const cached = page.highlighted.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const html = utf8Decoder.decode(
    codeToHtml(code, {
      lang,
      themes: { light: pierreLight, dark: pierreDark },
      defaultColor: false,
    }),
  );
  page.highlighted.set(key, html);
  return html;
}

function codeFrame(body: string, spec: FenceSpec): string {
  const badge = spec.label === '' ? '' : `<span class="code-lang">${escapeHtml(spec.label)}</span>`;
  const caption =
    spec.caption === '' ? '' : `<span class="code-caption">${escapeHtml(spec.caption)}</span>`;
  return `<div class="code-block" data-lang="${escapeAttr(spec.label)}">${badge}${caption}${body}</div>`;
}

/**
 * A ```proof block → a {@link ProofContent} plus an anchor in the prose.
 *
 * The syntax is one `key: value` per line, the four keys in {@link PROOF_KEYS}. It is deliberately
 * the simplest thing that can carry a claim: no nesting, no YAML, and a missing key fails the build
 * with the page that is wrong.
 */
function proofBlock(body: string, page: PageRender): string {
  const fields = new Map<string, string>();
  for (const line of body.split('\n')) {
    const match = /^([a-z]+):\s*(.*)$/.exec(line.trim());
    if (match === null) {
      if (line.trim() === '') continue;
      throw new Error(`${page.source}: a proof line is not \`key: value\`: ${line}`);
    }
    fields.set(match[1] ?? '', (match[2] ?? '').trim());
  }
  for (const key of PROOF_KEYS) {
    if (!fields.get(key)) {
      throw new Error(`${page.source}: a proof block is missing the \`${key}:\` line`);
    }
  }
  const proof: ProofContent = {
    __typename: 'Proof',
    id: fields.get('id') ?? '',
    claim: fields.get('claim') ?? '',
    check: fields.get('check') ?? '',
    expected: fields.get('expected') ?? '',
  };
  if (page.proofs.some((existing) => existing.id === proof.id)) {
    throw new Error(`${page.source}: two proofs share the id ${JSON.stringify(proof.id)}`);
  }
  page.proofs.push(proof);
  return `<span class="proof-anchor" id="proof-${escapeAttr(proof.id)}"></span>`;
}

/** The tab control over a run of `{style=...}` fences and the panels it switches between. */
function switchGroup(run: readonly { readonly style: string; readonly html: string }[]): string {
  const styles = run.map((entry) => entry.style);
  const group = styles[0] ?? 'gql';
  const tabs = run
    .map((entry, index) => {
      const label = STYLE_LABELS.get(entry.style) ?? entry.style;
      const title = STYLE_TITLES.get(entry.style) ?? label;
      return `<button class="style-switch-tab" type="button" data-style="${escapeAttr(entry.style)}" aria-pressed="${index === 0}" title="${escapeAttr(title)}">${escapeHtml(label)}</button>`;
    })
    .join('');
  const panels = run
    .map((entry, index) => {
      return `<div class="style-switch-panel" data-style="${escapeAttr(entry.style)}" id="${escapeAttr(group)}-panel-${index}">${entry.html}</div>`;
    })
    .join('');
  return `<div class="style-switch" data-group="${escapeAttr(group)}"><div class="style-switch-tabs" role="group" aria-label="Query syntax">${tabs}</div>${panels}</div>`;
}

/** `true` for a fenced code token. */
function isCodeToken(token: Token): token is Tokens.Code {
  return token.type === 'code' && typeof Reflect.get(token, 'text') === 'string';
}

/** `true` for a markdown token, which is what a nested token list holds. */
function isToken(value: unknown): value is Token {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'type') === 'string' &&
    typeof Reflect.get(value, 'raw') === 'string'
  );
}

/** The tokens of a nested list (`token.tokens`, `token.items`), read without an assertion. */
function nestedTokens(token: Token): Token[] {
  const nested: unknown = Reflect.get(token, 'tokens') ?? Reflect.get(token, 'items');
  return Array.isArray(nested) ? nested.filter(isToken) : [];
}

/** Every code token of a tree, top level and nested (a fence inside a list or a callout). */
function codeTokens(tokens: readonly Token[]): Tokens.Code[] {
  const found: Tokens.Code[] = [];
  const visit = (list: readonly Token[]): void => {
    for (const token of list) {
      if (isCodeToken(token)) {
        found.push(token);
        continue;
      }
      visit(nestedTokens(token));
    }
  };
  visit(tokens);
  return found;
}

/** Renders one page's markdown. */
export async function renderMarkdown(
  source: string,
  options: {
    readonly origin: string;
    readonly linkFor: (slug: string) => string | null;
  },
): Promise<{
  html: string;
  headings: HeadingContent[];
  proofs: ProofContent[];
  warnings: string[];
}> {
  const page: PageRender = {
    source: options.origin,
    highlighted: new Map(),
    warnings: [],
    headings: [],
    proofs: [],
    anchorCounts: new Map(),
    figures: 0,
  };

  const marked = new Marked({ gfm: true, extensions: [calloutExtension(page)] });
  const tokens = marked.lexer(source);
  for (const token of codeTokens(tokens)) {
    const info = token.lang ?? '';
    if (isProofFence(info)) continue;
    const spec = parseInfo(info, page, token.text);
    highlight(page, token.text, spec);
  }

  const renderer: Partial<RendererObject> = {
    code(token: Tokens.Code): string {
      const info = token.lang ?? '';
      if (isProofFence(info)) {
        return proofBlock(token.text, page);
      }
      const spec = parseInfo(info, page, token.text);
      return codeFrame(highlight(page, token.text, spec), spec);
    },
    heading(token: Tokens.Heading): string {
      const inline = this.parser.parseInline(token.tokens);
      const text = plainText(inline);
      const base = anchorId(text);
      const seen = page.anchorCounts.get(base) ?? 0;
      page.anchorCounts.set(base, seen + 1);
      const id = seen === 0 ? base : `${base}-${seen}`;
      page.headings.push({ __typename: 'Heading', id, text, depth: token.depth });
      const content =
        page.source === 'apps/docs/content/errors.md' && token.depth >= 2
          ? formatErrorHeading(inline)
          : inline;
      return `<h${token.depth} id="${escapeAttr(id)}">${content}<a class="doc-anchor" href="#${escapeAttr(id)}" aria-hidden="true" tabindex="-1"></a></h${token.depth}>`;
    },
    table(token: Tokens.Table): string | false {
      if (page.source !== 'apps/docs/content/errors.md') {
        return false;
      }
      const renderInline = (slice: readonly Token[]): string => this.parser.parseInline([...slice]);
      const headers = token.header.map((cell) => plainText(renderInline(cell.tokens)));
      const heading = page.headings.at(-1);
      if (headers[0] === 'Code' && heading !== undefined) {
        return renderErrorCatalog(token, heading, headers, renderInline);
      }
      if (headers[0] === 'API' || headers[0] === 'onError mode' || headers[0] === 'Class') {
        return renderErrorDefinitions(token, headers, renderInline);
      }
      return false;
    },
    link(token: Tokens.Link): string {
      const href = rewriteHref(token.href, options.linkFor);
      const title =
        token.title === null || token.title === undefined
          ? ''
          : ` title="${escapeAttr(token.title)}"`;
      const external = /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//');
      const rel = external ? ' target="_blank" rel="noreferrer"' : '';
      return `<a href="${escapeAttr(href)}"${title}${rel}>${this.parser.parseInline(token.tokens)}</a>`;
    },
  };
  marked.use({ renderer });

  let html = '';
  const list: readonly Token[] = tokens;
  for (let index = 0; index < list.length; index += 1) {
    const token = list[index];
    if (token === undefined) continue;
    if (
      token.type === 'code' &&
      !isProofFence(token.lang ?? '') &&
      parseInfo(token.lang ?? '', page, '').style !== null
    ) {
      const run: { style: string; html: string }[] = [];
      let cursor = index;
      const styles = new Set<string>();
      while (cursor < list.length) {
        const candidate = list[cursor];
        if (candidate === undefined) break;
        if (candidate.type === 'space') {
          cursor += 1;
          continue;
        }
        if (candidate.type !== 'code' || isProofFence(candidate.lang ?? '')) break;
        const spec = parseInfo(candidate.lang ?? '', page, '');
        if (spec.style === null || styles.has(spec.style)) break;
        styles.add(spec.style);
        const body = page.highlighted.get(`${spec.lang ?? 'text'}\u0000${candidate.text}`);
        run.push({ style: spec.style, html: codeFrame(body ?? '', spec) });
        cursor += 1;
      }
      html += switchGroup(run);
      index = cursor - 1;
      continue;
    }
    html += marked.parser([token]);
  }

  return { html, headings: page.headings, proofs: page.proofs, warnings: page.warnings };
}

/** A `href` from the markdown to the route that serves it. Unknown targets are left alone. */
/** Strips a trailing parenthesised `FLM` code range from an error-page heading into a subordinate span. */
function formatErrorHeading(inline: string): string {
  const match = /^(.*?)(\s*\([^)]*FLM[^)]*\))$/u.exec(inline);
  if (match === null) {
    return inline;
  }
  const title = (match[1] ?? '').trimEnd();
  const range = (match[2] ?? '').trim();
  return `${title}<span class="ec-range">${range}</span>`;
}

/** Concise label for an error section, without its trailing parenthesised code range. */
function conciseErrorSectionTitle(text: string): string {
  return text.replace(/\s*\([^)]*FLM[^)]*\)$/u, '').trim();
}

/** True when `token` is a long inline message template rather than a short identifier span. */
function isLongMessageCode(token: Token | undefined): boolean {
  return token !== undefined && token.type === 'codespan' && token.raw.length >= 24;
}

/** Splits an error message cell into clean variant blocks without dropping any token. */
function splitMessageVariants(
  tokens: readonly Token[],
  renderTokens: (slice: readonly Token[]) => string,
): readonly string[] {
  const groups: Token[][] = [[]];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === undefined) continue;
    if (token.type === 'text') {
      const prev = tokens[index - 1];
      const next = tokens[index + 1];
      if (
        isLongMessageCode(prev) &&
        isLongMessageCode(next) &&
        /^\s*(?:,\s*(?:and\s+|or\s+)?|(?:\.\s*)?(?:Also|or|and)\s+)$/u.test(token.raw)
      ) {
        groups.push([]);
        continue;
      }
      const boundary = /^(.*?)(\s+)(Also\s+|For a retired\s+[\s\S]*)$/u.exec(token.raw);
      if (boundary !== null) {
        const before = (boundary[1] ?? '').trimEnd();
        const after = boundary[3] ?? '';
        if (before.length > 0) {
          groups.at(-1)?.push({ type: 'text', raw: before, text: before });
        }
        groups.push([{ type: 'text', raw: after, text: after }]);
        continue;
      }
    }
    groups.at(-1)?.push(token);
  }
  const rendered = groups
    .map((group) => renderTokens(group).trim())
    .filter((block) => block.length > 0);
  return rendered.length > 0 ? rendered : [renderTokens(tokens)];
}

/** Channel metadata derived from one error catalog row. */
interface ErrorChannelMeta {
  readonly family: string;
  readonly channel: string;
  readonly label: string;
  readonly qualifier: string;
}

/** Derives family, channel, label, and optional severity qualifier for one `FLM` row. */
function classifyErrorRow(
  code: string,
  heading: HeadingContent,
  headers: readonly string[],
  cells: readonly string[],
): ErrorChannelMeta {
  const secondHeader = headers[1] ?? '';
  if (secondHeader === 'Severity') {
    const raw = plainText(cells[1] ?? '').trim();
    const firstWord = /^([a-z]+)/iu.exec(raw)?.[1]?.toLowerCase() ?? 'error';
    const qualifierMatch = /\(([^)]+)\)/u.exec(raw);
    return {
      family: code.startsWith('FLM2') ? 'config' : 'compiler',
      channel: firstWord === 'warning' ? 'warning' : 'error',
      label: firstWord === 'warning' ? 'Warning' : 'Error',
      qualifier: qualifierMatch === null ? '' : (cells[1] ?? '').replace(/^[a-z]+\s*/iu, '').trim(),
    };
  }
  if (secondHeader === 'Class') {
    return { family: 'runtime', channel: 'class', label: 'Class', qualifier: '' };
  }
  if (secondHeader === 'Emitted by') {
    return { family: 'runtime', channel: 'logs', label: 'Logs', qualifier: '' };
  }
  if (secondHeader === 'Thrown by') {
    return { family: 'wiring', channel: 'throws', label: 'Throws', qualifier: '' };
  }
  if (heading.id.startsWith('route-table')) {
    return { family: 'routes', channel: 'configurable', label: 'onError', qualifier: '' };
  }
  const messageText = plainText(cells[1] ?? '');
  const isError = /\(error\)/iu.test(messageText);
  return {
    family: 'composition',
    channel: isError ? 'error' : 'warning',
    label: isError ? 'Error' : 'Warning',
    qualifier: '',
  };
}

/** Renders one `Code`-keyed table in `errors.md` as a structured semantic error reference list. */
function renderErrorCatalog(
  token: Tokens.Table,
  heading: HeadingContent,
  headers: readonly string[],
  renderInline: (slice: readonly Token[]) => string,
): string {
  const sectionLabel = conciseErrorSectionTitle(heading.text);
  const items = token.rows.map((row): string => {
    const renderedCells = row.map((cell) => renderInline(cell.tokens));
    const code = plainText(renderedCells[0] ?? '').trim();
    const meta = classifyErrorRow(code, heading, headers, renderedCells);
    const secondHeader = headers[1] ?? '';

    let mainHtml = '';
    if (secondHeader === 'Severity') {
      const raisedWhen = renderedCells[3] ?? '';
      const messageCell = row[2];
      const variants =
        messageCell === undefined
          ? [renderedCells[2] ?? '']
          : splitMessageVariants(messageCell.tokens, renderInline);
      const summary =
        variants.length > 1 ? `Message templates · ${variants.length}` : 'Message template';
      const qualifierHtml =
        meta.qualifier.length > 0 ? `<p class="ec-qualifier">${meta.qualifier}</p>` : '';
      const variantsHtml = variants
        .map((variant) => `<div class="ec-variant">${variant}</div>`)
        .join('');
      mainHtml =
        `<p class="ec-when">${raisedWhen}</p>` +
        qualifierHtml +
        `<details class="ec-details"><summary>${summary}</summary><div class="ec-message">${variantsHtml}</div></details>`;
    } else if (secondHeader === 'Class') {
      const classHtml = renderedCells[1] ?? '';
      const fieldsHtml = renderedCells[2] ?? '';
      const behaviourHtml = renderedCells[3] ?? '';
      const fieldsPlain = plainText(fieldsHtml).trim();
      const extraFields =
        fieldsPlain.length > 0 &&
        fieldsPlain !== '—' &&
        fieldsPlain !== '-' &&
        fieldsPlain.toLowerCase() !== 'none'
          ? `<dl class="ec-fields"><dt>Fields</dt><dd>${fieldsHtml}</dd></dl>`
          : '';
      mainHtml =
        `<div class="ec-name">${classHtml}</div>` +
        `<p class="ec-when">${behaviourHtml}</p>` +
        extraFields;
    } else if (secondHeader === 'Emitted by' || secondHeader === 'Thrown by') {
      const sourceHtml = renderedCells[1] ?? '';
      const whenHtml = renderedCells[2] ?? '';
      mainHtml = `<div class="ec-name">${sourceHtml}</div><p class="ec-when">${whenHtml}</p>`;
    } else {
      const raisedWhen = renderedCells[2] ?? '';
      const messageCell = row[1];
      const variants =
        messageCell === undefined
          ? [renderedCells[1] ?? '']
          : splitMessageVariants(messageCell.tokens, renderInline);
      const summary =
        variants.length > 1 ? `Message templates · ${variants.length}` : 'Message template';
      const variantsHtml = variants
        .map((variant) => `<div class="ec-variant">${variant}</div>`)
        .join('');
      mainHtml =
        `<p class="ec-when">${raisedWhen}</p>` +
        `<details class="ec-details"><summary>${summary}</summary><div class="ec-message">${variantsHtml}</div></details>`;
    }

    return (
      `<li id="${escapeAttr(code)}" class="ec-entry" data-family="${escapeAttr(meta.family)}" ` +
      `data-channel="${escapeAttr(meta.channel)}" tabindex="-1">` +
      `<div class="ec-meta">` +
      `<a class="ec-code" href="#${escapeAttr(code)}"><code>${escapeHtml(code)}</code></a>` +
      `<span class="ec-channel">${escapeHtml(meta.label)}</span>` +
      `</div>` +
      `<div class="ec-main">${mainHtml}</div>` +
      `<button class="ec-copy" type="button" aria-label="Copy link to ${escapeAttr(code)}" title="Copy link" hidden></button>` +
      `</li>`
    );
  });

  return (
    `<ul class="ec-list" role="list" aria-label="${escapeAttr(sectionLabel)}" ` +
    `data-section="${escapeAttr(heading.id)}">${items.join('')}</ul>`
  );
}

/** Renders a supporting 2- or 3-column table in `errors.md` as a responsive definition list. */
function renderErrorDefinitions(
  token: Tokens.Table,
  headers: readonly string[],
  renderInline: (slice: readonly Token[]) => string,
): string {
  const firstHeader = headers[0] ?? '';
  const label =
    firstHeader === 'API'
      ? 'Request failure behaviour'
      : firstHeader === 'onError mode'
        ? 'Route planner onError modes'
        : 'Compiler and Vite error classes';
  const rows = token.rows.map((row): string => {
    const cells = row.map((cell) => renderInline(cell.tokens));
    const term = cells[0] ?? '';
    const primary = cells[1] ?? '';
    const extra =
      cells[2] !== undefined && plainText(cells[2]).trim().length > 0
        ? `<div class="ec-extra"><strong>${escapeHtml(headers[2] ?? 'Details')}</strong>${cells[2]}</div>`
        : '';
    return `<div><dt>${term}</dt><dd>${primary}${extra}</dd></div>`;
  });
  return `<dl class="ec-definitions" aria-label="${escapeAttr(label)}">${rows.join('')}</dl>`;
}

function rewriteHref(href: string, linkFor: (slug: string) => string | null): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//') || href.startsWith('#')) {
    return href;
  }
  if (!href.endsWith('.md') && !/\.md#/.test(href)) {
    return href;
  }
  const [file = '', hash = ''] = href.split('#');
  const slug = (file.split('/').pop() ?? '').replace(/\.md$/, '');
  const path = linkFor(slug);
  if (path === null) {
    return href;
  }
  return hash === '' ? path : `${path}#${hash}`;
}

/**
 * The `:::` containers: `note`/`tip`/`warning`/`danger` callouts and the `diagram` figures.
 *
 * The body of a callout is markdown and is lexed as such, so a callout can hold a list or a fenced
 * block. A figure's body is one name from `scripts/figures.mjs`, which throws on an unknown name.
 */
function calloutExtension(page: PageRender): TokenizerAndRendererExtension {
  return {
    name: 'docsContainer',
    level: 'block',
    start(source: string): number | undefined {
      const index = source.match(/^:::/m)?.index;
      return index === undefined || index < 0 ? undefined : index;
    },
    tokenizer(this: TokenizerThis, source: string): Tokens.Generic | undefined {
      const match = /^:::[ \t]*([a-zA-Z]+)[ \t]*(.*)\n([\s\S]*?)\n:::[ \t]*(?:\n|$)/.exec(source);
      if (match === null) {
        return undefined;
      }
      const [, kind = '', title = '', body = ''] = match;
      const isFigure = kind === 'diagram' || kind === 'figure';
      const token: Tokens.Generic = {
        type: 'docsContainer',
        raw: match[0],
        kind,
        title: title.trim(),
        text: isFigure ? body.trim() : body,
        tokens: isFigure ? [] : this.lexer.blockTokens(body, []),
      };
      return token;
    },
    renderer(this: RendererThis, token: Tokens.Generic): string {
      const kind: unknown = Reflect.get(token, 'kind');
      const title: unknown = Reflect.get(token, 'title');
      const text: unknown = Reflect.get(token, 'text');
      if (typeof kind !== 'string' || typeof title !== 'string' || typeof text !== 'string') {
        throw new Error(`${page.source}: a ::: container lost its kind, title or body`);
      }
      if (kind === 'diagram' || kind === 'figure') {
        page.figures += 1;
        const svg = renderFigure(text);
        const caption = `<figcaption>Figure ${page.figures}${title === '' ? '' : ` · ${escapeHtml(title)}`}</figcaption>`;
        return `<figure class="diagram"><div class="diagram-body">${svg}</div>${caption}</figure>`;
      }
      if (!['note', 'tip', 'warning', 'danger'].includes(kind)) {
        throw new Error(`${page.source}: unknown ::: container ${JSON.stringify(kind)}`);
      }
      const heading = title === '' ? '' : `<p class="callout-title">${escapeHtml(title)}</p>`;
      return `<aside class="callout callout-${escapeAttr(kind)}">${heading}${this.parser.parse(nestedTokens(token))}</aside>`;
    },
  };
}

/** The front matter of a content page (`content/*.md`): four flat keys. */
interface AppPageMeta {
  readonly title: string;
  readonly group: string;
  readonly order: number;
  readonly slug: string;
}

function unquoteFrontMatterValue(raw: string): string {
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1);
  }
  if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'")) {
    return raw.slice(1, -1).replaceAll("''", "'");
  }
  return raw;
}

function parseFrontMatter(source: string, file: string): { meta: AppPageMeta; body: string } {
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(source);
  if (match === null) {
    throw new Error(`content/${file}: a content page starts with front matter`);
  }
  const fields = new Map<string, string>();
  for (const line of (match[1] ?? '').split('\n')) {
    const pair = /^([a-z]+):\s*(.*)$/.exec(line.trim());
    if (pair !== null) fields.set(pair[1] ?? '', unquoteFrontMatterValue(pair[2] ?? ''));
  }
  const slug = fields.get('slug') ?? file.replace(/\.md$/, '');
  const order = Number(fields.get('order') ?? '99');
  return {
    meta: {
      title: fields.get('title') ?? slug,
      group: fields.get('group') ?? 'Docs app',
      order: Number.isFinite(order) ? order : 99,
      slug,
    },
    body: source.slice(match[0].length),
  };
}

/** One page of `content/`, as its front matter describes it. */
interface SourcePage {
  readonly slug: string;
  readonly title: string;
  readonly group: string;
  readonly order: number;
  readonly file: string;
  readonly markdown: string;
}

/**
 * The sidebar's groups, in reading order. Front matter names a group; this list is the only place
 * that says which one a reader meets first, so a new group arrives with one line here and a page
 * whose `group:` is misspelled fails the content build instead of sorting to the bottom.
 */
export const GROUP_ORDER: readonly string[] = [
  'Start here',
  'Core concepts',
  'Guides',
  'Operating',
];

/** A group's position in {@link GROUP_ORDER}; an unknown group sorts last (the build rejects it). */
function groupRank(group: string): number {
  const index = GROUP_ORDER.indexOf(group);
  return index === -1 ? GROUP_ORDER.length : index;
}

/** One page's place in the reading order: its group, then its `order`, then its title. */
export interface ReadingOrderPage {
  readonly group: string;
  readonly order: number;
  readonly title: string;
  readonly slug: string;
}

/**
 * The reading order the sidebar, the pager and the search index share: group first, then the front
 * matter's `order`, then the title, then the slug so two pages that tie on all three are still
 * ordered the same way on every machine.
 */
export function compareReadingOrder(left: ReadingOrderPage, right: ReadingOrderPage): number {
  return (
    groupRank(left.group) - groupRank(right.group) ||
    left.order - right.order ||
    left.title.localeCompare(right.title) ||
    left.slug.localeCompare(right.slug)
  );
}

function navItemOf(page: { slug: string; title: string; group: string }): NavItemContent {
  return {
    __typename: 'NavItem',
    title: page.title,
    slug: page.slug,
    path: page.slug === 'index' ? '/' : `/${page.slug}`,
    group: page.group,
  };
}

/** Groups nav entries into sidebar sections, in the order the reading order puts their groups. */
function sectionsOf(items: readonly NavItemContent[]): NavSectionContent[] {
  const sections = new Map<string, NavItemContent[]>();
  for (const item of items) {
    const bucket = sections.get(item.group);
    if (bucket === undefined) {
      sections.set(item.group, [item]);
    } else {
      bucket.push(item);
    }
  }
  return [...sections].map(([title, entries]) => ({
    __typename: 'NavSection',
    title,
    slug: anchorId(title),
    items: entries,
  }));
}

/**
 * Reads every content page: the markdown files in `content`, one page per file.
 *
 * The order here is file-name order, which is only a stable starting point: {@link buildContent}
 * sorts the pages with {@link compareReadingOrder} before anything reads them, so the sidebar, the
 * pager and the search index all follow the front matter's `group` and `order`.
 */
async function readSourcePages(): Promise<SourcePage[]> {
  const files = (await readDirMarkdown(appContentDir)).toSorted((left, right) =>
    left.localeCompare(right),
  );
  return Promise.all(
    files.map(async (file): Promise<SourcePage> => {
      const raw = await readFile(resolve(appContentDir, file), 'utf8');
      const { meta, body } = parseFrontMatter(raw, file);
      if (!GROUP_ORDER.includes(meta.group)) {
        throw new Error(
          `content/${file}: unknown group ${JSON.stringify(meta.group)}; ` +
            `known groups, in reading order: ${GROUP_ORDER.join(', ')}`,
        );
      }
      return {
        slug: meta.slug,
        title: meta.title,
        group: meta.group,
        order: meta.order,
        file: `apps/docs/content/${file}`,
        markdown: body,
      };
    }),
  );
}

async function readDirMarkdown(dir: string): Promise<string[]> {
  const { readdir } = await import('node:fs/promises');
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

/**
 * Builds the content module. Pure with respect to the repository: it reads the markdown and returns
 * the value, so `test/content.test.ts` can assert over the same thing the build ships.
 */
export async function buildContent(): Promise<{
  content: ContentModule;
  warnings: readonly string[];
}> {
  const sourcePages = await readSourcePages();
  const slugs = new Set(sourcePages.map((page) => page.slug));
  const warnings: string[] = [];

  const rendered: PageContent[] = await Promise.all(
    sourcePages.map(async (page): Promise<PageContent> => {
      const result = await renderMarkdown(page.markdown, {
        origin: page.file,
        linkFor: (slug) => (slugs.has(slug) ? (slug === 'index' ? '/' : `/${slug}`) : null),
      });
      warnings.push(...result.warnings);
      return {
        __typename: 'DocPage',
        slug: page.slug,
        title: page.title,
        group: page.group,
        order: page.order,
        html: result.html,
        headings: result.headings,
        proofs: result.proofs,
        prev: null,
        next: null,
        source: page.file,
      };
    }),
  );

  const ordered = rendered.toSorted(compareReadingOrder);
  const items = ordered.map((page) => navItemOf(page));
  const pages = ordered.map((page, index) =>
    Object.assign(page, {
      prev: items[index - 1] ?? null,
      next: items[index + 1] ?? null,
    }),
  );

  const site: SiteContent = {
    __typename: 'Site',
    name: SITE.name,
    tagline: SITE.tagline,
    description: SITE.description,
    repo: SITE.repo,
    nav: sectionsOf(items),
  };

  return { content: { site, pages }, warnings };
}

/**
 * One entry of the search index: a page's title, its headings, and its prose.
 *
 * The index is built here rather than in the browser because the markdown is already parsed here: the
 * body is the page's rendered HTML with the tags taken out, so a search runs over the words a reader
 * sees and nothing has to ship a markdown parser or a tokenizer.
 */
export interface SearchEntry {
  readonly slug: string;
  readonly path: string;
  readonly title: string;
  readonly group: string;
  /** Every heading's text, in document order, for a heading-weight match. */
  readonly headings: readonly string[];
  /** The page's text, one space between words, with the headings' own text repeated in place. */
  readonly text: string;
}

/** The search index: one entry per page, in reading order. */
export interface SearchIndex {
  /** The index format, so a stale cached asset can be told apart from a current one. */
  readonly version: 1;
  readonly entries: readonly SearchEntry[];
}

/** The text a search matches: the page's HTML with tags and entities resolved, whitespace collapsed. */
export function searchTextOf(html: string): string {
  return plainText(html.replaceAll(/<[^>]*>/g, ' '))
    .replaceAll(/\s+/g, ' ')
    .trim();
}

/** Builds the index from the rendered pages. */
export function buildSearchIndex(content: ContentModule): SearchIndex {
  return {
    version: 1,
    entries: content.pages.map((page) => ({
      slug: page.slug,
      path: page.slug === 'index' ? '/' : `/${page.slug}`,
      title: page.title,
      group: page.group,
      headings: page.headings.map((heading) => heading.text),
      text: searchTextOf(page.html),
    })),
  };
}

/**
 * Writes `.content/search-index.json`, the asset the app fetches and the service worker precaches.
 *
 * It is written twice, to the module directory and to `public/`, because `vite dev` has no prerender
 * pass: `public/` is what the dev server serves at `/search-index.json`, and the build's own copy is
 * the one the prerender writes into `dist/`.
 */
export async function writeSearchIndex(index: SearchIndex): Promise<void> {
  const body = `${JSON.stringify(index)}\n`;
  await Promise.all([
    mkdir(dirname(searchIndexPath), { recursive: true }),
    mkdir(dirname(searchIndexPublicPath), { recursive: true }),
  ]);
  await Promise.all([
    writeFile(searchIndexPath, body, 'utf8'),
    writeFile(searchIndexPublicPath, body, 'utf8'),
  ]);
}

function parseOxfmtConfig(text: string): FormatConfig {
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {};
  }
  const config: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key !== '$schema' && key !== 'ignorePatterns' && key !== 'overrides') {
      config[key] = value;
    }
  }
  return config;
}

/** Emit one independently cacheable module per navigation section, preserving synchronous reads. */
export async function writeContentModule(content: ContentModule): Promise<void> {
  const config = parseOxfmtConfig(await readFile(resolve(repoRoot, '.oxfmtrc.json'), 'utf8'));
  const folder = dirname(contentModulePath);
  await mkdir(folder, { recursive: true });
  async function write(path: string, source: string) {
    const result = await format(
      path,
      `/** Generated by apps/docs/scripts/build-content.ts. */
${source}`,
      config,
    );
    if (result.errors.length > 0) {
      throw new Error(
        `oxfmt failed on ${path}: ${result.errors.map((err) => err.message).join('; ')}`,
      );
    }
    await writeFile(path, result.code, 'utf8');
  }
  const sections = content.site.nav.map(({ title, slug }, index) => ({
    file: `section-${slug}`,
    name: `section${index}`,
    pages: content.pages.filter((page) => page.group === title),
  }));
  await Promise.all(
    sections.map(({ file, pages }) =>
      write(
        resolve(folder, `${file}.ts`),
        `
    import type { PageContent } from '../src/content-model.ts';
    const pages: readonly PageContent[] = ${JSON.stringify(pages)};
    export default pages;
  `,
      ),
    ),
  );
  await write(
    contentModulePath,
    `
import type { ContentModule } from '../src/content-model.ts';
${sections.map(({ name, file }) => `import ${name} from './${file}.ts';`).join('\n')}

export const content: ContentModule = {
  site: ${JSON.stringify(content.site)},
  pages:[${sections.map(({ name }) => `...${name}`).join(',')}],
};
export const site = content.site;
export const pages = content.pages;
`,
  );
}

const BRAND_FILES = [
  'favicon.svg',
  'favicon.ico',
  'favicon-16.png',
  'favicon-32.png',
  'apple-touch-icon.png',
  'mark.svg',
  'wordmark.svg',
] as const;

/** Copies canonical brand favicons, marks, and LivingPlate hero assets from `brand/` into `public/`. */
export async function stageBrandAssets(): Promise<void> {
  const brandDir = resolve(repoRoot, 'brand');
  const publicDir = resolve(appDir, 'public');
  await mkdir(publicDir, { recursive: true });
  await Promise.all([
    ...BRAND_FILES.map((file) => cp(resolve(brandDir, file), resolve(publicDir, file))),
    cp(resolve(brandDir, 'hero/assets'), resolve(publicDir, 'hero'), { recursive: true }),
  ]);
}

/** Extracts a concise one-line summary from a page's first non-empty prose paragraph. */
function pageSummaryOf(html: string): string {
  const withoutCallouts = html.replaceAll(/<aside\b[^>]*>[\s\S]*?<\/aside>/g, ' ');
  const paragraphs = withoutCallouts.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g);
  for (const match of paragraphs) {
    const text = searchTextOf(match[1] ?? '')
      .replaceAll(/\s+([,.;:!?)\]])/g, '$1')
      .replaceAll(/([([]+)\s+/g, '$1');
    if (text.length > 0) {
      return text;
    }
  }
  return '';
}

/**
 * Generates an `llms.txt` index (https://llmstxt.org/) from the rendered documentation pages.
 *
 * Groups every page by its navigation section in reading order, linking each page to its canonical
 * route with a one-line summary extracted from its opening paragraph.
 */
export function buildLlmsTxt(content: ContentModule, origin: string = SITE_ORIGIN): string {
  const base = origin.replace(/\/$/, '');
  const bySlug = new Map(content.pages.map((page) => [page.slug, page]));
  const lines: string[] = [
    `# ${content.site.name}`,
    '',
    `> ${content.site.description}`,
    '',
    `Source repository: ${content.site.repo}`,
  ];
  for (const section of content.site.nav) {
    lines.push('', `## ${section.title}`, '');
    for (const item of section.items) {
      const page = bySlug.get(item.slug);
      const url = item.path === '/' ? `${base}/` : `${base}${item.path}`;
      const summary = page === undefined ? '' : pageSummaryOf(page.html);
      lines.push(
        summary.length > 0 ? `- [${item.title}](${url}): ${summary}` : `- [${item.title}](${url})`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

/** Writes `.content/llms.txt` and `public/llms.txt` so dev and production serve `/llms.txt`. */
export async function writeLlmsTxt(body: string): Promise<void> {
  await Promise.all([
    mkdir(dirname(llmsTxtPath), { recursive: true }),
    mkdir(dirname(llmsTxtPublicPath), { recursive: true }),
  ]);
  await Promise.all([
    writeFile(llmsTxtPath, body, 'utf8'),
    writeFile(llmsTxtPublicPath, body, 'utf8'),
  ]);
}

/** The CLI the `content` moon task runs. */
async function main(): Promise<void> {
  const { content, warnings } = await buildContent();
  await writeContentModule(content);
  const index = buildSearchIndex(content);
  await writeSearchIndex(index);
  await writeLlmsTxt(buildLlmsTxt(content));
  await stageBrandAssets();
  const pages = content.pages.length;
  const proofs = content.pages.reduce((total, page) => total + page.proofs.length, 0);
  const headings = content.pages.reduce((total, page) => total + page.headings.length, 0);
  console.log(
    `content: ${pages} pages, ${headings} headings, ${proofs} proofs, ` +
      `${index.entries.length} search entries → ${relative(repoRoot, contentModulePath)}`,
  );
  for (const warning of warnings) {
    console.warn(`content: warning: ${warning}`);
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
