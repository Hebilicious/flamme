/**
 * The lid's two slabs: which screen is current, and where the `species` slab goes.
 *
 * The dex and species slabs looked identical on both screens, so the device never said which half was
 * open. The current one now carries `aria-current="page"` and the `is-current` class, whose material
 * (`+layout.vue`: the LCD's green, dark ink) is distinct from the black default, from the hover
 * (`--ink-soft`) and from the press (`--shell-deep`). `test/browser-checks.ts` measures the computed
 * styles in a real browser; this file pins the attribute to the route, including the case the brief
 * names: a species reached by clicking a row rather than the slab.
 *
 * The `species` slab also reopens the species the reader looked at **last** (`src/last-species.ts`,
 * `sessionStorage`), instead of always landing on `/1`, and defaulting to `/1` when there is none.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { flushPromises } from '@vue/test-utils';
import { memoryAdapter, type LocalAdapter } from '@flamme/local';
import { afterEach, describe, expect, it } from 'vitest';

import { mountApp, waitFor, type MountedApp } from './helpers/app.js';
import { createMockTransport, dexFixture } from './helpers/mock-transport.js';

const mounted: MountedApp[] = [];

afterEach(() => {
  for (const app of mounted.splice(0)) {
    try {
      app.dispose();
    } catch {
      // already disposed by the test itself
    }
  }
});

/** Mounts the app at `path` over a small dex, on `adapter` when one is given (the reload case). */
async function open(
  path: string,
  options: { readonly adapter?: LocalAdapter; readonly keepLastSpecies?: boolean } = {},
): Promise<MountedApp> {
  const mock = createMockTransport({ species: dexFixture(20) });
  const app = await mountApp({
    transport: mock.transport,
    path,
    ...(options.adapter === undefined ? {} : { adapter: options.adapter }),
    ...(options.keepLastSpecies === undefined
      ? {}
      : { keepLastSpecies: options.keepLastSpecies }),
  });
  mounted.push(app);
  return app;
}

/** The lid's `dex` slab. */
function dexSlab(app: MountedApp) {
  return app.wrapper.find('[data-testid="dex-slab"]');
}

/**
 * The lid's `species` slab. It is found by its testid rather than by `href="/1"`: the slab reopens the
 * species the reader looked at last (`src/last-species.ts`), so its `href` is whatever that was.
 */
function speciesSlab(app: MountedApp) {
  return app.wrapper.find('[data-testid="species-slab"]');
}

/** Which slab is marked as the current page: `'dex'`, `'species'` or `null`. */
function currentSlab(app: MountedApp): string | null {
  if (dexSlab(app).attributes('aria-current') === 'page') {
    return 'dex';
  }
  if (speciesSlab(app).attributes('aria-current') === 'page') {
    return 'species';
  }
  return null;
}

describe('the lid’s tabs', () => {
  it('marks the dex slab on the list and the species slab on a species', async () => {
    const app = await open('/dex');
    await waitFor(() => app.wrapper.findAll('.dex-row').length > 0, app.client, 'the dex rows');
    expect(currentSlab(app)).toBe('dex');
    expect(dexSlab(app).classes()).toContain('is-current');
    expect(speciesSlab(app).classes()).not.toContain('is-current');

    await app.router.push('/1');
    await waitFor(
      () => app.wrapper.find('[data-testid="flavor-text"]').exists(),
      app.client,
      'the species screen',
    );
    expect(currentSlab(app)).toBe('species');
    expect(speciesSlab(app).classes()).toContain('is-current');
    expect(dexSlab(app).classes()).not.toContain('is-current');
  });

  it('follows a species reached by clicking a row, not the slab', async () => {
    const app = await open('/dex');
    await waitFor(() => app.wrapper.findAll('.dex-row').length > 0, app.client, 'the dex rows');
    expect(currentSlab(app)).toBe('dex');

    await app.wrapper.find('.dex-row[data-id="4"] .dex-row-link').trigger('click');
    await waitFor(
      () => app.router.currentRoute.value.path === '/4',
      app.client,
      'the species route',
    );
    await flushPromises();

    // the species slab is the current one, whichever trigger opened the screen
    expect(currentSlab(app)).toBe('species');
  });

  it('follows a move between species and a return to the list', async () => {
    const app = await open('/4');
    await waitFor(
      () => app.wrapper.find('[data-testid="flavor-text"]').exists(),
      app.client,
      'the species screen',
    );
    expect(currentSlab(app)).toBe('species');

    // a species → species move stays in the same section
    await app.wrapper.find('#move-panel .species-nav a[href="/5"]').trigger('click');
    await waitFor(() => app.router.currentRoute.value.path === '/5', app.client, 'the next species');
    expect(currentSlab(app)).toBe('species');

    // and back to the list, through the slab
    await dexSlab(app).trigger('click');
    await waitFor(
      () => app.router.currentRoute.value.path === '/dex',
      app.client,
      'the list route',
    );
    await flushPromises();
    expect(currentSlab(app)).toBe('dex');
  });

  it('reopens the species the reader looked at last, and defaults to /1', async () => {
    const app = await open('/dex');
    await waitFor(() => app.wrapper.findAll('.dex-row').length > 0, app.client, 'the dex rows');
    // no species has been opened in this session: the slab is the documented default
    expect(speciesSlab(app).attributes('href')).toBe('/1');

    await app.wrapper.find('.dex-row[data-id="4"] .dex-row-link').trigger('click');
    await waitFor(() => app.router.currentRoute.value.path === '/4', app.client, 'species 4');
    await flushPromises();
    // the species screen remembered itself, and the slab follows without a reload
    expect(speciesSlab(app).attributes('href')).toBe('/4');

    // leaving the section and coming back lands on the species the reader was on, not on Bulbasaur
    await dexSlab(app).trigger('click');
    await waitFor(() => app.router.currentRoute.value.path === '/dex', app.client, 'the list');
    expect(speciesSlab(app).attributes('href')).toBe('/4');
    await speciesSlab(app).trigger('click');
    await waitFor(() => app.router.currentRoute.value.path === '/4', app.client, 'species 4 again');
  });

  it('keeps the remembered species across a reload, in sessionStorage', async () => {
    const adapter = memoryAdapter();
    const first = await open('/7', { adapter });
    await waitFor(
      () => first.wrapper.find('[data-testid="flavor-text"]').exists(),
      first.client,
      'species 7',
    );
    first.dispose();

    // a second page load, the same tab: the slab opens where the reader left off
    const second = await open('/dex', { adapter, keepLastSpecies: true });
    await waitFor(
      () => second.wrapper.findAll('.dex-row').length > 0,
      second.client,
      'the dex rows',
    );
    expect(speciesSlab(second).attributes('href')).toBe('/7');
    second.dispose();
  });

  it('keeps the marks off every other control', async () => {
    const app = await open('/dex');
    await waitFor(() => app.wrapper.findAll('.dex-row').length > 0, app.client, 'the dex rows');
    // exactly one element in the shell is a current page, and it is a lid slab
    const marked = app.wrapper.findAll('[aria-current="page"]');
    expect(marked).toHaveLength(1);
    expect(marked[0]?.classes()).toContain('nav-slab');
  });

  it('gives the current slab a material of its own', async () => {
    // The three states have to be distinguishable, and the stylesheet is where that is decided: the
    // current slab is the LCD's green, the hover is the lighter black, the press is the deep red.
    const app = await open('/dex');
    await waitFor(() => app.wrapper.findAll('.dex-row').length > 0, app.client, 'the dex rows');
    const layout = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), '../src/pages/+layout.vue'),
      'utf8',
    );
    expect(layout).toMatch(/\.nav-slab\.is-current\s*\{[^}]*background: linear-gradient/);
    expect(layout).toMatch(/\.nav-slab\.is-current\s*\{[^}]*color: var\(--ink\)/);
    expect(layout).toMatch(/\.nav-slab:hover\s*\{[^}]*background: var\(--ink-soft\)/);
    expect(layout).toMatch(/\.nav-slab:active\s*\{[^}]*background: var\(--shell-deep\)/);
  });
});
