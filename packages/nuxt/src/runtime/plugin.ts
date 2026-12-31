/**
 * The Nuxt runtime plugin `@flamme-graphql/nuxt` installs: one client per request, the payload, and the
 * navigation warm (`./setup.ts`).
 *
 * - **One client per request.** `setup` runs once per server request and once in the browser, and
 *   creates the container there (`createFlamme`). On the server the container stays alive through
 *   all `app:rendered` hooks and is disposed when the request ends or fails, so nothing a request
 *   fetched outlives it (`apps/docs/content/ssr.md`).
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
import { $fetch } from '#build/fetch';
import {
  clients,
  devtools,
  forwardHeaders,
  forwardHeadersTo,
  local,
  payloadKey,
  prefetchLinks,
} from '#build/flamme.mjs';

import {
  installFlamme,
  onResponseEnd,
  prepareFlammeClientConfigs,
  type FlammeClientConfigContext,
} from './setup.js';

declare module 'nuxt/app' {
  interface RuntimeNuxtHooks {
    /** Customize each Flamme client's endpoint, dynamic headers, subscribe transport, plugins, or fetch transport before creation. */
    'flamme:config': (context: FlammeClientConfigContext) => void | Promise<void>;
  }
}

export default defineNuxtPlugin({
  name: 'flamme',
  dependsOn: ['nuxt:router'],
  async setup(nuxtApp) {
    const runtimeConfig = useRuntimeConfig();
    const publicFlammeConfig = runtimeConfig.public['flamme'];
    const serverFlammeConfig = import.meta.server ? runtimeConfig['flamme'] : undefined;
    const configureClient = await prepareFlammeClientConfigs(nuxtApp, {
      server: import.meta.server,
      clients,
      config: publicFlammeConfig,
      serverConfig: serverFlammeConfig,
    });
    const flamme = installFlamme(nuxtApp, {
      server: import.meta.server,
      clients,
      payloadKey,
      prefetchLinks,
      devtools,
      local: import.meta.server ? false : local,
      config: publicFlammeConfig,
      serverConfig: serverFlammeConfig,
      configureClient,
      headers: import.meta.server ? useRequestHeaders([...forwardHeaders]) : {},
      requestOrigin: import.meta.server ? useRequestURL().origin : undefined,
      forwardHeadersTo,
      fetch: $fetch.raw,
      router: useRouter(),
      ssrEvent: import.meta.server ? nuxtApp.ssrContext?.event : undefined,
      onRequestEnd: (end) => {
        onResponseEnd(nuxtApp.ssrContext?.event, end);
      },
    });
    return { provide: { flamme: flamme.client } };
  },
});
