/**
 * The default compiler plugin list (`apps/docs/content/plugins.md`).
 *
 * `generate()` composes this list with the user's `plugins`, so every default
 * output is a plugin and nothing in the fixed path of `generate()` decides what
 * the tree contains. The order is the order the hooks run in; the written tree
 * is sorted by path, so a plugin's position never changes a file's bytes.
 */

import { artifactsPlugin } from './artifacts.js';
import type { CompilerPlugin } from './host.js';
import { persistedPlugin } from './persisted.js';
import { propsPlugin } from './props.js';
import { runtimePlugin } from './runtime.js';
import { schemaPlugin } from './schema.js';
import { tsconfigPlugin } from './tsconfig.js';

/** Options of {@link defaultPlugins}; they mirror the `generate()` options of the same name. */
export interface DefaultPluginsOptions {
  /**
   * Register the persisted plugin and let `manifest.json` carry the `persisted`
   * member. `generate({ persisted: true })` is the caller that sets it.
   */
  readonly persisted?: boolean;
}

/**
 * The built-ins: the artifacts, `props.ts`, the schema and its TypeScript
 * projections, the generated `tsconfig.json` and the runtime index plus
 * `manifest.json`. `persistedPlugin()` joins them only under
 * `persisted: true`.
 */
export function defaultPlugins(options: DefaultPluginsOptions = {}): readonly CompilerPlugin[] {
  const persisted = options.persisted === true;
  return [
    artifactsPlugin(),
    propsPlugin(),
    schemaPlugin(),
    tsconfigPlugin(),
    runtimePlugin({ persisted }),
    ...(persisted ? [persistedPlugin()] : []),
  ];
}
