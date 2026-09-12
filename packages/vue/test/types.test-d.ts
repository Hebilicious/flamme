import { expectTypeOf, test } from 'vitest';
import type { Ref } from 'vue';

import { createStore } from '@houdini-vue/runtime';
import { useStore, type StoreHandle } from '../src/index.js';

test('useStore returns a StoreHandle with a reactive key list', () => {
  expectTypeOf(useStore).parameter(0).toHaveProperty('keys');
  expectTypeOf(useStore).returns.toEqualTypeOf<StoreHandle>();
  expectTypeOf<StoreHandle['keys']>().toEqualTypeOf<Ref<readonly string[]>>();
  expectTypeOf<StoreHandle['refresh']>().toEqualTypeOf<() => void>();
});

test('useStore accepts a RuntimeStore', () => {
  expectTypeOf(createStore('pokedex')).toHaveProperty('get');
});
