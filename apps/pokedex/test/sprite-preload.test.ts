/**
 * The registry's bitmap question: `decodedSprite` and `decodeSprite`
 * (`src/sprite-preload.ts`).
 *
 * The preloader has always answered "may I paint this yet?" for **itself**: a row's own `<img>` is
 * complete in the frame it mounts because the registry keeps the decoded bitmap alive. What
 * `decodeSprite` adds is the answer for a component that is already painting something and must not
 * blink while it waits: `src/components/Sprite.vue` holds the bitmap it has until the next one can be
 * painted, `EvolutionChain.vue` holds the previous species' forms until the new chain's sprites are
 * decoded. Both of them need a promise, and both of them must go through the registry rather than
 * around it, so the concurrency budget, the one-request-per-URL rule and the decoded LRU all still
 * apply.
 *
 * jsdom loads no images, so the `Image` constructor is replaced with a stub the test drives: the
 * point of these cases is the registry's bookkeeping, not the browser's loader.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  decodeSprite,
  decodedSprite,
  failedSpriteCount,
  fetchedSpriteCount,
  preloadSprite,
  resetPreloadedSprites,
} from '../src/sprite-preload.js';

/** One stub image the test can complete or fail by name. */
class StubImage {
  public decoding = '';
  public fetchPriority = '';
  public src = '';
  public readonly listeners = new Map<string, Set<() => void>>();

  public constructor() {
    created.push(this);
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

/** Every image the registry has created, in creation order. */
let created: StubImage[] = [];

/** Replaces `Image` with the stub for the length of one test. */
function installStubImages(): void {
  created = [];
  Object.defineProperty(globalThis, 'Image', {
    configurable: true,
    writable: true,
    value: StubImage,
  });
}

/** The images the registry actually asked for, in order: a probe with no `src` asked for nothing. */
function asked(): readonly StubImage[] {
  return created.filter((image) => image.src !== '');
}

/** Fires one event on the image the registry created for `url`. */
function fire(url: string, type: 'load' | 'error'): void {
  const image = created.find((entry) => entry.src === url);
  if (image === undefined) {
    throw new Error(`the registry never asked for ${url}`);
  }
  for (const listener of image.listeners.get(type) ?? []) {
    listener();
  }
}

/** Lets the registry's promises settle. */
async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  installStubImages();
  resetPreloadedSprites();
});

afterEach(() => {
  resetPreloadedSprites();
  Reflect.deleteProperty(globalThis, 'Image');
});

describe('decodedSprite', () => {
  it('is false for a URL whose bitmap the registry is not holding', () => {
    expect(decodedSprite('/sprites/4.png')).toBe(false);
  });

  it('is true once the preloader has decoded it', async () => {
    preloadSprite('/sprites/4.png');
    expect(decodedSprite('/sprites/4.png')).toBe(false);
    fire('/sprites/4.png', 'load');
    await settle();
    expect(decodedSprite('/sprites/4.png')).toBe(true);
  });

  it('is false for a URL with no sprite, and never a string match on nothing', () => {
    expect(decodedSprite(null)).toBe(false);
    expect(decodedSprite('')).toBe(false);
  });
});

describe('decodeSprite', () => {
  it('resolves immediately for a bitmap the registry already holds', async () => {
    preloadSprite('/sprites/4.png');
    fire('/sprites/4.png', 'load');
    await settle();
    await expect(decodeSprite('/sprites/4.png')).resolves.toBe(true);
    // a held bitmap is not requested again: the element the caller is about to paint shares it
    expect(asked()).toHaveLength(1);
  });

  it('fetches, decodes and keeps a URL the registry has never seen', async () => {
    const pending = decodeSprite('/sprites/9.png');
    expect(asked().map((image) => image.src)).toEqual(['/sprites/9.png']);
    expect(fetchedSpriteCount()).toBe(0);
    fire('/sprites/9.png', 'load');
    await expect(pending).resolves.toBe(true);
    // kept alive, so the next asker is answered without a request at all
    expect(decodedSprite('/sprites/9.png')).toBe(true);
    expect(fetchedSpriteCount()).toBe(1);
  });

  it('shares one probe between two askers of the same URL', async () => {
    const first = decodeSprite('/sprites/9.png');
    const second = decodeSprite('/sprites/9.png');
    expect(asked()).toHaveLength(1);
    fire('/sprites/9.png', 'load');
    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(true);
  });

  it('answers false for a file that cannot load, and never asks for it twice', async () => {
    const pending = decodeSprite('/sprites/missing.png');
    fire('/sprites/missing.png', 'error');
    await expect(pending).resolves.toBe(false);
    expect(failedSpriteCount()).toBe(1);
    created = [];
    await expect(decodeSprite('/sprites/missing.png')).resolves.toBe(false);
    expect(asked()).toHaveLength(0);
  });

  it('answers false for nothing to decode', async () => {
    await expect(decodeSprite(null)).resolves.toBe(false);
    await expect(decodeSprite('')).resolves.toBe(false);
    expect(asked()).toHaveLength(0);
  });
});
