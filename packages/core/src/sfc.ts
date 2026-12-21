/**
 * SFC analysis (`spec/spec.md` §4.3 step 2), reached through the `SfcAnalyzer`
 * interface so `@vizejs/native` can back it later. This module uses
 * `@vue/compiler-sfc`'s `parse()` and never `compileScript`: `parse()` gives
 * `innerLoc`-based offsets, which is exactly the offset basis §4.3 requires, and
 * it also does not populate `scriptAst`/`scriptSetupAst`.
 */

import { createRequire } from 'node:module';
import type * as VueCompiler from '@vue/compiler-sfc';

const require = createRequire(import.meta.url);
let compiler: typeof VueCompiler | undefined;

/** The 1-based position an SFC parse error points at, without asserting its shape. */
function sfcErrorPosition(error: unknown): { readonly line: number; readonly column: number } {
  if (typeof error !== 'object' || error === null || !('loc' in error)) {
    return { line: 1, column: 1 };
  }
  const loc = error.loc;
  if (typeof loc !== 'object' || loc === null || !('start' in loc)) {
    return { line: 1, column: 1 };
  }
  const start = loc.start;
  if (typeof start !== 'object' || start === null) {
    return { line: 1, column: 1 };
  }
  const line = 'line' in start ? start.line : undefined;
  const column = 'column' in start ? start.column : undefined;
  return {
    line: typeof line === 'number' ? line : 1,
    column: typeof column === 'number' ? column : 1,
  };
}

/** An SFC that does not parse, with the position of the offending tag (F6). */
export class SfcParseError extends Error {
  /** 1-based line of the offending tag in the `.vue` file. */
  readonly line: number;
  /** 1-based column of the offending tag in the `.vue` file. */
  readonly column: number;

  constructor(message: string, line: number, column: number) {
    super(message);
    this.name = 'SfcParseError';
    this.line = line;
    this.column = column;
  }
}

/** One `<script>`/`<script setup>` block, in the form the scanner needs. */
export interface SfcScriptBlock {
  /** Which block this is. */
  readonly kind: 'setup' | 'script';
  /** The script text, identical to `source.slice(loc.start.offset, loc.end.offset)`. */
  readonly content: string;
  /** Absolute offset of `content[0]` in the `.vue` file. */
  readonly offset: number;
  /** The block's language, from its `lang` attribute (`ts` when absent in the PoC). */
  readonly lang: 'js' | 'jsx' | 'ts' | 'tsx';
  /** Every attribute on the tag, normalized to `string | true`. */
  readonly attrs: Readonly<Record<string, string | true>>;
  /** The `src` attribute, when the block's content lives in another file. */
  readonly src?: string;
}

/** One `<fragment>` custom block carrying GraphQL fragment source. */
export interface SfcFragmentBlock {
  /** The GraphQL fragment source inside the block. */
  readonly content: string;
  /** Absolute offset of `content[0]` in the `.vue` file. */
  readonly offset: number;
  /** Absolute start offset of the opening `<fragment ...>` tag in the `.vue` file. */
  readonly tagStart: number;
  /** Absolute end offset past the closing `</fragment>` tag in the `.vue` file. */
  readonly tagEnd: number;
  /** The block's `lang` attribute, when present (`graphql` or `gql`). */
  readonly lang?: string;
}

/** Everything the scanner needs from one `.vue` file. */
export interface SfcAnalysis {
  /** Every script block that carries content, `<script setup>` first. */
  readonly scripts: readonly SfcScriptBlock[];
  /** Every `<fragment>` block with omitted, `graphql`, or `gql` language. */
  readonly fragments?: readonly SfcFragmentBlock[];
}

/** Which SFC analysis backend produced an `SfcAnalysis`. */
export type SfcAnalyzerName = 'vize' | 'vue-compiler-sfc';

/** The backend-neutral SFC analysis seam (`@flamme-graphql/core/sfc`). */
export interface SfcAnalyzer {
  /** Backend identifier, reported by the Vite plugin's analyzer choice. */
  readonly name: SfcAnalyzerName;
  /** Parses one SFC; `filename` is required and is used for diagnostics. */
  analyze(source: string, filename: string): SfcAnalysis;
}

function normalizeAttrs(
  attrs: Readonly<Record<string, string | true>>,
): Record<string, string | true> {
  const normalized: Record<string, string | true> = {};
  for (const [name, value] of Object.entries(attrs)) {
    normalized[name] = value === '' ? true : value;
  }
  return normalized;
}

function blockLang(attrs: Readonly<Record<string, string | true>>): 'js' | 'jsx' | 'ts' | 'tsx' {
  const lang = attrs['lang'];
  if (lang === 'ts' || lang === 'tsx' || lang === 'js' || lang === 'jsx') {
    return lang;
  }
  return 'js';
}

/** Locates the enclosing `<fragment ...>...</fragment>` tag bounds around a custom block's content. */
function fragmentTagRange(
  source: string,
  contentStart: number,
  contentEnd: number,
): { readonly tagStart: number; readonly tagEnd: number } {
  const openIdx = source.lastIndexOf('<fragment', contentStart);
  const tagStart = openIdx === -1 ? contentStart : openIdx;
  const closeIdx = source.indexOf('</fragment>', contentEnd);
  const tagEnd = closeIdx === -1 ? contentEnd : closeIdx + '</fragment>'.length;
  return { tagStart, tagEnd };
}

/**
 * Analyzes one SFC with `@vue/compiler-sfc`. `parse()` is called without the
 * `pad` option on purpose: with padding enabled `content` no longer starts at
 * `loc.start.offset` and every offset in this compiler would silently break
 * (`research/extraction-and-vite.md` A.2).
 *
 * Collects `<script>`/`<script setup>` blocks and GraphQL `<fragment>` custom
 * blocks (`lang="graphql"`, `lang="gql"`, or omitted `lang`).
 */
export function analyzeVueSfc(source: string, filename: string): SfcAnalysis {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Node require has no module-specific return type
  compiler ??= require('@vue/compiler-sfc') as typeof VueCompiler;
  const { descriptor, errors } = compiler.parse(source, { filename });
  if (errors.length > 0) {
    const first = errors[0];
    const at = sfcErrorPosition(first);
    throw new SfcParseError(first?.message ?? 'invalid SFC', at.line, at.column);
  }

  const scripts: SfcScriptBlock[] = [];
  const blocks = [descriptor.scriptSetup, descriptor.script];
  for (const block of blocks) {
    if (block === undefined || block === null) {
      continue;
    }
    const attrs = normalizeAttrs(block.attrs);
    const kind: 'setup' | 'script' = block === descriptor.scriptSetup ? 'setup' : 'script';
    scripts.push({
      kind,
      content: block.content,
      offset: block.loc.start.offset,
      lang: blockLang(attrs),
      attrs,
      ...(typeof attrs['src'] === 'string' ? { src: attrs['src'] } : {}),
    });
  }

  const fragments: SfcFragmentBlock[] = [];
  for (const custom of descriptor.customBlocks) {
    if (custom.type !== 'fragment') {
      continue;
    }
    const rawLang = custom.attrs['lang'];
    const lang = typeof rawLang === 'string' ? rawLang.trim().toLowerCase() : undefined;
    if (lang !== undefined && lang.length > 0 && lang !== 'graphql' && lang !== 'gql') {
      continue;
    }
    const { tagStart, tagEnd } = fragmentTagRange(
      source,
      custom.loc.start.offset,
      custom.loc.end.offset,
    );
    fragments.push({
      content: custom.content,
      offset: custom.loc.start.offset,
      tagStart,
      tagEnd,
      ...(lang !== undefined && lang.length > 0 ? { lang } : {}),
    });
  }

  return fragments.length > 0 ? { scripts, fragments } : { scripts };
}

/** The `@vue/compiler-sfc` backend of the `SfcAnalyzer` seam. */
export function createVueAnalyzer(): SfcAnalyzer {
  return { name: 'vue-compiler-sfc', analyze: analyzeVueSfc };
}
