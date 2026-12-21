/**
 * The compiler config for the documentation app (`spec/spec.md` §4.1, D11).
 *
 * `schema.graphql` is the contract between the documents under `src/**` and the content module the
 * markdown pipeline generates; the compiler validates every document against it, exactly as it does
 * for an app with a server. The difference is the transport: `src/transport.ts` resolves the compiled
 * selection against the content module, so the app has no endpoint and no network.
 *
 * `types` gives every object a cache key. The runtime's default is `id`, which a documentation page
 * does not have: pages are keyed by `slug`, nav entries by `slug`, headings and proofs by `id`. The
 * compiler injects the key fields it needs into every selection, so a document never has to repeat a
 * key by hand and the cache normalizes the content the way any other Flamme app would.
 *
 * `flammeRoutesPlugin()` writes the filesystem route table (`$flamme/routes`) during
 * `flamme generate`, so `vue-tsc` sees the generated tree without the Vite plugin having started.
 */
import { defineConfig } from '@flamme-graphql/core';
import { flammeRoutesPlugin } from '@flamme-graphql/vite';

export default defineConfig({
  schemaPath: './schema.graphql',
  include: ['src/**/*.{gql,graphql}'],
  runtimeDir: '.flamme',
  types: {
    Site: { keys: ['name'] },
    NavSection: { keys: ['slug'] },
    NavItem: { keys: ['slug'] },
    DocPage: { keys: ['slug'] },
    ErrorCode: { keys: ['code'] },
    ErrorCodeNav: { keys: ['code'] },
    ApiPackage: { keys: ['slug'] },
    ApiPackageNav: { keys: ['slug'] },
    Heading: { keys: ['id'] },
    Proof: { keys: ['id'] },
    ProofWrite: { keys: ['id'] },
    Frame: { keys: ['sequence'] },
  },
  plugins: [flammeRoutesPlugin()],
});
