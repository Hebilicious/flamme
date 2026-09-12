import { expectTypeOf, test } from 'vitest';
import type { Ref } from 'vue';

import { useStore, type PlaceholderStore, type StoreHandle } from '../src/index.js';

test('useStore returns a StoreHandle with a reactive key list', () => {
  expectTypeOf(useStore).parameter(0).toHaveProperty('keys');
  expectTypeOf(useStore).returns.toEqualTypeOf<StoreHandle>();
  expectTypeOf<StoreHandle['keys']>().toEqualTypeOf<Ref<readonly string[]>>();
  expectTypeOf<StoreHandle['refresh']>().toEqualTypeOf<() => void>();
});

test('useStore accepts any store-shaped source', () => {
  expectTypeOf<PlaceholderStore['name']>().toEqualTypeOf<string>();
  expectTypeOf<PlaceholderStore['keys']>().returns.toEqualTypeOf<readonly string[]>();
});
