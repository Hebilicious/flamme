/**
 * The CMS API: two pages, served from the same `schema/cms.graphql` the layout document was compiled
 * against.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildSchema } from 'graphql';

import { createGraphqlHandler, type GraphqlHandler } from './handler.js';

/** One page, in the shape the SDL declares. */
interface Page {
  readonly slug: string;
  readonly title: string;
  readonly intro: string;
}

/** The CMS's pages, keyed by slug. */
const pages = new Map<string, Page>([
  [
    'home',
    {
      slug: 'home',
      title: 'Flamme Storefront',
      intro: 'A shop endpoint and a CMS endpoint, read by one screen.',
    },
  ],
  [
    'about',
    {
      slug: 'about',
      title: 'About the storefront',
      intro: 'Two clients, two schemas, one navigation.',
    },
  ],
]);

/** The shipped SDL, read from the file the compiler validates against. */
export const cmsSchemaSdl = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'schema', 'cms.graphql'),
  'utf8',
);

/** The CMS schema. Built once per process, so the pages live as long as the dev server does. */
export const cmsSchema = buildSchema(cmsSchemaSdl);

/** The CMS's resolvers: one root field, so one entry. */
export const cmsRoot = {
  page: (args: { readonly slug: string }): Page | null => pages.get(args.slug) ?? null,
};

/** The endpoint `vite.config.ts` mounts at `/graphql/cms`. */
export const cmsHandler: GraphqlHandler = createGraphqlHandler(cmsSchema, cmsRoot);
