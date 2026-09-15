/**
 * The schema plugin (`apps/docs/content/plugins.md`): the schema the run compiled against,
 * copied for the server and for the runtime, plus its two TypeScript
 * projections, the enum unions and the input-object interfaces.
 */

import { emitEnums, emitInputs, emitSchemaFile } from '../emit.js';
import { definePlugin, type CompilerPlugin } from './host.js';

/** `schema.graphql`, `graphql/enums.ts` and `graphql/inputs.ts`. */
export function schemaPlugin(): CompilerPlugin {
  return definePlugin({
    name: 'flamme:schema',
    beforeEmit: (context) => {
      const schema = context.schema;
      if (schema === undefined) {
        return;
      }
      context.emit.add('schema.graphql', emitSchemaFile(schema));
      context.emit.add('graphql/enums.ts', emitEnums(schema));
      context.emit.add('graphql/inputs.ts', emitInputs(schema));
    },
  });
}
