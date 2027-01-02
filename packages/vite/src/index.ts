// oxlint-disable-next-line typescript/triple-slash-reference -- preserves ambient virtual:flamme/* declarations in dist/index.d.ts
/// <reference path="../client.d.ts" preserve="true" />
/**
 * `@flamme-graphql/vite` — the Vite plugin and codegen integration (`spec/spec.md` §10).
 *
 * `flamme()` returns the SFC rewrite plugin and the codegen/HMR plugin; `flammeRoutesPlugin()`
 * registers filesystem route codegen in `flamme.config.ts`.
 */

export { flamme, type FlammePluginOptions } from './plugin.js';
export type { BuildRuntimeCapabilities, RuntimeCapabilitiesOption } from './capabilities.js';
export { ARTIFACT_UPDATE_EVENT, CODEGEN_PLUGIN_NAME, TRANSFORM_PLUGIN_NAME } from './names.js';
export { VizeSeamError } from './errors.js';
export { FLAMME_ALIAS } from './aliases.js';
export { SKIP_GENERATE_ENV, generateProject } from './actions.js';
/** The host seam: a plugin registered with `flamme()` may contribute a compiler plugin, a Vite plugin, or both. */
export { type FlammeVitePlugin } from './plugins.js';
/** The CLI codegen path's route generation (`flamme.config.ts` -> `plugins: [flammeRoutesPlugin()]`). */
export {
  flammeRoutesPlugin,
  type FlammeRoutesErrorMode,
  type FlammeRoutesPluginOptions,
} from './plugin-config.js';
