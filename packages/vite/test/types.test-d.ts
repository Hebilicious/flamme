import { expectTypeOf, test } from 'vitest';

import type { Plugin } from 'vite';

import { houdiniVue, type HoudiniVuePluginOptions } from '../src/index.js';

test('houdiniVue takes plugin options and returns a Vite plugin', () => {
  expectTypeOf(houdiniVue).parameter(0).toEqualTypeOf<HoudiniVuePluginOptions>();
  expectTypeOf(houdiniVue).returns.toEqualTypeOf<Plugin>();
});

test('HoudiniVuePluginOptions.schemaPath is a string', () => {
  expectTypeOf<HoudiniVuePluginOptions['schemaPath']>().toEqualTypeOf<string>();
});
