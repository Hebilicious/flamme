import { describe, expect, it } from 'vitest';

import {
  ARTIFACT_DEFINE_KEY,
  VIRTUAL_MODULE_ID,
  createPluginArtifact,
  houdiniVue,
} from '../src/index.js';

/** Vite types its hooks with a `this` context, which the assertion below avoids. */
type ConfigHook = (config: unknown, env: unknown) => unknown;

const isConfigHook = (value: unknown): value is ConfigHook => typeof value === 'function';

describe('@houdini-vue/vite', () => {
  it('returns a pre-enforced plugin', () => {
    const plugin = houdiniVue({ schemaPath: 'schema.graphql' });

    expect(plugin.name).toBe('houdini-vue');
    expect(plugin.enforce).toBe('pre');
  });

  it('describes the configured schema as an artifact', () => {
    const artifact = createPluginArtifact({ schemaPath: 'schema.graphql' });

    expect(artifact.name).toBe(VIRTUAL_MODULE_ID);
    expect(artifact.code).toBe('schema.graphql');
  });

  it('defines the artifact for application code', async () => {
    const { config } = houdiniVue({ schemaPath: 'schema.graphql' });

    if (!isConfigHook(config)) {
      throw new Error('expected the config hook to be a function');
    }

    const resolved = await config({}, { command: 'build', mode: 'production' });

    expect(resolved).toEqual({
      define: {
        [ARTIFACT_DEFINE_KEY]: JSON.stringify({ name: VIRTUAL_MODULE_ID, code: 'schema.graphql' }),
      },
    });
  });
});
