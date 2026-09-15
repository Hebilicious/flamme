/**
 * The props plugin (`apps/docs/content/plugins.md`): `props.ts`, one runtime prop descriptor
 * per fragment document, which is the second way a component can declare a
 * fragment prop beside `defineProps<{ … }>()` (§8.9).
 */

import { emitPropsFile } from '../emit.js';
import { definePlugin, type CompilerPlugin } from './host.js';

/** `props.ts`. */
export function propsPlugin(): CompilerPlugin {
  return definePlugin({
    name: 'flamme:props',
    beforeEmit: (context) => {
      context.emit.add('props.ts', emitPropsFile(context.documents));
    },
  });
}
