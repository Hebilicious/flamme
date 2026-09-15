/**
 * The site facts the documentation app publishes.
 *
 * This module used to be the retired VitePress site's table (`docs/.vitepress/site.mjs`), read across
 * the repository boundary. The cutover left the site facts here and dropped the page table: every page
 * now comes from `apps/docs/content/**`, where the front matter carries the title, the group, the
 * order and the slug, so there is no second list of pages to keep in step.
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
/** `apps/docs`. */
export const appDir = resolve(here, '..');
/** The repository root, whose `package.json` carries the released version. */
export const repoRoot = resolve(appDir, '../..');

const rootPackage = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8'));

export const SITE = {
  name: 'Flamme',
  version: rootPackage.version,
  tagline: 'GraphQL for Vue',
  description:
    'A compiler-first, fragment-first GraphQL client for Vue. Documents compile to typed artifacts; components read them through a normalized cache.',
  repo: 'https://github.com/flamme-graphql/flamme',
};
