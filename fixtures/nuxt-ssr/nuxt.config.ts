/**
 * The Nuxt SSR fixture's config, set up the way vue-router's data-loader
 * guide for Nuxt describes (https://router.vuejs.org/data-loaders/nuxt.html).
 *
 * Nuxt owns the route table (`app/pages/`, typed with `experimental.typedPages`), the app owns
 * `DataLoaderPlugin` (`app/plugins/data-loaders.ts`), and `@flamme-graphql/nuxt` is the only Flamme wiring:
 * it builds the documents, creates a client per request, carries the cache in the payload, and
 * gives every page with a document beside it a loader the page component exports.
 *
 * `/category/**` is rendered as a stream (`experimental.ssrStreaming`) and every other route as
 * one response, so the tests cover both ways a server render ends.
 */
export default defineNuxtConfig({
  compatibilityDate: '2026-10-01',
  modules: ['@flamme-graphql/nuxt'],
  vue: {
    vapor: true,
  },
  flamme: {
    endpoint: '/graphql',
  },
  experimental: {
    typedPages: true,
    ssrStreaming: true,
  },
  routeRules: {
    '/**': { streaming: false },
    '/category/**': { streaming: true },
    '/deferred/1': { streaming: true },
    '/streamed/2': { streaming: true },
  },
  devtools: {
    enabled: false,
  },
  telemetry: false,
  typescript: {
    tsConfig: {
      include: ['../test/*.ts'],
      contentMappers: [
        {
          package: '@vue/content-mapper',
          extensions: ['.vue'],
        },
        {
          package: '@flamme-graphql/content-mapper',
          extensions: ['.gql', '.graphql'],
        },
      ],
    } as Record<string, unknown>,
  },
});
