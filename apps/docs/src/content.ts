/**
 * The typed content module, as the app sees it.
 *
 * `scripts/build-content.ts` writes `.content/content.ts` from the markdown in `docs/**` and
 * `content/**`; this module is the one import every consumer uses, so nothing in `src/` names the
 * generated path and `src/content-model.ts` owns the shape. The `content` moon task and the `vite
 * dev` content plugin keep the generated file current, and it is gitignored.
 */
import { content } from '../.content/content.js';
import type {
  ContentModule,
  NavSectionContent,
  PageContent,
  ProofContent,
  SiteContent,
} from './content-model.js';

export type {
  ContentModule,
  HeadingContent,
  NavItemContent,
  NavSectionContent,
  PageContent,
  ProofContent,
  SiteContent,
} from './content-model.js';

/** The whole generated content: the site facts and every page, in reading order. */
export const docs: ContentModule = content;

/** The site-wide facts: name, tagline, repository and the navigation sections. */
export const site: SiteContent = content.site;

/** Every page, in reading order. */
export const pages: readonly PageContent[] = content.pages;

/** One page by slug, or `null`. The local transport's `page(slug:)` resolver is this function. */
export function pageBySlug(slug: string): PageContent | null {
  return content.pages.find((page) => page.slug === slug) ?? null;
}

/** Every proof the content declares, with the page that claims it. */
export function proofs(): readonly { readonly page: PageContent; readonly proof: ProofContent }[] {
  return content.pages.flatMap((page) => page.proofs.map((proof) => ({ page, proof })));
}

/** The sidebar sections, with their pages. */
export function navSections(): readonly NavSectionContent[] {
  return content.site.nav;
}
