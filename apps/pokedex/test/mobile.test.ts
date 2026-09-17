/**
 * The mobile shell: the bottom bar, the gesture navigation on the species page, and the breakpoint
 * contract the stylesheet states.
 *
 * jsdom has no layout and applies no stylesheet, so the assertions split in two: what is in the DOM
 * and what the CSS says (read from the source files). The browser check (`playwright-cli`, 390x844)
 * is where the rendered layout, the touch targets and the safe-area insets are actually observed;
 * this file is the regression net for the parts that must not silently disappear.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { mountApp, waitFor } from './helpers/app.js';
import {
  COMPOSED_PAGE_OPERATION,
  FIXTURE_SPECIES,
  createMockTransport,
  dexFixture,
} from './helpers/mock-transport.js';
import { DEX_SIZE } from '../shared/dex-search.js';

const read = (path: string): string => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

interface TransitionCall {
  ran: boolean;
}

/** Installs the View Transitions API and records every call, running each callback. */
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

/** The app on `/1`, with the three-species fixture. */
async function openSpecies() {
  const mock = createMockTransport({ species: FIXTURE_SPECIES });
  const app = await mountApp({ transport: mock.transport, path: '/1' });
  await waitFor(
    () => app.wrapper.find('[data-testid="dex-number"]').text() === '1',
    app.client,
    'the species page',
  );
  return { app, mock };
}

describe('the bottom bar', () => {
  it('renders the three primary destinations, with the list and the search box as links', async () => {
    const { app } = await openSpecies();
    const bar = app.wrapper.find('[data-testid="mobile-tab-bar"]');

    expect(bar.exists()).toBe(true);
    const links = bar.findAll('a');
    expect(links.map((link) => link.attributes('href'))).toEqual(['/dex', '/dex?focus=search']);
    expect(bar.findAll('button')).toHaveLength(1);
    expect(bar.text()).toContain('Dex');
    expect(bar.text()).toContain('Search');
    expect(bar.text()).toContain('Random');
    app.dispose();
  });

  it('opens a random species inside the dex', async () => {
    const { app } = await openSpecies();
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);

    await app.wrapper.find('[data-testid="mobile-random"]').trigger('click');
    await flushPromises();
    await waitFor(
      () => app.router.currentRoute.value.path === '/1',
      app.client,
      'the random species',
    );

    // the pick is `1 + floor(random * DEX_SIZE)`, so it can never leave the dataset
    expect(random).toHaveBeenCalled();
    app.dispose();
    random.mockRestore();
  });

  it('paints the target screen with the press, and warms exactly what it will read', async () => {
    const calls = installViewTransitions();
    // a dex the size of the shipped one, so the pick lands on a species nothing has warmed. The
    // fixture's latency is what makes the ordering observable: the route commits as soon as the
    // request is on the wire (`routing.loaders: 'background'`), so "on the new route, still no data"
    // is the warm in flight, and "data" is the payload landing in place.
    const mock = createMockTransport({ species: dexFixture(DEX_SIZE), delayMs: 250 });
    const app = await mountApp({ transport: mock.transport, path: '/1' });
    await waitFor(
      () => app.wrapper.find('[data-testid="dex-number"]').text() === '1',
      app.client,
      'the species page',
    );
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const before = mock.calls.length;

    await app.wrapper.find('[data-testid="mobile-random"]').trigger('click');
    await flushPromises();

    // the press moved the screen immediately, with the panels' own placeholders
    expect(app.router.currentRoute.value.path).toBe('/513');
    expect(app.wrapper.find('[data-testid="flavor-text"]').exists()).toBe(false);
    expect(
      app.wrapper.find('#species-panel .nameplate [data-testid="shimmer"]').exists(),
    ).toBe(true);
    // it also started the read the page will join, before the payload is back
    expect(
      mock.calls
        .slice(before)
        .filter((call) => call.variables['id'] === 513)
        .map((call) => call.operationName),
    ).toEqual([COMPOSED_PAGE_OPERATION]);

    await waitFor(
      () => app.wrapper.find('[data-testid="flavor-text"]').text().length > 0,
      app.client,
      'the random species data',
    );

    // the navigation joined the read already in flight: exactly one read of the target in total
    const reads = mock.calls
      .slice(before)
      .filter((call) => call.variables['id'] === 513);
    expect(reads.map((call) => call.operationName)).toEqual([COMPOSED_PAGE_OPERATION]);
    // and every move animates now, cold ones included: the push commits at once, so the morph runs
    expect(calls).toHaveLength(1);
    expect(calls[0]?.ran).toBe(true);
    expect(document.documentElement.getAttribute('data-vt-direction')).toBe('forward');
    expect(app.router.currentRoute.value.path).toBe('/513');
    app.dispose();
    random.mockRestore();
  });

  it('marks the Dex tab as the current one on the list', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const app = await mountApp({ transport: mock.transport, path: '/dex' });
    await waitFor(
      () => app.wrapper.findAll('.dex-row').length > 0,
      app.client,
      'the dex list',
    );

    const tabs = app.wrapper.findAll('[data-testid="mobile-tab-bar"] .tab');
    expect(tabs[0]?.classes()).toContain('is-on');
    expect(tabs[1]?.classes()).not.toContain('is-on');
    app.dispose();
  });
});

describe('the species page gesture', () => {
  it('swipes left to the next species and right to the previous one', async () => {
    const { app } = await openSpecies();
    const container = app.wrapper.find('.container');

    // a left drag: next
    await container.trigger('touchstart', { touches: [{ clientX: 220, clientY: 40 }] });
    await container.trigger('touchend', { changedTouches: [{ clientX: 120, clientY: 44 }] });
    await flushPromises();
    await waitFor(
      () => app.router.currentRoute.value.path === '/2',
      app.client,
      'the swiped-to species',
    );

    // a right drag: previous
    await container.trigger('touchstart', { touches: [{ clientX: 120, clientY: 40 }] });
    await container.trigger('touchend', { changedTouches: [{ clientX: 210, clientY: 38 }] });
    await flushPromises();
    await waitFor(
      () => app.router.currentRoute.value.path === '/1',
      app.client,
      'the swiped-back species',
    );
    expect(app.router.currentRoute.value.path).toBe('/1');
    app.dispose();
  });

  it('ignores a vertical drag, a short drag and a two-finger gesture', async () => {
    const { app } = await openSpecies();
    const container = app.wrapper.find('.container');

    // a scroll: mostly vertical
    await container.trigger('touchstart', { touches: [{ clientX: 200, clientY: 100 }] });
    await container.trigger('touchend', { changedTouches: [{ clientX: 180, clientY: 400 }] });
    // a tap with a small wobble
    await container.trigger('touchstart', { touches: [{ clientX: 200, clientY: 100 }] });
    await container.trigger('touchend', { changedTouches: [{ clientX: 210, clientY: 104 }] });
    // a pinch
    await container.trigger('touchstart', {
      touches: [
        { clientX: 100, clientY: 100 },
        { clientX: 300, clientY: 100 },
      ],
    });
    await container.trigger('touchend', { changedTouches: [{ clientX: 100, clientY: 100 }] });
    await flushPromises();

    expect(app.router.currentRoute.value.path).toBe('/1');
    app.dispose();
  });

  it('walks the dex with the arrow keys, and leaves a typing reader alone', async () => {
    const { app } = await openSpecies();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    await flushPromises();
    await waitFor(
      () => app.router.currentRoute.value.path === '/2',
      app.client,
      'the next species',
    );

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    await flushPromises();
    await waitFor(
      () => app.router.currentRoute.value.path === '/1',
      app.client,
      'the previous species',
    );

    // a keystroke that belongs to an input is not a navigation
    const input = document.createElement('input');
    document.body.append(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await flushPromises();
    expect(app.router.currentRoute.value.path).toBe('/1');
    input.remove();
    app.dispose();
  });
});

describe('the mobile breakpoint contract', () => {
  it('switches the shell at 48rem, in a media query', () => {
    const styles = read('../src/styles.css');
    const layout = read('../src/pages/+layout.vue');
    const tabBar = read('../src/components/MobileTabBar.vue');

    // the shell's switch is a viewport property (the tab bar takes the controls' place, the lid
    // shrinks to one line, the tab bar owns the safe-area inset)
    expect(layout).toContain('@media (max-width: 48rem)');
    expect(tabBar).toContain('@media (max-width: 48rem)');
    expect(tabBar).toContain('env(safe-area-inset-bottom');
    // the tab bar is hidden by CSS on a wide screen, not by JavaScript
    expect(tabBar).toContain('.tab-bar {\n  display: none;\n}');
    // the rationale is written down where the breakpoint is
    expect(styles).toContain('Why media queries and not container queries');
  });

  it('promotes the one view transition and the star keyframe, with their reduced-motion opt-out', () => {
    const styles = read('../src/styles.css');
    // The root group is stated, and stated as **still**: both snapshots stay opaque, so no frame of a
    // navigation blends the device with the page's own background. The cross-fade that used to be
    // here (`vt-fade-out`/`vt-fade-in`: up to 33% of the composite inside the LCD was background) is
    // gone.
    expect(styles).toContain('::view-transition-old(root)');
    expect(styles).toContain('::view-transition-new(root)');
    expect(styles).not.toContain('@keyframes vt-fade');
    // The app names **one** element and both ends of a move wear it: the shared sprite slot. The
    // morph is the app's (`sprite-morph` on the group, driven by the travel `src/sprite-slot.ts`
    // measures) because the browser's own group animation cross-fades the two snapshots; the new
    // snapshot fills its group and the old one is hidden and static, so the sprite is opaque on every
    // frame. The one-shot substitutes that stood in while the morph was missing (`hero-in` on the new
    // snapshot, `sprite-settle` on the bitmap) are gone: one effect, one move.
    expect(styles).toContain('::view-transition-new(sprite-slot)');
    expect(styles).toContain('::view-transition-group(sprite-slot)');
    expect(styles).toContain('::view-transition-old(sprite-slot)');
    expect(styles).toContain('object-fit: contain');
    expect(styles).toContain('@keyframes sprite-morph');
    expect(styles).toMatch(/--sprite-travel-x/);
    expect(styles).toMatch(/--sprite-travel-y/);
    expect(styles).toMatch(/--sprite-travel-scale/);
    expect(styles).toMatch(/data-sprite-morph/);
    expect(styles).not.toMatch(/@keyframes\s+hero-in/);
    expect(styles).not.toMatch(/@keyframes\s+sprite-settle/);
    // no fade anywhere on the sprite: opacity animation is what let the panel behind it show through
    expect(styles).not.toMatch(/sprite-slot\)\s*\{[^}]*animation:\s*(fade|hero)/s);
    expect(styles).not.toMatch(/::view-transition-\w+\(\s*lcd-screen/);
    expect(styles).toContain('@keyframes favorite-pop');
    expect(styles).toContain('.favorite-pop {');
    expect(styles).toContain('prefers-reduced-motion: reduce');
    // A favourite toggle is a state change of one control, so it must not own a pseudo-element group:
    // that group was a snapshot of the whole document cross-fading on every star click, which is what
    // made the page blink. The star's feedback is the keyframe above and nothing else.
    expect(styles).not.toContain('favorite-toggle');
    // The chrome is never named: the lid, the drawer, the status strip and the controls are painted by
    // the root snapshot exactly as they were. A `dex-list` group (the old filter slide) is deliberately
    // gone too. The one name is bound in `SpeciesPanel.vue`/`Sprite.vue`, not declared in the
    // stylesheet.
    expect(styles).not.toMatch(/^\s*view-transition-name:/m);
    expect(styles).not.toContain('translateX');
  });

  it('bounds the list container, which is what keeps its windowed rendering honest', () => {
    // A browser check caught this: with an unbounded container the window's `clientHeight` was the
    // whole 1025-row spacer and every row rendered. The shell has to give it a definite height, and
    // the device is exactly one viewport tall at every size.
    const layout = read('../src/pages/+layout.vue');
    const page = read('../src/pages/dex/index.vue');
    const list = read('../src/components/DexList.vue');

    expect(layout).toContain('height: 100%');
    expect(layout).toContain('overflow: hidden');
    expect(page).toContain('flex: 1 1 auto');
    expect(list).toContain('flex: 1 1 auto');
    expect(list).toContain('min-height: 0');
    // the screen scrolls inside the LCD, never the document: a navigation cannot add a scrollbar
    expect(layout).toContain('overflow-y: auto');
    expect(layout).toContain('scrollbar-gutter: stable');
    expect(read('../src/styles.css')).toContain('overflow: hidden');
  });

  it('makes the LCD the one scroll container, with the panels fitting their content', () => {
    // The panels used to be their own clipped scrollers (339px of readouts in a 297px body in the
    // species panel) with no affordance of their own. `Container.vue` owns the model: the row grows
    // into the LCD when the content is shorter and never shrinks below it, so nothing a panel holds
    // is cut off, and the LCD scrolls under a cue the layout draws for itself (an overlay scrollbar
    // is invisible until the reader has already scrolled).
    const container = read('../src/components/Container.vue');
    const panel = read('../src/components/Panel.vue');
    const layout = read('../src/pages/+layout.vue');

    expect(container).toContain('flex: 1 0 auto');
    // no `overflow` declaration in either file's styles (the prose above them mentions the old one)
    expect(container).not.toContain('overflow: hidden;');
    expect(panel).not.toContain('overflow-y: auto;');
    expect(panel).not.toContain('overflow: visible;');
    expect(layout).toContain('.lcd-more');
    expect(layout).toContain('IntersectionObserver');
  });

  it('draws its own scroll cue, because a platform scrollbar may be an overlay', async () => {
    const { app } = await openSpecies();

    const cue = app.wrapper.find('.lcd-more');
    expect(cue.exists()).toBe(true);
    // the sentinel the observer watches sits after the routed page, in the LCD's flow
    expect(app.wrapper.find('.lcd .lcd-end').exists()).toBe(true);
    // hidden until the browser's own layout says the page continues below the fold: jsdom has
    // neither layout nor the API, and the browser check measures the shown state
    expect(cue.attributes('data-visible')).toBe('false');
    app.dispose();
  });

  it('sizes the touch targets for a thumb', () => {
    const row = read('../src/components/DexRow.vue');
    const tabBar = read('../src/components/MobileTabBar.vue');
    // the star's own target and the tab bar's rows are at least 44px tall
    expect(row).toContain('min-height: 2.75rem');
    expect(tabBar).toContain('min-height: 3.25rem');
  });

  it('gives every device label a line box with room for its descenders', () => {
    // The defect this pins: VT323's ink is taller than its em box, so a label at `line-height: 1`
    // painted its descenders outside its own line box. On the lid's `dex` / `species` slabs, and on
    // the title between them, that ink then crossed the stepped edge the lid's `clip-path` cuts, and
    // the reader saw the `p` of "species" and the bottom of "Pokédex" cut off. Every label states a
    // line box above 1 (and the slabs add the vertical padding that keeps their ink off the border);
    // `test/browser-checks.ts` measures the computed value and the painted ink on the built app.
    const layout = read('../src/pages/+layout.vue');
    const tabBar = read('../src/components/MobileTabBar.vue');
    expect(layout).toMatch(/\.nav-slab \{[^}]*line-height: 1\.4/s);
    expect(layout).toMatch(/\.nav-slab \{[^}]*padding: 0\.2rem 0\.75rem/s);
    expect(layout).toMatch(/\.brand-mark \{[^}]*line-height: 1\.35/s);
    expect(layout).toMatch(/\.brand-model \{[^}]*line-height: 1\.35/s);
    expect(layout).toMatch(/\.device-title \{[^}]*line-height: 1\.35/s);
    expect(tabBar).toMatch(/\.tab \{[^}]*line-height: 1\.35/s);
  });

  it('keeps the right-hand lid cluster above the stepped edge, and drops the step on a phone', () => {
    const layout = read('../src/pages/+layout.vue');
    // the step is one value, read by the clip-path; the title and the slabs start below the lid's
    // top edge by a fixed lead-in, which is what keeps them out of the band the clip removes
    expect(layout).toContain('--lid-step: 58%');
    expect(layout).toContain('100% var(--lid-step)');
    expect(layout).toMatch(/\.device-title \{[^}]*align-self: flex-start/s);
    expect(layout).toMatch(/\.app-nav \{[^}]*align-self: flex-start/s);
    // the compact lid is too short for a 1.9rem step: the title would be cut by it
    expect(layout).toMatch(/@media \(max-width: 48rem\) \{[\s\S]*\.lid \{[\s\S]*clip-path: none/s);
  });

  it('reserves the space the sync readout and the drawer need, whatever they say', () => {
    // The layout-shift fix, asserted on the sources: the status strip and the favourites drawer are
    // always rendered at a fixed height, and no page mounts a status paragraph of its own.
    const layout = read('../src/pages/+layout.vue');
    const drawer = read('../src/components/FavoritesContainer.vue');
    const species = read('../src/pages/[[id]].vue');
    const dex = read('../src/pages/dex/index.vue');

    expect(layout).toContain('data-testid="sync-status"');
    expect(layout).toContain('data-testid="device-status"');
    // the strip and the drawer state a height rather than a minimum
    expect(layout).toMatch(/\.status \{[^}]*height: 2\.1rem/s);
    expect(drawer).toMatch(/\.favorites \{[^}]*height: 4\.25rem/s);
    // a page publishes its messages to the strip instead of rendering them in its own flow
    expect(species).toContain('setDeviceMessage');
    expect(species).not.toContain('data-testid="mutation-error"');
    expect(dex).not.toContain('data-testid="sync-status"');
  });
});
