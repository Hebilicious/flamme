/**
 * The app's own animations, asserted through the app: a row click navigates **inside**
 * `document.startViewTransition`, names the row it leaves as the shared sprite slot's source and the
 * hero it lands on as its destination, and a favourite toggle starts **no** transition at all: it pops
 * the star it was pressed on.
 *
 * The stub replaces the API rather than the code under test, so the assertions are about what the app
 * asked the browser to do: the named set it handed over **at the moment the snapshot was taken** is
 * read back out of the stub. What the browser then paints is asserted in the real browser
 * (`test/browser-checks.ts`: frame sampling across a toggle, the pseudo-element tree of every
 * navigation trigger, the group's transform series over time and the frames themselves; see the
 * README).
 */
import { afterEach, describe, expect, it } from 'vitest';

import { flushPromises, type DOMWrapper } from '@vue/test-utils';

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Info } from '$flamme';

import { FAVORITE_POP_CLASS } from '../src/favorite-feedback.js';
import { SPRITE_SLOT_NAME, spriteSlotSource } from '../src/sprite-slot.js';
import { TRANSITION_DIRECTION_ATTRIBUTE } from '../src/view-transition.js';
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

/** Every element carrying a `view-transition-name` inside `root`, in document order, as `name:tag`. */
function namedIn(root: ParentNode): string[] {
  return [...root.querySelectorAll('*')]
    .map((element) => {
      if (!(element instanceof HTMLElement)) {
        return '';
      }
      const name = element.style.viewTransitionName;
      return name === '' ? '' : `${name}:${element.tagName.toLowerCase()}`;
    })
    .filter((entry) => entry !== '')
    .toSorted();
}

/**
 * Every element in the app that carries a `view-transition-name`, sorted.
 *
 * A name is what puts an element into the browser's snapshot tree, so this is the list of things a
 * transition captures. Both ends of a move into a species screen wear the app's one name
 * (`SPRITE_SLOT_NAME`, `src/sprite-slot.ts`): the row the reader activated — or the hero they are
 * leaving, which already wears it — and the destination hero. Nothing else is ever named. Between
 * navigations the list is the hero alone on a species screen and empty on the dex, which is the
 * documented fallback for a trigger with no visible source.
 */
function namedElements(app: MountedApp): string[] {
  return namedIn(app.wrapper.element);
}

/** The name of the app's one named element, asserted to be the hero. */
function heroName(app: MountedApp): string | null {
  const names = namedElements(app);
  if (names.length === 0) {
    return null;
  }
  expect(names).toEqual([`${SPRITE_SLOT_NAME}:div`]);
  expect(transitionName(app.wrapper.find('.species-sprite-frame'))).toBe(SPRITE_SLOT_NAME);
  return names[0] ?? null;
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
  it('pushes a warm navigation inside a view transition, with the row and the hero sharing one name', async () => {
    const calls = installViewTransitions();
    const { app } = await openDex();

    const rowSprite = app.wrapper.find('.dex-row[data-id="1"] .dex-row-sprite');
    expect(transitionName(rowSprite)).toBe('');
    expect(namedElements(app)).toEqual([]);

    const link = app.wrapper.find('.dex-row[data-id="1"] .dex-row-link');
    await link.trigger('pointerdown');
    await waitFor(
      () => app.client.readQuery(Info, { id: 1 }).data !== null,
      app.client,
      'the warmed species',
    );

    await link.trigger('click');
    expect(transitionName(rowSprite)).toBe(SPRITE_SLOT_NAME);
    expect(namedElements(app)).toEqual([`${SPRITE_SLOT_NAME}:div`]);
    await openSpecies(app);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.ran).toBe(true);
    expect(app.router.currentRoute.value.path).toBe('/1');
    expect(document.documentElement.getAttribute('data-vt-direction')).toBe('forward');
    expect(heroName(app)).toBe(`${SPRITE_SLOT_NAME}:div`);
    expect(spriteSlotSource.value).toBeNull();
    app.dispose();
  });

  it('starts the same transition from the lid’s species slab, travelling from row 1', async () => {
    const calls = installViewTransitions();
    const { app } = await openDex();

    expect(transitionName(app.wrapper.find('.dex-row[data-id="1"] .dex-row-sprite'))).toBe('');
    const slab = app.wrapper.find('.nav-slab[href="/1"]');
    expect(slab.exists()).toBe(true);
    expect(namedElements(app)).toEqual([]);
    await slab.trigger('click');
    expect(transitionName(app.wrapper.find('.dex-row[data-id="1"] .dex-row-sprite'))).toBe(
      SPRITE_SLOT_NAME,
    );
    await openSpecies(app);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.ran).toBe(true);
    expect(app.router.currentRoute.value.path).toBe('/1');
    expect(document.documentElement.getAttribute(TRANSITION_DIRECTION_ATTRIBUTE)).toBe('forward');
    expect(app.wrapper.find('.dex-row[data-id="1"] .dex-row-sprite').exists()).toBe(false);
    expect(heroName(app)).toBe(`${SPRITE_SLOT_NAME}:div`);
    app.dispose();
  });

  it('animates a cold move too, because the route no longer waits for its data', async () => {
    const calls = installViewTransitions();
    const { app } = await openDex();

    const link = app.wrapper.find('.dex-row[data-id="2"] .dex-row-link');
    await link.trigger('click');
    await openSpecies(app);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.ran).toBe(true);
    expect(document.documentElement.getAttribute('data-vt-direction')).toBe('forward');
    expect(app.router.currentRoute.value.path).toBe('/2');
    expect(heroName(app)).toBe(`${SPRITE_SLOT_NAME}:div`);
    app.dispose();
  });

  it('has the hero slot in the pending markup of a cold move, so the morph has a destination', async () => {
    const mock = createMockTransport({ species: dexFixture(20), delayMs: 300 });
    const app = await mountApp({ transport: mock.transport, path: '/dex' });
    await waitFor(() => app.wrapper.findAll('.dex-row').length > 0, app.client, 'the dex rows');

    await app.wrapper.find('.dex-row[data-id="2"] .dex-row-link').trigger('click');
    await waitFor(
      () => app.router.currentRoute.value.path === '/2',
      app.client,
      'the committed cold route',
    );
    expect(app.wrapper.find('[data-testid="flavor-text"]').exists()).toBe(false);
    expect(app.wrapper.find('#species-sprite').exists()).toBe(true);
    expect(transitionName(app.wrapper.find('.species-sprite-frame'))).toBe(SPRITE_SLOT_NAME);

    await waitFor(
      () => app.wrapper.find('[data-testid="flavor-text"]').exists(),
      app.client,
      'the cold payload',
    );
    expect(transitionName(app.wrapper.find('.species-sprite-frame'))).toBe(SPRITE_SLOT_NAME);
    app.dispose();
  });

  it('names the hero while the screen is pending, once it loads, and names nothing on the error path', async () => {
    const mock = createMockTransport({ species: dexFixture(20), delayMs: 300 });
    const app = await mountApp({ transport: mock.transport, path: '/1' });
    await openSpecies(app);

    expect(app.wrapper.find('#species-sprite').exists()).toBe(true);
    expect(heroName(app)).toBe(`${SPRITE_SLOT_NAME}:div`);

    await waitFor(
      () => app.wrapper.find('[data-testid="flavor-text"]').exists(),
      app.client,
      'the loaded screen',
    );
    expect(heroName(app)).toBe(`${SPRITE_SLOT_NAME}:div`);

    void app.router.push('/999');
    await waitFor(
      () => app.wrapper.find('[data-testid="error-panel"]').exists(),
      app.client,
      'the error panel',
    );
    expect(app.wrapper.find('#species-sprite').exists()).toBe(false);
    expect(namedElements(app)).toEqual([]);
    app.dispose();
  });

  it('commits the route before the data, so a cold screen shows its own pending state', async () => {
    const mock = createMockTransport({ species: dexFixture(20), delayMs: 120 });
    const app = await mountApp({ transport: mock.transport, path: '/1' });
    await openSpecies(app);

    void app.router.push('/7');
    await waitFor(
      () => app.router.currentRoute.value.path === '/7',
      app.client,
      'the committed route',
    );

    expect(app.wrapper.find('[data-testid="flavor-text"]').exists()).toBe(false);
    expect(
      app.wrapper.find('#species-panel .nameplate [data-testid="shimmer"]').exists(),
    ).toBe(true);

    await waitFor(
      () => app.wrapper.find('[data-testid="flavor-text"]').text().length > 0,
      app.client,
      'the species data',
    );
    expect(app.wrapper.find('[data-testid="dex-number"]').text()).toBe('7');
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
    expect(namedElements(app)).toEqual([`${SPRITE_SLOT_NAME}:div`]);
    expect(spriteSlotSource.value).toBeNull();
    Reflect.deleteProperty(window, 'matchMedia');
    app.dispose();
  });
});

describe("the favourite star's feedback", () => {
  it('pops the pressed star and never snapshots the document', async () => {
    const calls = installViewTransitions();
    const mock = createMockTransport({ species: dexFixture(20), toggleDelayMs: 60 });
    const app = await mountApp({ transport: mock.transport, path: '/1' });
    await openSpecies(app);

    const star = app.wrapper.find('#favorite');
    expect(star.classes()).not.toContain(FAVORITE_POP_CLASS);
    const namedBefore = namedElements(app);
    expect(namedBefore).toEqual([`${SPRITE_SLOT_NAME}:div`]);

    await star.trigger('click');
    await flushPromises();

    expect(star.classes()).toContain(FAVORITE_POP_CLASS);
    expect(app.wrapper.findAll(`.${FAVORITE_POP_CLASS}`)).toHaveLength(1);
    expect(app.wrapper.find('#favorite svg').attributes('fill')).toBe('goldenrod');
    expect(calls).toEqual([]);
    expect(document.documentElement.getAttribute(TRANSITION_DIRECTION_ATTRIBUTE)).toBeNull();
    expect(namedElements(app)).toEqual(namedBefore);

    expect(mock.count('SetFavoriteOn')).toBe(1);
    await waitFor(
      () => !star.classes().includes(FAVORITE_POP_CLASS),
      app.client,
      'the released star',
    );
    expect(app.wrapper.find(`.${FAVORITE_POP_CLASS}`).exists()).toBe(false);
    app.dispose();
  });

  it('pops a list row star the same way', async () => {
    const calls = installViewTransitions();
    const mock = createMockTransport({ species: dexFixture(20), toggleDelayMs: 60 });
    const app = await mountApp({ transport: mock.transport, path: '/dex' });
    await waitFor(() => app.wrapper.findAll('.dex-row').length > 0, app.client, 'the dex rows');

    const star = app.wrapper.find('[data-testid="dex-favorite-4"]');
    await star.trigger('click');
    await flushPromises();

    expect(star.classes()).toContain(FAVORITE_POP_CLASS);
    expect(app.wrapper.findAll(`.${FAVORITE_POP_CLASS}`)).toHaveLength(1);
    expect(calls).toEqual([]);
    expect(document.documentElement.getAttribute(TRANSITION_DIRECTION_ATTRIBUTE)).toBeNull();
    expect(mock.count('SetFavoriteOn')).toBe(1);
    await waitFor(
      () => !star.classes().includes(FAVORITE_POP_CLASS),
      app.client,
      'the released row star',
    );
    app.dispose();
  });
});

describe('the list filter change', () => {
  it('changes the rows and nothing else: no view transition, no request, no animation', async () => {
    const calls = installViewTransitions();
    const mock = createMockTransport({ species: dexFixture(300) });
    const app = await mountApp({ transport: mock.transport, path: '/dex' });
    await waitFor(() => app.wrapper.findAll('.dex-row').length > 0, app.client, 'the dex rows');
    const before = mock.calls.length;
    const rows = app.wrapper.find('[data-testid="dex-rows"]').element;

    await app.wrapper.find('[data-testid="dex-gen-2"]').trigger('click');
    await waitFor(
      () => app.wrapper.find('[data-testid="dex-count"]').text() === '120 of 300',
      app.client,
      'the second generation',
    );
    expect(calls).toEqual([]);
    expect(app.wrapper.find('[data-testid="dex-rows"]').element).not.toBe(rows);
    expect(app.wrapper.find('[data-testid="dex-scroll"]').element).toBeDefined();

    await app.wrapper.find('[data-testid="dex-gen-3"]').trigger('click');
    await waitFor(
      () => app.wrapper.find('[data-testid="dex-count"]').text() === '60 of 300',
      app.client,
      'the third generation',
    );
    expect(calls).toEqual([]);
    expect(document.documentElement.getAttribute('data-vt-direction')).toBeNull();
    expect(mock.calls.length).toBe(before);
    app.dispose();
  });

  it('animates no row, on a filter change or on a scroll', async () => {
    const mock = createMockTransport({ species: dexFixture(300) });
    const app = await mountApp({ transport: mock.transport, path: '/dex' });
    await waitFor(() => app.wrapper.findAll('.dex-row').length > 0, app.client, 'the dex rows');

    const rows = app.wrapper.findAll('.dex-row-window');
    expect(rows.length).toBeGreaterThan(1);
    for (const row of rows) {
      expect(row.attributes('style')).not.toContain('--row-order');
      expect(row.attributes('style')).not.toContain('animation');
    }
    const source = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), '../src/components/DexList.vue'),
      'utf8',
    );
    expect(source).not.toMatch(/@keyframes\s+row-in/);
    expect(source).not.toMatch(/animation:\s*row-in/);
    app.dispose();
  });
});
