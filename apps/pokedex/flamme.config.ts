/**
 * The Pokédex app's compiler config (`spec/spec.md` §4.1, D11).
 *
 * The schema is the bundled fixture's SDL, so the compiler validates against the
 * exact types the `/graphql` endpoint serves. `include` covers every document
 * surface the app uses: `.vue` components and `.ts` modules (`graphql()` tags)
 * and `.gql` files.
 *
 * `types.SpeciesMove.keys` keys each learnset entry by its four fields
 * (`learned_at`, `method`, `generation`, `move`) so `SpeciesMove` is addressable
 * in the normalized cache and `MoveDisplay` emits a `$fragments` reference without
 * colliding across moves or generations.
 */
import { defineConfig } from '@flamme-graphql/core';
import { flammeRoutesPlugin } from '@flamme-graphql/vite';

export default defineConfig({
  schemaPath: './server/schema.graphql',
  include: ['src/**/*.{gql,graphql,vue}'],
  runtimeDir: '.flamme',
  types: {
    Move: {
      keys: ['slug'],
      resolveQuery: {
        field: 'move',
        arg: 'slug',
        key: 'slug',
        batchField: 'moves',
        batchArg: 'slugs',
      },
    },
    Ability: {
      keys: ['slug'],
      resolveQuery: {
        field: 'ability',
        arg: 'slug',
        key: 'slug',
        batchField: 'abilities',
        batchArg: 'slugs',
      },
    },
    Item: { keys: ['slug'] },
    SpeciesMove: {
      keys: ['learned_at', 'method', 'generation', 'move'],
    },
    SpeciesSprites: { merge: true },
    SpeciesMedia: { merge: true },
    SpeciesClassification: { merge: true },
    SpeciesChampions: { merge: true },
  },
  routing: {
    loaders: 'background',
  },
  plugins: [flammeRoutesPlugin()],
});
