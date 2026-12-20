/**
 * The Nuxt runtime plugin `@flamme-graphql/nuxt` installs: one client per request, the payload, and the
 * navigation warm (`./setup.ts`).
 *
 * - **One client per request.** `setup` runs once per server request and once in the browser, and
 *   creates the container there (`createFlamme`). On the server the container is disposed when the
 *   render ends, or when it fails, so nothing a request fetched outlives it
 *   (`apps/docs/content/ssr.md`).
 * - **The payload.** On the server the cache is serialized into `nuxtApp.payload.flamme` on
 *   `app:rendered`, which Nuxt then writes with its own serializer (devalue). In the browser the
 *   container hydrates that snapshot as it is created, which is before the router's first
 *   navigation runs any loader, so a page whose loader ran on the server is a cache hit.
 * - **The loaders.** The app's own `DataLoaderPlugin` runs the page loaders; they inject the client
 *   this plugin installed (vue-router runs loaders inside `app.runWithContext()`). This plugin adds
 *   the navigation warm, which starts a page's request before its component chunk has loaded, and
 *   answers `NuxtLink`'s prefetch with `prefetchRoute`.
 */
import {
  defineNuxtPlugin,
  useRequestHeaders,
  useRequestURL,
  useRouter,
  useRuntimeConfig,
} from '#app';
import {
  clients,
  devtools,
  forwardHeaders,
  forwardHeadersTo,
  payloadKey,
  prefetchLinks,
} from '#build/flamme.mjs';

import type { RawFetch } from './transport.js';
import { installFlamme, onResponseEnd } from './setup.js';

/** Nuxt's `$fetch.raw`, which on the server calls the app's own routes in process. */
function nuxtFetch(): RawFetch {
  const fetch: unknown = Reflect.get(globalThis, '$fetch');
  const raw: unknown = typeof fetch === 'function' ? Reflect.get(fetch, 'raw') : undefined;
  if (typeof raw !== 'function') {
    throw new TypeError("@flamme-graphql/nuxt needs Nuxt's global `$fetch` to send requests.");
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `$fetch.raw` is ofetch's raw call, whose options and response this transport's type describes
  return raw as RawFetch;
}

export default defineNuxtPlugin({
  name: 'flamme',
  dependsOn: ['nuxt:router'],
  setup(nuxtApp) {
    const flamme = installFlamme(nuxtApp, {
      server: import.meta.server,
      clients,
      payloadKey,
      prefetchLinks,
      devtools,
      config: useRuntimeConfig().public['flamme'],
      headers: import.meta.server ? useRequestHeaders([...forwardHeaders]) : {},
      requestOrigin: import.meta.server ? useRequestURL().origin : undefined,
      forwardHeadersTo,
      fetch: nuxtFetch(),
      router: useRouter(),
      onRequestEnd: (end) => {
        onResponseEnd(nuxtApp.ssrContext?.event, end);
      },
    });
    return { provide: { flamme: flamme.client } };
  },
});
