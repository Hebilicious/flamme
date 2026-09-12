/**
 * `houdiniVue()` — one factory, two plugins (`spec/spec.md` §10.1):
 *
 * 1. `vite:houdini-vue:transform`, `enforce: 'pre'`: rewrites `graphql()` tags,
 *    `.gql` import specifiers and `<gql>` blocks in `.vue`/`.ts`/`.tsx` sources
 *    and splices the rewritten scripts back with a corrected sourcemap.
 * 2. `vite:houdini-vue`: `config` (aliases + generated tsconfig), `buildStart`
 *    (codegen in build), `configureServer` (codegen in dev), `hotUpdate`
 *    (incremental rebuild + invalidation + `ws` push), `resolveId`/`load`
 *    (virtual modules) and `buildEnd` (the fail-loudly seam assertion).
 */

import type { Plugin } from 'vite';

import {
  runBuildEnd,
  runBuildStart,
  runConfig,
  runConfigResolved,
  runConfigureServer,
  runHotUpdate,
  runLoad,
  runResolveId,
  runTransform,
  createPluginState,
} from './actions.js';
import { CODEGEN_PLUGIN_NAME, TRANSFORM_PLUGIN_NAME } from './names.js';
import type { HoudiniVuePluginOptions } from './options.js';

export type { HoudiniVuePluginOptions } from './options.js';

/**
 * Creates the two Houdini Vue Vite plugins. List them once, before the Vue
 * compiler plugin: `plugins: [houdiniVue(), vue()]`.
 */
export function houdiniVue(options: HoudiniVuePluginOptions = {}): Plugin[] {
  const state = createPluginState(options);

  const transform: Plugin = {
    name: TRANSFORM_PLUGIN_NAME,
    enforce: 'pre',
    async transform(code, id) {
      return runTransform(state, this, code, id);
    },
  };

  const codegen: Plugin = {
    name: CODEGEN_PLUGIN_NAME,
    async config(userConfig) {
      return runConfig(state, userConfig);
    },
    async configResolved(config) {
      await runConfigResolved(state, config);
    },
    async buildStart() {
      await runBuildStart(state, this);
    },
    async configureServer(server) {
      await runConfigureServer(state, server, this);
    },
    resolveId(id) {
      return runResolveId(state, id);
    },
    async load(id) {
      return runLoad(state, this, id);
    },
    async hotUpdate(hotUpdate) {
      return runHotUpdate(state, hotUpdate);
    },
    buildEnd() {
      runBuildEnd(state, this.getModuleIds());
    },
  };

  return [transform, codegen];
}
