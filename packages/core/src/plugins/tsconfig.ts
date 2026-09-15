/**
 * The tsconfig plugin (`apps/docs/content/plugins.md`): the generated `tsconfig.json` the app
 * extends, which is what makes `$flamme` resolve for `vue-tsc` and what lists
 * the generated declarations explicitly, because a generated file is only
 * visible to `tsc` when `include` reaches it or something imports it.
 */

import { emitTsconfig } from '../emit.js';
import { definePlugin, type CompilerPlugin } from './host.js';

/** `tsconfig.json`. */
export function tsconfigPlugin(): CompilerPlugin {
  return definePlugin({
    name: 'flamme:tsconfig',
    beforeEmit: (context) => {
      context.emit.add('tsconfig.json', emitTsconfig());
    },
  });
}
