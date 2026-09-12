import { createApp } from 'vue';
import { describe, expect, it } from 'vitest';

import App from '../src/App.vue';
import { formatCount } from '../src/counter.js';

describe('pokedex', () => {
  it('formats a single pokemon', () => {
    expect(formatCount(1)).toBe('1 pokemon');
  });

  it('formats many pokemon', () => {
    expect(formatCount(3)).toBe('3 pokemon');
  });

  it('mounts the placeholder shell and renders the count', () => {
    const host = document.createElement('div');
    const app = createApp(App);

    app.mount(host);

    expect(host.querySelector('[data-testid="count"]')?.textContent).toBe('1 pokemon');

    app.unmount();
  });
});
