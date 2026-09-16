/**
 * Right-click removes a favourite.
 *
 * The drawer entry, the species page's star and a dex row's star are all "the favourite" for one
 * species, and a right-click on any of them removes that one favourite: the same optimistic payload
 * as a toggle, through the same local-first write, so it is visible immediately and (see
 * `local-first.test.ts`) survives the network being gone.
 *
 * The browser's own menu is suppressed **only where the app acts**. On an entry (a favourite by
 * construction) and on a filled star it is `preventDefault`ed; on an empty star there is nothing to
 * remove, so the menu stays the reader's.
 */
import { flushPromises } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { mountApp, waitFor, type MountedApp } from './helpers/app.js';
import { createMockTransport, dexFixture, type MockTransport } from './helpers/mock-transport.js';

/** One delegation's events, so the test can assert the whole surface of a right-click. */
interface Removal {
  readonly event: MouseEvent;
  readonly subject: HTMLElement;
}

/**
 * Right-clicks `selector`, as the browser does: a real `contextmenu` on the element, bubbling and
 * cancelable. The event is built by hand rather than through `trigger`, because whether the browser's
 * menu is suppressed is exactly `defaultPrevented`, and that is only observable on a cancelable event.
 */
async function rightClick(app: MountedApp, selector: string): Promise<Removal> {
  const subject = app.wrapper.find(selector).element;
  if (!(subject instanceof HTMLElement)) {
    throw new Error(`${selector} is not an HTML element`);
  }
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
  subject.dispatchEvent(event);
  await flushPromises();
  return { event, subject };
}

/** The species page of `/1`, with species 1 already a favourite. */
async function openFavourite(): Promise<{ app: MountedApp; mock: MockTransport }> {
  const mock = createMockTransport({ species: dexFixture(20), favorites: [1] });
  const app = await mountApp({ transport: mock.transport, path: '/1' });
  await waitFor(
    () => app.wrapper.find('[data-testid="favorites-list"] .favorite-entry').exists(),
    app.client,
    'the drawer entry',
  );
  return { app, mock };
}

describe('a right-click on a favourite', () => {
  it('removes the drawer entry optimistically, through its own local-first mutation', async () => {
    const { app, mock } = await openFavourite();
    // the drawer holds species 1, and the species page's star agrees with it
    expect(app.wrapper.find('[data-testid="favorites-list"]').findAll('.favorite-entry')).toHaveLength(
      1,
    );
    expect(app.wrapper.find('#favorite svg').attributes('fill')).toBe('goldenrod');

    const { event } = await rightClick(app, '[data-testid="favorites-list"] .favorite-entry');

    // the browser's menu is out of the way for this target
    expect(event.defaultPrevented).toBe(true);
    // the entry is gone in the same frame, and so is the star: one optimistic write moved both
    expect(app.wrapper.find('[data-testid="favorites-list"] .favorite-entry').exists()).toBe(false);
    expect(app.wrapper.find('[data-testid="favorites-empty"]').exists()).toBe(true);
    expect(app.wrapper.find('#favorite svg').attributes('fill')).toBe('none');
    // exactly one write, and it is the removal
    expect(mock.count('RemoveFavorite')).toBe(1);
    expect(mock.count('ToggleFavorite')).toBe(0);
    app.dispose();
  });

  it('removes from the species page star, and lets the write out once', async () => {
    const mock = createMockTransport({ species: dexFixture(20), favorites: [1] });
    const app = await mountApp({ transport: mock.transport, path: '/1' });
    await waitFor(
      () => app.wrapper.find('#favorite svg').attributes('fill') === 'goldenrod',
      app.client,
      'the filled star',
    );

    const { event } = await rightClick(app, '#favorite');

    expect(event.defaultPrevented).toBe(true);
    expect(app.wrapper.find('#favorite svg').attributes('fill')).toBe('none');
    expect(mock.count('ToggleFavorite')).toBe(1);
    expect(mock.count('RemoveFavorite')).toBe(0);
    app.dispose();
  });

  it('removes from a dex row star', async () => {
    const mock = createMockTransport({ species: dexFixture(20), favorites: [4] });
    const app = await mountApp({ transport: mock.transport, path: '/dex' });
    await waitFor(() => app.wrapper.findAll('.dex-row').length > 0, app.client, 'the dex rows');
    const star = '[data-testid="dex-favorite-4"]';
    expect(app.wrapper.find(star).attributes('aria-pressed')).toBe('true');

    const { event } = await rightClick(app, star);

    expect(event.defaultPrevented).toBe(true);
    expect(app.wrapper.find(star).attributes('aria-pressed')).toBe('false');
    expect(mock.count('ToggleFavoriteFromList')).toBe(1);
    app.dispose();
  });

  it('leaves the browser menu alone where there is nothing to remove', async () => {
    // species 2 is not a favourite: its star's right-click is not the app's business
    const mock = createMockTransport({ species: dexFixture(20), favorites: [1] });
    const app = await mountApp({ transport: mock.transport, path: '/2' });
    await waitFor(
      () => app.wrapper.find('#species-sprite img').exists(),
      app.client,
      'the species page',
    );
    expect(app.wrapper.find('#favorite svg').attributes('fill')).toBe('none');

    const { event } = await rightClick(app, '#favorite');

    expect(event.defaultPrevented).toBe(false);
    expect(mock.count('ToggleFavorite')).toBe(0);
    app.dispose();
  });
});
