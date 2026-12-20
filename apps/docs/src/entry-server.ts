/**
 * The SSR entry: one route, rendered to HTML plus the cache payload that makes hydration exact.
 *
 * `scripts/prerender.ts` imports the built form of this module and calls {@link render} once per
 * route, then writes `dist/index.html` and `dist/<slug>/index.html`. Each call builds its own client
 * and its own app, because a client is per request (§8.11): a shared one would leak one route's
 * records into the next route's `serialize()`, which is exactly the payload the next page ships.
 *
 * The client has a store, but a memory-backed one: persistence belongs to the browser, and a
 * server-side IndexedDB write would be a lie. It is not `local: false` because the chrome renders the
 * sync badge, and `useSyncStatus()` throws without a store - the same status the browser shows before
 * its first write, rendered from the same component, so hydration has nothing to reconcile.
 */

import { memoryAdapter } from '@flamme-graphql/local';
import { DataLoaderPlugin } from '@flamme-graphql/router';
import type { SerializedCache } from '@flamme-graphql/runtime';
import { createSSRApp, h } from 'vue';
import { RouterView, createMemoryHistory } from 'vue-router';
import { renderToString } from 'vue/server-renderer';

import { createDocsClient } from './client.js';
import {
  apiPackageBySlug,
  apiPackages,
  errorCodeByCode,
  errorCodes,
  pageBySlug,
  pages,
  site as siteContent,
} from './content.js';
import { createAppRouter } from './routes.js';

export { pages, site } from './content.js';
export { handleGraphqlRequest } from './graphql-handler.js';

/**
 * Every route the prerender writes, in reading order: the content's pages, with `index` at the root.
 * The prerender reads this rather than the content module, because the two are separate programs (the
 * prerender imports the built bundle, not the sources).
 */
export const routes: readonly string[] = [
  ...pages.map((page) => (page.slug === 'index' ? '/' : `/${page.slug}`)),
  ...errorCodes.map((entry) => `/errors/${entry.code}`),
  ...apiPackages.map((entry) => `/api-reference/${entry.slug}`),
];

/** One prerendered route: the markup, the cache it was rendered from, and its head facts. */
export interface RenderResult {
  /** The app's markup for `#app`, hydration-ready. */
  readonly html: string;
  /** `client.serialize()`: what `createDocsClient({ hydrate })` reads back in the browser. */
  readonly cache: SerializedCache;
  readonly title: string;
  readonly description: string;
}

/** The `<title>` and description for one route, from the content, not from a second table. */
function headFor(url: string): { title: string; description: string } {
  const clean = url.replace(/^\/+|\/+$/g, '');
  if (clean.startsWith('errors/')) {
    const code = clean.slice('errors/'.length);
    const entry = errorCodeByCode(code);
    if (entry !== null) {
      return {
        title: `${entry.code}: ${entry.title} · ${siteContent.name}`,
        description: `${entry.code} (${entry.group}, ${entry.label}): ${entry.title}`,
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
      };
    }
  }
  const slug = clean === '' ? 'index' : clean;
  const page = pageBySlug(slug);
  if (page === null || slug === 'index') {
    return {
      title: `${siteContent.name} · ${siteContent.tagline}`,
      description: siteContent.description,
    };
  }
  return {
    title: `${page.title} · ${siteContent.name}`,
    description: `${page.title} - ${siteContent.name} documentation`,
  };
}

/** Renders one route. The client is created and disposed inside this call. */
export async function render(url: string): Promise<RenderResult> {
  const flamme = createDocsClient({
    adapter: memoryAdapter(),
    key: 'flamme.docs.ssr',
    online: () => true,
  });
  try {
    await flamme.ready;
    const { router, dataLoader } = await createAppRouter({
      client: flamme.client,
      history: createMemoryHistory(),
    });
    const app = createSSRApp({ render: () => h(RouterView) });
    app.use(flamme.plugin);
    app.use(DataLoaderPlugin, dataLoader());
    app.use(router);
    await router.push(url);
    await router.isReady();
    const html = await renderToString(app);
    return { html, cache: flamme.client.serialize(), ...headFor(url) };
  } finally {
    flamme.dispose();
  }
}
