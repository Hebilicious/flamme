/**
 * Per-route document head metadata (`<title>`, `<meta name="description">`, `<link rel="canonical">`)
 * derived directly from the generated content module.
 */

import { apiPackageBySlug, errorCodeByCode, pageBySlug, site as siteContent } from './content.js';

/** Canonical production origin of the documentation site. */
const CANONICAL_ORIGIN = 'https://flamme.hebilicious.workers.dev';

/** Resolved head metadata for one documentation route. */
interface HeadMeta {
  readonly title: string;
  readonly description: string;
  readonly canonical: string;
}

/** Resolves the title, description, and canonical URL for a route path. */
export function headFor(url: string): HeadMeta {
  const base = CANONICAL_ORIGIN;
  const pathname = url.split(/[?#]/, 1)[0] ?? '/';
  const clean = pathname.replace(/^\/+|\/+$/g, '');
  if (clean.startsWith('errors/')) {
    const code = clean.slice('errors/'.length);
    const entry = errorCodeByCode(code);
    if (entry !== null) {
      return {
        title: `${entry.code}: ${entry.title} · ${siteContent.name}`,
        description: `${entry.code} (${entry.group}, ${entry.label}): ${entry.title}`,
        canonical: `${base}/errors/${entry.code}`,
      };
    }
  }
  if (clean.startsWith('api-reference/')) {
    const slug = clean.slice('api-reference/'.length);
    const entry = apiPackageBySlug(slug);
    if (entry !== null) {
      return {
        title: `${entry.packageName} API · ${siteContent.name}`,
        description: `${entry.packageName}: ${entry.summary}`,
        canonical: `${base}/api-reference/${entry.slug}`,
      };
    }
  }
  const slug = clean === '' ? 'index' : clean;
  const page = pageBySlug(slug);
  if (page === null || slug === 'index') {
    return {
      title: `${siteContent.name} · ${siteContent.tagline}`,
      description: siteContent.description,
      canonical: `${base}/`,
    };
  }
  return {
    title: `${page.title} · ${siteContent.name}`,
    description: page.description || `${page.title} - ${siteContent.name} documentation`,
    canonical: `${base}/${page.slug}`,
  };
}

/** Synchronizes `document.title`, `<meta name="description">`, and `<link rel="canonical">` after client navigation. */
export function applyDocumentHead(url: string): void {
  if (typeof document === 'undefined') return;
  const meta = headFor(url);
  document.title = meta.title;
  const description = document.querySelector('meta[name="description"]');
  if (description !== null) {
    description.setAttribute('content', meta.description);
  }
  let canonical = document.querySelector('link[rel="canonical"]');
  if (canonical === null) {
    canonical = document.createElement('link');
    canonical.setAttribute('rel', 'canonical');
    document.head.append(canonical);
  }
  canonical.setAttribute('href', meta.canonical);
}
