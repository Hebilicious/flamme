/**
 * `@houdini-vue/vite` — Vite plugin and codegen integration.
 *
 * Scaffolding placeholder: schema watching and artifact emission land with
 * `slice/vite-plugin`. This module deliberately imports no workspace package, so
 * it does not depend on the compiler contract before that slice exists.
 */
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

/**
 * The compiler artifact handed to application code.
 *
 * Scaffolding placeholder for `Artifact` from `@houdini-vue/core`;
 * `slice/vite-plugin` replaces it with the real emitted artifact.
 */
export interface PlaceholderArtifact {
  /** Virtual module ID the artifact is published under. */
  readonly name: string;
  /** Schema path the placeholder carries through to application code. */
  readonly code: string;
}

/** Builds the placeholder artifact that describes the configured schema. */
export function createPluginArtifact(options: HoudiniVuePluginOptions): PlaceholderArtifact {
  return { name: VIRTUAL_MODULE_ID, code: options.schemaPath };
}

/**
 * Creates the Houdini Vue Vite plugin.
 *
 * Scaffolding placeholder replaced by `slice/vite-plugin`: it only publishes the
 * placeholder artifact, it extracts nothing yet.
 */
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
