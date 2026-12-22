import { flushPromises } from '@vue/test-utils';
import { afterEach, expect, it } from 'vitest';

import { resetDexPosition } from '../src/dex-scroll.js';
import { resetPartyStore } from '../src/party-store.js';
import { resetTelemetry, useFlammeTelemetry } from '../src/telemetry.js';
import { mountApp, waitFor, type MountedApp } from './helpers/app.js';
import { createMockTransport, dexFixture } from './helpers/mock-transport.js';

let app: MountedApp;
afterEach(() => {
  app?.dispose();
  resetDexPosition();
  resetPartyStore();
  resetTelemetry();
});

async function open(path: string) {
  const mock = createMockTransport({ species: dexFixture(24), favorites: [1, 3, 14] });
  app = await mountApp({ transport: mock.transport, path, attachTo: document.body });
  await waitFor(() => app.wrapper.find('.dex-row-name').exists(), app.client);
  return mock;
}

function names(): string[] {
  return app.wrapper.findAll('.dex-row-name').map((entry) => entry.text());
}

async function press(id: string, shiftKey = false): Promise<void> {
  await app.wrapper.find(`[data-testid="dex-${id}"]`).trigger('click', { shiftKey });
  await flushPromises();
}

it('intersects two types, category and collection membership locally in either view', async () => {
  const mock = await open('/dex?type=poison&type2=grass&flags=starter,legendary&fav=1&tag=keep');
  const initial = mock.calls.length;
  expect(names()).toEqual(['Bulbasaur', 'Venusaur']);
  await press('party-3');
  await press('party');
  await press('view-grid');
  expect(names()).toEqual(['Venusaur']);
  expect(app.router.currentRoute.value.query).toMatchObject({
    type: 'Poison',
    type2: 'Grass',
    flags: 'starter,legendary',
    party: '1',
    fav: '1',
    view: 'grid',
    tag: 'keep',
  });
  expect(useFlammeTelemetry().localCacheReads.value).toBe(1);
  await press('party-3');
  expect(app.wrapper.find('[data-testid="dex-empty"]').exists()).toBe(true);
  await press('clear');
  expect(app.router.currentRoute.value.query).toEqual({ view: 'grid', tag: 'keep' });
  expect(mock.calls.slice(initial)).toEqual([]);
});

it('promotes the second type and resolves stat ties with the selected secondary order', async () => {
  await open('/dex?type=Grass&type2=Poison');
  await press('type-grass');
  expect(app.router.currentRoute.value.query).toEqual({ type: 'Poison' });
  await press('sort-spa');
  await press('sort-name', true);
  await press('sort-name', true);
  expect(app.router.currentRoute.value.query).toMatchObject({ sort: '-spa,-name' });
  expect(names()).toEqual(['Venusaur', 'Ivysaur', 'Bulbasaur']);
  await press('view-grid');
  expect(names()).toEqual(['Venusaur', 'Ivysaur', 'Bulbasaur']);
});

it('cancels a populated command search and jumps to the exact dex number with the keyboard', async () => {
  await open('/dex?gen=1');
  const toggle = async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
    await flushPromises();
    return app.wrapper.find('[data-testid="omni-search"]');
  };
  const input = await toggle();
  await input.setValue('Bulba');
  await input.trigger('keydown', { key: 'Escape' });
  expect(app.wrapper.find('dialog[open]').exists()).toBe(false);
  const jump = await toggle();
  await jump.setValue('#0002');
  await jump.trigger('keydown', { key: 'Enter' });
  await waitFor(() => app.router.currentRoute.value.path === '/2', app.client);
  expect(app.router.currentRoute.value.query).toEqual({ gen: '1' });
});

function focusedId() {
  return document.activeElement?.closest('.dex-row')?.getAttribute('data-id');
}

it('pages through virtual results with focus on the first destination link', async () => {
  await open('/dex');
  await press('page-next');
  expect(focusedId()).toBe('9');
  await app.wrapper
    .find('.dex-row[data-active] .dex-row-link')
    .trigger('keydown', { key: 'PageDown' });
  await flushPromises();
  expect(focusedId()).toBe('17');
  expect(app.wrapper.find('[data-testid="dex-page-next"]').attributes('disabled')).toBeDefined();
  await press('page-previous');
  expect(focusedId()).toBe('9');
});

it('uses the first chosen sort key as the primary order in the touch sheet', async () => {
  await open('/dex');
  await press('sort');
  async function choose(label: string): Promise<void> {
    const button = app.wrapper.findAll('dialog button').find((item) => item.text() === label);
    expect(button).toBeDefined();
    await button?.trigger('click');
  }
  await choose('SpA');
  await flushPromises();
  expect(app.router.currentRoute.value.query['sort']).toBe('-spa');
  expect(app.wrapper.find('dialog').text()).not.toContain('Apply');
  await choose('Spe');
  await flushPromises();
  expect(app.router.currentRoute.value.query['sort']).toBe('-spa,-spe');
  await app.wrapper.find('dialog [aria-label="Move down"]').trigger('click');
  await flushPromises();
  expect(app.router.currentRoute.value.query['sort']).toBe('-spe,-spa');
  await app.wrapper.find('dialog [aria-label="Direction for spe"]').trigger('click');
  await app.wrapper.find('dialog [role="option"]').trigger('click');
  await flushPromises();
  expect(app.router.currentRoute.value.query['sort']).toBe('spe,-spa');
  await app.wrapper.find('dialog [aria-label="Remove"]').trigger('click');
  await flushPromises();
  expect(app.router.currentRoute.value.query['sort']).toBe('-spa');
  await choose('Reset');
  await flushPromises();
  expect(app.router.currentRoute.value.query['sort']).toBeUndefined();
  expect(app.wrapper.find('.sheet-actions button').attributes('disabled')).toBeDefined();
  await choose('Done');
  expect(app.wrapper.find('dialog').exists()).toBe(false);
});
