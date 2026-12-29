/**
 * The two places the module meets Nuxt's pages: Flamme's routing is pointed at Nuxt's pages
 * directory with Nuxt's conventions, and each page record Nuxt generates is stamped with its page
 * key.
 */
import { relative } from 'node:path';

import type { NuxtPage } from 'nuxt/schema';

import { toPosix, type CompilerPlugin } from '@flamme-graphql/core';
import { PAGE_META_KEY } from '@flamme-graphql/router/codegen';

/**
 * The compiler plugin that points Flamme's routing at Nuxt's pages and layouts directories, with
 * Nuxt's file conventions (`*.page.{gql,ts}` and `*.layout.{gql,ts}`). It keeps every other
 * routing option the project configured (`loaders`, `compose`, `params`), which is why it is a
 * `config` hook rather than an override of the whole `routing`.
 */
export function nuxtRoutingPlugin(pagesDir: string, layoutsDir?: string): CompilerPlugin {
  return {
    name: 'flamme:nuxt',
    config: (config) => ({
      ...config,
      routing: {
        ...config.routing,
        pagesDir,
        ...(layoutsDir === undefined ? {} : { layoutsDir }),
        convention: 'nuxt',
      },
    }),
  };
}

/**
 * Stamps every page record that has Flamme loaders with its page key (`meta.flammePage`), so a
 * navigation finds the page's loaders before the page's component has loaded.
 */
export function stampPages(pages: NuxtPage[], pagesDir: string): void {
  for (const page of pages) {
    if (page.file !== undefined) {
      const key = toPosix(relative(pagesDir, page.file));
      if (!key.startsWith('..')) {
        page.meta = { ...page.meta, [PAGE_META_KEY]: key };
      }
    }
    if (page.children !== undefined) {
      stampPages(page.children, pagesDir);
    }
  }
}
