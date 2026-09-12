import { describe, expect, it } from 'vitest';

import { createRouteLoader } from '../src/index.js';

describe('@houdini-vue/router', () => {
  it('creates a store per route', () => {
    const loader = createRouteLoader('home');

    expect(loader.name).toBe('home');
    expect(loader.load().name).toBe('home');
    expect(loader.load().keys()).toEqual([]);
  });
});
