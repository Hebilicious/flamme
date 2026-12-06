import { defineConfig } from 'vitest/config';

/**
 * The fixture's tests run against the **built** app: `moon run nuxt-pokedex:test` depends on
 * `nuxt-pokedex:build`, and each test starts `.output/server/index.mjs` and reads what it serves.
 * The packages are imported as built (`dist`), the same modules the built server runs, so the
 * test's router, loaders and client are one instance with the generated page modules it imports.
 */
export default defineConfig({
  test: {
    name: 'nuxt-pokedex',
    environment: 'node',
    include: ['test/**/*.test.ts'],
    passWithNoTests: false,
    testTimeout: 30000,
    hookTimeout: 60000,
    fileParallelism: false,
  },
});
