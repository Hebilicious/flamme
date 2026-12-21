/**
 * Shared HTML escaping and `<fragment lang="graphql">` token splicing helpers used by both
 * build-time Twoslash (`apps/docs/scripts/twoslash.ts`) and browser studio highlighting
 * (`apps/docs/src/pierre.ts`).
 */

import type { ThemedToken } from '@pierre/highlights/core';

/**
 * Matches `<fragment>` SFC blocks with no `lang` attribute or `lang="graphql"` / `lang="gql"`,
 * rejecting unrelated languages such as `<fragment lang="other">`.
 */
export const VUE_FRAGMENT_BLOCK_RE =
  /<fragment(?=\s|>)(?![^>]*\blang\s*=\s*["'](?!(?:graphql|gql)["']))[^>]*>([\s\S]*?)<\/fragment>/giu;

/** Escapes HTML special characters for safe interpolation inside text and attribute values. */
export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Formats a Pierre token `htmlStyle` map as a leading-space HTML `style="..."` attribute. */
export function styleAttr(htmlStyle: Readonly<Record<string, string>> | undefined): string {
  if (htmlStyle === undefined) return '';
  const parts = Object.entries(htmlStyle).map(([k, v]) => `${k}:${v}`);
  return parts.length === 0 ? '' : ` style="${escapeHtml(parts.join(';'))}"`;
}

/**
 * Replaces the uncolored tokens inside GraphQL `<fragment>` blocks of a Vue SFC with real
 * GraphQL tokens from Pierre's `graphql` grammar, preserving tags and code outside the block
 * even when multiple blocks or surrounding tags share a line.
 */
export function spliceVueFragmentGraphqlTokens(
  source: string,
  baseLines: readonly (readonly ThemedToken[])[],
  tokenizeGraphql: (code: string) => readonly (readonly ThemedToken[])[],
): readonly (readonly ThemedToken[])[] {
  const ranges: { readonly start: number; readonly end: number; readonly tokens: ThemedToken[] }[] =
    [];
  for (const match of source.matchAll(VUE_FRAGMENT_BLOCK_RE)) {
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
    const overlapping = ranges.filter((r) => bounds.end > r.start && bounds.start < r.end);
    if (overlapping.length === 0) return lineTokens;

    let remaining: ThemedToken[] = [...lineTokens];
    for (const range of overlapping) {
      const next: ThemedToken[] = [];
      for (const tok of remaining) {
        const tokEnd = tok.offset + tok.content.length;
        if (tokEnd <= range.start || tok.offset >= range.end) {
          next.push(tok);
        } else {
          if (tok.offset < range.start) {
            next.push({
              ...tok,
              content: tok.content.slice(0, range.start - tok.offset),
            });
          }
          if (tokEnd > range.end) {
            next.push({
              ...tok,
              offset: range.end,
              content: tok.content.slice(range.end - tok.offset),
            });
          }
        }
      }
      remaining = next;
    }

    for (const range of overlapping) {
      for (const gqlTok of range.tokens) {
        const gEnd = gqlTok.offset + gqlTok.content.length;
        if (gEnd <= bounds.start || gqlTok.offset >= bounds.end) continue;
        const clampedStart = Math.max(gqlTok.offset, bounds.start);
        const clampedEnd = Math.min(gEnd, bounds.end);
        if (clampedEnd <= clampedStart) continue;
        remaining.push({
          ...gqlTok,
          offset: clampedStart,
          content: gqlTok.content.slice(clampedStart - gqlTok.offset, clampedEnd - gqlTok.offset),
        });
      }
    }

    return remaining.toSorted((a, b) => a.offset - b.offset);
  });
}
