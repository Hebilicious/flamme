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

const read = (path: string): string =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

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

    expect(random).toHaveBeenCalled();
    app.dispose();
    random.mockRestore();
  });

  it('paints the target screen with the press, and warms exactly what it will read', async () => {
    const calls = installViewTransitions();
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

    expect(app.router.currentRoute.value.path).toBe('/513');
    expect(app.wrapper.find('[data-testid="flavor-text"]').exists()).toBe(false);
    expect(app.wrapper.find('#species-panel .nameplate [data-testid="shimmer"]').exists()).toBe(
      true,
    );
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

    const reads = mock.calls.slice(before).filter((call) => call.variables['id'] === 513);
    expect(reads.map((call) => call.operationName)).toEqual([COMPOSED_PAGE_OPERATION]);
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
    await waitFor(() => app.wrapper.findAll('.dex-row').length > 0, app.client, 'the dex list');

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

    await container.trigger('touchstart', { touches: [{ clientX: 220, clientY: 40 }] });
    await container.trigger('touchend', { changedTouches: [{ clientX: 120, clientY: 44 }] });
    await flushPromises();
    await waitFor(
      () => app.router.currentRoute.value.path === '/2',
      app.client,
      'the swiped-to species',
    );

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

    await container.trigger('touchstart', { touches: [{ clientX: 200, clientY: 100 }] });
    await container.trigger('touchend', { changedTouches: [{ clientX: 180, clientY: 400 }] });
    await container.trigger('touchstart', { touches: [{ clientX: 200, clientY: 100 }] });
    await container.trigger('touchend', { changedTouches: [{ clientX: 210, clientY: 104 }] });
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

    expect(layout).toContain('@media (max-width: 48rem)');
    expect(tabBar).toContain('@media (max-width: 48rem)');
    expect(tabBar).toContain('env(safe-area-inset-bottom');
    expect(tabBar).toContain('.tab-bar {\n  display: none;\n}');
    expect(styles).toContain('Why media queries and not container queries');
  });

  it('promotes the one view transition and the star keyframe, with their reduced-motion opt-out', () => {
    const styles = read('../src/styles.css');
    expect(styles).toContain('::view-transition-old(root)');
    expect(styles).toContain('::view-transition-new(root)');
    expect(styles).not.toContain('@keyframes vt-fade');
    expect(styles).toContain('::view-transition-group(sprite-slot)');
    expect(styles).toMatch(/::view-transition-group\(sprite-slot\)\s*\{[^}]*animation-duration/);
    expect(styles).not.toMatch(/@keyframes\s+sprite-morph/);
    expect(styles).not.toMatch(/--sprite-travel/);
    expect(styles).not.toMatch(/@keyframes\s+hero-in/);
    expect(styles).not.toMatch(/@keyframes\s+sprite-settle/);
    expect(styles).not.toMatch(/::view-transition-\w+\(\s*lcd-screen/);
    expect(styles).toContain('@keyframes favorite-pop');
    expect(styles).toContain('.favorite-pop {');
    expect(styles).toContain('prefers-reduced-motion: reduce');
    expect(styles).not.toContain('favorite-toggle');
    expect(styles).not.toMatch(/^\s*view-transition-name:/m);
    expect(styles).not.toContain('translateX');
  });

  it('bounds the list container, which is what keeps its windowed rendering honest', () => {
    const layout = read('../src/pages/+layout.vue');
    const page = read('../src/pages/dex/+page.vue');
    const list = read('../src/components/DexList.vue');

    expect(layout).toContain('height: 100%');
    expect(layout).toContain('overflow: hidden');
    expect(page).toContain('flex: 1 1 auto');
    expect(list).toContain('flex: 1 1 auto');
    expect(list).toContain('min-height: 0');
    expect(layout).toContain('overflow-y: auto');
    expect(layout).toContain('scrollbar-gutter: stable');
    expect(read('../src/styles.css')).toContain('overflow: hidden');
  });

  it('makes the LCD the one scroll container, with the panels fitting their content', () => {
    const container = read('../src/components/Container.vue');
    const panel = read('../src/components/Panel.vue');
    const layout = read('../src/pages/+layout.vue');

    expect(container).toContain('flex: 1 0 auto');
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
    expect(app.wrapper.find('.lcd .lcd-end').exists()).toBe(true);
    expect(cue.attributes('data-visible')).toBe('false');
    app.dispose();
  });

  it('sizes the touch targets for a thumb', () => {
    const row = read('../src/components/DexRow/DexRow.vue');
    const tabBar = read('../src/components/MobileTabBar.vue');
    expect(row).toContain('min-height: 2.75rem');
    expect(tabBar).toContain('min-height: 3.25rem');
  });

  it('gives every device label a line box with room for its descenders', () => {
    const layout = read('../src/pages/+layout.vue');
    const tabBar = read('../src/components/MobileTabBar.vue');
    expect(layout).toMatch(/\.nav-slab \{[^}]*line-height: 1\.4/s);
    expect(layout).toMatch(/\.nav-slab \{[^}]*padding: 0\.2rem 0\.75rem/s);
    expect(layout).toContain('<FlammeWordmark class="brand-mark" />');
    expect(layout).toMatch(/\.brand-mark \{[^}]*width: [\d.]+rem;[^}]*height: auto/s);
    expect(layout).toMatch(/\.brand-model \{[^}]*line-height: 1\.35/s);
    expect(layout).toMatch(/\.device-title \{[^}]*line-height: 1\.35/s);
    expect(tabBar).toMatch(/\.tab \{[^}]*line-height: 1\.35/s);
  });

  it('keeps the right-hand lid cluster above the stepped edge, and drops the step on a phone', () => {
    const layout = read('../src/pages/+layout.vue');
    expect(layout).toContain('--lid-step: 58%');
    expect(layout).toContain('100% var(--lid-step)');
    expect(layout).toMatch(/\.device-title \{[^}]*align-self: flex-start/s);
    expect(layout).toMatch(/\.app-nav \{[^}]*align-self: flex-start/s);
    expect(layout).toMatch(/@media \(max-width: 48rem\) \{[\s\S]*\.lid \{[\s\S]*clip-path: none/s);
  });

  it('reserves the space the sync readout and the drawer need, whatever they say', () => {
    const layout = read('../src/pages/+layout.vue');
    const drawer = read('../src/components/FavoritesContainer.vue');
    const species = read('../src/pages/[[id]]/+page.vue');
    const dex = read('../src/pages/dex/+page.vue');

    expect(layout).toContain('data-testid="sync-status"');
    expect(layout).toContain('data-testid="device-status"');
    expect(layout).toMatch(/\.status \{[^}]*height: 2\.1rem/s);
    expect(drawer).toMatch(/\.favorites \{[^}]*height: 4\.25rem/s);
    expect(species).toContain('setDeviceMessage');
    expect(species).not.toContain('data-testid="mutation-error"');
    expect(dex).not.toContain('data-testid="sync-status"');
  });
});
