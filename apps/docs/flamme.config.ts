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
import { defineConfig } from '@flamme/core';
import { flammeRoutesPlugin } from '@flamme/vite';

export default defineConfig({
  /**
   * The TypeScript backend, deliberately.
   *
   * `rust` is the default (`packages/core`'s `compiler` option), and the CLI (`flamme generate`) runs
   * it happily for this app. The **Vite plugin**'s codegen pass does not: it fails with
   * `invalid compile request: missing field \`size\``, and a failed codegen pass means the plugin has
   * no artifact index, so `graphql()` tags reach the browser uncompiled and every document throws.
   * That is a defect in the in-flight native backend, not in this app, and it is reported rather than
   * worked around in a package this app does not own. Pinning the parity backend here keeps the app
   * verifiable; remove the line when the native path accepts the plugin's request.
   */
  compiler: 'ts',
  schemaPath: './schema.graphql',
  include: ['src/**/*.{vue,ts,gql}'],
  runtimeDir: '.flamme',
  types: {
    Site: { keys: ['name'] },
    NavSection: { keys: ['slug'] },
    NavItem: { keys: ['slug'] },
    DocPage: { keys: ['slug'] },
    Heading: { keys: ['id'] },
    Proof: { keys: ['id'] },
    ProofWrite: { keys: ['id'] },
    Frame: { keys: ['sequence'] },
  },
  plugins: [flammeRoutesPlugin()],
});
