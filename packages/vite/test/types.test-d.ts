import { expectTypeOf, test } from 'vitest';

import type { FlammeConfig } from '@flamme/core';
import type { Plugin } from 'vite';

import type { RawSourceMapLike, TransformOutput } from '../src/context.js';
import {
  flamme,
  type ArtifactIndex,
  type FlammePluginOptions,
  type PluginState,
  type VizeSeamError,
} from '../src/index.js';
import type { RewriteOptions } from '../src/rewrite.js';

test('flamme takes plugin options and returns the two Vite plugins', () => {
  expectTypeOf(flamme).parameter(0).toEqualTypeOf<FlammePluginOptions | undefined>();
  expectTypeOf(flamme).returns.toEqualTypeOf<Plugin[]>();
  expectTypeOf(flamme({})).toEqualTypeOf<Plugin[]>();
});

test('FlammePluginOptions is readonly and exactly typed', () => {
  expectTypeOf<FlammePluginOptions['config']>().toEqualTypeOf<FlammeConfig | undefined>();
  expectTypeOf<FlammePluginOptions['configFile']>().toEqualTypeOf<string | undefined>();
  expectTypeOf<FlammePluginOptions['sfc']>().toEqualTypeOf<
    'auto' | 'vize' | 'vue-compiler' | undefined
  >();
  expectTypeOf<FlammePluginOptions['skipCodegen']>().toEqualTypeOf<boolean | undefined>();
});

test('the hook bodies take narrow contexts and return mapped results', () => {
  expectTypeOf<TransformOutput>().toEqualTypeOf<{
    readonly code: string;
    readonly map: RawSourceMapLike | null;
  } | null>();
  expectTypeOf<RewriteOptions['index']>().toEqualTypeOf<ArtifactIndex>();
  expectTypeOf<PluginState['handled']>().toEqualTypeOf<Set<string>>();
  expectTypeOf<VizeSeamError['code']>().toEqualTypeOf<'FLM2004'>();
});
