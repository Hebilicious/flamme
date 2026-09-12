import { describe, expect, it } from 'vitest';

import { createStore, seedStore } from '@houdini-vue/runtime';
import { useStore } from '../src/index.js';

describe('@houdini-vue/vue', () => {
  it('starts with the current store keys', () => {
    const handle = useStore(createStore('pokedex'));

    expect(handle.name).toBe('pokedex');
    expect(handle.keys.value).toEqual([]);
  });

  it('picks up new keys after refresh', () => {
    const store = createStore('pokedex');
    const handle = useStore(store);

    seedStore(store, 'pokemon.json', '{ "id": 1 }');
    handle.refresh();

    expect(handle.keys.value).toEqual(['pokemon.json']);
  });

  it('runs under a DOM environment', () => {
    expect(typeof document).toBe('object');
  });
});
