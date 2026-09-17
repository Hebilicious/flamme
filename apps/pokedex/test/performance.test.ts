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
import Sprite from '../src/components/Sprite.vue';
import {
  fetchedSpriteCount,
  inFlightSpriteCount,
  preloadedSpriteCount,
  resetPreloadedSprites,
} from '../src/sprite-preload.js';
import type { TransportFn } from '@flamme/runtime';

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

    // going offline changes the readout *inside* the strip: the strip itself is the same element,
    // and the message is its child, never a paragraph in the page's flow
    setOnline(connectivity, false);
    await waitFor(
      () => app.wrapper.find('[data-testid="sync-status"]').exists(),
      app.client,
      'the offline readout',
    );
    const message = app.wrapper.find('[data-testid="sync-status"]').element;
    expect(app.wrapper.find('[data-testid="device-status"]').element).toBe(strip);
    // the message is a sibling inside the strip: the strip's own box, and the box above it, are the
    // same elements they were before the app had anything to say
    expect(strip.parentElement?.contains(message)).toBe(true);
    expect(app.wrapper.find('[data-testid="device-status"]').element.parentElement).toBe(device);

    // and back online again: the strip is still the same element, with nothing left in it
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
    // A refused write parks on the mutation: the page reports it, and the report must not appear as
    // a child of the panel's container (which is what moved the panels).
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
    // whatever the page had to say went to the strip, not here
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

    // the drawer's root, its title, its slot box and its counter: the same four children whether it
    // holds nought sprites or one, so its height cannot change
    expect(app.wrapper.find('#favorites').element).toBe(drawer);
    expect(drawer.children).toHaveLength(3);
    app.dispose();
  });
});

describe('a cold navigation says so', () => {
  it('paints the page’s own pending state while its documents load in the background', async () => {
    // A species the cache cannot answer takes a round trip. The route's documents load in the
    // **background** (`flamme.config.ts`: `routing.loaders: 'background'`), so the navigation commits
    // at once and the screen the reader asked for is what reports "not yet": the panels' own
    // shimmers, in the page's flow, exactly as they render for a page-owned read (behaviour 6).
    //
    // The strip is not the place for it any more. It used to read `loading…` because the router held
    // the whole navigation for the request; now the guard commits in a frame, so the readout never
    // has time to say it (and it is right not to: nothing is queued and nothing is offline).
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

    // species 2 is outside the screen's warm reach, so this navigation fetches
    void app.router.push('/2');
    await waitFor(
      () => app.router.currentRoute.value.path === '/2',
      app.client,
      'the committed route',
    );

    // the new screen is mounted with placeholders, and it is already the screen the reader asked for
    // (nothing about the species is known yet, so the number is the panel's own `-` placeholder)
    expect(app.wrapper.find('[data-testid="dex-number"]').text()).toBe('-');
    expect(app.wrapper.find('[data-testid="flavor-text"]').exists()).toBe(false);
    expect(
      app.wrapper.find('#species-panel .nameplate [data-testid="shimmer"]').exists(),
    ).toBe(true);
    expect(app.wrapper.find('[data-testid="device-status"]').text()).toBe('ready · synced');

    // and the payload lands in place, with no second request
    await waitFor(
      () => app.wrapper.find('[data-testid="flavor-text"]').text().length > 0,
      app.client,
      'the species data',
    );
    expect(app.wrapper.find('[data-testid="dex-number"]').text()).toBe('2');
    expect(
      app.wrapper.find('#species-panel .nameplate [data-testid="shimmer"]').exists(),
    ).toBe(false);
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
    // The warm runs on the window change itself, and the window is the rows the reader is moving
    // *towards*: three hundred of them ahead and sixty behind, so a fling of a dozen rows per frame
    // cannot outrun it. The window covers this whole 120-row fixture, which is the point: the sprite
    // of every row is on its way before the row is.
    await flushPromises();
    expect(preloadedSpriteCount()).toBeGreaterThan(rows);
    expect(preloadedSpriteCount()).toBeGreaterThanOrEqual(100);
    // and the concurrency budget is still six, whatever the window holds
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
    // The registry no longer caps how many sprites it *knows about* (the whole set is under 2 MB, and
    // the idle warm walks all of it); what it caps is how many requests exist at once. In jsdom
    // nothing ever loads, so the six in flight stay in flight and the other 394 wait in order.
    expect(inFlightSpriteCount()).toBe(6);
    expect(preloadedSpriteCount()).toBe(400);

    preloadSprite('https://sprites.test/399.png');
    const before = preloadedSpriteCount();
    preloadSprites(['https://sprites.test/399.png', 'https://sprites.test/399.png']);
    expect(preloadedSpriteCount()).toBe(before);

    // and the idle remainder has a rail of its own: it is the dex minus the window, not unbounded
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
    Object.defineProperty(globalThis, 'Image', { configurable: true, writable: true, value: DecodingImage });
    try {
      const { decodedSpriteCount, failedSpriteCount, preloadRest, preloadWindow } = await import(
        '../src/sprite-preload.js'
      );
      preloadWindow(['a.png', 'b.png']);
      for (const load of loads.values()) load();
      await Promise.resolve();
      await Promise.resolve();
      // the window decodes what it fetched *and keeps the bitmap*, so a later `<img>` finds it ready
      expect(decoded).toEqual(['a.png', 'b.png']);
      expect(decodedSpriteCount()).toBe(2);

      // a file that failed is an answer: it is never asked for again, and the checkerboard is for it
      preloadWindow(['missing.png']);
      errors.get('missing.png')?.();
      await Promise.resolve();
      expect(failedSpriteCount()).toBe(1);
      const before = decoded.length;
      preloadWindow(['missing.png']);
      expect(decoded.length).toBe(before);

      // the idle remainder only warms bytes: it does not compete for the decoded cache, which is the
      // window's (a remainder that kept every bitmap alive would evict the rows the reader is on)
      preloadRest(['c.png']);
      loads.get('c.png')?.();
      await Promise.resolve();
      await Promise.resolve();
      expect(decoded).toContain('c.png');
      expect(decodedSpriteCount()).toBe(2);
    } finally {
      Object.defineProperty(globalThis, 'Image', { configurable: true, writable: true, value: original });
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
    Object.defineProperty(globalThis, 'Image', { configurable: true, writable: true, value: DecodingImage });
    try {
      const { preloadWindow } = await import('../src/sprite-preload.js');
      preloadWindow(['a.png', 'b.png']);
      // the load fires, then the preloader decodes the bitmap before it lets the slot go
      for (const load of loads) load();
      await Promise.resolve();
      await Promise.resolve();
      expect(decoded).toEqual(['a.png', 'b.png']);
      expect(fetchedSpriteCount()).toBe(2);
      // a URL that has been fetched is never asked for again
      preloadWindow(['a.png', 'b.png', 'c.png']);
      expect(fetchedSpriteCount()).toBe(2);
    } finally {
      Object.defineProperty(globalThis, 'Image', { configurable: true, writable: true, value: original });
      resetPreloadedSprites();
    }
  });

  it('starts at most six requests at a time, in the order they were asked for', async () => {
    resetPreloadedSprites();
    const { preloadWindow, preloadedSpriteCount: countHeld } = await import('../src/sprite-preload.js');
    const started = withRecordingImages(() => {
      preloadWindow(
        Array.from({ length: 20 }, (_unused, index) => `https://sprites.test/${String(index)}.png`),
      );
    });
    try {
      // the first six are fetching, and they are the first six of the window: a speculative warm can
      // never occupy more of the browser's connections than that, and it never overtakes itself
      expect(started).toEqual([
        'https://sprites.test/0.png',
        'https://sprites.test/1.png',
        'https://sprites.test/2.png',
        'https://sprites.test/3.png',
        'https://sprites.test/4.png',
        'https://sprites.test/5.png',
      ]);
      // the rest are queued, not requested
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
    // the rows the reader has scrolled past are dropped from the queue rather than fetched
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
    observe(): void {
      /* the test decides when the element intersects */
    }
    disconnect(): void {
      /* the set is dropped with the property below */
    }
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

    // not near the viewport yet: nothing is requested, and the panel holds its own frame
    expect(mounted.wrapper.find('img').exists()).toBe(false);
    expect(mounted.wrapper.find('.sprite-placeholder').exists()).toBe(false);

    // near the viewport: the image is part of the same update. A dwell here is what made every row
    // that scrolled into view fade in over a checker placeholder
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

    // a row outside the observer's margin (a windowed row far from the viewport, or one that only
    // passes through beyond it) never becomes an image at all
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

    // a row that scrolls under a stationary cursor fires a mouseenter per row: nothing happens
    // until the pointer has actually rested on the link
    await wrapper.trigger('mouseenter');
    expect(prefetched).toHaveLength(0);
    await wrapper.trigger('mouseleave');
    await settle();
    expect(prefetched).toHaveLength(0);

    // a real hover does warm the destination
    await wrapper.trigger('mouseenter');
    await settle();
    expect(prefetched).toHaveLength(1);

    // and a press skips the wait: on a touch screen the press is the intent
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
    // the intrinsic size is stated, so the panel does not resize when the bytes arrive
    expect(image.attributes('width')).toBe('96');
    expect(image.attributes('height')).toBe('96');
    // while the bytes are in flight the panel shows its own frame: the checkerboard is the *failure*
    // state, not the loading state (`Sprite.vue`)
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

    // the file is missing: the reader has to be told the sprite is not coming, which is what the
    // checker is for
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
      () => countForId(mock, COMPOSED_PAGE_OPERATION, 6) > 0 && countForId(mock, COMPOSED_PAGE_OPERATION, 4) > 0,
      app.client,
      'the neighbours',
    );

    // one composed request per warmed species: the route's own document, one step each way, and the
    // navigation's own for the species on screen. The participant documents cost nothing on their own
    for (const neighbour of [4, 6]) {
      expect(countForId(mock, COMPOSED_PAGE_OPERATION, neighbour)).toBe(1);
    }
    expect(countForId(mock, COMPOSED_PAGE_OPERATION, 5)).toBe(1);
    expect(countForId(mock, 'Info', 6)).toBe(0);
    expect(countForId(mock, 'SpeciesTypes', 6)).toBe(0);
    app.dispose();
  });

  it('makes the step to a warmed neighbour cost no request at all', async () => {
    // The requirement in one assertion: the arrow key the reader is about to press must not need the
    // network. The screen warms the species beside it on mount, so the composed document the
    // navigation's loader reads is already answerable by the cache, and `router.push` resolves
    // without a request.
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

    // species 6 cost one composed request in total, the warm's: what the warm wrote is what the
    // loader read. (The screen that arrives warms *its* neighbours, which is the only traffic this
    // step adds, and the moving species is not one of them.)
    expect(countForId(mock, COMPOSED_PAGE_OPERATION, 6)).toBe(1);
    expect(countForId(mock, 'Info', 6)).toBe(0);
    expect(countForId(mock, 'SpeciesTypes', 6)).toBe(0);
    app.dispose();
  });

  it('makes the move free when the warm is still in flight', async () => {
    // The warm is not always settled when the reader moves. This transport holds the warm for
    // species 6 until the test releases it, so the move below happens with the warm genuinely on the
    // wire: the navigation's loader joins that request instead of starting a second one, and the
    // page still paints from it.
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

    // the reader moves while the warm is unanswered: not one further request names species 6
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
    // The registry's own `Image` stub: the point is which URLs the *preloader* asks for, and at what
    // priority. The chain entries' own `<img>` elements are separate (they are DOM elements, not
    // `new Image()`), so anything recorded here was asked for by the warm.
    const started: { readonly src: string; readonly priority: string }[] = [];
    const original = globalThis.Image;
    class RecordingImage {
      public decoding = '';
      public fetchPriority = '';
      public onload: (() => void) | null = null;
      public onerror: (() => void) | null = null;
      public addEventListener(): void {
        // nothing ever loads in jsdom, so the registry's budget holds and the URLs stay recorded
      }
      public removeEventListener(): void {
        // no listener was added
      }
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
      await waitFor(() => app.wrapper.find('[data-testid="dex-number"]').text() === '1', app.client);
      await waitFor(
        () => app.wrapper.findAll('#move-panel .evolution a').length === 3,
        app.client,
        'the evolution chain',
      );

      // Species 1's neighbours are 2 and 0: 3 is nobody's neighbour, so its sprite is warmed by the
      // chain entry that renders it, which is the form a press opens.
      await waitFor(
        () => started.some((entry) => entry.src.endsWith('/3.png')),
        app.client,
        'the third form’s sprite',
      );
      const urls = started.map((entry) => entry.src);
      expect(urls.some((url) => url.endsWith('/2.png'))).toBe(true);
      expect(urls.some((url) => url.endsWith('/3.png'))).toBe(true);
      // every one of them is an **urgent** warm: the sprite of the screen the reader is about to be on
      // is fetched at the priority the reader's own sprites use, not at the scroll window's idle pace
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

    // Species 1's neighbours are 2 (and 0, which does not exist), so nothing has asked for form 3's
    // *page* yet: the press on its entry is what opens that screen, and warming it from the press is
    // what makes the arrival a cache read. The form's **sprite** is already in the registry — the
    // entry that renders it warmed its own bitmap as it mounted, which is the previous case — so what
    // the press adds is the document, and the plate then has both halves ready.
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

    // species 0 does not exist, so it is never asked for, by any document
    expect(mock.calls.every((call) => call.variables['id'] !== 0)).toBe(true);
    // species 2 is the neighbour that does: its page is warmed as one composed request, and its
    // sprite with it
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
