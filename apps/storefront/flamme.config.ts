/**
 * The storefront's compiler config: two clients, one per endpoint.
 *
 * `clients` is the whole feature this app is the worked example for. Each entry names its own schema
 * and its own `include` globs, and the globs are what decide which schema a document is compiled
 * against: a document two clients claim is `FLM2007` and one no client claims is `FLM2006`, so the
 * two lists below have to be exactly right. A file with no document in it (a component that holds no
 * `graphql()` tag, `src/client.ts`, `src/main.ts`) is ordinary code and needs no owner at all.
 *
 * | client | owns |
 * | --- | --- |
 * | `shop` | `src/pages/product/**` (the product page and its `+page.gql`), `src/shop/**` |
 * | `cms` | `src/pages/+layout.gql` (the root layout's document), `src/cms/**` |
 *
 * The product page's route chain is its own `+page.gql` **and** the layout's `+layout.gql`: one
 * navigation, two clients, and the generator composes one request per client out of it.
 *
 * With more than one client the routing convention adds nothing to `include` (it cannot guess an
 * owner), which is why `src/pages/+layout.gql` is named here rather than left to the convention.
 */
import { defineConfig } from '@flamme/core';
import { flammeRoutesPlugin } from '@flamme/vite';

export default defineConfig({
  clients: {
    shop: {
      schemaPath: './schema/shop.graphql',
      url: '/graphql/shop',
      include: ['src/pages/product/**', 'src/shop/**'],
    },
    cms: {
      schemaPath: './schema/cms.graphql',
      url: '/graphql/cms',
      include: ['src/pages/+layout.gql', 'src/cms/**'],
      // `Page` is keyed by its slug: the schema has no `id`, so the runtime's default key (`id`)
      // would store every page under the same missing field. This is a per-client option, because
      // the two schemas know different types; the generated `$flamme/cms` exports the resulting
      // `cacheKeys`, which is what `src/client.ts` hands the cms client.
      types: {
        Page: { keys: ['slug'] },
      },
    },
  },
  // The route table (`$flamme/routes`, `$flamme/auto-routes`) is written by this plugin's own codegen
  // pass, so `flamme generate` writes the complete tree without the Vite plugin having to start.
  plugins: [flammeRoutesPlugin()],
});
