/**
 * The fixture's compiler config: the Pokédex fixture's own schema, and every document under `app/`.
 *
 * Routing is `@flamme-graphql/nuxt`'s to configure: it points `routing.pagesDir` at Nuxt's `app/pages` with
 * Nuxt's file conventions, so a page's query is the document beside it (`species/[id].gql` for
 * `species/[id].vue`). `routing.compose` keeps its default, which is what merges a parent page's
 * document and its child's into one request.
 */
import { defineConfig } from '@flamme-graphql/core';

export default defineConfig({
  schemaPath: '../pokedex/server/schema.graphql',
  include: ['app/**/*.{vue,ts,gql}'],
});
