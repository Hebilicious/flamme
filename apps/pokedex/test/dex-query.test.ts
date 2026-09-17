/**
 * The list's filters as **URL state** (`/dex?q=&type=&gen=`, `src/dex-query.ts`).
 *
 * The search box, the type chips and the generation chips used to be component state, which meant a
 * filtered view could not be shared, bookmarked or restored: this file pins the four properties the
 * URL is now responsible for, all of them through a whole-app mount (the real router, the real route
 * table, the real documents):
 *
 * - a pasted URL reproduces the view, and so does a reload of it;
 * - typing **replaces** the history entry and a chip **pushes** one, so Back steps between views
 *   rather than between keystrokes;
 * - empty and default values are omitted, and an unknown value is no choice at all — with the URL left
 *   exactly as the reader wrote it;
 * - filtering costs **no request**: the list's one read carries the whole dex and the species screen's
 *   one read carries every generation, so a chip press is a local filter.
 */
import { flushPromises } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { mountApp, waitFor, type MountedApp } from './helpers/app.js';
import {
  COMPOSED_LIST_OPERATION,
  COMPOSED_PAGE_OPERATION,
  createMockTransport,
  dexFixture,
  isWarmRequest,
} from './helpers/mock-transport.js';

const DEX_SIZE = 300;

/** The app mounted at `path`, with a recording transport and the list rendered. */
async function open(path: string) {
  const mock = createMockTransport({ species: dexFixture(DEX_SIZE) });
  const app = await mountApp({ transport: mock.transport, path });
  await waitFor(
    () => app.wrapper.findAll('.dex-row').length > 0,
    app.client,
    'the dex rows',
  );
  return { app, mock };
}

/** The "N of M" label. */
function count(app: MountedApp): string {
  return app.wrapper.find('[data-testid="dex-count"]').text();
}

/** The search box's value. */
function searchText(app: MountedApp): string {
  const input = app.wrapper.find('[data-testid="dex-search"]').element;
  return input instanceof HTMLInputElement ? input.value : '';
}

/** The full path the router is on, query included. */
function fullPath(app: MountedApp): string {
  return app.router.currentRoute.value.fullPath;
}

/** `true` when the chip with `testid` is the pressed one. */
function pressed(app: MountedApp, testid: string): boolean {
  return app.wrapper.find(`[data-testid="${testid}"]`).attributes('aria-pressed') === 'true';
}

/** Types into the search box, as a reader does: the element's own value, then the input event. */
async function type(app: MountedApp, text: string): Promise<void> {
  await app.wrapper.find('[data-testid="dex-search"]').setValue(text);
  await flushPromises();
}

describe('the dex filters are the URL', () => {
  it('reproduces a pasted URL exactly', async () => {
    const { app, mock } = await open(`/dex?q=Testmon+42&type=grass&gen=1`);

    // the box shows the query's text, both chips are pressed where the URL says
    expect(searchText(app)).toBe('Testmon 42');
    expect(pressed(app, 'dex-type-grass')).toBe(true);
    expect(pressed(app, 'dex-type-all')).toBe(false);
    expect(pressed(app, 'dex-gen-1')).toBe(true);
    // the fixture puts ids 1..120 in Gen 1 and gives every one of them Grass as its first type
    expect(count(app)).toBe('1 of 300');
    expect(app.wrapper.find('.dex-row-name').text()).toBe('Testmon 42');
    // and reading it cost the one request the whole dex has always cost
    expect(mock.count(COMPOSED_LIST_OPERATION)).toBe(1);
    app.dispose();
  });

  it('omits empty and default values instead of writing q=&type=&gen=', async () => {
    const { app } = await open('/dex?q=&type=&gen=');
    // an empty query is no filter at all: the whole dex, with the default chips pressed
    expect(searchText(app)).toBe('');
    expect(count(app)).toBe('300 of 300');
    expect(pressed(app, 'dex-type-all')).toBe(true);
    expect(pressed(app, 'dex-gen-all')).toBe(true);
    expect(app.wrapper.find('[data-testid="dex-clear"]').exists()).toBe(false);

    // and clearing a real filter writes the canonical URL back, with no keys left behind
    await type(app, 'Testmon 42');
    expect(fullPath(app)).toBe('/dex?q=Testmon+42');
    await app.wrapper.find('[data-testid="dex-clear"]').trigger('click');
    await flushPromises();
    expect(fullPath(app)).toBe('/dex');
    app.dispose();
  });

  it('treats an unknown value as no choice, and leaves the URL alone', async () => {
    const { app } = await open('/dex?q=Testmon+42&type=Banana&gen=99');
    // the search is a real value and applies (`Testmon 42`, `Testmon 142` and `Testmon 242`); the type
    // and the generation are not choices this screen can show, so they are no choice at all rather
    // than a filter that keeps nothing
    expect(searchText(app)).toBe('Testmon 42');
    expect(pressed(app, 'dex-type-all')).toBe(true);
    expect(pressed(app, 'dex-gen-all')).toBe(true);
    expect(count(app)).toBe('3 of 300');
    // the reader's URL is left exactly as it was: nothing here rewrites what it read
    expect(fullPath(app)).toBe('/dex?q=Testmon+42&type=Banana&gen=99');

    // a real change writes from the values that are actually in force, and drops the dead ones
    await app.wrapper.find('[data-testid="dex-type-grass"]').trigger('click');
    await flushPromises();
    expect(fullPath(app)).toBe('/dex?q=Testmon+42&type=Grass');
    // only `Testmon 42` itself is Grass: the fixture cycles its types
    expect(count(app)).toBe('1 of 300');
    app.dispose();
  });

  it('replaces the entry while typing and pushes one for a chip', async () => {
    const { app } = await open('/dex');

    await type(app, 'Testmon 42');
    expect(fullPath(app)).toBe('/dex?q=Testmon+42');
    await type(app, 'Testmon 4');
    expect(fullPath(app)).toBe('/dex?q=Testmon+4');

    // a chip is a discrete choice, so it pushes an entry of its own
    await app.wrapper.find('[data-testid="dex-gen-1"]').trigger('click');
    await flushPromises();
    await waitFor(() => fullPath(app) === '/dex?q=Testmon+4&gen=1', app.client, 'the chip’s view');

    // Back steps to the pre-chip view, with the **whole** typed text in it: the two keystroke writes
    // replaced one entry, so there is no step per letter between the two views.
    app.router.back();
    await flushPromises();
    await waitFor(() => fullPath(app) === '/dex?q=Testmon+4', app.client, 'the pre-chip view');
    expect(searchText(app)).toBe('Testmon 4');
    expect(pressed(app, 'dex-gen-all')).toBe(true);
    expect(pressed(app, 'dex-gen-1')).toBe(false);

    // and forward restores the chip's view
    app.router.forward();
    await flushPromises();
    await waitFor(() => fullPath(app) === '/dex?q=Testmon+4&gen=1', app.client, 'the chip’s view again');
    expect(pressed(app, 'dex-gen-1')).toBe(true);
    expect(searchText(app)).toBe('Testmon 4');
    app.dispose();
  });

  it('filters in memory: no keystroke and no chip costs a request', async () => {
    const { app, mock } = await open('/dex');
    const reads = mock.count(COMPOSED_LIST_OPERATION);

    await type(app, 'Testmon 42');
    await app.wrapper.find('[data-testid="dex-type-grass"]').trigger('click');
    await flushPromises();
    await app.wrapper.find('[data-testid="dex-gen-1"]').trigger('click');
    await flushPromises();
    await app.wrapper.find('[data-testid="dex-clear"]').trigger('click');
    await flushPromises();

    expect(mock.count(COMPOSED_LIST_OPERATION)).toBe(reads);
    expect(reads).toBe(1);
    app.dispose();
  });

  it('keeps the URL through a reload and through a trip to a species and back', async () => {
    const { app } = await open('/dex?q=Testmon+42&gen=1');
    expect(count(app)).toBe('1 of 300');

    // opening the species the filter kept takes the choice along, and its learnset follows it
    await app.wrapper.find('.dex-row[data-id="42"] .dex-row-link').trigger('click');
    await waitFor(
      () => app.router.currentRoute.value.path === '/42',
      app.client,
      'the species screen',
    );
    expect(fullPath(app)).toBe('/42?gen=1');
    await waitFor(
      () => app.wrapper.find('[data-testid="move-counter"]').text().length > 0,
      app.client,
      'the learnset',
    );

    // and Back returns to the filtered view, not to an unfiltered dex
    app.router.back();
    await flushPromises();
    await waitFor(() => fullPath(app) === '/dex?q=Testmon+42&gen=1', app.client, 'the filtered list');
    expect(count(app)).toBe('1 of 300');
    expect(searchText(app)).toBe('Testmon 42');
    app.dispose();
  });
});

describe('the species screen’s generation is the URL', () => {
  it('reads ?gen=, and a chip press writes it without a request', async () => {
    const mock = createMockTransport({ species: dexFixture(DEX_SIZE) });
    const app = await mountApp({ transport: mock.transport, path: '/1?gen=1' });
    await waitFor(
      () => app.wrapper.find('[data-testid="move-counter"]').text().length > 0,
      app.client,
      'the learnset',
    );

    // the URL's generation is the partition on screen, and its chip is the pressed one
    expect(pressed(app, 'species-gen-1')).toBe(true);
    expect(app.wrapper.find('[data-testid="move-counter"]').text()).toBe('1 / 3');

    const reads = mock.calls.filter(
      (call) => call.operationName === COMPOSED_PAGE_OPERATION && !isWarmRequest(call, 1),
    ).length;

    // the same chip clears the choice (the documented toggle), and the screen falls back to the
    // species' own newest generation — the only one this species' learnset has
    await app.wrapper.find('[data-testid="species-gen-1"]').trigger('click');
    await flushPromises();
    expect(fullPath(app)).toBe('/1');
    expect(pressed(app, 'species-gen-1')).toBe(true);

    // a chip press is a local filter: the screen's one read carried every generation
    await app.wrapper.find('[data-testid="species-gen-1"]').trigger('click');
    await flushPromises();
    expect(fullPath(app)).toBe('/1?gen=1');
    const after = mock.calls.filter(
      (call) => call.operationName === COMPOSED_PAGE_OPERATION && !isWarmRequest(call, 1),
    ).length;
    expect(after).toBe(reads);
    app.dispose();
  });
});
