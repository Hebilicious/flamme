import { expectTypeOf, test } from 'vitest';

import { createRouteLoader, type RouteLoader } from '../src/index.js';

test('createRouteLoader takes a route name and returns a RouteLoader', () => {
  expectTypeOf(createRouteLoader).parameter(0).toBeString();
  expectTypeOf(createRouteLoader).returns.toEqualTypeOf<RouteLoader>();
});

test('RouteLoader loads a store', () => {
  expectTypeOf<RouteLoader['name']>().toBeString();
  expectTypeOf<RouteLoader['load']>().returns.toHaveProperty('keys');
});
