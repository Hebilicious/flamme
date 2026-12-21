/**
 * The performance and stability contract: the shell's geometry does not move, the sprites are
 * warmed before they are needed, and the species screen preloads its neighbours.
 *
 * The browser check (`playwright-cli`) is where the numbers come from — layout-shift entries, long
 * tasks, INP and frame times. This file is the regression net for the *mechanisms* those numbers
 * depend on, because each one is easy to delete by accident:
 *
 * - the status strip and the favourites drawer are always rendered, and a page publishes its
 *   messages into the strip instead of inserting a paragraph into its own flow (a `<p>` above the
 *   panels moved them by 67px every time a write was parked);
 * - the sprite of a row just outside the viewport is requested before the row is, and the sprite
 *   component shows a placeholder at the image's own size until its bitmap is decoded;
 * - the species screen warms the species either side of it *through the route's own composed read*,
 *   which is what makes walking the dex a cache read, settled or still in flight.
 */
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';

import NavLink from '../src/components/NavLink.vue';
import Sprite from '../src/components/Sprite/Sprite.vue';
import {
  fetchedSpriteCount,
  inFlightSpriteCount,
  preloadedSpriteCount,
  resetPreloadedSprites,
} from '../src/sprite-preload.js';
import type { TransportFn } from '@flamme-graphql/runtime';

import { mountApp, mountWithClient, testRouter, waitFor, type MountedApp } from './helpers/app.js';
import { SpriteHarness } from './helpers/harnesses.js';
import {
  COMPOSED_PAGE_OPERATION,
  FIXTURE_SPECIES,
  countForId,
  createMockTransport,
  dexFixture,
  type MockTransport,
} from './helpers/mock-transport.js';

/** A dex big enough that the window renders a fraction of it. */
const BIG_DEX = dexFixture(120);

/** A gate the test releases: a request waits on `promise` until `open()` runs. */
function gate(): { readonly promise: Promise<void>; readonly open: () => void } {
  let open: (() => void) | undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open: () => open?.() };
}

/** Flips connectivity the way the browser does: the flag, and the event the store listens to. */
function setOnline(flag: { online: boolean }, online: boolean): void {
  flag.online = online;
  globalThis.window.dispatchEvent(new Event(online ? 'online' : 'offline'));
}

/** The rows the list actually rendered. */
function renderedRows(app: MountedApp): number {
  return app.wrapper.findAll('.dex-row').length;
}

/**
 * Runs `body` with `Image` replaced by a stub that records the order `src` was set in and never
 * loads (jsdom loads nothing anyway, so the concurrency gate stays where it is). Returns the order.
 */
function withRecordingImages(body: () => void): string[] {
  const started: string[] = [];
  const original = globalThis.Image;
  class RecordingImage {
    public decoding = '';
    public fetchPriority = '';
    public onload: (() => void) | null = null;
    public onerror: (() => void) | null = null;
    readonly #listeners = new Map<string, Set<() => void>>();
    public addEventListener(type: string, listener: () => void): void {
      const set = this.#listeners.get(type) ?? new Set();
      set.add(listener);
      this.#listeners.set(type, set);
    }
    public removeEventListener(type: string, listener: () => void): void {
      this.#listeners.get(type)?.delete(listener);
    }
    public set src(value: string) {
      started.push(value);
    }
  }
  Object.defineProperty(globalThis, 'Image', {
    configurable: true,
    writable: true,
    value: RecordingImage,
  });
  try {
    body();
  } finally {
    Object.defineProperty(globalThis, 'Image', {
      configurable: true,
      writable: true,
      value: original,
    });
  }
  return started;
}

describe('the shell keeps its geometry', () => {
  it('never unmounts the status strip, and renders the sync readout inside it', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const connectivity = { online: true };
    const app = await mountApp({
      transport: mock.transport,
      path: '/1',
      online: () => connectivity.online,
    });
    await waitFor(() => app.wrapper.find('[data-testid="dex-number"]').text() === '1', app.client);

    const strip = app.wrapper.find('[data-testid="device-status"]').element;
    const device = app.wrapper.find('[data-testid="device-status"]').element.parentElement;
    expect(app.wrapper.find('[data-testid="sync-status"]').exists()).toBe(false);

    setOnline(connectivity, false);
    await waitFor(
      () => app.wrapper.find('[data-testid="sync-status"]').exists(),
      app.client,
      'the offline readout',
    );
    const message = app.wrapper.find('[data-testid="sync-status"]').element;
    expect(app.wrapper.find('[data-testid="device-status"]').element).toBe(strip);
    expect(strip.parentElement?.contains(message)).toBe(true);
    expect(app.wrapper.find('[data-testid="device-status"]').element.parentElement).toBe(device);

    setOnline(connectivity, true);
    await waitFor(
      () => !app.wrapper.find('[data-testid="sync-status"]').exists(),
      app.client,
      'the synced readout',
    );
    expect(app.wrapper.find('[data-testid="device-status"]').element).toBe(strip);
    app.dispose();
  });

  it('adds no element to a page’s own flow when a message appears', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const app = await mountApp({ transport: mock.transport, path: '/1' });
    await waitFor(() => app.wrapper.find('#favorite').exists(), app.client);

    const container = app.wrapper.find('.container').element;
    const before = container.children.length;

    await app.wrapper.find('#favorite').trigger('click');
    await waitFor(
      () => app.wrapper.find('[data-testid="favorites-list"]').exists(),
      app.client,
      'the optimistic drawer',
    );

    expect(app.wrapper.find('.container').element.children).toHaveLength(before);
    expect(app.wrapper.find('[data-testid="mutation-error"]').exists()).toBe(false);
    app.dispose();
  });

  it('keeps the drawer’s slot list a fixed number of children when a favourite is added', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, favorites: [] });
    const app = await mountApp({ transport: mock.transport, path: '/dex' });
    await waitFor(
      () => app.wrapper.find('[data-testid="favorites-empty"]').exists(),
      app.client,
      'the empty drawer',
    );

    const drawer = app.wrapper.find('#favorites').element;
    await app.wrapper.find('[data-testid="dex-favorite-1"]').trigger('click');
    await waitFor(
      () => app.wrapper.find('[data-testid="favorites-list"]').exists(),
      app.client,
      'the filled drawer',
    );

    expect(app.wrapper.find('#favorites').element).toBe(drawer);
    expect(drawer.children).toHaveLength(3);
    app.dispose();
  });
});

describe('a cold navigation says so', () => {
  it('paints the page’s own pending state while its documents load in the background', async () => {
    const mock = createMockTransport({ species: dexFixture(12), delayMs: 120 });
    const app = await mountApp({ transport: mock.transport, path: '/5' });
    await waitFor(
      () => app.wrapper.find('[data-testid="device-status"]').text() === 'ready · synced',
      app.client,
      'the settled readout',
    );
    await waitFor(
      () => app.wrapper.find('[data-testid="flavor-text"]').exists(),
      app.client,
      'the species on screen',
    );

    void app.router.push('/2');
    await waitFor(
      () => app.router.currentRoute.value.path === '/2',
      app.client,
      'the committed route',
    );

    expect(app.wrapper.find('[data-testid="dex-number"]').text()).toBe('-');
    expect(app.wrapper.find('[data-testid="flavor-text"]').exists()).toBe(false);
    expect(app.wrapper.find('#species-panel .nameplate [data-testid="shimmer"]').exists()).toBe(
      true,
    );
    expect(app.wrapper.find('[data-testid="device-status"]').text()).toBe('ready · synced');

    await waitFor(
      () => app.wrapper.find('[data-testid="flavor-text"]').text().length > 0,
      app.client,
      'the species data',
    );
    expect(app.wrapper.find('[data-testid="dex-number"]').text()).toBe('2');
    expect(app.wrapper.find('#species-panel .nameplate [data-testid="shimmer"]').exists()).toBe(
      false,
    );
    expect(app.wrapper.find('[data-testid="device-status"]').text()).toBe('ready · synced');
    app.dispose();
  });
});

describe('sprites are warmed before they are needed', () => {
  it('warms hundreds of rows in the direction of travel, not a screenful', async () => {
    resetPreloadedSprites();
    const mock = createMockTransport({ species: BIG_DEX });
    const app = await mountApp({ transport: mock.transport, path: '/dex' });
    await waitFor(() => renderedRows(app) > 0, app.client, 'the dex rows');

    const rows = renderedRows(app);
    await flushPromises();
    expect(preloadedSpriteCount()).toBeGreaterThan(rows);
    expect(preloadedSpriteCount()).toBeGreaterThanOrEqual(100);
    expect(inFlightSpriteCount()).toBeLessThanOrEqual(6);
    app.dispose();
    resetPreloadedSprites();
  });

  it('bounds the concurrency, not the plan, and never asks twice for one URL', async () => {
    resetPreloadedSprites();
    const { preloadRest, preloadSprite, preloadSprites } = await import('../src/sprite-preload.js');
    for (let index = 0; index < 400; index += 1) {
      preloadSprite(`https://sprites.test/${String(index)}.png`);
    }
    expect(inFlightSpriteCount()).toBe(6);
    expect(preloadedSpriteCount()).toBe(400);

    preloadSprite('https://sprites.test/399.png');
    const before = preloadedSpriteCount();
    preloadSprites(['https://sprites.test/399.png', 'https://sprites.test/399.png']);
    expect(preloadedSpriteCount()).toBe(before);

    preloadRest(Array.from({ length: 5000 }, (_unused, index) => `rest-${String(index)}`));
    expect(preloadedSpriteCount()).toBeLessThanOrEqual(6 + 1200 + 400);
    resetPreloadedSprites();
  });

  it('keeps the window decoded, and never asks twice for a URL that failed', async () => {
    resetPreloadedSprites();
    const decoded: string[] = [];
    const loads = new Map<string, () => void>();
    const errors = new Map<string, () => void>();
    const original = globalThis.Image;
    class DecodingImage {
      public decoding = '';
      public fetchPriority = '';
      readonly #listeners = new Map<string, Set<() => void>>();
      public addEventListener(type: string, listener: () => void): void {
        const set = this.#listeners.get(type) ?? new Set();
        set.add(listener);
        this.#listeners.set(type, set);
      }
      public removeEventListener(type: string, listener: () => void): void {
        this.#listeners.get(type)?.delete(listener);
      }
      public decode(): Promise<void> {
        decoded.push(this.#source ?? '');
        return Promise.resolve();
      }
      #source: string | undefined;
      public get source(): string | undefined {
        return this.#source;
      }
      public set src(value: string) {
        this.#source = value;
        loads.set(value, () => {
          for (const listener of this.#listeners.get('load') ?? []) listener();
        });
        errors.set(value, () => {
          for (const listener of this.#listeners.get('error') ?? []) listener();
        });
      }
    }
    Object.defineProperty(globalThis, 'Image', {
      configurable: true,
      writable: true,
      value: DecodingImage,
    });
    try {
      const { decodedSpriteCount, failedSpriteCount, preloadRest, preloadWindow } =
        await import('../src/sprite-preload.js');
      preloadWindow(['a.png', 'b.png']);
      for (const load of loads.values()) load();
      await Promise.resolve();
      await Promise.resolve();
      expect(decoded).toEqual(['a.png', 'b.png']);
      expect(decodedSpriteCount()).toBe(2);

      preloadWindow(['missing.png']);
      errors.get('missing.png')?.();
      await Promise.resolve();
      expect(failedSpriteCount()).toBe(1);
      const before = decoded.length;
      preloadWindow(['missing.png']);
      expect(decoded.length).toBe(before);

      preloadRest(['c.png']);
      loads.get('c.png')?.();
      await Promise.resolve();
      await Promise.resolve();
      expect(decoded).toContain('c.png');
      expect(decodedSpriteCount()).toBe(2);
    } finally {
      Object.defineProperty(globalThis, 'Image', {
        configurable: true,
        writable: true,
        value: original,
      });
      resetPreloadedSprites();
    }
  });

  it('decodes what it fetched, so a later <img> paints from the decoded cache', async () => {
    resetPreloadedSprites();
    const decoded: string[] = [];
    const loads: (() => void)[] = [];
    const original = globalThis.Image;
    class DecodingImage {
      public decoding = '';
      public fetchPriority = '';
      readonly #listeners = new Map<string, Set<() => void>>();
      public addEventListener(type: string, listener: () => void): void {
        const set = this.#listeners.get(type) ?? new Set();
        set.add(listener);
        this.#listeners.set(type, set);
      }
      public removeEventListener(type: string, listener: () => void): void {
        this.#listeners.get(type)?.delete(listener);
      }
      public decode(): Promise<void> {
        decoded.push(this.#source ?? '');
        return Promise.resolve();
      }
      #source: string | undefined;
      public set src(value: string) {
        this.#source = value;
        loads.push(() => {
          for (const listener of this.#listeners.get('load') ?? []) listener();
        });
      }
    }
    Object.defineProperty(globalThis, 'Image', {
      configurable: true,
      writable: true,
      value: DecodingImage,
    });
    try {
      const { preloadWindow } = await import('../src/sprite-preload.js');
      preloadWindow(['a.png', 'b.png']);
      for (const load of loads) load();
      await Promise.resolve();
      await Promise.resolve();
      expect(decoded).toEqual(['a.png', 'b.png']);
      expect(fetchedSpriteCount()).toBe(2);
      preloadWindow(['a.png', 'b.png', 'c.png']);
      expect(fetchedSpriteCount()).toBe(2);
    } finally {
      Object.defineProperty(globalThis, 'Image', {
        configurable: true,
        writable: true,
        value: original,
      });
      resetPreloadedSprites();
    }
  });

  it('starts at most six requests at a time, in the order they were asked for', async () => {
    resetPreloadedSprites();
    const { preloadWindow, preloadedSpriteCount: countHeld } =
      await import('../src/sprite-preload.js');
    const started = withRecordingImages(() => {
      preloadWindow(
        Array.from({ length: 20 }, (_unused, index) => `https://sprites.test/${String(index)}.png`),
      );
    });
    try {
      expect(started).toEqual([
        'https://sprites.test/0.png',
        'https://sprites.test/1.png',
        'https://sprites.test/2.png',
        'https://sprites.test/3.png',
        'https://sprites.test/4.png',
        'https://sprites.test/5.png',
      ]);
      expect(countHeld()).toBe(20);
    } finally {
      resetPreloadedSprites();
    }
  });

  it('replaces the queue when the window moves on, instead of fetching what it passed', async () => {
    resetPreloadedSprites();
    const { preloadWindow, droppedSpriteCount } = await import('../src/sprite-preload.js');
    withRecordingImages(() => {
      preloadWindow(Array.from({ length: 20 }, (_unused, i) => `row-${String(i)}`));
      preloadWindow(Array.from({ length: 20 }, (_unused, i) => `row-${String(i + 20)}`));
      preloadWindow(Array.from({ length: 20 }, (_unused, i) => `row-${String(i + 40)}`));
    });
    expect(droppedSpriteCount()).toBeGreaterThan(0);
    resetPreloadedSprites();
  });
});

/** A minimal `IntersectionObserver` a test can drive by hand, and its teardown. */
interface FakeIntersection {
  trigger(visible: boolean): void;
}

/** Installs the fake; call {@link removeObserver} when the test is done with it. */
function installObserver(): FakeIntersection {
  const callbacks = new Set<(entries: { isIntersecting: boolean }[]) => void>();
  class FakeObserver {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      callbacks.add(callback);
    }
    observe(): void {}
    disconnect(): void {}
    unobserve(): void {}
  }
  Object.defineProperty(globalThis, 'IntersectionObserver', {
    configurable: true,
    writable: true,
    value: FakeObserver,
  });
  return {
    trigger(visible: boolean): void {
      for (const callback of callbacks) {
        callback([{ isIntersecting: visible }]);
      }
    },
  };
}

/** Removes the fake, so a later test gets the environment's own behaviour back. */
function removeObserver(): void {
  Reflect.deleteProperty(globalThis, 'IntersectionObserver');
}

/** Waits for a timer a component set, which `flushPromises` cannot advance. */
async function settle(ms = 200): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

describe('the sprite asks as soon as its panel is near the viewport', () => {
  afterEach(removeObserver);

  it('requests the sprite on the frame the panel becomes visible, with no dwell of its own', async () => {
    const observer = installObserver();
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const mounted = mountWithClient(SpriteHarness, { transport: mock.transport, props: { id: 1 } });
    await waitFor(
      () => mounted.wrapper.find('.sprite').exists(),
      mounted.client,
      'the sprite panel',
    );

    expect(mounted.wrapper.find('img').exists()).toBe(false);
    expect(mounted.wrapper.find('.sprite-placeholder').exists()).toBe(false);

    observer.trigger(true);
    await flushPromises();
    expect(mounted.wrapper.find('img').attributes('src')).toBe('https://sprites.test/1.png');
    mounted.dispose();
  });

  it('never asks for a sprite whose panel is nowhere near the viewport', async () => {
    const observer = installObserver();
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const mounted = mountWithClient(SpriteHarness, { transport: mock.transport, props: { id: 1 } });
    await waitFor(
      () => mounted.wrapper.find('.sprite').exists(),
      mounted.client,
      'the sprite panel',
    );

    observer.trigger(false);
    await settle();

    expect(mounted.wrapper.find('img').exists()).toBe(false);
    mounted.dispose();
  });
});

describe('a hover is not intent', () => {
  it('waits for the pointer to rest, and a press does not', async () => {
    const prefetched: number[] = [];
    const wrapper = mount(NavLink, {
      props: {
        to: '/2',
        prefetch: () => prefetched.push(Date.now()),
      },
      slots: { default: 'next' },
      global: { plugins: [testRouter()] },
    });

    await wrapper.trigger('mouseenter');
    expect(prefetched).toHaveLength(0);
    await wrapper.trigger('mouseleave');
    await settle();
    expect(prefetched).toHaveLength(0);

    await wrapper.trigger('mouseenter');
    await settle();
    expect(prefetched).toHaveLength(1);

    await wrapper.trigger('pointerdown');
    expect(prefetched).toHaveLength(2);
  });
});

describe('the sprite component', () => {
  it('paints the sprite when its bitmap is decoded, and the checker only when the file fails', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const mounted = mountWithClient(SpriteHarness, { transport: mock.transport, props: { id: 1 } });
    await waitFor(() => mounted.wrapper.find('img').exists(), mounted.client);

    const image = mounted.wrapper.find('img');
    const sprite = mounted.wrapper.findComponent(Sprite);
    expect(image.attributes('width')).toBe('96');
    expect(image.attributes('height')).toBe('96');
    expect(sprite.attributes('data-ready')).toBe('false');
    expect(image.classes()).toContain('is-hidden');
    expect(mounted.wrapper.find('.sprite-placeholder').exists()).toBe(false);

    await image.trigger('load');
    expect(sprite.attributes('data-ready')).toBe('true');
    expect(mounted.wrapper.find('img').classes()).not.toContain('is-hidden');
    expect(mounted.wrapper.find('.sprite-placeholder').exists()).toBe(false);
    mounted.dispose();
  });

  it('shows the checkerboard when the sprite could not be loaded at all', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES });
    const mounted = mountWithClient(SpriteHarness, { transport: mock.transport, props: { id: 1 } });
    await waitFor(() => mounted.wrapper.find('img').exists(), mounted.client);

    await mounted.wrapper.find('img').trigger('error');
    const sprite = mounted.wrapper.findComponent(Sprite);
    expect(mounted.wrapper.find('.sprite-placeholder').exists()).toBe(true);
    expect(sprite.attributes('data-ready')).toBe('false');
    expect(mounted.wrapper.find('img').classes()).toContain('is-hidden');
    mounted.dispose();
  });
});

describe('the species screen warms its neighbours', () => {
  it('requests the page beside the one on display, one step each way', async () => {
    const mock: MockTransport = createMockTransport({ species: dexFixture(20) });
    const app = await mountApp({ transport: mock.transport, path: '/5' });
    await waitFor(() => app.wrapper.find('[data-testid="dex-number"]').text() === '5', app.client);

    await waitFor(
      () =>
        countForId(mock, COMPOSED_PAGE_OPERATION, 6) > 0 &&
        countForId(mock, COMPOSED_PAGE_OPERATION, 4) > 0,
      app.client,
      'the neighbours',
    );

    for (const neighbour of [4, 6]) {
      expect(countForId(mock, COMPOSED_PAGE_OPERATION, neighbour)).toBe(1);
    }
    expect(countForId(mock, COMPOSED_PAGE_OPERATION, 5)).toBe(1);
    expect(countForId(mock, 'Info', 6)).toBe(0);
    app.dispose();
  });

  it('makes the step to a warmed neighbour cost no request at all', async () => {
    const mock = createMockTransport({ species: dexFixture(20) });
    const app = await mountApp({ transport: mock.transport, path: '/5' });
    await waitFor(() => app.wrapper.find('[data-testid="dex-number"]').text() === '5', app.client);
    await waitFor(
      () => countForId(mock, COMPOSED_PAGE_OPERATION, 6) === 1,
      app.client,
      'the next neighbour',
    );

    await app.router.push('/6');
    await waitFor(() => app.wrapper.find('[data-testid="dex-number"]').text() === '6', app.client);

    expect(countForId(mock, COMPOSED_PAGE_OPERATION, 6)).toBe(1);
    expect(countForId(mock, 'Info', 6)).toBe(0);
    app.dispose();
  });

  it('makes the move free when the warm is still in flight', async () => {
    const mock = createMockTransport({ species: dexFixture(20) });
    const held: string[] = [];
    const warm = gate();
    const transport: TransportFn = async (request, signal) => {
      if (request.operationName === COMPOSED_PAGE_OPERATION && request.variables['id'] === 6) {
        held.push('warm');
        await warm.promise;
      }
      return mock.transport(request, signal);
    };

    const app = await mountApp({ transport, path: '/5' });
    await waitFor(() => app.wrapper.find('[data-testid="dex-number"]').text() === '5', app.client);
    await waitFor(() => held.length === 1, app.client, 'the warm to start');

    const navigation = app.router.push('/6');
    await flushPromises();
    const inFlight = held.length;

    warm.open();
    await navigation;
    await waitFor(() => app.wrapper.find('[data-testid="dex-number"]').text() === '6', app.client);

    expect(inFlight).toBe(1);
    expect(held).toHaveLength(1);
    expect(app.wrapper.find('[data-testid="flavor-text"]').text().length).toBeGreaterThan(0);
    app.dispose();
  });

  it('warms the sprite of every evolution form, through the registry', async () => {
    resetPreloadedSprites();
    const started: { readonly src: string; readonly priority: string }[] = [];
    const original = globalThis.Image;
    class RecordingImage {
      public decoding = '';
      public fetchPriority = '';
      public onload: (() => void) | null = null;
      public onerror: (() => void) | null = null;
      public addEventListener(): void {}
      public removeEventListener(): void {}
      public set src(value: string) {
        started.push({ src: value, priority: this.fetchPriority });
      }
    }
    Object.defineProperty(globalThis, 'Image', {
      configurable: true,
      writable: true,
      value: RecordingImage,
    });
    try {
      const mock = createMockTransport({ species: dexFixture(6) });
      const app = await mountApp({ transport: mock.transport, path: '/1' });
      await waitFor(
        () => app.wrapper.find('[data-testid="dex-number"]').text() === '1',
        app.client,
      );
      await waitFor(
        () => app.wrapper.findAll('#move-panel .evolution a').length === 3,
        app.client,
        'the evolution chain',
      );

      await waitFor(
        () => started.some((entry) => entry.src.endsWith('/3.png')),
        app.client,
        'the third form’s sprite',
      );
      const urls = started.map((entry) => entry.src);
      expect(urls.some((url) => url.endsWith('/2.png'))).toBe(true);
      expect(urls.some((url) => url.endsWith('/3.png'))).toBe(true);
      expect(started.every((entry) => entry.priority === 'high')).toBe(true);
      app.dispose();
    } finally {
      Object.defineProperty(globalThis, 'Image', {
        configurable: true,
        writable: true,
        value: original,
      });
      resetPreloadedSprites();
    }
  });

  it('warms an evolution form’s page and sprite from the press on its entry', async () => {
    resetPreloadedSprites();
    const mock = createMockTransport({ species: dexFixture(6) });
    const app = await mountApp({ transport: mock.transport, path: '/1' });
    await waitFor(() => app.wrapper.find('[data-testid="dex-number"]').text() === '1', app.client);
    await waitFor(
      () => app.wrapper.findAll('#move-panel .evolution a').length === 3,
      app.client,
      'the evolution chain',
    );

    const sprite = preloadedSpriteCount();
    expect(sprite).toBeGreaterThan(0);
    expect(countForId(mock, COMPOSED_PAGE_OPERATION, 3)).toBe(0);
    await app.wrapper.find('#move-panel .evolution a[href="/3"]').trigger('pointerdown');
    await waitFor(
      () => countForId(mock, COMPOSED_PAGE_OPERATION, 3) > 0,
      app.client,
      'the form’s page',
    );
    expect(preloadedSpriteCount()).toBeGreaterThanOrEqual(sprite);
    app.dispose();
    resetPreloadedSprites();
  });

  it('stops at the edges of the dex', async () => {
    resetPreloadedSprites();
    const mock = createMockTransport({ species: dexFixture(3) });
    const app = await mountApp({ transport: mock.transport, path: '/1' });
    await waitFor(() => app.wrapper.find('[data-testid="dex-number"]').text() === '1', app.client);
    await flushPromises();

    expect(mock.calls.every((call) => call.variables['id'] !== 0)).toBe(true);
    await waitFor(
      () => countForId(mock, COMPOSED_PAGE_OPERATION, 2) > 0,
      app.client,
      'the next species',
    );
    expect(preloadedSpriteCount()).toBeGreaterThan(0);
    app.dispose();
    resetPreloadedSprites();
  });
});
