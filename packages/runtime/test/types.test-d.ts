import { expectTypeOf, test } from 'vitest';

import type { Artifact } from '@houdini-vue/core';

import { createStore, seedStore, type RuntimeStore } from '../src/index.js';

test('createStore returns a RuntimeStore with the store name', () => {
  expectTypeOf(createStore).parameter(0).toBeString();
  expectTypeOf(createStore).returns.toEqualTypeOf<RuntimeStore>();
  expectTypeOf<RuntimeStore['name']>().toBeString();
});

test('RuntimeStore reads return Artifact or undefined and always an array of keys', () => {
  expectTypeOf<RuntimeStore['get']>().returns.toEqualTypeOf<Artifact | undefined>();
  expectTypeOf<RuntimeStore['keys']>().returns.toEqualTypeOf<readonly string[]>();
});

test('seedStore returns the created Artifact', () => {
  expectTypeOf(seedStore).returns.toEqualTypeOf<Artifact>();
});
