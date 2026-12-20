/**
 * The content model the markdown pipeline produces and the app reads through Flamme.
 *
 * This module is hand-written and `scripts/build-content.ts` writes a value of {@link ContentModule}
 * to `.content/content.ts`; `src/content.ts` re-exports it. The schema (`schema.graphql`) mirrors
 * these shapes field by field, so a page's markdown becomes a GraphQL object the local transport can
 * resolve: the content model is the data source, not a second source of truth.
 *
 * Every object carries the key field its type is configured with in `flamme.config.ts` (`slug` for a
 * page or a nav entry, `id` for a heading or a proof), so the normalized cache can key it. The
 * `__typename` fields are what the compiler's injected `__typename` selections resolve to.
 */

/** One page as a navigation entry: the sidebar and the pager. */
export interface NavItemContent {
  readonly __typename: 'NavItem';
  readonly title: string;
  readonly slug: string;
  readonly path: string;
  readonly group: string;
}

/** One sidebar section: a group of pages in reading order. */
export interface NavSectionContent {
  readonly __typename: 'NavSection';
  readonly title: string;
  readonly slug: string;
  readonly items: readonly NavItemContent[];
}

/**
 * One page that links to another.
 *
 * Derived rather than authored: the transport resolves `backlinks(slug:)` by reading the anchors out
 * of the pages' rendered HTML, so there is no second list of links to keep in step with the prose.
 */
export interface BacklinkContent {
  readonly __typename: 'Backlink';
  readonly title: string;
  readonly slug: string;
  readonly path: string;
}

/** The site-wide facts the header, the nav and the footer read. */
export interface SiteContent {
  readonly __typename: 'Site';
  readonly name: string;
  readonly tagline: string;
  readonly description: string;
  readonly repo: string;
  readonly nav: readonly NavSectionContent[];
}

/** One heading of a page, for the outline. */
export interface HeadingContent {
  readonly __typename: 'Heading';
  readonly id: string;
  readonly text: string;
  readonly depth: number;
}

/**
 * One proof block: a claim, the check that decides it, and what the reader should observe.
 *
 * `check` names a function in `src/proofs/registry.ts`. The page's proof panel runs it in the
 * browser; `test/checks.test.ts` runs the same function in CI. A name with no entry in the registry
 * is a failure of the content, and `test/content.test.ts` asserts that one cannot ship.
 */
export interface ProofContent {
  readonly __typename: 'Proof';
  readonly id: string;
  readonly claim: string;
  readonly check: string;
  readonly expected: string;
}

/** One page of the site, rendered from its markdown source. */
export interface PageContent {
  readonly __typename: 'DocPage';
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  readonly group: string;
  readonly order: number;
  /** The page body, rendered to HTML at build time: no markdown runtime reaches the browser. */
  readonly html: string;
  readonly headings: readonly HeadingContent[];
  readonly proofs: readonly ProofContent[];
  readonly prev: NavItemContent | null;
  readonly next: NavItemContent | null;
  /** Where the markdown came from, relative to the repository root. Provenance, not content. */
  readonly source: string;
}

/** One adjacent error code link in the per-code pager. */
export interface ErrorCodeNavContent {
  readonly __typename: 'ErrorCodeNav';
  readonly code: string;
  readonly title: string;
  readonly path: string;
}

/** One error code page, rendered from `content/errors/<CODE>.md`. */
export interface ErrorCodeContent {
  readonly __typename: 'ErrorCode';
  readonly code: string;
  readonly title: string;
  readonly group: string;
  readonly channel: string;
  readonly label: string;
  /** The rendered article body HTML (message templates, explanation, fields, hints). */
  readonly html: string;
  /** The static plain-Markdown endpoint served for agents (`/errors/<CODE>.md`). */
  readonly markdownPath: string;
  readonly prev: ErrorCodeNavContent | null;
  readonly next: ErrorCodeNavContent | null;
}

/** One adjacent API package link in the per-package pager. */
export interface ApiPackageNavContent {
  readonly __typename: 'ApiPackageNav';
  readonly slug: string;
  readonly packageName: string;
  readonly path: string;
  readonly exports: number;
}

/** One package API reference page, rendered from `content/api-reference/<slug>.md`. */
export interface ApiPackageContent {
  readonly __typename: 'ApiPackage';
  readonly slug: string;
  readonly packageName: string;
  readonly subpaths: readonly string[];
  readonly exports: number;
  readonly summary: string;
  readonly html: string;
  readonly headings: readonly HeadingContent[];
  readonly markdownPath: string;
  readonly prev: ApiPackageNavContent | null;
  readonly next: ApiPackageNavContent | null;
}

/** The whole generated module. */
export interface ContentModule {
  readonly site: SiteContent;
  readonly pages: readonly PageContent[];
  readonly errorCodes: readonly ErrorCodeContent[];
  readonly apiPackages: readonly ApiPackageContent[];
}
