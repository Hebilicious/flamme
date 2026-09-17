/**
 * What a species screen warms: its neighbours' sprites **and their evolution chains**
 * (`src/prefetch.ts`).
 *
 * A move between species paints two sprite surfaces: the destination hero, and the moves panel's
 * evolution chain. A neighbour's chain is not the same set of species as its own (`133` is Eevee's
 * family, `10` is Caterpie's), so warming the neighbour's own sprite is not enough: the boxes would be
 * painting bitmaps nobody asked for while the reader is looking at them. `useSpeciesWarm` reads the
 * chain back **from the cache** after the route's composed read has streamed (the ids are the read's
 * own answer, not a pattern the app may guess) and hands every form's sprite to the app's preloader,
 * so the concurrency budget and the decoded LRU apply to them like any other warm.
 *
 * The registry's own numbers are asserted through a recording `Image` stub: jsdom loads nothing, so
 * what the app asked for is the whole of the evidence.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { decodedSprite, resetPreloadedSprites } from '../src/sprite-preload.js';
import { mountApp, waitFor } from './helpers/app.js';
import { createMockTransport, dexFixture, type SpeciesFixture } from './helpers/mock-transport.js';

/** The sprite URLs the registry has asked for, in order. */
let asked: string[] = [];

/**
 * A recording `Image` that also completes: the registry's six in-flight slots have to keep draining,
 * or the queue would freeze at its first six URLs and the chain's sprites would never be asked for.
 */
function installRecordingImages(): void {
  asked = [];
  class RecordingImage {
    public decoding = '';
    public fetchPriority = '';
    public readonly listeners = new Map<string, Set<() => void>>();
    #src = '';

    public get src(): string {
      return this.#src;
    }

    public set src(value: string) {
      this.#src = value;
      asked.push(value);
      // asynchronous, like a cache hit's load: the registry's `decode()` promise follows it
      setTimeout(() => {
        for (const listener of this.listeners.get('load') ?? []) {
          listener();
        }
      }, 0);
    }

    public addEventListener(type: string, listener: () => void): void {
      const set = this.listeners.get(type) ?? new Set();
      set.add(listener);
      this.listeners.set(type, set);
    }

    public decode(): Promise<void> {
      return Promise.resolve();
    }
  }
  Object.defineProperty(globalThis, 'Image', {
    configurable: true,
    writable: true,
    value: RecordingImage,
  });
}

/** Six species in two families, so a chain is distinguishable from a neighbour's own sprite. */
const FAMILIES: readonly SpeciesFixture[] = dexFixture(6).map((species) => {
  if (species.id === 3) {
    return Object.assign({}, species, { evolutionChain: [3, 4, 5] });
  }
  if (species.id === 5) {
    return Object.assign({}, species, { evolutionChain: [5, 6, 1] });
  }
  return species;
});

beforeEach(() => {
  installRecordingImages();
  resetPreloadedSprites();
});

afterEach(() => {
  resetPreloadedSprites();
  Reflect.deleteProperty(globalThis, 'Image');
});

describe('the species warm', () => {
  it('warms the neighbours’ sprites and the sprites of their chains', async () => {
    const mock = createMockTransport({ species: FAMILIES, delayMs: 1 });
    // species 4's neighbours are 3 (chain [3, 4, 5]) and 5 (chain [5, 6, 1])
    const app = await mountApp({ transport: mock.transport, path: '/4' });
    await waitFor(
      () =>
        ['https://sprites.test/1.png', 'https://sprites.test/6.png'].every((url) => asked.includes(url)),
      app.client,
      'the neighbours’ chains',
    );
    for (const url of ['1.png', '3.png', '4.png', '5.png', '6.png']) {
      expect(asked, `${url} was never warmed`).toContain(`https://sprites.test/${url}`);
    }
    // the reach is one step: the two neighbours and their families, not a walk of the dex
    expect(new Set(asked).size).toBeLessThanOrEqual(6);
    app.dispose();
  });

  it('warms them **through** the registry, so they are decoded and kept like any other sprite', async () => {
    const mock = createMockTransport({ species: FAMILIES, delayMs: 1 });
    const app = await mountApp({ transport: mock.transport, path: '/4' });
    // the chain of the neighbour 5 is [5, 6, 1]: 6 is in no other set warmed here, so it is the
    // chain's own sprite, and a decoded LRU entry is what makes the destination paint in the frame it
    // mounts
    await waitFor(
      () => decodedSprite('https://sprites.test/6.png'),
      app.client,
      'the neighbour’s chain in the decoded LRU',
    );
    expect(decodedSprite('https://sprites.test/1.png')).toBe(true);
    app.dispose();
  });
});
