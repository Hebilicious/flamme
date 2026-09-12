/**
 * `@houdini-vue/vite` — Vite plugin and codegen integration.
 *
 * Scaffolding placeholder: schema watching and artifact emission land here.
 */
import { createArtifact, type Artifact } from '@houdini-vue/core';
import type { Plugin } from 'vite';

/** Options accepted by {@link houdiniVue}. */
export interface HoudiniVuePluginOptions {
  /** Path to the GraphQL schema, relative to the Vite root. */
  readonly schemaPath: string;
}

/** ID of the virtual module exposed to application code. */
export const VIRTUAL_MODULE_ID = 'virtual:houdini-vue/config';

/** Build `define` key that carries the serialized artifact. */
export const ARTIFACT_DEFINE_KEY = '__HOUDINI_VUE_CONFIG__';

/** Builds the artifact that describes the configured schema. */
export function createPluginArtifact(options: HoudiniVuePluginOptions): Artifact {
  return createArtifact(VIRTUAL_MODULE_ID, options.schemaPath);
}

/** Creates the Houdini Vue Vite plugin. */
export function houdiniVue(options: HoudiniVuePluginOptions): Plugin {
  const artifact = createPluginArtifact(options);

  return {
    name: 'houdini-vue',
    enforce: 'pre',
    config: () => ({
      define: {
        [ARTIFACT_DEFINE_KEY]: JSON.stringify(artifact),
      },
    }),
  };
}
