/**
 * The Pokédex app's compiler config (`spec/spec.md` §4.1, D11).
 *
 * The schema is the bundled fixture's SDL, so the compiler validates against the
 * exact types the `/graphql` endpoint serves. `include` covers every document
 * surface the app uses: `.vue` components (`graphql()` tags and `<gql>` blocks),
 * `.ts` modules and `.gql` files.
 *
 * `types.SpeciesMove.keys` reproduces the React example's config verbatim
 * (`research/pokedex-example-spec.md` E). It is a **verified no-op**: `SpeciesMove`
 * has no `name` field and no document selects one, so nothing in the app depends on
 * it (D4, `verification-findings.md` §2, spec §14.2 row 34). It is kept for fidelity.
 */
import { defineConfig } from '@houdini-vue/core';

export default defineConfig({
  schemaPath: './server/schema.graphql',
  include: ['src/**/*.{vue,ts,gql}'],
  runtimeDir: '.houdini-vue',
  types: {
    SpeciesMove: {
      keys: ['name'],
    },
  },
});
