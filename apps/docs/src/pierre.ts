/**
 * Browser and SSR syntax highlighting through `@pierre/highlights`.
 *
 * Uses lightweight per-language WASM modules (`graphql`, `typescript`, `vue`, `json`),
 * embeds real `graphql` tokenization inside `<fragment lang="graphql">` / `<fragment lang="gql">`
 * Vue SFC blocks, and splices Twoslash hover spans (`data-twoslash-type` / `data-twoslash-docs`)
 * directly onto `codeToTokens` UTF-16 offsets so homepage studios share the exact same hover
 * popover UX as build-time documentation pages.
 */

import {
  createHighlighter,
  type RegisteredHighlighter,
  type ThemedToken,
} from '@pierre/highlights/core';
import graphqlLang from '@pierre/highlights/langs/graphql';
import jsonLang from '@pierre/highlights/langs/json';
import typescriptLang from '@pierre/highlights/langs/typescript';
import vueLang from '@pierre/highlights/langs/vue';
import { pierreDark, pierreLight } from '@pierre/highlights/themes';

/** Supported studio code languages. */
export type StudioLang = 'graphql' | 'typescript' | 'vue' | 'json';

/** One hover annotation for interactive studio code blocks. */
export interface StudioHover {
  /** Exact symbol text to match (or optional when `start`/`end` are provided). */
  readonly text?: string;
  /** Optional explicit UTF-16 start offset in the source. */
  readonly start?: number;
  /** Optional explicit UTF-16 end offset in the source. */
  readonly end?: number;
  /** TypeScript or GraphQL signature displayed in the floating Twoslash popover. */
  readonly type: string;
  /** Optional concise documentation sentence displayed below the signature. */
  readonly docs?: string;
}

interface ResolvedHover {
  readonly start: number;
  readonly end: number;
  readonly type: string;
  readonly docs?: string;
}

const STUDIO_DIRECTIVES = new Map<string, { readonly sig: string; readonly docs: string }>([
  [
    'paginate',
    {
      sig: 'directive @paginate(mode: PaginateMode, name: String) on FIELD',
      docs: 'Enables cursor or offset pagination and generates a typed refetch companion query.',
    },
  ],
  [
    'list',
    {
      sig: 'directive @list(name: String!, connection: Boolean) on FIELD',
      docs: 'Registers a list so mutations can insert, remove, or toggle items declaratively.',
    },
  ],
  [
    'loading',
    {
      sig: 'directive @loading(count: Int, cascade: Boolean) on QUERY | MUTATION | SUBSCRIPTION | FIELD | FRAGMENT_DEFINITION | FRAGMENT_SPREAD',
      docs: 'Synthesizes a typed LoadingType skeleton frame for stable loading states.',
    },
  ],
  [
    'required',
    {
      sig: 'directive @required on FIELD | FRAGMENT_SPREAD',
      docs: 'Tightens a nullable GraphQL field in the generated TypeScript type.',
    },
  ],
  [
    'as',
    {
      sig: 'directive @as(name: String!) on FRAGMENT_SPREAD',
      docs: 'Aliases a fragment spread reference under a distinct key.',
    },
  ],
  [
    'cache',
    {
      sig: 'directive @cache(policy: CachePolicy, partial: Boolean) on QUERY | MUTATION | SUBSCRIPTION',
      docs: 'Sets the cache policy and partial-read behavior on an operation.',
    },
  ],
  [
    'mask_disable',
    {
      sig: 'directive @mask_disable on FRAGMENT_SPREAD',
      docs: 'Disables fragment masking on a spread so its fields become visible on the parent.',
    },
  ],
  [
    'mask_enable',
    {
      sig: 'directive @mask_enable on FRAGMENT_SPREAD',
      docs: 'Enables fragment masking on a spread even when defaultFragmentMasking is disabled.',
    },
  ],
]);

let instance: RegisteredHighlighter | null = null;
let loading: Promise<RegisteredHighlighter> | null = null;

/** Initializes the lightweight Pierre highlighter once and caches the instance. */
export function loadPierreHighlighter(): Promise<RegisteredHighlighter> {
  if (instance !== null) return Promise.resolve(instance);
  loading ??= createHighlighter({
    langs: [graphqlLang, typescriptLang, vueLang, jsonLang],
    themes: [pierreLight, pierreDark],
  }).then((ready) => {
    instance = ready;
    return ready;
  });
  return loading;
}

/** Synchronously returns the cached highlighter when already initialized, or `null`. */
export function pierreHighlighterSync(): RegisteredHighlighter | null {
  return instance;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function styleAttr(htmlStyle: Readonly<Record<string, string>> | undefined): string {
  if (htmlStyle === undefined) return '';
  const parts = Object.entries(htmlStyle).map(([k, v]) => `${k}:${v}`);
  return parts.length === 0 ? '' : ` style="${escapeHtml(parts.join(';'))}"`;
}

/** Extracts automatic GraphQL directive, fragment, spread, and operation hovers for a GraphQL slice. */
function collectGraphqlHovers(gqlCode: string, baseOffset: number): ResolvedHover[] {
  const out: ResolvedHover[] = [];
  for (const match of gqlCode.matchAll(/@([A-Za-z_][A-Za-z0-9_]*)/gu)) {
    const name = match[1];
    if (name === undefined || match.index === undefined) continue;
    const entry = STUDIO_DIRECTIVES.get(name);
    if (entry === undefined) continue;
    out.push({
      start: baseOffset + match.index,
      end: baseOffset + match.index + match[0].length,
      type: entry.sig,
      docs: entry.docs,
    });
  }
  for (const match of gqlCode.matchAll(
    /\bfragment\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:\([^)]*\)\s*)?on\s+([A-Za-z_][A-Za-z0-9_]*)/gu,
  )) {
    const name = match[1];
    const owner = match[2];
    if (name === undefined || owner === undefined || match.index === undefined) continue;
    const nameOffset = match[0].indexOf(name);
    out.push({
      start: baseOffset + match.index + nameOffset,
      end: baseOffset + match.index + nameOffset + name.length,
      type: `fragment ${name} on ${owner} -> Artifact<'fragment', ${name}$data, never, ${name}$key>`,
      docs: `Masked fragment contract owned by its Vue component on GraphQL type ${owner}.`,
    });
  }
  for (const match of gqlCode.matchAll(/\.\.\.([A-Za-z_][A-Za-z0-9_]*)/gu)) {
    const name = match[1];
    if (name === undefined || name === 'on' || match.index === undefined) continue;
    out.push({
      start: baseOffset + match.index + 3,
      end: baseOffset + match.index + 3 + name.length,
      type: `spread ...${name} -> " $fragments": { readonly ${name}: FragmentRef }`,
      docs: `Masked fragment spread; child fields are fetched in the parent request and hidden behind ${name}$key.`,
    });
  }
  for (const match of gqlCode.matchAll(
    /\b(query|mutation|subscription)\s+([A-Za-z_][A-Za-z0-9_]*)/gu,
  )) {
    const kind = match[1];
    const name = match[2];
    if (kind === undefined || name === undefined || match.index === undefined) continue;
    const nameOffset = match[0].indexOf(name);
    out.push({
      start: baseOffset + match.index + nameOffset,
      end: baseOffset + match.index + nameOffset + name.length,
      type: `${kind} ${name} -> Artifact<'${kind}', ${name}$result, ${name}$input, never>`,
      docs: `Compiled GraphQL ${kind} artifact typed directly by @flamme-graphql/content-mapper.`,
    });
  }
  return out;
}

/** Resolves explicit studio hovers and automatic GraphQL hovers into sorted, non-overlapping spans. */
function resolveHovers(
  source: string,
  lang: StudioLang,
  explicit: readonly StudioHover[] | undefined,
): ResolvedHover[] {
  const all: ResolvedHover[] = [];
  if (explicit !== undefined) {
    for (const item of explicit) {
      if (item.start !== undefined && item.end !== undefined) {
        all.push({
          start: item.start,
          end: item.end,
          type: item.type,
          ...(item.docs === undefined ? {} : { docs: item.docs }),
        });
        continue;
      }
      if (item.text === undefined || item.text.length === 0) continue;
      const escaped = item.text.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&');
      const boundary = /^[A-Za-z0-9_$]+$/u.test(item.text);
      const pattern = new RegExp(boundary ? `\\b${escaped}\\b` : escaped, 'gu');
      for (const match of source.matchAll(pattern)) {
        if (match.index === undefined) continue;
        all.push({
          start: match.index,
          end: match.index + match[0].length,
          type: item.type,
          ...(item.docs === undefined ? {} : { docs: item.docs }),
        });
      }
    }
  }
  if (lang === 'graphql') {
    all.push(...collectGraphqlHovers(source, 0));
  } else if (lang === 'vue') {
    for (const match of source.matchAll(/<fragment\b[^>]*>([\s\S]*?)<\/fragment>/gu)) {
      const inner = match[1];
      if (inner === undefined || match.index === undefined) continue;
      const innerStart = match.index + match[0].indexOf('>') + 1;
      all.push(...collectGraphqlHovers(inner, innerStart));
    }
  }
  const sorted = all.toSorted((a, b) => a.start - b.start || b.end - a.end);
  const deduped: ResolvedHover[] = [];
  let lastEnd = -1;
  for (const h of sorted) {
    if (h.start < lastEnd || h.end <= h.start) continue;
    deduped.push(h);
    lastEnd = h.end;
  }
  return deduped;
}

/**
 * Replaces the uncolored tokens inside `<fragment lang="graphql">` / `<fragment lang="gql">`
 * blocks of a Vue SFC with real GraphQL tokens from Pierre's `graphql` grammar.
 */
function spliceVueFragmentGraphqlTokens(
  source: string,
  baseLines: readonly (readonly ThemedToken[])[],
  tokenizeGraphql: (code: string) => readonly (readonly ThemedToken[])[],
): readonly (readonly ThemedToken[])[] {
  const ranges: { readonly start: number; readonly end: number; readonly tokens: ThemedToken[] }[] =
    [];
  for (const match of source.matchAll(
    /<fragment(?:\s+lang=["'](?:graphql|gql)["'])?[^>]*>([\s\S]*?)<\/fragment>/gu,
  )) {
    const inner = match[1];
    if (inner === undefined || match.index === undefined || inner.length === 0) continue;
    const openEnd = match.index + match[0].indexOf('>') + 1;
    const gqlLines = tokenizeGraphql(inner);
    const flat: ThemedToken[] = [];
    for (const line of gqlLines) {
      for (const tok of line) {
        flat.push({ ...tok, offset: openEnd + tok.offset });
      }
    }
    ranges.push({ start: openEnd, end: openEnd + inner.length, tokens: flat });
  }
  if (ranges.length === 0) {
    return baseLines;
  }

  let lineOffset = 0;
  const lineBounds = source.split('\n').map((line) => {
    const start = lineOffset;
    const end = start + line.length;
    lineOffset = end + 1;
    return { start, end };
  });

  return baseLines.map((lineTokens, idx) => {
    const bounds = lineBounds[idx];
    if (bounds === undefined) return lineTokens;
    const overlapping = ranges.find((r) => bounds.end > r.start && bounds.start < r.end);
    if (overlapping === undefined) return lineTokens;

    const merged: ThemedToken[] = [];
    for (const tok of lineTokens) {
      const tokEnd = tok.offset + tok.content.length;
      if (tokEnd <= overlapping.start || tok.offset >= overlapping.end) {
        merged.push(tok);
      } else {
        if (tok.offset < overlapping.start) {
          merged.push({
            ...tok,
            content: tok.content.slice(0, overlapping.start - tok.offset),
          });
        }
        if (tokEnd > overlapping.end) {
          merged.push({
            ...tok,
            offset: overlapping.end,
            content: tok.content.slice(overlapping.end - tok.offset),
          });
        }
      }
    }
    for (const gqlTok of overlapping.tokens) {
      const gEnd = gqlTok.offset + gqlTok.content.length;
      if (gqlTok.offset >= bounds.start && gEnd <= bounds.end) {
        merged.push(gqlTok);
      }
    }
    return merged.toSorted((a, b) => a.offset - b.offset);
  });
}

/** Highlights one studio snippet with Pierre's dual themes, embedded `<fragment>` GraphQL colors, and Twoslash hovers. */
export function renderPierreHtml(
  highlighter: RegisteredHighlighter,
  source: string,
  lang: StudioLang,
  hovers?: readonly StudioHover[],
): string {
  const tokenized = highlighter.codeToTokens(source, {
    lang,
    themes: { light: pierreLight, dark: pierreDark },
    defaultColor: false,
  });
  const tokenLines =
    lang === 'vue' && source.includes('<fragment')
      ? spliceVueFragmentGraphqlTokens(
          source,
          tokenized.tokens,
          (inner) =>
            highlighter.codeToTokens(inner, {
              lang: 'graphql',
              themes: { light: pierreLight, dark: pierreDark },
              defaultColor: false,
            }).tokens,
        )
      : tokenized.tokens;

  const resolvedHovers = resolveHovers(source, lang, hovers);
  let hoverIdx = 0;
  const renderedLines: string[] = [];

  for (const lineTokens of tokenLines) {
    let lineHtml = '';
    for (const token of lineTokens) {
      const tokStart = token.offset;
      const tokEnd = tokStart + token.content.length;
      const style = styleAttr(token.htmlStyle);

      while (hoverIdx < resolvedHovers.length && (resolvedHovers[hoverIdx]?.end ?? 0) <= tokStart) {
        hoverIdx += 1;
      }

      let cursor = tokStart;
      let scan = hoverIdx;
      while (cursor < tokEnd) {
        const hover = resolvedHovers[scan];
        if (hover === undefined || hover.start >= tokEnd) {
          const slice = token.content.slice(cursor - tokStart);
          lineHtml +=
            style.length > 0 ? `<span${style}>${escapeHtml(slice)}</span>` : escapeHtml(slice);
          break;
        }
        if (hover.start > cursor) {
          const before = token.content.slice(cursor - tokStart, hover.start - tokStart);
          lineHtml +=
            style.length > 0 ? `<span${style}>${escapeHtml(before)}</span>` : escapeHtml(before);
          cursor = hover.start;
        }
        const sliceEnd = Math.min(tokEnd, hover.end);
        const inside = token.content.slice(cursor - tokStart, sliceEnd - tokStart);
        const inner =
          style.length > 0 ? `<span${style}>${escapeHtml(inside)}</span>` : escapeHtml(inside);
        const docsAttr =
          hover.docs === undefined ? '' : ` data-twoslash-docs="${escapeHtml(hover.docs)}"`;
        lineHtml += `<span class="twoslash-hover" tabindex="0" data-twoslash-type="${escapeHtml(hover.type)}"${docsAttr}>${inner}</span>`;
        cursor = sliceEnd;
        if (cursor >= hover.end) {
          scan += 1;
        }
      }
    }
    renderedLines.push(lineHtml);
  }

  const rootStyle = tokenized.rootStyle ? ` style="${escapeHtml(tokenized.rootStyle)}"` : '';
  const cls = resolvedHovers.length > 0 ? 'highlights pierre-twoslash' : 'highlights';
  return `<pre class="${cls}"${rootStyle} tabindex="0"><code>${renderedLines.join('\n')}</code></pre>`;
}
