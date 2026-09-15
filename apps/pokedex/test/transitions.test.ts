/**
 * The app's own animations, asserted through the app: a row click navigates **inside**
 * `document.startViewTransition`, the list row's sprite and the species page's sprite register the
 * same `view-transition-name` (the shared element), and the favourite toggle registers its own.
 *
 * The stub replaces the API rather than the code under test, so the assertions are about what the
 * app asked the browser to do. What the browser then paints is asserted in the real browser
 * (`playwright-cli`: the `::view-transition` pseudo-element tree, see the README).
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { DOMWrapper } from '@vue/test-utils';

import { mountApp, waitFor, type MountedApp } from './helpers/app.js';
import { createMockTransport, dexFixture } from './helpers/mock-transport.js';

interface TransitionCall {
  ran: boolean;
}

/** Installs the API and records every call, running each callback. */
function installViewTransitions(): TransitionCall[] {
  const calls: TransitionCall[] = [];
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    writable: true,
    value: (callback: () => unknown) => {
      const record: TransitionCall = { ran: false };
      calls.push(record);
      const finished = (async (): Promise<void> => {
        await callback();
        record.ran = true;
      })();
      return { finished, ready: finished, updateCallbackDone: finished, skipTransition: () => {} };
    },
  });
  return calls;
}

afterEach(() => {
  Reflect.deleteProperty(document, 'startViewTransition');
  document.documentElement.removeAttribute('data-vt-direction');
});

/** The app on `/dex` with a small dex, rows painted. */
async function openDex() {
  const mock = createMockTransport({ species: dexFixture(20) });
  const app = await mountApp({ transport: mock.transport, path: '/dex' });
  await waitFor(() => app.wrapper.findAll('.dex-row').length > 0, app.client, 'the dex rows');
  return { app, mock };
}

/** The `view-transition-name` an element carries, or `''` when it carries none. */
function transitionName(wrapper: DOMWrapper<Element>): string {
  const element = wrapper.element;
  if (!(element instanceof HTMLElement)) {
    throw new Error('expected an HTML element');
  }
  return element.style.viewTransitionName;
}

/** The species page, painted. */
async function openSpecies(app: MountedApp): Promise<void> {
  await waitFor(
    () => app.wrapper.find('#species-sprite img').exists(),
    app.client,
    'the species page',
  );
}

describe('navigating from the list to a species', () => {
  it('pushes the route inside a view transition, with the shared sprite element named', async () => {
    const calls = installViewTransitions();
    const { app } = await openDex();

    // the row's sprite carries the name the detail page will use
    const rowSprite = app.wrapper.find('.dex-row[data-id="1"] .dex-row-sprite img');
    expect(transitionName(rowSprite)).toBe('sprite-1');

    await app.wrapper.find('.dex-row[data-id="1"] .dex-row-link').trigger('click');
    await openSpecies(app);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.ran).toBe(true);
    // client-side: the same document, a new route
    expect(app.router.currentRoute.value.path).toBe('/1');
    // the other half of the shared element
    expect(transitionName(app.wrapper.find('#species-sprite img'))).toBe('sprite-1');
    // a forward navigation publishes its direction for the stylesheet
    expect(document.documentElement.getAttribute('data-vt-direction')).toBe('forward');
    app.dispose();
  });

  it('still navigates when the API is missing', async () => {
    const { app } = await openDex();

    await app.wrapper.find('.dex-row[data-id="2"] .dex-row-link').trigger('click');
    await openSpecies(app);

    expect(app.router.currentRoute.value.path).toBe('/2');
    app.dispose();
  });

  it('still navigates when the reader asked for less motion, without starting a transition', async () => {
    const calls = installViewTransitions();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        onchange: null,
        dispatchEvent: () => false,
      }),
    });
    const { app } = await openDex();

    await app.wrapper.find('.dex-row[data-id="3"] .dex-row-link').trigger('click');
    await openSpecies(app);

    expect(app.router.currentRoute.value.path).toBe('/3');
    expect(calls).toEqual([]);
    Reflect.deleteProperty(window, 'matchMedia');
    app.dispose();
  });
});

describe('the favourite toggle', () => {
  it('names the star for its own state change and runs the write inside the transition', async () => {
    const calls = installViewTransitions();
    const mock = createMockTransport({ species: dexFixture(20) });
    const app = await mountApp({ transport: mock.transport, path: '/1' });
    await openSpecies(app);

    const star = app.wrapper.find('#favorite');
    expect(transitionName(star)).toBe('');

    await star.trigger('click');
    await waitFor(
      () => app.wrapper.find('#favorite svg').attributes('fill') === 'goldenrod',
      app.client,
      'the optimistic star',
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.ran).toBe(true);
    // a state change does not travel, so it does not slide the page
    expect(document.documentElement.getAttribute('data-vt-direction')).toBe('none');
    // the write went out (one mutation) and the name is released afterwards
    expect(mock.count('ToggleFavorite')).toBe(1);
    await waitFor(
      () => transitionName(app.wrapper.find('#favorite')) === '',
      app.client,
      'the released transition name',
    );
    app.dispose();
  });

  it('toggles from a list row through the same transition', async () => {
    const calls = installViewTransitions();
    const { app, mock } = await openDex();

    const star = app.wrapper.find('[data-testid="dex-favorite-4"]');
    await star.trigger('click');
    await waitFor(
      () =>
        app.wrapper.find('[data-testid="dex-favorite-4"]').attributes('aria-pressed') === 'true',
      app.client,
      'the optimistic row star',
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.ran).toBe(true);
    expect(mock.count('ToggleFavoriteFromList')).toBe(1);
    app.dispose();
  });
});

describe('the list filter transition', () => {
  it('runs a generation change inside a transition, without a request', async () => {
    const calls = installViewTransitions();
    const mock = createMockTransport({ species: dexFixture(300) });
    const app = await mountApp({ transport: mock.transport, path: '/dex' });
    await waitFor(() => app.wrapper.findAll('.dex-row').length > 0, app.client, 'the dex rows');
    const before = mock.calls.length;

    // the fixture spreads 300 species over three generations, 120/120/60
    await app.wrapper.find('[data-testid="dex-gen-2"]').trigger('click');
    await waitFor(
      () => app.wrapper.find('[data-testid="dex-count"]').text() === '120 of 300',
      app.client,
      'the second generation',
    );
    expect(calls).toHaveLength(1);
    // stepping from "all" to one generation is not travel: it cross-fades
    expect(document.documentElement.getAttribute('data-vt-direction')).toBe('none');

    // stepping forward through the generations slides forward
    await app.wrapper.find('[data-testid="dex-gen-3"]').trigger('click');
    await waitFor(
      () => app.wrapper.find('[data-testid="dex-count"]').text() === '60 of 300',
      app.client,
      'the third generation',
    );
    expect(calls).toHaveLength(2);
    expect(document.documentElement.getAttribute('data-vt-direction')).toBe('forward');
    expect(mock.calls.length).toBe(before);
    app.dispose();
  });
});
