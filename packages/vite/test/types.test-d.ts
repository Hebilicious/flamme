import { expectTypeOf, test } from 'vitest';

import type { CompilerPlugin, FlammeConfig } from '@flamme-graphql/core';
import type { Plugin } from 'vite';

import type { RawSourceMapLike, TransformOutput } from '../src/context.js';
import {
  flamme,
  type FlammePluginOptions,
  type FlammeVitePlugin,
  type VizeSeamError,
} from '../src/index.js';
import type { ArtifactIndex } from '../src/indexes.js';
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
  expectTypeOf<FlammePluginOptions['plugins']>().toEqualTypeOf<
    readonly FlammeVitePlugin[] | undefined
  >();
});

test('a flamme() host plugin contributes a compiler plugin, a Vite plugin, or both', () => {
  expectTypeOf<FlammeVitePlugin['name']>().toEqualTypeOf<string>();
  expectTypeOf<FlammeVitePlugin['compiler']>().toEqualTypeOf<
    CompilerPlugin | readonly CompilerPlugin[] | undefined
  >();
  expectTypeOf<FlammeVitePlugin['vite']>().toEqualTypeOf<Plugin | readonly Plugin[] | undefined>();
});

test('the hook bodies take narrow contexts and return mapped results', () => {
  expectTypeOf<TransformOutput>().toEqualTypeOf<{
    readonly code: string;
    readonly map: RawSourceMapLike | null;
  } | null>();
  expectTypeOf<RewriteOptions['index']>().toEqualTypeOf<ArtifactIndex>();
  expectTypeOf<VizeSeamError['code']>().toEqualTypeOf<'FLM2012'>();
});
