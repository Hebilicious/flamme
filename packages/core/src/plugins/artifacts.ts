/**
 * The artifacts plugin (`apps/docs/content/plugins.md`): one module per document, the barrel
 * users import documents from, and the ambient declarations that type a `.gql`
 * import.
 *
 * This is the largest built-in and the one every other built-in reads: `props.ts`,
 * `manifest.json` and `index.ts` all describe the documents this plugin writes.
 */

import { documentExtensionsOf } from '../config.js';
import { emitAmbient, emitArtifact, emitIndex } from '../emit.js';
import { artifactModulePath } from '../naming.js';
import { definePlugin, type CompilerPlugin } from './host.js';

/** The artifact modules, the document barrel and the `.gql` ambient declarations. */
export function artifactsPlugin(): CompilerPlugin {
  return definePlugin({
    name: 'flamme:artifacts',
    beforeEmit: (context) => {
      const schema = context.schema;
      if (schema === undefined) {
        return;
      }
      // An incremental run re-serializes only the documents it rebuilt; the
      // modules it skips are already on disk and the aggregate members below
      // still describe the whole project.
      const rebuilt = context.options.artifacts;
      for (const document of context.documents) {
        if (rebuilt !== undefined && !rebuilt.has(document.name)) {
          continue;
        }
        context.emit.add(
          artifactModulePath(document.name),
          emitArtifact(document, schema, context.config),
        );
      }
      context.emit.add('index.ts', emitIndex(context.documents));
      context.emit.add(
        'ambient.d.ts',
        emitAmbient(context.documents, documentExtensionsOf(context.config.routing)),
      );
    },
  });
}
