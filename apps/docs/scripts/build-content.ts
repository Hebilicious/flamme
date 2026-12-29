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

import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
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
import { AGENT_PROMPT } from '../src/agent-prompt.ts';
import { renderFigure } from './figures.mjs';
import {
  createDocsSignatureRegistry,
  isTwoslashLang,
  lookupDirective,
  renderTwoslashHtml,
} from './twoslash.ts';
import type { SignatureRegistry } from '../src/fragment-tokens.ts';
import type {
  ApiPackageContent,
  ApiPackageNavContent,
  ContentModule,
  ErrorCodeContent,
  ErrorCodeNavContent,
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
/** Vite's `public/`, so dev and production builds serve `/llms-full.txt`. Gitignored. */
export const llmsFullTxtPublicPath = resolve(appDir, 'public/llms-full.txt');
/** Vite's `public/`, so dev and production builds serve `/robots.txt`. Gitignored. */
export const robotsTxtPublicPath = resolve(appDir, 'public/robots.txt');
/** Vite's `public/`, so dev and production builds serve `/sitemap.xml`. Gitignored. */
export const sitemapXmlPublicPath = resolve(appDir, 'public/sitemap.xml');
const publicDir = resolve(appDir, 'public');
const errorMarkdownPublicDir = resolve(appDir, 'public/errors');
const apiMarkdownPublicDir = resolve(appDir, 'public/api-reference');
/** Canonical production URL of the documentation site used in `llms.txt`. */
export const SITE_ORIGIN = 'https://flamme.hebilicious.workers.dev';

const ERROR_GROUP_ORDER: readonly string[] = ['Compiler', 'Config', 'Routes', 'Runtime'];
const API_PACKAGE_ORDER: readonly string[] = [
  'core',
  'runtime',
  'vue',
  'vite',
  'cli',
  'router',
  'effect',
  'local',
  'nuxt',
];

/** Languages allowed in markdown fences. The alias table below maps fence names onto them. */
const HIGHLIGHT_LANGS = [
  'typescript',
  'javascript',
  'vue',
  'graphql',
  'bash',
  'json',
  'html',
  'toml',
  'lua',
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

/** Supported package managers rendered by the install/CLI switcher. */
const PM_NAMES = ['pnpm', 'npm', 'yarn', 'bun'] as const;

type PmName = (typeof PM_NAMES)[number];

/** Compact error code metadata used to render interactive links and hover cards. */
export interface ErrorTooltipMeta {
  readonly code: string;
  readonly title: string;
  readonly group: string;
  readonly channel: string;
  readonly label: string;
  readonly summary: string;
}

const FILE_CODE_PATTERN =
  /^(?:\.{0,2}\/)?(?:[\w@[\].+-]+\/)*[\w+[\].-]+\.(?:vue|gql|graphql|ts|tsx|mjs|cjs|json|toml|md|css|html|svg)$|^(?:\.flamme\/|virtual:flamme\/)/;

const DIRECTIVE_CODE_PATTERN = /^@([A-Za-z_][A-Za-z0-9_]*)(?:\([\s\S]*\))?$/;

const ERROR_CODE_PATTERN = /^FLM[0-9]{4}$/;

/** Extracts a concise single-paragraph plain-text summary from an error doc's markdown body. */
function extractErrorSummary(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const paragraph: string[] = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line === '') {
      if (paragraph.length > 0) break;
      continue;
    }
    if (line.startsWith('#') || line.startsWith('```') || line.startsWith(':::')) {
      if (paragraph.length > 0) break;
      continue;
    }
    paragraph.push(line);
  }
  const clean = paragraph
    .join(' ')
    .replaceAll(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replaceAll(/`([^`]+)`/g, '$1')
    .replaceAll(/\*\*([^*]+)\*\*/g, '$1')
    .replaceAll(/\*([^*]+)\*/g, '$1')
    .replaceAll(/\s+/g, ' ')
    .trim();
  if (clean.length <= 240) return clean;
  const cut = clean.slice(0, 237);
  const lastSpace = cut.lastIndexOf(' ');
  return `${lastSpace > 120 ? cut.slice(0, lastSpace) : cut}…`;
}

const PM_TRANSLATIONS: readonly {
  readonly pattern: RegExp;
  readonly npm: string;
  readonly yarn: string;
  readonly bun: string;
}[] = [
  {
    pattern: /^pnpm\s+add\s+-D\s+/,
    npm: 'npm install -D ',
    yarn: 'yarn add -D ',
    bun: 'bun add -d ',
  },
  { pattern: /^pnpm\s+add\s+/, npm: 'npm install ', yarn: 'yarn add ', bun: 'bun add ' },
  { pattern: /^pnpm\s+exec\s+/, npm: 'npx ', yarn: 'yarn ', bun: 'bunx ' },
  { pattern: /^pnpm\s+dlx\s+/, npm: 'npx ', yarn: 'yarn dlx ', bun: 'bunx ' },
  { pattern: /^pnpm\s+create\s+/, npm: 'npm create ', yarn: 'yarn create ', bun: 'bun create ' },
];

/** Translates a single shell line from pnpm syntax into the target package manager. */
function translatePmLine(line: string, pm: PmName): string {
  if (pm === 'pnpm') return line;
  const trimmed = line.trimStart();
  const indent = line.slice(0, line.length - trimmed.length);
  for (const rule of PM_TRANSLATIONS) {
    if (rule.pattern.test(trimmed)) {
      return `${indent}${rule[pm]}${trimmed.replace(rule.pattern, '')}`;
    }
  }
  return line;
}

/** Translates a bash/sh fence with user-facing pnpm commands into all four package managers. */
function translatePmCommands(code: string): Readonly<Record<PmName, string>> | null {
  if (/--frozen-lockfile|\bpnpm\s+--filter\b|\bmoon\s+run\b/.test(code)) {
    return null;
  }
  const lines = code.split('\n');
  const hasPmCommand = lines.some((line) => /^\s*pnpm\s+(?:add|exec|dlx|create)\s+/.test(line));
  if (!hasPmCommand) {
    return null;
  }
  return {
    pnpm: lines.map((line) => translatePmLine(line, 'pnpm')).join('\n'),
    npm: lines.map((line) => translatePmLine(line, 'npm')).join('\n'),
    yarn: lines.map((line) => translatePmLine(line, 'yarn')).join('\n'),
    bun: lines.map((line) => translatePmLine(line, 'bun')).join('\n'),
  };
}

const COPY_CODE =
  '<button type="button" class="code-copy-btn" aria-label="Copy code"><span role="status">Copy</span></button>';
const COPY_PROMPT =
  '<button type="button" class="code-copy-btn agent-prompt-cta" data-agent-prompt aria-label="Copy agent prompt"><span role="status">Copy agent prompt</span></button>';

/** Renders the section-level coding-agent setup prompt card for `::: agent-prompt`. */
function renderAgentPromptCard(): string {
  return (
    `<section class="agent-prompt-card" aria-label="AI coding agent setup prompt">` +
    `<div class="agent-prompt-top">` +
    `<div class="agent-prompt-copy">` +
    `<p class="agent-prompt-eyebrow">For coding agents</p>` +
    `<p class="agent-prompt-heading">Let your agent set up Flamme</p>` +
    `<p class="agent-prompt-desc">Copy a step-by-step setup prompt pointing Claude Code, Codex, Cursor, or Antigravity to Flamme’s Markdown docs and Pokédex reference app.</p>` +
    `</div>` +
    `<div class="agent-prompt-actions">${COPY_PROMPT}</div>` +
    `</div>` +
    `<details class="agent-prompt-preview">` +
    `<summary>Preview prompt</summary>` +
    `<pre><code>${escapeHtml(AGENT_PROMPT)}</code></pre>` +
    `</details>` +
    `</section>`
  );
}

/** Renders a tabbed `pnpm | npm | yarn | bun` command switcher block. */
function pmSwitchGroup(
  page: PageRender,
  commands: Readonly<Record<PmName, string>>,
  spec: FenceSpec,
): string {
  const tabs = PM_NAMES.map(
    (pm, index) =>
      `<button class="pm-switch-tab" type="button" data-pm="${pm}" aria-pressed="${index === 0}">${pm}</button>`,
  ).join('');
  const panels = PM_NAMES.map((pm) => {
    const code = commands[pm];
    return `<div class="pm-switch-panel" data-pm="${pm}">${codeFrame(highlight(page, code, spec), spec, '')}</div>`;
  }).join('');
  return `<div class="pm-switch"><div class="pm-switch-tabs" role="group" aria-label="Package manager">${tabs}<span class="pm-actions">${COPY_CODE}</span></div>${panels}</div>`;
}

/** Builds the `data-flm-*` attributes for an interactive error-code tooltip anchor. */
function errorTooltipAttrs(meta: ErrorTooltipMeta): string {
  return (
    ` data-flm-code="${escapeAttr(meta.code)}"` +
    ` data-flm-title="${escapeAttr(meta.title)}"` +
    ` data-flm-group="${escapeAttr(meta.group)}"` +
    ` data-flm-channel="${escapeAttr(meta.channel)}"` +
    ` data-flm-label="${escapeAttr(meta.label)}"` +
    ` data-flm-summary="${escapeAttr(meta.summary)}"`
  );
}

/** Renders an interactive error-code hyperlink carrying tooltip metadata. */
function renderErrorCodeAnchor(meta: ErrorTooltipMeta, labelHtml?: string): string {
  return `<a class="flm-code-link" href="/errors/${escapeAttr(meta.code)}"${errorTooltipAttrs(meta)}>${labelHtml ?? escapeHtml(meta.code)}</a>`;
}

/**
 * Auto-links bare `FLMxxxx` error codes in prose text nodes while skipping tags and interactive
 * or code subtrees (`<a>`, `<code>`, `<pre>`, `<h1>`–`<h6>`, `<svg>`, `<script>`, `<style>`).
 */
function linkBareErrorCodes(
  html: string,
  errorMetaByCode: ReadonlyMap<string, ErrorTooltipMeta>,
  skipCode?: string,
): string {
  if (errorMetaByCode.size === 0 || !html.includes('FLM')) {
    return html;
  }
  const skippedTags = new Set([
    'a',
    'code',
    'pre',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'svg',
    'script',
    'style',
    'template',
  ]);
  const parts = html.split(/(<[^>]+>)/g);
  let skipDepth = 0;
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (part === undefined || part === '') continue;
    if (part.startsWith('<')) {
      const openMatch = /^<([a-zA-Z0-9]+)(?=[\s/>])/.exec(part);
      if (openMatch !== null && !part.endsWith('/>')) {
        const tag = (openMatch[1] ?? '').toLowerCase();
        if (skippedTags.has(tag)) skipDepth += 1;
      } else {
        const closeMatch = /^<\/([a-zA-Z0-9]+)\s*>$/.exec(part);
        if (closeMatch !== null) {
          const tag = (closeMatch[1] ?? '').toLowerCase();
          if (skippedTags.has(tag) && skipDepth > 0) skipDepth -= 1;
        }
      }
      continue;
    }
    if (skipDepth > 0 || !part.includes('FLM')) continue;
    parts[i] = part.replace(/\b(FLM[0-9]{4})\b/g, (full, code: string) => {
      if (code === skipCode) return full;
      const meta = errorMetaByCode.get(code);
      return meta === undefined ? full : renderErrorCodeAnchor(meta);
    });
  }
  return parts.join('');
}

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
  readonly signatures: SignatureRegistry;
  /** `false` colours TypeScript blocks without computing Twoslash hover types. */
  readonly typeHovers: boolean;
  readonly warnings: string[];
  readonly headings: HeadingContent[];
  readonly proofs: ProofContent[];
  readonly anchorCounts: Map<string, number>;
  figures: number;
  fileGroups: number;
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
  const html =
    page.typeHovers && isTwoslashLang(spec.lang)
      ? renderTwoslashHtml(code, spec.lang, page.signatures)
      : utf8Decoder.decode(
          codeToHtml(code, {
            lang,
            themes: { light: pierreLight, dark: pierreDark },
            defaultColor: false,
          }),
        );
  page.highlighted.set(key, html);
  return html;
}

/** Renders a file path with muted directory segments, emphasized filename, and an optional `excerpt` pill. */
function renderStyledFilePath(caption: string): string {
  const isExcerpt = /\s+\(excerpt\)$/u.test(caption);
  const rawPath = isExcerpt ? caption.replace(/\s+\(excerpt\)$/u, '') : caption;
  const slash = rawPath.lastIndexOf('/');
  const pathHtml =
    slash === -1
      ? `<span class="code-path-file">${escapeHtml(rawPath)}</span>`
      : `<span class="code-path-dir">${escapeHtml(rawPath.slice(0, slash + 1))}</span><span class="code-path-file">${escapeHtml(rawPath.slice(slash + 1))}</span>`;
  const excerptHtml = isExcerpt ? '<span class="code-excerpt">excerpt</span>' : '';
  return `<span class="code-path"><span class="code-path-text">${pathHtml}</span>${excerptHtml}</span>`;
}

function codeFrame(body: string, spec: FenceSpec, action = COPY_CODE): string {
  const hasHeader = spec.caption !== '' || action !== '';
  let head = '';
  if (hasHeader) {
    const meta =
      spec.caption !== ''
        ? renderStyledFilePath(spec.caption)
        : `<span class="code-lang-name">${escapeHtml(spec.label)}</span>`;
    head = `<header class="code-head"><span class="code-meta">${fileLangIcon(spec.lang)}${meta}</span>${action}</header>`;
  }
  return `<div class="code-block" data-lang="${escapeAttr(spec.label)}">${head}${body}</div>`;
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
    readonly errorCodes?: readonly ErrorCodeContent[];
    readonly errorMetaByCode?: ReadonlyMap<string, ErrorTooltipMeta>;
    readonly skipErrorCode?: string;
    readonly apiPackages?: readonly ApiPackageContent[];
    readonly typeHovers?: boolean;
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
    signatures: createDocsSignatureRegistry(),
    typeHovers: options.typeHovers ?? true,
    warnings: [],
    headings: [],
    proofs: [],
    anchorCounts: new Map(),
    figures: 0,
    fileGroups: 0,
  };
  const errorMetaByCode = options.errorMetaByCode ?? new Map<string, ErrorTooltipMeta>();
  const skipErrorCode = options.skipErrorCode;

  const marked = new Marked({
    gfm: true,
    extensions: [calloutExtension(page, options.errorCodes ?? [], options.apiPackages ?? [])],
  });
  const tokens = marked.lexer(source);
  for (const token of codeTokens(tokens)) {
    const info = token.lang ?? '';
    if (isProofFence(info)) continue;
    const spec = parseInfo(info, page, token.text);
    if (spec.lang === 'bash' && spec.style === null) {
      const pmCommands = translatePmCommands(token.text);
      if (pmCommands !== null) {
        for (const pm of PM_NAMES) {
          highlight(page, pmCommands[pm], spec);
        }
        continue;
      }
    }
    highlight(page, token.text, spec);
  }

  let insideLink = 0;
  let insideHeading = 0;

  const renderer: Partial<RendererObject> = {
    code(token: Tokens.Code): string {
      const info = token.lang ?? '';
      if (isProofFence(info)) {
        return proofBlock(token.text, page);
      }
      const spec = parseInfo(info, page, token.text);
      if (spec.lang === 'bash' && spec.style === null) {
        const pmCommands = translatePmCommands(token.text);
        if (pmCommands !== null) {
          return pmSwitchGroup(page, pmCommands, spec);
        }
      }
      return codeFrame(highlight(page, token.text, spec), spec);
    },
    codespan(token: Tokens.Codespan): string {
      const raw = token.text;
      if (insideHeading === 0 && insideLink === 0 && ERROR_CODE_PATTERN.test(raw)) {
        if (raw !== skipErrorCode) {
          const meta = errorMetaByCode.get(raw);
          if (meta !== undefined) {
            return renderErrorCodeAnchor(meta);
          }
        }
      }
      if (insideHeading === 0) {
        const dirMatch = DIRECTIVE_CODE_PATTERN.exec(raw);
        if (dirMatch !== null) {
          const dirName = dirMatch[1] ?? '';
          const info = lookupDirective(dirName);
          if (info !== undefined) {
            const tabAttr = insideLink === 0 ? ' tabindex="0"' : '';
            const sigId = page.signatures.register(info.sig, 'graphql');
            return `<code class="inline-directive twoslash-hover"${tabAttr} data-twoslash-type="${escapeAttr(info.sig)}" data-twoslash-sig="${sigId}" data-twoslash-docs="${escapeAttr(info.docs)}">${escapeHtml(raw)}</code>`;
          }
        }
        if (FILE_CODE_PATTERN.test(raw)) {
          return `<code class="inline-file">${escapeHtml(raw)}</code>`;
        }
      }
      return `<code>${escapeHtml(raw)}</code>`;
    },
    heading(token: Tokens.Heading): string {
      insideHeading += 1;
      const inline = this.parser.parseInline(token.tokens);
      insideHeading -= 1;
      const text = plainText(inline);
      const base = anchorId(text);
      const seen = page.anchorCounts.get(base) ?? 0;
      page.anchorCounts.set(base, seen + 1);
      const id = seen === 0 ? base : `${base}-${seen}`;
      page.headings.push({ __typename: 'Heading', id, text, depth: token.depth });
      return `<h${token.depth} id="${escapeAttr(id)}">${inline}<a class="doc-anchor" href="#${escapeAttr(id)}" aria-hidden="true" tabindex="-1"></a></h${token.depth}>`;
    },
    link(token: Tokens.Link): string {
      const href = rewriteHref(token.href, options.linkFor);
      const title =
        token.title === null || token.title === undefined
          ? ''
          : ` title="${escapeAttr(token.title)}"`;
      const external = /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//');
      const rel = external ? ' target="_blank" rel="noreferrer"' : '';
      insideLink += 1;
      const inner = this.parser.parseInline(token.tokens);
      insideLink -= 1;
      const errMatch = /^\/errors\/(FLM[0-9]{4})(?:#[^"]*)?$/.exec(href);
      if (errMatch !== null && insideHeading === 0) {
        const code = errMatch[1] ?? '';
        const meta = code !== skipErrorCode ? errorMetaByCode.get(code) : undefined;
        if (meta !== undefined) {
          const innerPlain = plainText(inner);
          const display = innerPlain === code ? escapeHtml(code) : inner;
          return `<a class="flm-code-link" href="${escapeAttr(href)}"${title}${rel}${errorTooltipAttrs(meta)}>${display}</a>`;
        }
      }
      return `<a href="${escapeAttr(href)}"${title}${rel}>${inner}</a>`;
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

  html = linkBareErrorCodes(html, errorMetaByCode, skipErrorCode);
  html += page.signatures.renderTemplate();

  return { html, headings: page.headings, proofs: page.proofs, warnings: page.warnings };
}

/** A `href` from the markdown to the route that serves it. Unknown targets are left alone. */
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

/** Renders the `/errors` subsystem index and registers its section headings. */
function renderErrorIndex(page: PageRender, errorCodes: readonly ErrorCodeContent[]): string {
  const byGroup = new Map<string, ErrorCodeContent[]>();
  for (const group of ERROR_GROUP_ORDER) {
    byGroup.set(group, []);
  }
  for (const entry of errorCodes) {
    const bucket = byGroup.get(entry.group);
    if (bucket !== undefined) {
      bucket.push(entry);
    }
  }
  const sections: string[] = [];
  for (const group of ERROR_GROUP_ORDER) {
    const entries = byGroup.get(group) ?? [];
    if (entries.length === 0) continue;
    const base = anchorId(group);
    const seen = page.anchorCounts.get(base) ?? 0;
    page.anchorCounts.set(base, seen + 1);
    const id = seen === 0 ? base : `${base}-${seen}`;
    page.headings.push({ __typename: 'Heading', id, text: group, depth: 2 });
    const rows = entries
      .map(
        (entry) =>
          `<li id="${escapeAttr(entry.code)}">` +
          `<a class="error-index-row" href="/errors/${escapeAttr(entry.code)}">` +
          `<span class="error-index-code">${escapeHtml(entry.code)}</span>` +
          `<span class="error-index-title">${escapeHtml(entry.title)}</span>` +
          `<span class="error-index-arrow" aria-hidden="true">›</span>` +
          `</a></li>`,
      )
      .join('');
    sections.push(
      `<section class="error-index-section" aria-labelledby="${escapeAttr(id)}">` +
        `<div class="error-index-heading">` +
        `<h2 id="${escapeAttr(id)}">${escapeHtml(group)}<a class="doc-anchor" href="#${escapeAttr(id)}" aria-hidden="true" tabindex="-1"></a></h2>` +
        `<span class="error-index-count">${entries.length} codes</span>` +
        `</div>` +
        `<ul class="error-index-list" role="list">${rows}</ul>` +
        `</section>`,
    );
  }
  return `<div class="error-index">${sections.join('')}</div>`;
}

/** Renders the `/api-reference` package index hub. */
function renderApiIndex(apiPackages: readonly ApiPackageContent[]): string {
  const rows = apiPackages
    .map((entry) => {
      const subpaths =
        entry.subpaths.length > 0
          ? `<span class="api-index-subpaths">${entry.subpaths.map((sp) => `<code>${escapeHtml(sp)}</code>`).join(' ')}</span>`
          : '';
      return (
        `<li id="pkg-${escapeAttr(entry.slug)}">` +
        `<a class="api-index-row" href="/api-reference/${escapeAttr(entry.slug)}">` +
        `<span class="api-index-main">` +
        `<span class="api-index-pkg">${escapeHtml(entry.packageName)}</span>` +
        `<span class="api-index-summary">${escapeHtml(entry.summary)}</span>` +
        subpaths +
        `</span>` +
        `<span class="api-index-count">${entry.exports} exports</span>` +
        `<span class="error-index-arrow" aria-hidden="true">›</span>` +
        `</a></li>`
      );
    })
    .join('');
  return `<div class="api-index"><ul class="error-index-list api-index-list" role="list">${rows}</ul></div>`;
}

/** Computes shortest unambiguous tab labels for a `::: files` group (keeping parent dir for `+page`/`+layout`/`index` files). */
function compactFileLabels(paths: readonly string[]): string[] {
  const cleanPaths = paths.map((p) => p.replace(/\s+\(excerpt\)$/u, ''));
  const segments = cleanPaths.map((p) => p.split('/').filter((s) => s.length > 0));
  const lengths: number[] = segments.map((parts) => {
    const base = parts.at(-1) ?? '';
    return parts.length > 1 && /^(?:\+page|\+layout|index)\./u.test(base) ? 2 : 1;
  });
  let changed = true;
  while (changed) {
    changed = false;
    const counts = new Map<string, number>();
    for (let i = 0; i < segments.length; i += 1) {
      const label = (segments[i] ?? []).slice(-(lengths[i] ?? 1)).join('/');
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    for (let i = 0; i < segments.length; i += 1) {
      const parts = segments[i] ?? [];
      const len = lengths[i] ?? 1;
      const label = parts.slice(-len).join('/');
      if ((counts.get(label) ?? 0) > 1 && len < parts.length) {
        lengths[i] = len + 1;
        changed = true;
      }
    }
  }
  return segments.map((parts, i) => parts.slice(-(lengths[i] ?? 1)).join('/') || (paths[i] ?? ''));
}

/** Crisp inline SVG language logo (`14×14`, pure vector paths) for `::: files` tabs. */
function fileLangIcon(lang: string | null): string {
  switch (lang) {
    case 'graphql':
      return '<svg class="files-tab-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><polygon points="8,2.2 13,5.1 13,10.9 8,13.8 3,10.9 3,5.1" fill="none" stroke="#e535ab" stroke-width="1.15"/><polygon points="8,2.2 13,10.9 3,10.9" fill="none" stroke="#e535ab" stroke-width="1.15"/><circle cx="8" cy="2.2" r="1.45" fill="#e535ab"/><circle cx="13" cy="5.1" r="1.45" fill="#e535ab"/><circle cx="13" cy="10.9" r="1.45" fill="#e535ab"/><circle cx="8" cy="13.8" r="1.45" fill="#e535ab"/><circle cx="3" cy="10.9" r="1.45" fill="#e535ab"/><circle cx="3" cy="5.1" r="1.45" fill="#e535ab"/></svg>';
    case 'vue':
      return '<svg class="files-tab-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 2.5h3.2L8 8.3l3.3-5.8h3.2L8 14 1.5 2.5Z" fill="#42b883"/><path d="M4.7 2.5h2.1L8 4.7l1.2-2.2h2.1L8 8.3 4.7 2.5Z" fill="#35495e"/></svg>';
    case 'typescript':
      return '<svg class="files-tab-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.2" y="1.2" width="13.6" height="13.6" rx="2.4" fill="#3178c6"/><path d="M3.4 7.2h4.4v1.1H6.2V12H5V8.3H3.4V7.2Zm5.2 3.2c.3.3.8.5 1.4.5.5 0 .8-.2.8-.5 0-.3-.2-.5-1-.7-1.1-.3-1.8-.7-1.8-1.6 0-.9.8-1.5 2-1.5.7 0 1.4.2 1.8.6l-.6.9c-.3-.2-.7-.4-1.2-.4-.4 0-.7.2-.7.4 0 .3.2.4 1 .6 1.2.3 1.8.8 1.8 1.7 0 1-.8 1.7-2.2 1.7-.9 0-1.6-.3-2.1-.7l.8-1Z" fill="#fff"/></svg>';
    case 'javascript':
      return '<svg class="files-tab-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.2" y="1.2" width="13.6" height="13.6" rx="2.4" fill="#f7df1e"/><path d="M6.4 7.2h1.2v3.3c0 1.2-.7 1.8-1.8 1.8-.7 0-1.3-.3-1.6-.8l.9-.7c.2.3.4.4.7.4.4 0 .6-.2.6-.7V7.2Zm2.8 3.2c.3.3.8.5 1.4.5.5 0 .8-.2.8-.5 0-.3-.2-.5-1-.7-1.1-.3-1.8-.7-1.8-1.6 0-.9.8-1.5 2-1.5.7 0 1.4.2 1.8.6l-.6.9c-.3-.2-.7-.4-1.2-.4-.4 0-.7.2-.7.4 0 .3.2.4 1 .6 1.2.3 1.8.8 1.8 1.7 0 1-.8 1.7-2.2 1.7-.9 0-1.6-.3-2.1-.7l.8-1Z" fill="#1a1a1a"/></svg>';
    case 'json':
      return '<svg class="files-tab-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3c-1.1 0-1.5.6-1.5 1.6v1.8c0 .8-.4 1.3-1 1.6.6.3 1 .8 1 1.6v1.8c0 1 .4 1.6 1.5 1.6M10 3c1.1 0 1.5.6 1.5 1.6v1.8c0 .8.4 1.3 1 1.6-.6.3-1 .8-1 1.6v1.8c0 1-.4 1.6-1.5 1.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
    case 'bash':
      return '<svg class="files-tab-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5 6.8 8 3 11.5M8 11.5h5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    default:
      return '<svg class="files-tab-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2h5.5L13 5.5V14H4V2Zm5 0v4h4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';
  }
}

/** Renders a `::: files` container into an accessible tabbed file viewer. */
function renderFilesViewer(page: PageRender, title: string, tokens: readonly Token[]): string {
  const entries: { readonly spec: FenceSpec; readonly html: string }[] = [];
  for (const child of tokens) {
    if (child.type === 'space') continue;
    if (!isCodeToken(child)) {
      throw new Error(`${page.source}: ::: files may only contain fenced code blocks`);
    }
    const info = child.lang ?? '';
    if (isProofFence(info)) {
      throw new Error(`${page.source}: ::: files cannot contain a proof block`);
    }
    const spec = parseInfo(info, page, child.text);
    if (spec.caption === '') {
      throw new Error(
        `${page.source}: every fence inside ::: files must include a file path (lang:path/to/file)`,
      );
    }
    entries.push({ spec, html: highlight(page, child.text, spec) });
  }
  if (entries.length === 0) {
    throw new Error(`${page.source}: ::: files must contain at least one fenced code block`);
  }
  const groupId = `files-${page.fileGroups}`;
  page.fileGroups += 1;
  const label = title === '' ? 'Files' : title;
  const tabLabels = compactFileLabels(entries.map(({ spec }) => spec.caption));
  const tabs = entries
    .map(({ spec }, index) => {
      const active = index === 0;
      const shortName = tabLabels[index] ?? spec.caption;
      return (
        `<button class="files-tab" type="button" role="tab"` +
        ` id="${groupId}-tab-${index}"` +
        ` aria-selected="${active}"` +
        ` aria-controls="${groupId}-panel-${index}"` +
        ` tabindex="${active ? 0 : -1}"` +
        ` title="${escapeAttr(spec.caption)}">` +
        fileLangIcon(spec.lang) +
        `<span class="files-tab-name">${escapeHtml(shortName)}</span></button>`
      );
    })
    .join('');
  const panels = entries
    .map(({ spec, html }, index) => {
      const hiddenAttr = index === 0 ? '' : ' hidden';
      return (
        `<div class="files-panel" role="tabpanel"` +
        ` id="${groupId}-panel-${index}"` +
        ` aria-labelledby="${groupId}-tab-${index}"${hiddenAttr}>` +
        `<div class="files-bar">${renderStyledFilePath(spec.caption)}${COPY_CODE}</div>` +
        `<div class="code-block" data-lang="${escapeAttr(spec.label)}">${html}</div>` +
        `</div>`
      );
    })
    .join('');
  return (
    `<div class="files-viewer">` +
    `<div class="files-tabs" role="tablist" aria-label="${escapeAttr(label)}">${tabs}</div>` +
    panels +
    `</div>`
  );
}

/**
 * The `:::` containers: `note`/`tip`/`warning`/`danger` callouts, `diagram` figures, `files`
 * tabbed file viewers, the `error-index` block on `/errors`, and the `api-index` block on
 * `/api-reference`.
 */
function calloutExtension(
  page: PageRender,
  errorCodes: readonly ErrorCodeContent[],
  apiPackages: readonly ApiPackageContent[],
): TokenizerAndRendererExtension {
  return {
    name: 'docsContainer',
    level: 'block',
    start(source: string): number | undefined {
      const index = source.match(/^:::/m)?.index;
      return index === undefined || index < 0 ? undefined : index;
    },
    tokenizer(this: TokenizerThis, source: string): Tokens.Generic | undefined {
      const indexMatch = /^:::[ \t]*(error-index|api-index|agent-prompt)[ \t]*(?:\n|$)/.exec(
        source,
      );
      if (indexMatch !== null) {
        return {
          type: 'docsContainer',
          raw: indexMatch[0],
          kind: indexMatch[1] ?? 'error-index',
          title: '',
          text: '',
          tokens: [],
        };
      }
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
      if (kind === 'error-index') {
        return renderErrorIndex(page, errorCodes);
      }
      if (kind === 'api-index') {
        return renderApiIndex(apiPackages);
      }
      if (kind === 'agent-prompt') {
        return renderAgentPromptCard();
      }
      if (kind === 'diagram' || kind === 'figure') {
        page.figures += 1;
        const svg = renderFigure(text);
        const caption = `<figcaption>Figure ${page.figures}${title === '' ? '' : ` · ${escapeHtml(title)}`}</figcaption>`;
        return `<figure class="diagram"><div class="diagram-body">${svg}</div>${caption}</figure>`;
      }
      if (kind === 'files') {
        return renderFilesViewer(page, title, nestedTokens(token));
      }
      if (!['note', 'tip', 'warning', 'danger'].includes(kind)) {
        throw new Error(`${page.source}: unknown ::: container ${JSON.stringify(kind)}`);
      }
      const heading = title === '' ? '' : `<p class="callout-title">${escapeHtml(title)}</p>`;
      return `<aside class="callout callout-${escapeAttr(kind)}">${heading}${this.parser.parse(nestedTokens(token))}</aside>`;
    },
  };
}

/** The front matter of a content page (`content/*.md`): four required keys plus optional `description`. */
interface AppPageMeta {
  readonly title: string;
  readonly description: string;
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
      description: (fields.get('description') ?? '').trim(),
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
  readonly description: string;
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
async function readSourcePages(contentDir: string = appContentDir): Promise<SourcePage[]> {
  const files = (await readDirMarkdown(contentDir)).toSorted((left, right) =>
    left.localeCompare(right),
  );
  return Promise.all(
    files.map(async (file): Promise<SourcePage> => {
      const raw = await readFile(resolve(contentDir, file), 'utf8');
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
        description: meta.description,
        group: meta.group,
        order: meta.order,
        file: `apps/docs/content/${file}`,
        markdown: body,
      };
    }),
  );
}

async function readDirMarkdown(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

/** One generated plain-Markdown file served at `/<slug>.md` for agents. */
export interface PageMarkdownAsset {
  readonly slug: string;
  readonly body: string;
}

/** One raw per-code markdown file under `content/errors/FLM*.md`. */
interface SourceErrorCode {
  readonly code: string;
  readonly title: string;
  readonly group: string;
  readonly channel: string;
  readonly label: string;
  readonly file: string;
  readonly markdown: string;
}

/** One generated plain-Markdown file served at `/errors/<CODE>.md` for agents. */
export interface ErrorMarkdownAsset {
  readonly code: string;
  readonly body: string;
}

function compareErrorCodes(
  left: { readonly group: string; readonly code: string },
  right: { readonly group: string; readonly code: string },
): number {
  return (
    ERROR_GROUP_ORDER.indexOf(left.group) - ERROR_GROUP_ORDER.indexOf(right.group) ||
    left.code.localeCompare(right.code)
  );
}

/** Reads every per-code error markdown file under `content/errors/`. */
async function readErrorCodeSources(
  contentDir: string = appContentDir,
): Promise<SourceErrorCode[]> {
  const dir = resolve(contentDir, 'errors');
  const files = await readDirMarkdown(dir);
  const parsed = await Promise.all(
    files.map(async (file): Promise<SourceErrorCode> => {
      const raw = await readFile(resolve(dir, file), 'utf8');
      const match = /^---\n([\s\S]*?)\n---\n?/.exec(raw);
      if (match === null) {
        throw new Error(`content/errors/${file}: error doc must start with front matter`);
      }
      const fields = new Map<string, string>();
      for (const line of (match[1] ?? '').split('\n')) {
        const pair = /^([a-z]+):\s*(.*)$/.exec(line.trim());
        if (pair !== null) fields.set(pair[1] ?? '', unquoteFrontMatterValue(pair[2] ?? ''));
      }
      const code = fields.get('code') ?? '';
      const title = fields.get('title') ?? '';
      const group = fields.get('group') ?? '';
      const channel = fields.get('channel') ?? '';
      const label = fields.get('label') ?? '';
      if (!/^FLM[0-9]{4}$/u.test(code) || file !== `${code}.md`) {
        throw new Error(`content/errors/${file}: code ${JSON.stringify(code)} must match filename`);
      }
      if (!title || !channel || !label || !ERROR_GROUP_ORDER.includes(group)) {
        throw new Error(`content/errors/${file}: missing or invalid front matter fields`);
      }
      return {
        code,
        title,
        group,
        channel,
        label,
        file: `apps/docs/content/errors/${file}`,
        markdown: raw.slice(match[0].length).trim(),
      };
    }),
  );
  return parsed.toSorted(compareErrorCodes);
}

/** Builds the plain Markdown document served at `/errors/<CODE>.md`. */
function buildErrorMarkdown(source: SourceErrorCode): string {
  const base = SITE_ORIGIN.replace(/\/$/, '');
  return (
    `# ${source.code}: ${source.title}\n\n` +
    `> ${source.group} · ${source.label} · ${base}/errors/${source.code}\n\n` +
    `${source.markdown}\n`
  );
}

/** One raw per-package markdown file under `content/api-reference/<slug>.md`. */
interface SourceApiPackage {
  readonly slug: string;
  readonly packageName: string;
  readonly subpaths: readonly string[];
  readonly exports: number;
  readonly summary: string;
  readonly file: string;
  readonly markdown: string;
}

/** One generated plain-Markdown file served at `/api-reference/<slug>.md` for agents. */
export interface ApiMarkdownAsset {
  readonly slug: string;
  readonly body: string;
}

function compareApiPackages(
  left: { readonly slug: string },
  right: { readonly slug: string },
): number {
  const li = API_PACKAGE_ORDER.indexOf(left.slug);
  const ri = API_PACKAGE_ORDER.indexOf(right.slug);
  return (
    (li === -1 ? API_PACKAGE_ORDER.length : li) - (ri === -1 ? API_PACKAGE_ORDER.length : ri) ||
    left.slug.localeCompare(right.slug)
  );
}

/** Reads every per-package API markdown file under `content/api-reference/`. */
async function readApiPackageSources(
  contentDir: string = appContentDir,
): Promise<SourceApiPackage[]> {
  const dir = resolve(contentDir, 'api-reference');
  const files = await readDirMarkdown(dir);
  const parsed = await Promise.all(
    files.map(async (file): Promise<SourceApiPackage> => {
      const raw = await readFile(resolve(dir, file), 'utf8');
      const match = /^---\n([\s\S]*?)\n---\n?/.exec(raw);
      if (match === null) {
        throw new Error(`content/api-reference/${file}: API doc must start with front matter`);
      }
      const fields = new Map<string, string>();
      for (const line of (match[1] ?? '').split('\n')) {
        const pair = /^([a-z]+):\s*(.*)$/.exec(line.trim());
        if (pair !== null) fields.set(pair[1] ?? '', unquoteFrontMatterValue(pair[2] ?? ''));
      }
      const slug = fields.get('slug') ?? '';
      const packageName = fields.get('package') ?? '';
      const subpathsRaw = fields.get('subpaths') ?? '';
      const exportsCount = Number(fields.get('exports') ?? '0');
      const summary = fields.get('summary') ?? '';
      if (!slug || file !== `${slug}.md` || !packageName) {
        throw new Error(
          `content/api-reference/${file}: invalid front matter (slug=${JSON.stringify(slug)})`,
        );
      }
      const subpaths = subpathsRaw
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0);
      return {
        slug,
        packageName,
        subpaths,
        exports: Number.isFinite(exportsCount) ? exportsCount : 0,
        summary,
        file: `apps/docs/content/api-reference/${file}`,
        markdown: raw.slice(match[0].length).trim(),
      };
    }),
  );
  return parsed.toSorted(compareApiPackages);
}

/** Builds the plain Markdown document served at `/api-reference/<slug>.md`. */
function buildApiMarkdown(source: SourceApiPackage): string {
  const base = SITE_ORIGIN.replace(/\/$/, '');
  return (
    `# ${source.packageName}\n\n` +
    `> ${source.exports} exports · ${base}/api-reference/${source.slug}\n\n` +
    `${source.markdown}\n`
  );
}

/** Renders the grouped Markdown index for `::: error-index` inside `/errors.md`. */
function renderErrorIndexMarkdown(
  errorCodes: readonly Pick<ErrorCodeContent, 'group' | 'code' | 'title'>[],
  base: string,
): string {
  const byGroup = new Map<string, Pick<ErrorCodeContent, 'group' | 'code' | 'title'>[]>();
  for (const group of ERROR_GROUP_ORDER) {
    byGroup.set(group, []);
  }
  for (const entry of errorCodes) {
    byGroup.get(entry.group)?.push(entry);
  }
  const sections: string[] = [];
  for (const group of ERROR_GROUP_ORDER) {
    const entries = byGroup.get(group) ?? [];
    if (entries.length === 0) continue;
    const rows = entries.map(
      (entry) => `- [${entry.code}](${base}/errors/${entry.code}.md): ${entry.title}`,
    );
    sections.push(`## ${group}\n\n${rows.join('\n')}`);
  }
  return sections.join('\n\n');
}

/** Renders the per-package Markdown index for `::: api-index` inside `/api-reference.md`. */
function renderApiIndexMarkdown(
  apiPackages: readonly Pick<ApiPackageContent, 'slug' | 'packageName' | 'exports' | 'summary'>[],
  base: string,
): string {
  const rows = apiPackages.map(
    (entry) =>
      `- [${entry.packageName}](${base}/api-reference/${entry.slug}.md) (${entry.exports} exports): ${entry.summary}`,
  );
  return rows.join('\n');
}

/** Formats a proof fence body as a plain Markdown blockquote for agent consumption. */
function renderProofMarkdown(body: string): string {
  const fields = new Map<string, string>();
  for (const line of body.split('\n')) {
    const match = /^([a-z]+):\s*(.*)$/.exec(line.trim());
    if (match !== null) {
      fields.set(match[1] ?? '', (match[2] ?? '').trim());
    }
  }
  const check = fields.get('check') ?? fields.get('id') ?? '';
  const claim = fields.get('claim') ?? '';
  const expected = fields.get('expected') ?? '';
  return `> **Verified check (\`${check}\`):** ${claim} Expected: ${expected}`;
}

/** Decodes basic HTML entities used inside inline HTML fragments when exporting plain Markdown. */
function decodeHtmlEntities(text: string): string {
  return text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&');
}

/** Converts inline HTML tags inside a non-code Markdown segment into plain CommonMark/GFM. */
function stripInlineHtmlForMarkdown(segment: string): string {
  return segment
    .replaceAll(/<span role="tooltip"[^>]*>([^<]+)<\/span>/g, ' ($1)')
    .replaceAll(/\s*<small\b[^>]*>([^<]+)<\/small>/g, ' ($1)')
    .replaceAll(/<code\b[^>]*>([^<]*)<\/code>/g, (_match, inner: string) => {
      return `\`${decodeHtmlEntities(inner)}\``;
    })
    .replaceAll(/<img\b[^>]*\/?>/g, '')
    .replaceAll(/<\/?(?:div|span|ul|li|small)\b[^>]*>/g, '');
}

/**
 * Strips site-only HTML wrappers and inline badges from a non-fenced Markdown line while leaving
 * backtick code spans untouched. Returns `null` when the whole line is an HTML wrapper to drop.
 */
function cleanHtmlLineForMarkdown(line: string): string | null {
  const trimmed = line.trim();
  if (/^<\/?(?:div|ul)\b[^>]*>$/i.test(trimmed)) {
    return null;
  }
  const proofRowMatch =
    /^<li\b[^>]*><code\b[^>]*>([^<]+)<\/code><span\b[^>]*>([\s\S]*?)<\/span><\/li>$/i.exec(trimmed);
  if (proofRowMatch !== null) {
    const id = decodeHtmlEntities(proofRowMatch[1] ?? '').trim();
    const desc = decodeHtmlEntities(stripInlineHtmlForMarkdown(proofRowMatch[2] ?? ''))
      .replaceAll(/\s+/g, ' ')
      .trim();
    return `- \`${id}\`: ${desc}`;
  }
  if (!/<(?:div|span|ul|li|img|small|code)\b/i.test(line)) {
    return line;
  }
  const parts = line.split(/(`+[^`]*`+)/g);
  return parts
    .map((part, index) => (index % 2 === 1 ? part : stripInlineHtmlForMarkdown(part)))
    .join('');
}

/** Formats a Markdown fenced code block with optional `lang:path` caption for plain Markdown export. */
function formatMarkdownFence(marker: string, info: string, bodyLines: readonly string[]): string[] {
  if (isProofFence(info)) {
    return [renderProofMarkdown(bodyLines.join('\n'))];
  }
  const cleanedInfo = info.replace(STYLE_TAG, '').trim();
  const colon = cleanedInfo.indexOf(':');
  const lang = (colon === -1 ? cleanedInfo : cleanedInfo.slice(0, colon)).trim();
  const caption = colon === -1 ? '' : cleanedInfo.slice(colon + 1).trim();
  const lines: string[] = [];
  if (caption !== '') {
    lines.push(`\`${caption}\``, '');
  }
  lines.push(`${marker}${lang}`, ...bodyLines, marker);
  return lines;
}

/** Expands the fenced code blocks inside a `::: files` container into plain Markdown using `marked`. */
export function renderFilesMarkdown(bodyLines: readonly string[]): string[] {
  const tokens = new Marked({ gfm: true }).lexer(bodyLines.join('\n'));
  const out: string[] = [];
  for (const token of tokens) {
    if (!isCodeToken(token)) continue;
    const info = token.lang ?? '';
    const inner = token.text.split('\n');
    const maxTicks = Math.max(
      2,
      ...[...token.text.matchAll(/`+/gu)].map((match) => match[0].length),
    );
    const marker = '`'.repeat(maxTicks + 1);
    if (out.length > 0) {
      out.push('');
    }
    out.push(...formatMarkdownFence(marker, info, inner));
  }
  return out;
}

/**
 * Converts a source documentation page into clean UTF-8 CommonMark/GFM for `/<slug>.md` and
 * `/llms-full.txt`, expanding site-specific `:::` containers, `proof` blocks, and `{style=...}`
 * code fences into standard Markdown without HTML or hydration bloat.
 */
function buildPageMarkdown(
  source: SourcePage,
  errorCodes: readonly Pick<ErrorCodeContent, 'group' | 'code' | 'title'>[],
  apiPackages: readonly Pick<ApiPackageContent, 'slug' | 'packageName' | 'exports' | 'summary'>[],
): string {
  const base = SITE_ORIGIN.replace(/\/$/, '');
  const canonicalUrl = source.slug === 'index' ? `${base}/` : `${base}/${source.slug}`;
  const lines = source.markdown.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';

    const fenceMatch = /^(`{3,})([^\n]*)$/.exec(line);
    if (fenceMatch !== null) {
      const marker = fenceMatch[1] ?? '```';
      const info = (fenceMatch[2] ?? '').trim();
      const bodyLines: string[] = [];
      let j = i + 1;
      while (j < lines.length && !(lines[j] ?? '').startsWith(marker)) {
        bodyLines.push(lines[j] ?? '');
        j += 1;
      }
      out.push(...formatMarkdownFence(marker, info, bodyLines));
      i = j;
      continue;
    }

    if (/^:::[ \t]*error-index[ \t]*$/.test(line)) {
      out.push(renderErrorIndexMarkdown(errorCodes, base));
      continue;
    }

    if (/^:::[ \t]*api-index[ \t]*$/.test(line)) {
      out.push(renderApiIndexMarkdown(apiPackages, base));
      continue;
    }

    if (/^:::[ \t]*agent-prompt[ \t]*$/.test(line)) {
      continue;
    }

    const containerMatch = /^:::[ \t]*([a-zA-Z]+)[ \t]*(.*)$/.exec(line);
    if (containerMatch !== null) {
      const kind = (containerMatch[1] ?? '').toLowerCase();
      const title = (containerMatch[2] ?? '').trim();
      const bodyLines: string[] = [];
      let j = i + 1;
      while (j < lines.length && !/^:::[ \t]*$/.test(lines[j] ?? '')) {
        bodyLines.push(lines[j] ?? '');
        j += 1;
      }
      if (kind === 'diagram' || kind === 'figure') {
        if (title !== '') {
          out.push(`_[Diagram: ${title}]_`);
        }
      } else if (kind === 'files') {
        out.push(...renderFilesMarkdown(bodyLines));
      } else {
        const label = kind.charAt(0).toUpperCase() + kind.slice(1);
        const heading = title === '' ? `**${label}**` : `**${label}: ${title}**`;
        out.push(`> ${heading}`);
        const trimmedBody = bodyLines.join('\n').trim();
        if (trimmedBody !== '') {
          out.push('>');
          for (const bodyLine of trimmedBody.split('\n')) {
            out.push(bodyLine === '' ? '>' : `> ${bodyLine}`);
          }
        }
      }
      i = j;
      continue;
    }

    const cleaned = cleanHtmlLineForMarkdown(line);
    if (cleaned !== null) {
      out.push(cleaned);
    }
  }

  const normalizedBody = out
    .join('\n')
    .trim()
    .replaceAll(/\n{3,}/g, '\n\n');
  const metaLine = `> ${source.group} · ${canonicalUrl}`;
  if (normalizedBody.startsWith('# ')) {
    const firstBreak = normalizedBody.indexOf('\n');
    if (firstBreak === -1) {
      return `${normalizedBody}\n\n${metaLine}\n`;
    }
    const heading = normalizedBody.slice(0, firstBreak);
    const rest = normalizedBody.slice(firstBreak + 1).trimStart();
    return `${heading}\n\n${metaLine}\n\n${rest}\n`;
  }
  return `# ${source.title}\n\n${metaLine}\n\n${normalizedBody}\n`;
}

/** One normalized documentation page ready for plain-Markdown consumers such as the downstream skill. */
export interface NormalizedDocsPage {
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  readonly group: string;
  readonly order: number;
  readonly file: string;
  readonly body: string;
}

/** Lightweight normalized Markdown corpus produced from `apps/docs/content/` without HTML highlighting. */
export interface NormalizedDocsCorpus {
  readonly pages: readonly NormalizedDocsPage[];
  readonly errorCodes: readonly Pick<ErrorCodeContent, 'code' | 'title' | 'group'>[];
  readonly apiPackages: readonly Pick<
    ApiPackageContent,
    'slug' | 'packageName' | 'exports' | 'summary'
  >[];
}

/** Extracts a concise single-paragraph plain-text summary from normalized page Markdown. */
export function extractMarkdownSummary(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let inFence = false;
  let current: string[] = [];
  let fallback = '';
  const flush = (): string | null => {
    if (current.length === 0) return null;
    const text = current
      .join(' ')
      .replaceAll(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replaceAll(/\*\*([^*]+)\*\*/g, '$1')
      .replaceAll(/\*([^*]+)\*/g, '$1')
      .replaceAll(/\s+/g, ' ')
      .trim();
    current = [];
    if (text.length === 0) return null;
    if (fallback === '') fallback = text;
    return text.endsWith(':') ? null : text;
  };
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (/^`{3,}/.test(line)) {
      const done = flush();
      if (done !== null) return done;
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (
      line === '' ||
      line.startsWith('#') ||
      line.startsWith('>') ||
      line.startsWith('|') ||
      line.startsWith('- ') ||
      line.startsWith('* ') ||
      /^\d+\.\s/.test(line) ||
      /^`[^`]+`$/.test(line) ||
      (line.startsWith('_[') && line.endsWith(']_'))
    ) {
      const done = flush();
      if (done !== null) return done;
      continue;
    }
    current.push(line);
  }
  return flush() ?? fallback;
}

/**
 * Normalizes every documentation page in `contentDir` using the exact same Markdown pipeline as
 * `buildContent`, without running HTML syntax highlighting or Twoslash type hovers.
 */
export async function buildDocsMarkdown(
  contentDir: string = appContentDir,
): Promise<NormalizedDocsCorpus> {
  const [sourcePages, sourceErrors, sourceApiPackages] = await Promise.all([
    readSourcePages(contentDir),
    readErrorCodeSources(contentDir),
    readApiPackageSources(contentDir),
  ]);
  const ordered = sourcePages.toSorted(compareReadingOrder);
  const errorCodes = sourceErrors.map(({ code, title, group }) => ({ code, title, group }));
  const apiPackages = sourceApiPackages.map(({ slug, packageName, exports, summary }) => ({
    slug,
    packageName,
    exports,
    summary,
  }));
  const pages: NormalizedDocsPage[] = ordered.map((source) => {
    const body = buildPageMarkdown(source, errorCodes, apiPackages);
    return {
      slug: source.slug,
      title: source.title,
      description: source.description || extractMarkdownSummary(body),
      group: source.group,
      order: source.order,
      file: source.file,
      body,
    };
  });
  return { pages, errorCodes, apiPackages };
}

/**
 * Builds the content module. Pure with respect to the repository: it reads the markdown and returns
 * the value, so `test/content.test.ts` can assert over the same thing the build ships.
 */
export async function buildContent(): Promise<{
  content: ContentModule;
  pageMarkdowns: readonly PageMarkdownAsset[];
  errorMarkdowns: readonly ErrorMarkdownAsset[];
  apiMarkdowns: readonly ApiMarkdownAsset[];
  warnings: readonly string[];
}> {
  const [sourcePages, sourceErrors, sourceApiPackages] = await Promise.all([
    readSourcePages(),
    readErrorCodeSources(),
    readApiPackageSources(),
  ]);
  const slugs = new Set(sourcePages.map((page) => page.slug));
  const linkFor = (slug: string): string | null =>
    slugs.has(slug) ? (slug === 'index' ? '/' : `/${slug}`) : null;
  const warnings: string[] = [];

  const errorMetaByCode = new Map<string, ErrorTooltipMeta>(
    sourceErrors.map((entry) => [
      entry.code,
      {
        code: entry.code,
        title: entry.title,
        group: entry.group,
        channel: entry.channel,
        label: entry.label,
        summary: extractErrorSummary(entry.markdown),
      },
    ]),
  );

  const errorNavItems: ErrorCodeNavContent[] = sourceErrors.map((entry) => ({
    __typename: 'ErrorCodeNav',
    code: entry.code,
    title: entry.title,
    path: `/errors/${entry.code}`,
  }));

  const errorCodes: ErrorCodeContent[] = await Promise.all(
    sourceErrors.map(async (entry, index): Promise<ErrorCodeContent> => {
      const result = await renderMarkdown(entry.markdown, {
        origin: entry.file,
        linkFor,
        errorMetaByCode,
        skipErrorCode: entry.code,
      });
      warnings.push(...result.warnings);
      return {
        __typename: 'ErrorCode',
        code: entry.code,
        title: entry.title,
        group: entry.group,
        channel: entry.channel,
        label: entry.label,
        html: result.html,
        markdownPath: `/errors/${entry.code}.md`,
        prev: errorNavItems[index - 1] ?? null,
        next: errorNavItems[index + 1] ?? null,
      };
    }),
  );

  const errorMarkdowns: ErrorMarkdownAsset[] = sourceErrors.map((entry) => ({
    code: entry.code,
    body: buildErrorMarkdown(entry),
  }));

  const apiNavItems: ApiPackageNavContent[] = sourceApiPackages.map((entry) => ({
    __typename: 'ApiPackageNav',
    slug: entry.slug,
    packageName: entry.packageName,
    path: `/api-reference/${entry.slug}`,
    exports: entry.exports,
  }));

  const apiPackages: ApiPackageContent[] = await Promise.all(
    sourceApiPackages.map(async (entry, index): Promise<ApiPackageContent> => {
      const result = await renderMarkdown(entry.markdown, {
        origin: entry.file,
        linkFor,
        errorMetaByCode,
        typeHovers: false,
      });
      warnings.push(...result.warnings);
      return {
        __typename: 'ApiPackage',
        slug: entry.slug,
        packageName: entry.packageName,
        subpaths: entry.subpaths,
        exports: entry.exports,
        summary: entry.summary,
        html: result.html,
        headings: result.headings,
        markdownPath: `/api-reference/${entry.slug}.md`,
        prev: apiNavItems[index - 1] ?? null,
        next: apiNavItems[index + 1] ?? null,
      };
    }),
  );

  const apiMarkdowns: ApiMarkdownAsset[] = sourceApiPackages.map((entry) => ({
    slug: entry.slug,
    body: buildApiMarkdown(entry),
  }));

  const rendered: PageContent[] = await Promise.all(
    sourcePages.map(async (page): Promise<PageContent> => {
      const result = await renderMarkdown(page.markdown, {
        origin: page.file,
        linkFor,
        errorMetaByCode,
        ...(page.slug === 'errors' ? { errorCodes } : {}),
        ...(page.slug === 'api-reference' ? { apiPackages } : {}),
      });
      for (const proof of result.proofs) {
        if (proof.id !== proof.check) {
          throw new Error(
            `${page.file}: proof id ${JSON.stringify(proof.id)} must match check ${JSON.stringify(proof.check)}`,
          );
        }
      }
      warnings.push(...result.warnings);
      const description = page.description || pageSummaryOf(result.html);
      return {
        __typename: 'DocPage',
        slug: page.slug,
        title: page.title,
        description,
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
  const trackPositions = new Map<boolean, number[]>([
    [false, []],
    [true, []],
  ]);
  for (let index = 0; index < ordered.length; index += 1) {
    const page = ordered[index];
    if (page === undefined) continue;
    trackPositions.get(page.group === 'Guides')?.push(index);
  }
  for (const positions of trackPositions.values()) {
    for (let pos = 0; pos < positions.length; pos += 1) {
      const index = positions[pos];
      if (index === undefined) continue;
      const page = ordered[index];
      if (page === undefined) continue;
      const prevIdx = positions[pos - 1];
      const nextIdx = positions[pos + 1];
      Object.assign(page, {
        prev: prevIdx === undefined ? null : (items[prevIdx] ?? null),
        next: nextIdx === undefined ? null : (items[nextIdx] ?? null),
      });
    }
  }
  const pages = ordered;

  const sourceBySlug = new Map(sourcePages.map((page) => [page.slug, page]));
  const pageMarkdowns: PageMarkdownAsset[] = pages.flatMap((page) => {
    const source = sourceBySlug.get(page.slug);
    return source === undefined
      ? []
      : [{ slug: page.slug, body: buildPageMarkdown(source, errorCodes, apiPackages) }];
  });

  const site: SiteContent = {
    __typename: 'Site',
    name: SITE.name,
    tagline: SITE.tagline,
    description: SITE.description,
    repo: SITE.repo,
    nav: sectionsOf(items),
  };

  return {
    content: { site, pages, errorCodes, apiPackages },
    pageMarkdowns,
    errorMarkdowns,
    apiMarkdowns,
    warnings,
  };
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
  const content = html
    .replaceAll(/<template class="twoslash-sigs">[\s\S]*?<\/template>/g, ' ')
    .replaceAll(/<section class="agent-prompt-card"[\s\S]*?<\/section>/g, ' ')
    .replaceAll(COPY_CODE, '')
    .replaceAll(COPY_PROMPT, '');
  return plainText(content.replaceAll(/<[^>]*>/g, ' '))
    .replaceAll(/\s+/g, ' ')
    .trim();
}

/** Builds the index from the rendered pages and per-code error reference pages. */
export function buildSearchIndex(content: ContentModule): SearchIndex {
  return {
    version: 1,
    entries: [
      ...content.pages.map((page) => ({
        slug: page.slug,
        path: page.slug === 'index' ? '/' : `/${page.slug}`,
        title: page.title,
        group: page.group,
        headings: page.headings.map((heading) => heading.text),
        text: searchTextOf(page.html),
      })),
      ...content.errorCodes.map((entry) => ({
        slug: `errors/${entry.code}`,
        path: `/errors/${entry.code}`,
        title: `${entry.code}: ${entry.title}`,
        group: `Errors · ${entry.group}`,
        headings: [entry.code, entry.group, entry.label],
        text: `${entry.code} ${entry.title} ${searchTextOf(entry.html)}`,
      })),
      ...content.apiPackages.map((entry) => ({
        slug: `api-reference/${entry.slug}`,
        path: `/api-reference/${entry.slug}`,
        title: entry.packageName,
        group: 'API reference',
        headings: entry.headings.map((heading) => heading.text),
        text: `${entry.packageName} ${entry.subpaths.join(' ')} ${entry.summary} ${searchTextOf(entry.html)}`,
      })),
    ],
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
  await Promise.all([
    ...sections.map(({ file, pages }) =>
      write(
        resolve(folder, `${file}.ts`),
        `
    import type { PageContent } from '../src/content-model.ts';
    const pages: readonly PageContent[] = ${JSON.stringify(pages)};
    export default pages;
  `,
      ),
    ),
    write(
      resolve(folder, 'error-codes.ts'),
      `
    import type { ErrorCodeContent } from '../src/content-model.ts';
    const errorCodes: readonly ErrorCodeContent[] = ${JSON.stringify(content.errorCodes)};
    export default errorCodes;
  `,
    ),
    write(
      resolve(folder, 'api-packages.ts'),
      `
    import type { ApiPackageContent } from '../src/content-model.ts';
    const apiPackages: readonly ApiPackageContent[] = ${JSON.stringify(content.apiPackages)};
    export default apiPackages;
  `,
    ),
  ]);
  await write(
    contentModulePath,
    `
import type { ContentModule } from '../src/content-model.ts';
import apiPackages from './api-packages.ts';
import errorCodes from './error-codes.ts';
${sections.map(({ name, file }) => `import ${name} from './${file}.ts';`).join('\n')}

export const content: ContentModule = {
  site: ${JSON.stringify(content.site)},
  pages:[${sections.map(({ name }) => `...${name}`).join(',')}],
  errorCodes,
  apiPackages,
};
export const site = content.site;
export const pages = content.pages;
`,
  );
}

/** Writes clean per-page Markdown files to `public/<slug>.md` for dev and production builds. */
export async function writePageMarkdownFiles(assets: readonly PageMarkdownAsset[]): Promise<void> {
  await mkdir(publicDir, { recursive: true });
  const existing = await readDirMarkdown(publicDir);
  await Promise.all(existing.map((file) => rm(resolve(publicDir, file), { force: true })));
  await Promise.all(
    assets.map((asset) => writeFile(resolve(publicDir, `${asset.slug}.md`), asset.body, 'utf8')),
  );
}

/** Writes clean per-code Markdown files to `public/errors/<CODE>.md` for dev and production builds. */
export async function writeErrorMarkdownFiles(
  assets: readonly ErrorMarkdownAsset[],
): Promise<void> {
  await rm(errorMarkdownPublicDir, { recursive: true, force: true });
  await mkdir(errorMarkdownPublicDir, { recursive: true });
  await Promise.all(
    assets.map((asset) =>
      writeFile(resolve(errorMarkdownPublicDir, `${asset.code}.md`), asset.body, 'utf8'),
    ),
  );
}

/** Writes clean per-package Markdown files to `public/api-reference/<slug>.md`. */
export async function writeApiMarkdownFiles(assets: readonly ApiMarkdownAsset[]): Promise<void> {
  await rm(apiMarkdownPublicDir, { recursive: true, force: true });
  await mkdir(apiMarkdownPublicDir, { recursive: true });
  await Promise.all(
    assets.map((asset) =>
      writeFile(resolve(apiMarkdownPublicDir, `${asset.slug}.md`), asset.body, 'utf8'),
    ),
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
  await mkdir(publicDir, { recursive: true });
  await Promise.all([
    ...BRAND_FILES.map((file) => cp(resolve(brandDir, file), resolve(publicDir, file))),
    cp(resolve(brandDir, 'hero/assets'), resolve(publicDir, 'hero'), { recursive: true }),
  ]);
}

/** Extracts a concise, complete one-line summary from a page's first standalone prose paragraph. */
function pageSummaryOf(html: string): string {
  const withoutCallouts = html.replaceAll(/<aside\b[^>]*>[\s\S]*?<\/aside>/g, ' ');
  const paragraphs = withoutCallouts.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g);
  let fallback = '';
  for (const match of paragraphs) {
    const text = plainText(match[1] ?? '')
      .replaceAll(/\s+/g, ' ')
      .trim();
    if (text.length === 0) continue;
    if (fallback === '') {
      fallback = text;
    }
    if (!text.endsWith(':')) {
      return text;
    }
  }
  return fallback;
}

/**
 * Generates an `llms.txt` index (https://llmstxt.org/) from the rendered documentation pages.
 *
 * Groups every page by its navigation section in reading order, linking each page to its canonical
 * route with a complete one-line summary.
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
    `Full documentation bundle: ${base}/llms-full.txt`,
    `Markdown endpoints: append \`.md\` to any page (for example \`${base}/getting-started.md\` or \`${base}/index.md\`), or send \`Accept: text/markdown\` to any documentation route.`,
  ];
  for (const section of content.site.nav) {
    lines.push('', `## ${section.title}`, '');
    for (const item of section.items) {
      const page = bySlug.get(item.slug);
      const url = item.path === '/' ? `${base}/` : `${base}${item.path}`;
      const summary = page === undefined ? '' : page.description || pageSummaryOf(page.html);
      lines.push(
        summary.length > 0 ? `- [${item.title}](${url}): ${summary}` : `- [${item.title}](${url})`,
      );
    }
  }
  if (content.apiPackages.length > 0) {
    lines.push(
      '',
      '## API reference',
      '',
      `Each of the ${content.apiPackages.length} packages has a dedicated Markdown page at \`${base}/api-reference/<package>.md\` and HTML reference at \`${base}/api-reference/<package>\`:`,
      '',
      renderApiIndexMarkdown(content.apiPackages, base),
    );
  }
  if (content.errorCodes.length > 0) {
    lines.push(
      '',
      '## Error codes',
      '',
      `Each of the ${content.errorCodes.length} FLM codes has a dedicated Markdown page at \`${base}/errors/<CODE>.md\` (for example \`${base}/errors/FLM1062.md\`) and HTML reference at \`${base}/errors/<CODE>\`.`,
    );
  }
  return `${lines.join('\n')}\n`;
}

/** Generates the full concatenated Markdown corpus (pages, API packages, and error references) served at `/llms-full.txt`. */
export function buildLlmsFullTxt(
  content: ContentModule,
  pageMarkdowns: readonly PageMarkdownAsset[],
  errorMarkdowns: readonly ErrorMarkdownAsset[] = [],
  apiMarkdowns: readonly ApiMarkdownAsset[] = [],
  origin: string = SITE_ORIGIN,
): string {
  const base = origin.replace(/\/$/, '');
  const header = [
    `# ${content.site.name} — Full Documentation`,
    '',
    `> ${content.site.description}`,
    '',
    `Source repository: ${content.site.repo}`,
    `Index: ${base}/llms.txt`,
  ].join('\n');
  const sections = [
    ...pageMarkdowns.map((asset) => asset.body.trim()),
    ...apiMarkdowns.map((asset) => asset.body.trim()),
    ...errorMarkdowns.map((asset) => asset.body.trim()),
  ];
  return `${header}\n\n---\n\n${sections.join('\n\n---\n\n')}\n`;
}

/** Generates `/robots.txt` pointing crawlers to `/sitemap.xml`. */
export function buildRobotsTxt(origin: string = SITE_ORIGIN): string {
  const base = origin.replace(/\/$/, '');
  return `User-agent: *\nAllow: /\n\nSitemap: ${base}/sitemap.xml\n`;
}

/** Generates `/sitemap.xml` listing every canonical documentation, API-package, and error-code route. */
export function buildSitemapXml(content: ContentModule, origin: string = SITE_ORIGIN): string {
  const base = origin.replace(/\/$/, '');
  const urls = [
    ...content.pages.map((page) => (page.slug === 'index' ? `${base}/` : `${base}/${page.slug}`)),
    ...content.apiPackages.map((entry) => `${base}/api-reference/${entry.slug}`),
    ...content.errorCodes.map((entry) => `${base}/errors/${entry.code}`),
  ];
  const entries = urls.map((url) => `  <url><loc>${escapeHtml(url)}</loc></url>`).join('\n');
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    `${entries}\n` +
    '</urlset>\n'
  );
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

/** Writes `public/llms-full.txt` so dev and production serve `/llms-full.txt`. */
export async function writeLlmsFullTxt(body: string): Promise<void> {
  await mkdir(dirname(llmsFullTxtPublicPath), { recursive: true });
  await writeFile(llmsFullTxtPublicPath, body, 'utf8');
}

/** Writes `public/robots.txt` and `public/sitemap.xml` for crawlers. */
export async function writeCrawlerFiles(robots: string, sitemap: string): Promise<void> {
  await mkdir(dirname(robotsTxtPublicPath), { recursive: true });
  await Promise.all([
    writeFile(robotsTxtPublicPath, robots, 'utf8'),
    writeFile(sitemapXmlPublicPath, sitemap, 'utf8'),
  ]);
}

/** Builds and writes every generated content module, search index, Markdown, and crawler asset. */
export async function emitContent(): Promise<{
  content: ContentModule;
  index: SearchIndex;
  warnings: readonly string[];
}> {
  const { content, pageMarkdowns, errorMarkdowns, apiMarkdowns, warnings } = await buildContent();
  const index = buildSearchIndex(content);
  await Promise.all([
    writeContentModule(content),
    writePageMarkdownFiles(pageMarkdowns),
    writeErrorMarkdownFiles(errorMarkdowns),
    writeApiMarkdownFiles(apiMarkdowns),
    writeSearchIndex(index),
    writeLlmsTxt(buildLlmsTxt(content)),
    writeLlmsFullTxt(buildLlmsFullTxt(content, pageMarkdowns, errorMarkdowns, apiMarkdowns)),
    writeCrawlerFiles(buildRobotsTxt(), buildSitemapXml(content)),
    stageBrandAssets(),
  ]);
  return { content, index, warnings };
}

/** The CLI the `content` moon task runs. */
async function main(): Promise<void> {
  const { content, index, warnings } = await emitContent();
  const pages = content.pages.length;
  const proofs = content.pages.reduce((total, page) => total + page.proofs.length, 0);
  const headings = content.pages.reduce((total, page) => total + page.headings.length, 0);
  console.log(
    `content: ${pages} pages, ${content.errorCodes.length} error codes, ${content.apiPackages.length} API packages, ` +
      `${headings} headings, ${proofs} proofs, ${index.entries.length} search entries → ${relative(repoRoot, contentModulePath)}`,
  );
  for (const warning of warnings) {
    console.warn(`content: warning: ${warning}`);
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
