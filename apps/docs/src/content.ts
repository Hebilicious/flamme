/**
 * The typed content module, as the app sees it.
 *
 * `scripts/build-content.ts` writes `.content/content.ts` from the markdown in `content/**`; this
 * module is the one import every consumer uses, so nothing in `src/` names the generated path and
 * `src/content-model.ts` owns the shape. The `content` moon task and the `vite dev` content plugin
 * keep the generated file current, and it is gitignored.
 */
import { content } from '../.content/content.js';
import type {
  ApiPackageContent,
  ApiPackageNavContent,
  BacklinkContent,
  ContentModule,
  ErrorCodeContent,
  ErrorCodeNavContent,
  NavSectionContent,
  PageContent,
  ProofContent,
  SiteContent,
} from './content-model.js';

export type {
  ApiPackageContent,
  ApiPackageNavContent,
  BacklinkContent,
  ContentModule,
  ErrorCodeContent,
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

/** Every documented error code, in subsystem order. */
export const errorCodes: readonly ErrorCodeContent[] = content.errorCodes;

/** Every documented package API reference page, in canonical reading order. */
export const apiPackages: readonly ApiPackageContent[] = content.apiPackages;

const apiPackageMap: ReadonlyMap<string, ApiPackageContent> = new Map(
  content.apiPackages.map((entry) => [entry.slug.toLowerCase(), entry]),
);

/** One package API reference page by slug (case-insensitive), or `null`. */
export function apiPackageBySlug(slug: string): ApiPackageContent | null {
  return apiPackageMap.get(slug.trim().toLowerCase()) ?? null;
}

/** Package navigation items for the left sidebar under `/api-reference`. */
export const apiPackageNavItems: readonly ApiPackageNavContent[] = content.apiPackages.map(
  (entry) => ({
    __typename: 'ApiPackageNav',
    slug: entry.slug,
    packageName: entry.packageName,
    path: `/api-reference/${entry.slug}`,
    exports: entry.exports,
  }),
);

const errorCodeMap: ReadonlyMap<string, ErrorCodeContent> = new Map(
  content.errorCodes.map((entry) => [entry.code.toUpperCase(), entry]),
);

/** One error subsystem group, for the left sidebar and per-code sibling rail. */
export interface ErrorGroupNav {
  readonly title: string;
  readonly id: string;
  readonly href: string;
  readonly items: readonly ErrorCodeNavContent[];
}

/** The four error subsystems in display order, with their codes. */
export const errorGroups: readonly ErrorGroupNav[] = (() => {
  const byGroup = new Map<string, ErrorCodeNavContent[]>();
  for (const entry of content.errorCodes) {
    const navItem: ErrorCodeNavContent = {
      __typename: 'ErrorCodeNav',
      code: entry.code,
      title: entry.title,
      path: `/errors/${entry.code}`,
    };
    const bucket = byGroup.get(entry.group);
    if (bucket === undefined) {
      byGroup.set(entry.group, [navItem]);
    } else {
      bucket.push(navItem);
    }
  }
  return [...byGroup].map(([title, items]) => {
    const id = title.toLowerCase();
    return { title, id, href: `/errors#${id}`, items };
  });
})();

const errorGroupMap: ReadonlyMap<string, ErrorGroupNav> = new Map(
  errorGroups.map((group) => [group.title, group]),
);

/** One error subsystem by display title, or `null`. */
export function errorGroupByTitle(title: string): ErrorGroupNav | null {
  return errorGroupMap.get(title) ?? null;
}

/** One error code by code (case-insensitive), or `null`. */
export function errorCodeByCode(code: string): ErrorCodeContent | null {
  return errorCodeMap.get(code.trim().toUpperCase()) ?? null;
}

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

/** `true` when `html` holds an anchor to `path`, with or without a fragment. */
function linksTo(html: string, path: string): boolean {
  const escaped = path.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`<a\\s[^>]*href="${escaped}(?:#[^"]*)?"`).test(html);
}

/** The route each page is served at, by slug. The navigation carries the paths the app links to. */
function pathsBySlug(): ReadonlyMap<string, string> {
  return new Map(
    content.site.nav.flatMap((section) => section.items).map((item) => [item.slug, item.path]),
  );
}

/**
 * Every page whose prose links to `slug`, in reading order, and never the page itself. The local
 * transport's `backlinks(slug:)` resolver is this function.
 *
 * The links are read out of the rendered HTML rather than declared a second time: an anchor is what
 * the reader can follow, so an anchor is what counts. The page's own route is the target, which is
 * what keeps a link to `/` from matching a link to `/cache`.
 */
export function backlinksFor(slug: string): readonly BacklinkContent[] {
  const paths = pathsBySlug();
  const target = paths.get(slug);
  if (target === undefined) {
    return [];
  }
  return content.pages
    .filter((page) => page.slug !== slug && linksTo(page.html, target))
    .map(
      (page) =>
        ({
          __typename: 'Backlink',
          title: page.title,
          slug: page.slug,
          path: paths.get(page.slug) ?? `/${page.slug}`,
        }) satisfies BacklinkContent,
    );
}
