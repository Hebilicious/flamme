/**
 * The one table of site facts both the config and the post-build checks read.
 *
 * `config.ts` is loaded by VitePress through esbuild, which can import a plain `.mjs`; the
 * checks script is plain Node. Keeping the page list in one place is what lets `checks.mjs`
 * assert that every markdown page in `docs/` is either rendered or explicitly excluded, and it
 * is what makes the sidebar mirror the previous site's information architecture.
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const docsDir = resolve(here, '..');
export const repoRoot = resolve(docsDir, '..');

const rootPackage = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8'));

export const SITE = {
  name: 'Flamme',
  version: rootPackage.version,
  tagline: 'GraphQL for Vue',
  description:
    'A compiler-first, fragment-first GraphQL client for Vue. Documents compile to typed artifacts; components read them through a normalized cache.',
  repo: 'https://github.com/flamme-graphql/flamme',
};

/**
 * Every page of the site, in previous/next reading order.
 *
 * `file` is relative to `docs/`. `group` is the sidebar heading the page sits under and `order`
 * is its position inside that group, so the sidebar can read concepts-first while the pager
 * still walks the reader from install to tutorial to guides.
 */
export const PAGES = [
  { file: 'index.md', nav: 'Overview', group: 'Start here', order: 1, hero: true },
  { file: 'getting-started.md', nav: 'Getting started', group: 'Start here', order: 2 },
  { file: 'fragments.md', nav: 'Fragments', group: 'Core concepts', order: 1 },
  { file: 'cache.md', nav: 'Cache', group: 'Core concepts', order: 2 },
  { file: 'directives.md', nav: 'Directives', group: 'Core concepts', order: 3 },
  { file: 'tutorial-pokedex.md', nav: 'Pokedex tutorial', group: 'Guides', order: 1 },
  { file: 'routing.md', nav: 'Routing and route loaders', group: 'Guides', order: 2 },
  { file: 'router.md', nav: 'Router integration (explicit API)', group: 'Guides', order: 3 },
  { file: 'ssr.md', nav: 'Server rendering', group: 'Guides', order: 4 },
  { file: 'errors.md', nav: 'Errors', group: 'Operating', order: 1 },
  { file: 'agents-and-ci.md', nav: 'For agents and CI', group: 'Operating', order: 2 },
  { file: 'api-reference.md', nav: 'API reference', group: 'Operating', order: 3 },
  { file: 'limitations.md', nav: 'Limitations', group: 'Operating', order: 4 },
  { file: 'switch-demo.md', nav: 'Syntax switch', group: 'Operating', order: 5 },
];

/** Pages in `docs/` that are deliberately not part of the site. */
/**
 * Markdown under `docs/` that is not a user-facing page: the internal execution
 * plan, and the authoring notes for the site itself (`docs/site/README.md`
 * shows the `::: diagram` syntax, which the figure plugin would try to resolve).
 */
export const UNRENDERED = new Set(['plan.md', 'site/README.md']);

/**
 * Markdown files that are not pages: the repository README stays at the root, and the VitePress
 * plugin sources are `.mjs`. `srcExclude` also keeps `plan.md` out of the build.
 */
export const SRC_EXCLUDE = [...UNRENDERED];

/** The window title and the `<meta name="description">` for one page. */
export function pageTitle(page) {
  return page.hero ? `${SITE.name} · ${SITE.tagline}` : `${page.nav} · ${SITE.name}`;
}

export function pageDescription(page) {
  return page.hero ? SITE.description : `${page.nav} - ${SITE.name} documentation`;
}
