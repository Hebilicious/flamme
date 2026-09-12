import { expectTypeOf, test } from 'vitest';

import type { HoudiniVueConfig } from '@houdini-vue/core';
import type { Plugin } from 'vite';

import type { RawSourceMapLike, TransformOutput } from '../src/context.js';
import {
  houdiniVue,
  type ArtifactIndex,
  type HoudiniVuePluginOptions,
  type PluginState,
  type VizeSeamError,
} from '../src/index.js';
import type { RewriteOptions } from '../src/rewrite.js';

test('houdiniVue takes plugin options and returns the two Vite plugins', () => {
  expectTypeOf(houdiniVue).parameter(0).toEqualTypeOf<HoudiniVuePluginOptions | undefined>();
  expectTypeOf(houdiniVue).returns.toEqualTypeOf<Plugin[]>();
  expectTypeOf(houdiniVue({})).toEqualTypeOf<Plugin[]>();
});

test('HoudiniVuePluginOptions is readonly and exactly typed', () => {
  expectTypeOf<HoudiniVuePluginOptions['config']>().toEqualTypeOf<HoudiniVueConfig | undefined>();
  expectTypeOf<HoudiniVuePluginOptions['configFile']>().toEqualTypeOf<string | undefined>();
  expectTypeOf<HoudiniVuePluginOptions['sfc']>().toEqualTypeOf<
    'auto' | 'vize' | 'vue-compiler' | undefined
  >();
  expectTypeOf<HoudiniVuePluginOptions['skipCodegen']>().toEqualTypeOf<boolean | undefined>();
});

test('the hook bodies take narrow contexts and return mapped results', () => {
  expectTypeOf<TransformOutput>().toEqualTypeOf<{
    readonly code: string;
    readonly map: RawSourceMapLike | null;
  } | null>();
  expectTypeOf<RewriteOptions['index']>().toEqualTypeOf<ArtifactIndex>();
  expectTypeOf<PluginState['handled']>().toEqualTypeOf<Set<string>>();
  expectTypeOf<VizeSeamError['code']>().toEqualTypeOf<'HV2004'>();
});
