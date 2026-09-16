/**
 * The app's own animations, asserted through the app: a row click navigates **inside**
 * `document.startViewTransition`, the row the press activated and the species page's hero register
 * the same `view-transition-name` (the app's one shared element, `src/sprite-slot.ts`), and a
 * favourite toggle starts **no** transition at all: it pops the star it was pressed on.
 *
 * The stub replaces the API rather than the code under test, so the assertions are about what the
 * app asked the browser to do. What the browser then paints is asserted in the real browser
 * (`test/browser-checks.ts`: frame sampling across a toggle, the pseudo-element tree and the group's
 * rects over time, the computed type colours; see the README).
 */
import { afterEach, describe, expect, it } from 'vitest';

import { flushPromises, type DOMWrapper } from '@vue/test-utils';

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Info } from '$flamme';

import { FAVORITE_POP_CLASS } from '../src/favorite-feedback.js';
import { SPRITE_SLOT_NAME } from '../src/sprite-slot.js';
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

/**
 * Every element in the document that carries a `view-transition-name`, sorted.
 *
 * A name is what puts an element into the browser's snapshot tree, so this is the list of things a
 * transition can capture. Outside a navigation it has to hold nothing but the sprite: a toggle that
 * left a name behind would be capturing part of the page for a state change.
 */
function namedElements(app: MountedApp): string[] {
  return [...app.wrapper.element.querySelectorAll('*')]
    .map((element) => (element instanceof HTMLElement ? element.style.viewTransitionName : ''))
    .filter((name) => name !== '')
    .toSorted();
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
  it('pushes a warm navigation inside a view transition, with the shared sprite element named', async () => {
    const calls = installViewTransitions();
    const { app } = await openDex();

    // At rest the row carries **no** name: the app's one slot name is published by the press
    // (`prepareSpriteMorph`), so the browser's snapshot tree holds the sprite only for the row the
    // reader actually activated. A name on every rendered row put the clipped ones over the chrome.
    const rowSprite = app.wrapper.find('.dex-row[data-id="1"] .dex-row-sprite');
    expect(transitionName(rowSprite)).toBe('');

    // The transition is for a move the cache can pay for: the hover (or the pointer-down) warms the
    // species, and the push that follows is an immediate DOM swap the browser can morph. The hover
    // only *schedules* the warm (a row passing under a stationary cursor is not intent), so the
    // press is what makes it immediate.
    const link = app.wrapper.find('.dex-row[data-id="1"] .dex-row-link');
    await link.trigger('pointerdown');
    await waitFor(
      () => app.client.readQuery(Info, { id: 1 }).data !== null,
      app.client,
      'the warmed species',
    );

    await link.trigger('click');
    await openSpecies(app);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.ran).toBe(true);
    // client-side: the same document, a new route
    expect(app.router.currentRoute.value.path).toBe('/1');
    // the other half of the shared element: the same constant name the activated row wore, which is
    // what makes the browser pair them (a per-species name made two species screens share nothing)
    expect(transitionName(app.wrapper.find('#species-sprite'))).toBe(SPRITE_SLOT_NAME);
    // a forward navigation publishes its direction for the stylesheet
    expect(document.documentElement.getAttribute('data-vt-direction')).toBe('forward');
    app.dispose();
  });

  it('animates a cold move too, because the route no longer waits for its data', async () => {
    // The rule this replaces: `router.push` did not resolve until the route's loader had answered, so
    // a cold navigation ran **outside** a view transition (one around it held the old screen's
    // snapshot for the whole round trip, and the click felt stuck). Route documents load in the
    // background now (`flamme.config.ts`: `routing.loaders: 'background'`), so the push commits as
    // soon as the request is on the wire and the morph runs for a cold move exactly as it does for a
    // warm one. What the reader sees arrive is the target *screen* with its own pending state, and
    // the payload fills it in place.
    const calls = installViewTransitions();
    const { app } = await openDex();

    // no hover, no pointer-down: this row is clicked cold
    const link = app.wrapper.find('.dex-row[data-id="2"] .dex-row-link');
    await link.trigger('click');
    await openSpecies(app);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.ran).toBe(true);
    expect(document.documentElement.getAttribute('data-vt-direction')).toBe('forward');
    expect(app.router.currentRoute.value.path).toBe('/2');
    // the other half of the shared element is named on the cold arrival too: the target's slot is
    // there from its first render, which is what lets the browser pair the two sides before the
    // payload has answered
    expect(transitionName(app.wrapper.find('#species-sprite'))).toBe(SPRITE_SLOT_NAME);
    app.dispose();
  });

  it('names the destination sprite while the screen is still pending, and not on the error path', async () => {
    // The rule the flying sprite came from: a name on the old side with no partner on the new one.
    // The destination's slot geometry does not depend on the route's documents (`.species-sprite` is
    // a fixed box in a fixed panel), so the name is published on the first paint — and when there is
    // no slot at all (the error screen), it is not published at all, which is what lets that
    // navigation cross-fade instead of morphing towards a rect that does not exist.
    const mock = createMockTransport({ species: dexFixture(20), delayMs: 300 });
    const app = await mountApp({ transport: mock.transport, path: '/1' });
    await openSpecies(app);

    // while the read is in flight: the panels are skeletons, the sprite slot exists, and it is named
    expect(app.wrapper.find('#species-sprite').exists()).toBe(true);
    expect(transitionName(app.wrapper.find('#species-sprite'))).toBe(SPRITE_SLOT_NAME);

    await waitFor(
      () => app.wrapper.find('[data-testid="flavor-text"]').exists(),
      app.client,
      'the loaded screen',
    );
    // the same name after the payload: the two sides of a later navigation pair up
    expect(transitionName(app.wrapper.find('#species-sprite'))).toBe(SPRITE_SLOT_NAME);

    // the error path renders no slot, so there is no name to morph towards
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
    // The other half of the same change, without any transition stub: the page is on screen while
    // its documents are still on the wire, and what fills it is the panels' own placeholder path.
    const mock = createMockTransport({ species: dexFixture(20), delayMs: 120 });
    const app = await mountApp({ transport: mock.transport, path: '/1' });
    await openSpecies(app);

    // species 7 is outside the screen's warm reach (`/1` warms `/2`), so this move is genuinely cold
    void app.router.push('/7');
    await waitFor(
      () => app.router.currentRoute.value.path === '/7',
      app.client,
      'the committed route',
    );

    // the panels' own placeholder path is what a cold screen shows: the species' number is not known
    // until its payload lands, and the panels shimmer in the meantime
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
    Reflect.deleteProperty(window, 'matchMedia');
    app.dispose();
  });
});

describe("the favourite star's feedback", () => {
  it('pops the pressed star and never snapshots the document', async () => {
    const calls = installViewTransitions();
    // a write that is observably in flight, so the star's mark is readable while it waits
    const mock = createMockTransport({ species: dexFixture(20), toggleDelayMs: 60 });
    const app = await mountApp({ transport: mock.transport, path: '/1' });
    await openSpecies(app);

    const star = app.wrapper.find('#favorite');
    expect(star.classes()).not.toContain(FAVORITE_POP_CLASS);
    // the sprite is the document's only named element, before and after
    expect(namedElements(app)).toEqual([SPRITE_SLOT_NAME]);

    await star.trigger('click');
    await flushPromises();

    // the star is marked, and it is the only thing marked: the feedback is one control's
    expect(star.classes()).toContain(FAVORITE_POP_CLASS);
    expect(app.wrapper.findAll(`.${FAVORITE_POP_CLASS}`)).toHaveLength(1);
    // the optimistic payload already turned it, so the reader sees the change, not a spinner
    expect(app.wrapper.find('#favorite svg').attributes('fill')).toBe('goldenrod');
    // a toggle starts no transition at all: no snapshot of the page, no direction, no new name
    expect(calls).toEqual([]);
    expect(document.documentElement.getAttribute(TRANSITION_DIRECTION_ATTRIBUTE)).toBeNull();
    expect(namedElements(app)).toEqual([SPRITE_SLOT_NAME]);

    // the write went out (one mutation) and the mark is released when it settles
    expect(mock.count('ToggleFavorite')).toBe(1);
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
    expect(mock.count('ToggleFavoriteFromList')).toBe(1);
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

    // The old version started a View Transition for a filter change, which slid the whole page —
    // header included — in the direction of the dex. It said nothing about what had changed, so it
    // is gone. The rows do not fade either: the list renders the new rows at full opacity on the
    // frame the filter changes, exactly as it does when they scroll in.
    await app.wrapper.find('[data-testid="dex-gen-2"]').trigger('click');
    await waitFor(
      () => app.wrapper.find('[data-testid="dex-count"]').text() === '120 of 300',
      app.client,
      'the second generation',
    );
    expect(calls).toEqual([]);
    // the rows element is a *new* element (the filtered list is a different list of species), and
    // the scrolling container that holds the toolbar is not
    expect(app.wrapper.find('[data-testid="dex-rows"]').element).not.toBe(rows);
    expect(app.wrapper.find('[data-testid="dex-scroll"]').element).toBeDefined();

    await app.wrapper.find('[data-testid="dex-gen-3"]').trigger('click');
    await waitFor(
      () => app.wrapper.find('[data-testid="dex-count"]').text() === '60 of 300',
      app.client,
      'the third generation',
    );
    // still no transition, and no request either: filtering is a local array operation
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
    // A windowed list is scrolled content: the rows carry no animation and no per-row delay, so what
    // a fling shows is rows that are simply there. The staggered `row-in` fade that used to live here
    // was attached to every windowed row, so it ran on scroll as well as on a filter change — which
    // is exactly the "rows fade in over a checker" the reader saw.
    for (const row of rows) {
      expect(row.attributes('style')).not.toContain('--row-order');
      expect(row.attributes('style')).not.toContain('animation');
    }
    // and the stylesheet has no keyframe to run in the first place
    const source = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), '../src/components/DexList.vue'),
      'utf8',
    );
    expect(source).not.toMatch(/@keyframes\s+row-in/);
    expect(source).not.toMatch(/animation:\s*row-in/);
    app.dispose();
  });
});
