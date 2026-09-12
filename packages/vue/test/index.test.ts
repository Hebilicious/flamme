import { describe, expect, it } from 'vitest';

import { useStore, type PlaceholderStore } from '../src/index.js';

/**
 * Stand-in for the runtime store the real bindings will accept. The placeholder
 * suite owns it, so `@houdini-vue/vue` tests do not depend on another package's
 * in-progress contract.
 */
function createPlaceholderStore(name: string): PlaceholderStore & { seed(key: string): void } {
  const keys: string[] = [];

  return {
    name,
    keys: () => [...keys],
    seed: (key: string) => {
      keys.push(key);
    },
  };
}

describe('@houdini-vue/vue', () => {
  it('starts with the current store keys', () => {
    const handle = useStore(createPlaceholderStore('pokedex'));

    expect(handle.name).toBe('pokedex');
    expect(handle.keys.value).toEqual([]);
  });

  it('picks up new keys after refresh', () => {
    const store = createPlaceholderStore('pokedex');
    const handle = useStore(store);

    store.seed('pokemon.json');
    handle.refresh();

    expect(handle.keys.value).toEqual(['pokemon.json']);
  });

  it('runs under a DOM environment', () => {
    expect(typeof document).toBe('object');
  });
});
