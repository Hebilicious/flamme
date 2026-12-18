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
import { defineConfig } from '@flamme-graphql/core';
import { flammeRoutesPlugin } from '@flamme-graphql/vite';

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
      types: {
        Page: { keys: ['slug'] },
      },
    },
  },
  plugins: [flammeRoutesPlugin()],
});
