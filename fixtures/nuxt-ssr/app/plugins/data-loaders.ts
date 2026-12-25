/**
 * The app's own `DataLoaderPlugin`, exactly as vue-router's Nuxt guide installs it: a plain Nuxt
 * plugin that runs after Nuxt's router (`dependsOn: ['nuxt:router']`) and runs the loaders on the
 * server too (`isSSR: import.meta.server`).
 *
 * `errors: [QueryLoaderError]` is the one Flamme-specific option: a page whose query fails renders
 * its own error state instead of cancelling the navigation.
 */
import { QueryLoaderError } from '@flamme-graphql/router';
import { DataLoaderPlugin, type DataLoaderPluginOptions } from 'vue-router/experimental';

export default defineNuxtPlugin({
  name: 'data-loaders',
  dependsOn: ['nuxt:router'],
  setup(nuxtApp) {
    nuxtApp.vueApp.use(DataLoaderPlugin, {
      router: nuxtApp.vueApp.config.globalProperties.$router,
      isSSR: import.meta.server,
      errors: [QueryLoaderError],
    } satisfies DataLoaderPluginOptions);
  },
});
