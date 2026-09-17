/**
 * The list's own place: the scroll window across a move to a species screen and back, and the row the
 * return morph shrinks the hero into.
 *
 * The list unmounts when a species screen opens, so without a memory every return to `/dex` started at
 * Bulbasaur: a reader browsing around species 1000 who pressed the lid's `dex` slab lost their place,
 * and the plate morph had no destination row to name. Both halves are one mechanism
 * (`src/dex-scroll.ts` and `src/sprite-slot.ts`'s target), so they are asserted together.
 *
 * jsdom lays nothing out, so the scroll container's `clientHeight` and `scrollTop` are stubbed: the
 * arithmetic under test is the app's, not the browser's.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { flushPromises } from '@vue/test-utils';

import {
  SPRITE_SLOT_NAME,
  clearSpriteMorph,
  heroPendingSprite,
  spriteSlotSource,
  spriteSlotTarget,
} from '../src/sprite-slot.js';
import { rememberedDexPosition, resetDexPosition } from '../src/dex-scroll.js';
import { mountApp, waitFor, type MountedApp } from './helpers/app.js';
import { createMockTransport, dexFixture } from './helpers/mock-transport.js';

/** A dex deep enough that row 1000 exists and is far outside the first window. */
const BIG_DEX = dexFixture(1200);

/** The viewport the stubbed scroll container reports. */
const VIEWPORT = 720;

/** The row height the list uses (`DexList.vue`). */
const ROW_HEIGHT = 72;

/** `true` when this element carries the app's one view-transition name. */
function isNamed(element: Element): boolean {
  return element instanceof HTMLElement && element.style.viewTransitionName === SPRITE_SLOT_NAME;
}

/** The row index of species 1000 in a dex that starts at 1. */
const ROW_OF_1000 = 999;

/** Where species 1000 sits when the row is centred: the window's own arithmetic, asserted by value. */
const CENTRED_1000 = ROW_OF_1000 * ROW_HEIGHT - (VIEWPORT - ROW_HEIGHT) / 2;

/** Where the container was scrolled to, per element, since jsdom has no layout to scroll. */
const offsets = new WeakMap<Element, number>();

beforeEach(() => {
  resetDexPosition();
  clearSpriteMorph();
  heroPendingSprite.value = null;
  // The one browser input the window needs, stubbed the way `test/integration.test.ts` stubs the LCD's
  Object.defineProperty(HTMLElement.prototype, 'scrollTop', {
    configurable: true,
    get(this: HTMLElement) {
      return offsets.get(this) ?? 0;
    },
    set(this: HTMLElement, value: number) {
      offsets.set(this, value);
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('dex-scroll') ? VIEWPORT : 0;
    },
  });
});

afterEach(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollTop');
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
  resetDexPosition();
  clearSpriteMorph();
  heroPendingSprite.value = null;
});

/** The list's scroll container. */
function scroller(app: MountedApp): HTMLElement {
  const element = app.wrapper.find('[data-testid="dex-scroll"]').element;
  if (!(element instanceof HTMLElement)) {
    throw new Error('the list has no scroll container');
  }
  return element;
}

/** Scrolls the list to one row, the way a real scroll does: set the offset, then let it settle. */
async function scrollTo(app: MountedApp, index: number): Promise<void> {
  const element = scroller(app);
  element.scrollTop = index * ROW_HEIGHT;
  element.dispatchEvent(new Event('scroll'));
  await flushPromises();
}

/** A list scrolled to species 1000's row, ready for the reader to open it. */
async function openListAt1000(): Promise<MountedApp> {
  const app = await mountApp({
    transport: createMockTransport({ species: BIG_DEX }).transport,
    path: '/dex',
    attachTo: document.body,
  });
  await waitFor(() => app.wrapper.findAll('.dex-row').length > 0, app.client, 'the dex rows');
  await scrollTo(app, ROW_OF_1000);
  await waitFor(
    () => app.wrapper.find('.dex-row[data-id="1000"]').exists(),
    app.client,
    'row 1000 in the window',
  );
  return app;
}

/** The ids the window renders, in order. */
function renderedIds(app: MountedApp): readonly string[] {
  return app.wrapper.findAll('.dex-row').map((row) => row.attributes('data-id') ?? '');
}

describe('the dex list position', () => {
  it('remembers the window it is showing, and starts at the top with no memory', async () => {
    const app = await openListAt1000();
    expect(rememberedDexPosition()).toEqual({
      offset: ROW_OF_1000 * ROW_HEIGHT,
      speciesId: 1000,
    });
    app.dispose();

    // a fresh mount with no memory: the top of the dex, which is the documented default
    resetDexPosition();
    const fresh = await mountApp({
      transport: createMockTransport({ species: BIG_DEX }).transport,
      path: '/dex',
      attachTo: document.body,
    });
    await waitFor(() => fresh.wrapper.findAll('.dex-row').length > 0, fresh.client, 'the dex rows');
    expect(scroller(fresh).scrollTop).toBe(0);
    fresh.dispose();
  });

  it('scrolls the species the reader is leaving into view when the list arrives', async () => {
    const app = await openListAt1000();
    await app.wrapper.find('.dex-row[data-id="1000"] .dex-row-link').trigger('click');
    await waitFor(
      () => app.router.currentRoute.value.path === '/1000',
      app.client,
      'the species screen',
    );

    // the lid's slab: a move whose destination is not a species, so the row of the species being left
    // is the element the sprite has to shrink back into
    await app.wrapper.find('[data-testid="dex-slab"]').trigger('click');
    await waitFor(() => app.router.currentRoute.value.path === '/dex', app.client, 'the list');
    await waitFor(() => app.wrapper.findAll('.dex-row').length > 0, app.client, 'the dex rows');

    // centred: the reader sees species 1000's neighbourhood rather than the top of the dex
    const centring = CENTRED_1000;
    expect(scroller(app).scrollTop).toBe(centring);
    expect(renderedIds(app)).toContain('1000');
    const ids = renderedIds(app).map((id) => Number(id));
    expect(Math.min(...ids)).toBeGreaterThan(900);
    app.dispose();
  });

  it('names that row as the destination of the move, at the moment the new screen is captured', async () => {
    const app = await openListAt1000();
    await app.wrapper.find('.dex-row[data-id="1000"] .dex-row-link').trigger('click');
    await waitFor(() => app.router.currentRoute.value.path === '/1000', app.client, 'the species');

    // The transition stub runs the update and reads the DOM **inside** it, which is the moment the
    // browser captures the new screen. `clearSpriteMorph` runs after `finished`, so this is the one
    // place the destination name is observable from a test.
    const captured: string[] = [];
    let released: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      released = resolve;
    });
    /** The ids of the rows wearing the app's one name, in document order. */
    const namedRows = (): string =>
      app.wrapper
        .findAll('[data-testid="dex-scroll"] .dex-row-sprite')
        .filter((sprite) => isNamed(sprite.element))
        .map((sprite) => sprite.element.closest('.dex-row')?.getAttribute('data-id') ?? '')
        .join(',');
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      writable: true,
      value: (callback: () => unknown) => {
        const finished = (async (): Promise<void> => {
          await callback();
          // The list's rows are a cache read, but the read still settles a task or two after the route
          // commits on a loaded machine: the name is captured as soon as it exists, inside the
          // transition, which is the only place it is observable (the move clears it at the end).
          for (let attempt = 0; attempt < 20 && namedRows() === ''; attempt += 1) {
            // oxlint-disable-next-line no-await-in-loop -- the capture waits for the rows, one task at a time
            await flushPromises();
          }
          captured.push(namedRows());
          released?.();
        })();
        return { finished, ready: finished, updateCallbackDone: finished, skipTransition: () => {} };
      },
    });
    try {
      await app.wrapper.find('[data-testid="dex-slab"]').trigger('click');
      await gate;
      await flushPromises();
    } finally {
      Reflect.deleteProperty(document, 'startViewTransition');
    }

    // exactly one row wears the app's one name, and it is the row of the species being left
    expect(captured).toEqual(['1000']);
    expect(spriteSlotSource.value).toBeNull();
    app.dispose();
  });

  it('reveals the species being left even when the list has no memory of the reader', async () => {
    // reached by URL: the reader never scrolled the list, so the only thing that can reveal the row is
    // the species the screen is on
    const app = await mountApp({
      transport: createMockTransport({ species: BIG_DEX }).transport,
      path: '/1000',
      attachTo: document.body,
    });
    await waitFor(() => app.wrapper.find('[data-testid="flavor-text"]').exists(), app.client, 'the species');
    expect(spriteSlotTarget.value).toBeNull();
    await app.wrapper.find('[data-testid="dex-slab"]').trigger('click');
    await waitFor(() => app.router.currentRoute.value.path === '/dex', app.client, 'the list');
    await waitFor(() => app.wrapper.findAll('.dex-row').length > 0, app.client, 'the dex rows');
    expect(renderedIds(app)).toContain('1000');
    expect(scroller(app).scrollTop).toBe(CENTRED_1000);
    app.dispose();
  });

  it('offers the name to no row at all on a fresh visit', async () => {
    const app = await mountApp({
      transport: createMockTransport({ species: BIG_DEX }).transport,
      path: '/dex',
      attachTo: document.body,
    });
    await waitFor(() => app.wrapper.findAll('.dex-row').length > 0, app.client, 'the dex rows');
    expect(spriteSlotTarget.value).toBeNull();
    expect(
      app.wrapper
        .findAll('.dex-row-sprite')
        .filter((sprite) => isNamed(sprite.element)),
    ).toHaveLength(0);
    app.dispose();
  });
});
