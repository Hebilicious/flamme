/**
 * Where the module meets Nuxt's pages: the compiler plugin that points Flamme's routing at Nuxt's
 * pages directory, and the page key stamped on every record Nuxt generates.
 */
import type { FlammeConfig } from '@flamme-graphql/core';
import type { NuxtPage } from 'nuxt/schema';
import { describe, expect, it } from 'vitest';

import { nuxtRoutingPlugin, stampPages } from '../src/pages.js';

describe('the Nuxt routing plugin', () => {
  it('points routing at the pages and layouts directories with Nuxt’s conventions and keeps the rest', async () => {
    const plugin = nuxtRoutingPlugin('app/pages', 'app/layouts');
    const config: FlammeConfig = {
      schemaPath: './schema.graphql',
      routing: { loaders: 'background' },
    };
    expect(plugin.name).toBe('flamme:nuxt');
    await expect(Promise.resolve(plugin.config?.(config))).resolves.toEqual({
      schemaPath: './schema.graphql',
      routing: {
        loaders: 'background',
        pagesDir: 'app/pages',
        layoutsDir: 'app/layouts',
        convention: 'nuxt',
      },
    });
  });
});

describe('stamping the page records', () => {
  it('stamps every page under the pages directory with its key, children included', () => {
    const pages: NuxtPage[] = [
      {
        path: '/generation',
        file: '/app/app/pages/generation.vue',
        meta: { layout: 'wide' },
        children: [{ path: ':gen()', file: '/app/app/pages/generation/[gen].vue' }],
      },
      { path: '/dashboard', file: '/app/app/pages/dashboard.tsx' },
      { path: '/external', file: '/app/layers/base/pages/external.vue' },
      { path: '/redirect' },
    ];
    stampPages(pages, '/app/app/pages');
    expect(pages[0]?.meta).toEqual({ layout: 'wide', flammePage: 'generation.vue' });
    expect(pages[0]?.children?.[0]?.meta).toEqual({ flammePage: 'generation/[gen].vue' });
    expect(pages[1]?.meta).toEqual({ flammePage: 'dashboard.tsx' });
    expect(pages[2]?.meta).toBeUndefined();
    expect(pages[3]?.meta).toBeUndefined();
  });
});
