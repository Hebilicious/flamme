/**
 * The list view (`/dex`): the windowed rows, the local search, the type and generation filters, the
 * keyboard navigation, and the request count that makes "search does not refetch" true.
 *
 * The mount is the whole app (the client, the generated route table, the layout), against a mock
 * transport that answers the composed list document with 300 species, so the assertions are about
 * the app's behaviour rather than a component in isolation.
 */
import { flushPromises } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import type { DOMWrapper } from '@vue/test-utils';

import type { TransportFn } from '@flamme/runtime';

import { mountApp, waitFor, type MountedApp } from './helpers/app.js';
import {
  COMPOSED_LIST_OPERATION,
  createMockTransport,
  dexFixture,
} from './helpers/mock-transport.js';
import { SPRITE_SLOT_NAME, prepareSpriteMorph, spriteSlotSource } from '../src/sprite-slot.js';

const DEX_SIZE = 300;

/** Every operation fails, so the loader's error is what the page renders. */
const failingTransport: TransportFn = () =>
  Promise.resolve({ data: null, errors: [{ message: 'the dex is on strike' }] });

/** The app mounted at `/dex`, with a recording transport. */
async function openDex(options: { readonly species?: number; readonly delayMs?: number } = {}) {
  const mock = createMockTransport({
    species: dexFixture(options.species ?? DEX_SIZE),
    ...(options.delayMs === undefined ? {} : { delayMs: options.delayMs }),
  });
  const app = await mountApp({ transport: mock.transport, path: '/dex' });
  await waitFor(
    () => app.wrapper.find('[data-testid="dex-count"]').exists(),
    app.client,
    'the dex toolbar',
  );
  return { app, mock };
}

/** The rows currently in the DOM. */
function rows(app: MountedApp) {
  return app.wrapper.findAll('.dex-row');
}

/** The dex numbers the rendered rows show. */
function renderedNumbers(app: MountedApp): string[] {
  return rows(app)
    .map((row) => row.find('.dex-row-number').text())
    .filter((text) => text.length > 0);
}

/** The `view-transition-name` an element carries, or `''` when it carries none. */
function transitionName(wrapper: DOMWrapper<Element>): string {
  const element = wrapper.element;
  if (!(element instanceof HTMLElement)) {
    throw new Error('expected an HTML element');
  }
  return element.style.viewTransitionName;
}

/** Every slot in the rendered rows that carries the app's shared name. */
function namedSlots(app: MountedApp): string[] {
  return rows(app)
    .map((row) => row.find('.dex-row-sprite'))
    .filter((slot) => slot.exists())
    .map((slot) => transitionName(slot))
    .filter((name) => name !== '');
}

/** The "N of M" label. */
function countLabel(app: MountedApp): string {
  return app.wrapper.find('[data-testid="dex-count"]').text();
}

/**
 * The element behind a wrapper, narrowed to the type the test needs. jsdom's DOM is typed loosely
 * (`Element`), and narrowing once here keeps the assertions cast-free.
 */
function elementOf<TElement extends Element>(
  app: MountedApp,
  selector: string,
  kind: new () => TElement,
): TElement {
  const wrapper = app.wrapper.find(selector);
  const element = wrapper.element;
  if (!(element instanceof kind)) {
    throw new Error(`${selector} is not a ${kind.name}`);
  }
  return element;
}

/** The search box. */
function searchBox(app: MountedApp): HTMLInputElement {
  return elementOf(app, '[data-testid="dex-search"]', HTMLInputElement);
}

/** Types into the search box, as a reader does. */
async function search(app: MountedApp, query: string): Promise<void> {
  await app.wrapper.find('[data-testid="dex-search"]').setValue(query);
  await flushPromises();
}

/** The names the window is showing. */
function renderedNames(app: MountedApp): string[] {
  return rows(app).map((row) => row.find('.dex-row-name').text());
}

describe('the list view', () => {
  it('loads the whole dex in one request and renders a window of it', async () => {
    const { app, mock } = await openDex();

    expect(mock.count(COMPOSED_LIST_OPERATION)).toBe(1);
    expect(countLabel(app)).toBe('300 of 300');
    // the DOM holds a window, not the list: 300 rows in a scroll container would be 300 components
    expect(rows(app).length).toBeGreaterThan(5);
    expect(rows(app).length).toBeLessThan(40);
    expect(renderedNumbers(app)[0]).toBe('#0001');
    expect(app.wrapper.find('[data-testid="dex-rows"]').attributes('style')).toContain(
      `${String(DEX_SIZE * 72)}px`,
    );
    app.dispose();
  });

  it('renders the type filter from the API, with every type the schema declares', async () => {
    const { app } = await openDex();
    const chips = app.wrapper.findAll('[data-testid^="dex-type-"]');
    // 18 types plus the "All types" chip
    expect(chips).toHaveLength(19);
    expect(app.wrapper.find('[data-testid="dex-type-grass"]').exists()).toBe(true);
    app.dispose();
  });

  it('shows skeleton rows on the first paint, then the loaded rows', async () => {
    // `loaders: false` is the pending-paint variant: the navigation runs no loader, so the page's own
    // read is what fills the list and the first paint is the `@loading(count: 8)` frame.
    const mock = createMockTransport({ species: dexFixture(20), delayMs: 5 });
    const app = await mountApp({ transport: mock.transport, path: '/dex', loaders: false });
    await flushPromises();

    expect(rows(app)).toHaveLength(0);
    expect(app.wrapper.find('[data-testid="dex-rows"]').exists()).toBe(false);
    expect(app.wrapper.find('[data-testid="dex-count"]').text()).toBe('0 of 0');

    await waitFor(() => rows(app).length > 0, app.client, 'the loaded rows');
    expect(countLabel(app)).toBe('20 of 20');
    app.dispose();
  });

  it('filters by name as you type, with no request per keystroke', async () => {
    const { app, mock } = await openDex();
    const before = mock.calls.length;

    await search(app, 'Testmon 142');
    expect(countLabel(app)).toBe('1 of 300');
    expect(renderedNames(app)).toEqual(['Testmon 142']);

    await search(app, 'pika');
    expect(countLabel(app)).toBe('0 of 300');
    expect(app.wrapper.find('[data-testid="dex-empty"]').exists()).toBe(true);

    await search(app, 'bulba');
    expect(renderedNames(app)).toEqual(['Bulbasaur']);

    // one request for the whole dex, and not one more for the search
    expect(mock.calls.length).toBe(before);
    expect(mock.count(COMPOSED_LIST_OPERATION)).toBe(1);
    app.dispose();
  });

  it('filters by dex number, hash and leading zeros included', async () => {
    const { app, mock } = await openDex();
    const before = mock.calls.length;

    // `#0025` prefixes dex number 25, and 250..259 too: the number filter is a prefix, not equality
    await search(app, '#0025');
    expect(renderedNames(app)[0]).toBe('Testmon 25');
    expect(countLabel(app)).toBe('11 of 300');

    await search(app, '299');
    expect(renderedNames(app)).toEqual(['Testmon 299']);

    await search(app, '3');
    // the number filter keeps every id starting with 3, in dex order
    expect(renderedNumbers(app)[0]).toBe('#0003');
    expect(renderedNumbers(app)).toContain('#0030');
    expect(mock.calls.length).toBe(before);
    app.dispose();
  });

  it('filters by type, and combines it with the search', async () => {
    const { app, mock } = await openDex();
    const before = mock.calls.length;

    await app.wrapper.find('[data-testid="dex-type-ghost"]').trigger('click');
    await flushPromises();
    const ghosts = renderedNames(app);
    expect(ghosts.length).toBeGreaterThan(0);
    expect(ghosts.every((name) => name.startsWith('Testmon'))).toBe(true);
    expect(app.wrapper.find('[data-testid="dex-type-ghost"]').attributes('aria-pressed')).toBe(
      'true',
    );

    await search(app, 'Testmon 5');
    expect(renderedNames(app).every((name) => name.includes('5'))).toBe(true);

    // clicking the active chip clears it
    await app.wrapper.find('[data-testid="dex-type-ghost"]').trigger('click');
    await flushPromises();
    expect(app.wrapper.find('[data-testid="dex-type-ghost"]').attributes('aria-pressed')).toBe(
      'false',
    );
    expect(mock.calls.length).toBe(before);
    app.dispose();
  });

  it('filters by generation', async () => {
    const { app, mock } = await openDex();
    const before = mock.calls.length;

    // dexFixture spreads ids 1..300 over generations 1..3 (120 per generation)
    await app.wrapper.find('[data-testid="dex-gen-3"]').trigger('click');
    await flushPromises();
    expect(countLabel(app)).toBe('60 of 300');
    expect(renderedNumbers(app)[0]).toBe('#0241');

    await app.wrapper.find('[data-testid="dex-gen-2"]').trigger('click');
    await flushPromises();
    expect(countLabel(app)).toBe('120 of 300');
    expect(renderedNumbers(app)[0]).toBe('#0121');
    expect(mock.calls.length).toBe(before);
    app.dispose();
  });

  it('clears every filter with the Clear control', async () => {
    const { app } = await openDex();

    await search(app, 'Testmon 7');
    await app.wrapper.find('[data-testid="dex-type-normal"]').trigger('click');
    await flushPromises();
    expect(countLabel(app)).not.toBe('300 of 300');

    await app.wrapper.find('[data-testid="dex-clear"]').trigger('click');
    await flushPromises();

    expect(countLabel(app)).toBe('300 of 300');
    expect(searchBox(app).value).toBe('');
    expect(app.wrapper.find('[data-testid="dex-clear"]').exists()).toBe(false);
    app.dispose();
  });
});

describe('the list keyboard navigation', () => {
  it('moves the active row with the arrow keys and opens it with Enter', async () => {
    const { app } = await openDex();
    const search$ = app.wrapper.find('[data-testid="dex-search"]');

    expect(rows(app)[0]?.attributes('data-active')).toBe('true');

    await search$.trigger('keydown', { key: 'ArrowDown' });
    await search$.trigger('keydown', { key: 'ArrowDown' });
    await flushPromises();

    const active = rows(app).find((row) => row.attributes('data-active') === 'true');
    expect(active?.attributes('data-id')).toBe('3');
    expect(active?.attributes('aria-current')).toBe('true');

    await search$.trigger('keydown', { key: 'End' });
    await flushPromises();
    // the window follows the cursor to the end of the filtered list
    const last = rows(app).find((row) => row.attributes('data-active') === 'true');
    expect(last?.attributes('data-id')).toBe(String(DEX_SIZE));

    await search$.trigger('keydown', { key: 'Home' });
    await flushPromises();

    await search$.trigger('keydown', { key: 'ArrowDown' });
    await search$.trigger('keydown', { key: 'Enter' });
    await waitFor(
      () => app.router.currentRoute.value.path === '/2',
      app.client,
      'the navigation Enter started',
    );
    app.dispose();
  });

  it('clears the query with Escape, and focuses the box with /', async () => {
    const { app } = await openDex();
    const search$ = app.wrapper.find('[data-testid="dex-search"]');

    await search(app, 'Testmon 9');
    expect(countLabel(app)).not.toBe('300 of 300');

    await search$.trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(countLabel(app)).toBe('300 of 300');

    // The mount is detached from the document, so `document.activeElement` cannot observe this in
    // jsdom; the handler's own call to `focus()` is the observable effect (the browser check covers
    // the real cursor).
    const input = searchBox(app);
    const focus = vi.spyOn(input, 'focus');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '/' }));
    await flushPromises();
    expect(focus).toHaveBeenCalledOnce();
    app.dispose();
  });
});

describe('the list rows', () => {
  it('names the activated row as the shared sprite slot, and nothing else', async () => {
    // The slot's source is module state (it survives a navigation so the way back can morph too):
    // reset it, so "at rest" means at rest rather than "however the previous test left it".
    spriteSlotSource.value = null;
    const { app } = await openDex();
    const first = rows(app)[0];
    const slot = first?.find('.dex-row-sprite');
    // the name is on the slot, not on the `<img>` inside it: a cold move arrives before its image
    // does, and the two sides can only pair on an element that exists on both
    expect(slot?.exists()).toBe(true);
    // At rest the list names nothing at all: the slot name is published by the press
    // (`prepareSpriteMorph`), so a rendered row the scroll container has clipped away can never be
    // snapshotted into the transition overlay and painted over the device's chrome.
    expect(namedSlots(app)).toEqual([]);

    // The press names and measures the row it happened on: `sprite-slot`, the same constant the
    // species screen's hero wears, which is what makes the browser interpolate one box into the other.
    prepareSpriteMorph(1);
    await flushPromises();
    expect(namedSlots(app)).toEqual([SPRITE_SLOT_NAME]);
    expect(spriteSlotSource.value).toBe(1);
    expect(rows(app)[0]?.find('.dex-row-sprite').attributes('style')).toContain(SPRITE_SLOT_NAME);

    // A press on a row the window does not hold (a species far outside it) names nothing: there is no
    // slot to measure, so the navigation swaps the sprite in place instead of flying it.
    prepareSpriteMorph(299);
    await flushPromises();
    expect(namedSlots(app)).toEqual([]);
    app.dispose();
  });

  it('reserves the counter’s width, so a filter cannot move the box beside it', async () => {
    const { app } = await openDex();
    const counter = app.wrapper.find('[data-testid="dex-count"]');
    // the widest text the chip can hold, from the total's own digit count: `300 of 300` is 10ch
    expect(counter.attributes('style')).toContain('--count-width: 10ch');
    await search(app, 'Testmon 142');
    expect(countLabel(app)).toBe('1 of 300');
    // the same chip, the same reserved width, whatever the count says
    expect(app.wrapper.find('[data-testid="dex-count"]').attributes('style')).toContain(
      '--count-width: 10ch',
    );
    app.dispose();
  });

  it('toggles a favourite from the row with exactly one mutation', async () => {
    const { app, mock } = await openDex();
    const star = app.wrapper.find('[data-testid="dex-favorite-1"]');

    expect(star.attributes('aria-pressed')).toBe('false');
    await star.trigger('click');
    await waitFor(
      () => app.wrapper.find('[data-testid="dex-favorite-1"]').attributes('aria-pressed') === 'true',
      app.client,
      'the optimistic star',
    );

    await waitFor(() => app.local.status.pending === 0, app.client, 'the delivered write');
    expect(mock.count('ToggleFavoriteFromList')).toBe(1);
    expect(app.wrapper.find('[data-testid="dex-favorite-1"]').attributes('aria-pressed')).toBe(
      'true',
    );
    app.dispose();
  });

  it('shows the error view when the list document fails', async () => {
    const app = await mountApp({ transport: failingTransport, path: '/dex' });

    await waitFor(
      () => app.wrapper.find('[data-testid="error-panel"]').exists(),
      app.client,
      'the error panel',
    );
    expect(app.wrapper.text()).toContain('the dex is on strike');
    app.dispose();
  });
});
