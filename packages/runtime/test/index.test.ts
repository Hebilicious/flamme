import { describe, expect, it } from 'vitest';

import { createStore, seedStore } from '../src/index.js';

describe('@houdini-vue/runtime', () => {
  it('starts empty', () => {
    const store = createStore('pokedex');

    expect(store.name).toBe('pokedex');
    expect(store.keys()).toEqual([]);
    expect(store.get('missing')).toBeUndefined();
  });

  it('seeds and reads artifacts', () => {
    const store = createStore('pokedex');
    const artifact = seedStore(store, 'pokemon.json', '{ "id": 1 }');

    expect(artifact.name).toBe('pokemon.json');
    expect(store.get('pokemon.json')).toBe(artifact);
    expect(store.keys()).toEqual(['pokemon.json']);
  });
});
