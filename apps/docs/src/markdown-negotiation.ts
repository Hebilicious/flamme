/**
 * Pure HTTP content-negotiation helpers shared by the Cloudflare Worker (`src/worker.ts`) and the
 * local static server (`scripts/serve.ts`).
 */

interface MediaRange {
  readonly type: string;
  readonly q: number;
}

/** Parses an HTTP `Accept` header into media types and quality weights (RFC 9110 §12.5.1). */
function parseAccept(header: string): MediaRange[] {
  const ranges: MediaRange[] = [];
  for (const part of header.split(',')) {
    const trimmed = part.trim();
    if (trimmed === '') continue;
    const segments = trimmed.split(';').map((segment) => segment.trim());
    const type = (segments[0] ?? '').toLowerCase();
    if (type === '') continue;
    let q = 1;
    for (const param of segments.slice(1)) {
      const match = /^q\s*=\s*([0-9.]+)$/i.exec(param);
      if (match?.[1] !== undefined) {
        const parsed = Number(match[1]);
        q = Number.isFinite(parsed) ? Math.max(0, Math.min(1, parsed)) : 0;
      }
    }
    ranges.push({ type, q });
  }
  return ranges;
}

/**
 * `true` when the caller explicitly asks for Markdown (`text/markdown` or `text/x-markdown`) with a
 * positive quality weight at least as high as `text/html`. Wildcard media ranges return `false` so
 * ordinary browsers and generic HTTP probes keep receiving HTML by default.
 */
export function prefersMarkdown(accept: string | null | undefined): boolean {
  if (accept === null || accept === undefined || accept.trim() === '') {
    return false;
  }
  const ranges = parseAccept(accept);
  let markdownQ = -1;
  let htmlQ = -1;
  for (const range of ranges) {
    if (range.type === 'text/markdown' || range.type === 'text/x-markdown') {
      markdownQ = Math.max(markdownQ, range.q);
    } else if (range.type === 'text/html' || range.type === 'application/xhtml+xml') {
      htmlQ = Math.max(htmlQ, range.q);
    }
  }
  if (markdownQ <= 0) {
    return false;
  }
  return htmlQ < 0 || markdownQ >= htmlQ;
}

/**
 * Maps a negotiable documentation route path to its static Markdown asset path, or `null` when the
 * pathname is not a documentation route (for example static assets, `/api/*`, or paths that already
 * carry a file extension).
 */
export function markdownPathFor(pathname: string): string | null {
  if (pathname === '/' || pathname === '') {
    return '/index.md';
  }
  const normalized = pathname.replace(/\/+$/, '');
  if (normalized === '' || normalized === '/api' || normalized.startsWith('/api/')) {
    return null;
  }
  const segments = normalized.slice(1).split('/');
  if (segments.some((segment) => segment === '' || segment.includes('.'))) {
    return null;
  }
  if (segments.length === 1) {
    return `/${segments[0]}.md`;
  }
  if (segments.length === 2 && segments[0] === 'errors') {
    return `/errors/${segments[1]}.md`;
  }
  if (segments.length === 2 && segments[0] === 'api-reference') {
    return `/api-reference/${segments[1]}.md`;
  }
  return null;
}

/** Appends a header token to `Vary` without duplicating an existing entry. */
export function appendVary(headers: Headers, token: string): void {
  const current = headers.get('vary');
  if (current === null || current.trim() === '') {
    headers.set('vary', token);
    return;
  }
  const existing = current
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);
  if (!existing.includes(token.toLowerCase())) {
    headers.set('vary', `${current}, ${token}`);
  }
}
