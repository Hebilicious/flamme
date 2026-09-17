/**
 * The evolution chain across a move between two species.
 *
 * The chain is one of the fields of the species screen's one read now (it used to be a `@defer`red
 * fragment), so there is no patch to park while the boxes are on screen: what the boxes wait for is
 * the **bitmap**. That is the rule this file pins: the previous species' forms stay painted in the
 * boxes until the new chain's sprites are decoded, so no frame of a move shows an empty chain box, and
 * a cold load (no previous chain to keep) shows the skeletons it always had.
 *
 * The wait is made observable the way `test/sprite-hold.test.ts` does it: jsdom loads no images, so
 * `Image` is replaced with a stub whose `load` and `decode` the test fires by hand. That puts the hold
 * in the middle of a frame boundary instead of at the end of a request, which is where it belongs.
 */
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { resetPreloadedSprites } from '../src/sprite-preload.js';
import { mountApp, waitFor, type MountedApp } from './helpers/app.js';
import { createMockTransport, dexFixture, type SpeciesFixture } from './helpers/mock-transport.js';

/** One stub image: the test fires its `load` and resolves its `decode`. */
class GatedImage {
  public static readonly created: GatedImage[] = [];
  public decoding = '';
  public fetchPriority = '';
  public src = '';
  public readonly listeners = new Map<string, Set<() => void>>();
  readonly #decodes: (() => void)[] = [];

  public constructor() {
    GatedImage.created.push(this);
  }

  public addEventListener(type: string, listener: () => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  public decode(): Promise<void> {
    return new Promise<void>((resolve) => {
      this.#decodes.push(resolve);
    });
  }

  /** The images the registry actually asked for, in order. */
  public static asked(): readonly string[] {
    return GatedImage.created.map((image) => image.src).filter((src) => src !== '');
  }

  public static of(url: string): GatedImage {
    const found = GatedImage.created.find((image) => image.src === url);
    if (found === undefined) {
      throw new Error(`the registry never asked for ${url}: ${GatedImage.asked().join(', ')}`);
    }
    return found;
  }

  public load(): void {
    for (const listener of this.listeners.get('load') ?? []) {
      listener();
    }
  }

  public settleDecode(): void {
    for (const resolve of this.#decodes.splice(0)) {
      resolve();
    }
  }
}

/**
 * Settles the bitmaps the registry has asked for, repeatedly, until nothing more is asked: a payload's
 * sprites are requested as the species lands, and each round can ask for more.
 *
 * `urls` narrows the settle to the sprites a test wants painted, which is how the destination's own
 * bitmaps are held back after a move while the screen it is leaving is fully painted.
 */
async function settleSprites(urls?: readonly string[]): Promise<void> {
  for (let round = 0; round < 12; round += 1) {
    const asked = GatedImage.created.filter(
      (image) =>
        image.src !== '' &&
        image.listeners.get('load') !== undefined &&
        (urls === undefined || urls.includes(image.src)),
    );
    // oxlint-disable-next-line no-await-in-loop -- one round of load+decode per microtask, by design
    await flushPromises();
    for (const image of asked) {
      image.load();
    }
    // oxlint-disable-next-line no-await-in-loop -- the decode is pushed by the load listener
    await flushPromises();
    for (const image of asked) {
      image.settleDecode();
    }
    // oxlint-disable-next-line no-await-in-loop -- the callers of `decodeSprite` settle now
    await flushPromises();
  }
}

/** The sprites of the first family, which is the screen the move starts from. */
const FAMILY_THREE: readonly string[] = ['1', '2', '3'].map(
  (id) => `https://sprites.test/${id}.png`,
);

/** Runs the microtask queue until the registry has asked for `url`. */
async function untilAsked(url: string): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    // a real timer as well as the microtask queue: the mock transport answers on a 1ms delay
    // oxlint-disable-next-line no-await-in-loop -- the registry's queue is driven one turn at a time
    await new Promise((resolve) => setTimeout(resolve, 5));
    // oxlint-disable-next-line no-await-in-loop -- the reads settle on the microtask queue
    await flushPromises();
    if (GatedImage.asked().includes(url)) {
      return;
    }
  }
  throw new Error(`the registry never asked for ${url}: ${GatedImage.asked().join(', ')}`);
}

/** Six species in two families: 1-3 evolve into each other, 4-6 do too. */
const TWO_FAMILIES: readonly SpeciesFixture[] = dexFixture(6).map((species) =>
  species.id >= 4 ? Object.assign({}, species, { evolutionChain: [4, 5, 6] }) : species,
);

/** The `<img>` sources inside the chain's three boxes, box by box. */
function chainSprites(app: MountedApp): readonly (string | null)[] {
  return app.wrapper
    .findAll(
      '[data-testid="evolution-chain"] .preview, [data-testid="evolution-chain"] .preview-placeholder',
    )
    .map((box) => (box.find('img').exists() ? (box.find('img').attributes('src') ?? null) : null));
}

/** The chain's links, which only the loaded forms carry. */
function chainLinks(app: MountedApp): readonly string[] {
  return app.wrapper
    .findAll('[data-testid="evolution-chain"] a')
    .map((link) => link.attributes('href') ?? '');
}

beforeEach(() => {
  // the registry is module state: a sprite one test left undecoded must not answer the next one
  resetPreloadedSprites();
  GatedImage.created.length = 0;
  Object.defineProperty(globalThis, 'Image', {
    configurable: true,
    writable: true,
    value: GatedImage,
  });
});

afterEach(() => {
  resetPreloadedSprites();
  Reflect.deleteProperty(globalThis, 'Image');
});

describe('the chain across a move between species', () => {
  it('keeps the previous forms painted until the new chain’s bitmaps are decoded', async () => {
    const mock = createMockTransport({ species: TWO_FAMILIES, delayMs: 1 });
    const app = await mountApp({ transport: mock.transport, path: '/3' });
    // species 3's own screen, and only that: the warm for species 4 asks for its sprites, and they
    // are left undecoded so the move below has something to hold
    await settleSprites(FAMILY_THREE);
    await waitFor(() => chainLinks(app).length === 3, app.client, 'the chain of species 3');
    expect(chainSprites(app)).toEqual([
      'https://sprites.test/1.png',
      'https://sprites.test/2.png',
      'https://sprites.test/3.png',
    ]);

    // the move: species 4's sprites are asked for but not decoded, so the boxes are the ones in flight
    await app.router.push('/4');
    await untilAsked('https://sprites.test/4.png');
    await waitFor(
      () => app.router.currentRoute.value.path === '/4',
      app.client,
      'the route to species 4',
    );
    expect(chainLinks(app)).toHaveLength(0);
    expect(app.wrapper.findAll('[data-testid="evolution-chain"] .preview-placeholder')).toHaveLength(
      3,
    );
    // the boxes are **not** empty: they are painting the chain of the species the reader left
    expect(chainSprites(app)).toEqual([
      'https://sprites.test/1.png',
      'https://sprites.test/2.png',
      'https://sprites.test/3.png',
    ]);
    // and no box fell back to its skeleton
    expect(app.wrapper.findAll('[data-testid="evolution-chain"] .preview-slot')).toHaveLength(0);

    // the destination's own bitmaps land: the whole screen swaps, chain included
    await settleSprites();
    await waitFor(() => chainLinks(app).length === 3, app.client, 'the chain of species 4');
    expect(chainLinks(app)).toEqual(['/4', '/5', '/6']);
    expect(chainSprites(app)).toEqual([
      'https://sprites.test/4.png',
      'https://sprites.test/5.png',
      'https://sprites.test/6.png',
    ]);
    app.dispose();
  });

  it('shows the skeletons on a cold load, where there is no previous chain to keep', async () => {
    const mock = createMockTransport({ species: TWO_FAMILIES, delayMs: 1 });
    const app = await mountApp({ transport: mock.transport, path: '/4' });
    await untilAsked('https://sprites.test/4.png');
    await waitFor(
      () => app.router.currentRoute.value.path === '/4',
      app.client,
      'the route to species 4',
    );
    // nothing was on screen to keep: the slot reserves its box and shows its own skeleton until the
    // bitmaps of its own chain can be painted
    expect(chainLinks(app)).toHaveLength(0);
    expect(chainSprites(app)).toEqual([null, null, null]);

    await settleSprites();
    await waitFor(() => chainLinks(app).length === 3, app.client, 'the chain of species 4');
    expect(chainSprites(app)).toEqual([
      'https://sprites.test/4.png',
      'https://sprites.test/5.png',
      'https://sprites.test/6.png',
    ]);
    app.dispose();
  });
});
