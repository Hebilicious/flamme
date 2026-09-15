/**
 * The runtime plugin (`apps/docs/content/plugins.md`): the generated `runtime/index.ts`
 * re-export, which carries the runtime version, the resolved cache keys and the
 * default keys, and `manifest.json`, the machine-readable index the runtime,
 * HMR, the route planner and the CLI read.
 */

import { emitManifest, emitRuntimeIndex } from '../emit.js';
import { definePlugin, type CompilerPlugin } from './host.js';

/** Options of {@link runtimePlugin}. */
export interface RuntimePluginOptions {
  /**
   * Record the persisted-query ids in `manifest.json`. `generate({ persisted: true })`
   * passes the same flag to `defaultPlugins`, which is what registers the
   * persisted plugin that writes `persisted.json` itself.
   */
  readonly persisted?: boolean;
}

/** `runtime/index.ts` and `manifest.json`. */
export function runtimePlugin(options: RuntimePluginOptions = {}): CompilerPlugin {
  const persisted = options.persisted === true;
  return definePlugin({
    name: 'flamme:runtime',
    beforeEmit: (context) => {
      const schema = context.schema;
      if (schema === undefined) {
        return;
      }
      context.emit.add('runtime/index.ts', emitRuntimeIndex(schema, context.config));
      context.emit.add(
        'manifest.json',
        emitManifest(context.documents, schema, context.config, persisted),
      );
    },
  });
}
