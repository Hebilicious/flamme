// @vitest-environment jsdom
/**
 * The example app, end to end: the query atom, the fragment atom, the mutation atom, and one
 * offline write through the queue.
 *
 * The example's own fixture transport is the endpoint, so the whole flow runs in one test: mount the
 * app, watch the list arrive through the query atom, read a row's fragment through the atom the
 * `$key` handoff makes possible, toggle a favourite through the mutation atom, then take the device
 * offline and do it again, which is where the queue, the optimistic write and the status banner all
 * show up.
 */
import { createApp as createVueApp, nextTick } from 'vue';
import { describe, expect, it } from 'vitest';

import Root from '../../example/src/App.vue';
import { createApp } from '../../example/src/app.js';
import { createFixtureServer } from '../../example/src/fixture.js';
import { waitFor } from '../vue/harness.js';

/** Mounts the example app and returns the handles a test needs. */
async function mountExample() {
  const fixture = createFixtureServer();
  const app = createApp({ transport: fixture.transport, online: () => fixture.online() });
  await app.ready;

  const vueApp = createVueApp(Root);
  vueApp.use(app.plugin);
  const container = document.createElement('div');
  document.body.append(container);
  vueApp.mount(container);
  await nextTick();

  return {
    fixture,
    app,
    container,
    text: (selector: string): string | null =>
      container.querySelector(selector)?.textContent?.trim() ?? null,
    texts: (selector: string): string[] =>
      Array.from(container.querySelectorAll(selector)).map(
        (node) => node.textContent?.trim() ?? '',
      ),
    click: (selector: string): void => {
      container.querySelector<HTMLElement>(selector)?.click();
    },
    unmount: () => {
      vueApp.unmount();
      container.remove();
      app.dispose();
    },
  };
}

describe('the example app', () => {
  it('renders the list from the query atom and each row from its fragment atom', async () => {
    const example = await mountExample();

    await waitFor(() => example.texts('[data-testid="name"]').length === 3);

    expect(example.texts('[data-testid="name"]')).toEqual(['Bulbasaur', 'Charmander', 'Squirtle']);
    // the card reads `favorite` from the fragment, the list read `name` from the parent document
    expect(example.text('[data-testid="toggle-1"]')).toBe('★ favourite');
    expect(example.text('[data-testid="toggle-2"]')).toBe('☆ favourite');
    expect(example.text('[data-testid="queue"]')).toBe('in sync');
    expect(example.fixture.calls).toEqual(['SpeciesList']);

    example.unmount();
  });

  it('confirms a mutation that reaches the server, and re-renders the fragment atom', async () => {
    const example = await mountExample();
    await waitFor(() => example.texts('[data-testid="name"]').length === 3);

    example.click('[data-testid="toggle-2"]');
    await waitFor(() => example.text('[data-testid="saved-2"]') === 'saved');

    expect(example.text('[data-testid="toggle-2"]')).toBe('★ favourite');
    expect(example.fixture.favoriteOf(2)).toBe(true);
    expect(example.fixture.calls).toEqual(['SpeciesList', 'ToggleFavorite']);
    expect(example.text('[data-testid="queue"]')).toBe('in sync');

    example.unmount();
  });

  it('queues an offline write, shows it optimistically, and confirms it when the queue drains', async () => {
    const example = await mountExample();
    await waitFor(() => example.texts('[data-testid="name"]').length === 3);

    example.fixture.setOnline(false);

    example.click('[data-testid="toggle-3"]');
    await waitFor(() => example.text('[data-testid="saved-3"]') === 'saved offline');

    // the write is the device's: the star flipped, the server never saw a request, the queue holds it
    expect(example.text('[data-testid="toggle-3"]')).toBe('★ favourite');
    expect(example.fixture.favoriteOf(3)).toBe(false);
    expect(example.fixture.calls).toEqual(['SpeciesList']);
    expect(example.text('[data-testid="queue"]')).toBe('1 write(s) waiting for the server');

    example.fixture.setOnline(true);
    await example.app.local()?.flush();
    await waitFor(() => example.text('[data-testid="queue"]') === 'in sync');

    expect(example.fixture.favoriteOf(3)).toBe(true);
    expect(example.text('[data-testid="toggle-3"]')).toBe('★ favourite');
    expect(example.fixture.calls).toEqual(['SpeciesList', 'ToggleFavorite']);

    example.unmount();
  });

  it('reports a row the server rejected through the atom, without losing the queue entry', async () => {
    const example = await mountExample();
    await waitFor(() => example.texts('[data-testid="name"]').length === 3);

    // the fixture answers with a GraphQL error for an id it does not hold
    example.fixture.species.delete(1);
    example.click('[data-testid="toggle-1"]');
    await waitFor(() => example.text('[data-testid="saved-1"]') === 'failed');

    expect(example.app.local()?.queue).toHaveLength(1);

    example.unmount();
  });
});
