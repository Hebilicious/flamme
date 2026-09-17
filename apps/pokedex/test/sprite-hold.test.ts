/**
 * The plate never blinks: a bitmap that is already painted is not dropped for one that cannot be
 * painted yet (`src/components/Sprite.vue`).
 *
 * This is the rule that makes an empty hero plate impossible on a move between species. A
 * species → species move hands the outgoing hero's bitmap to the new plate (`heroPendingSprite`), and
 * when the destination's own read lands the element's `src` must **not** change until that file can be
 * painted: an `<img>` swapped to an undecoded bitmap paints nothing for a frame or two, and those are
 * the frames a view transition is animating.
 *
 * jsdom loads no images, so `Image` is replaced with a stub whose `decode()` the test resolves by
 * hand: that is what puts the swap in the middle of a frame boundary rather than at the end of a
 * request.
 */
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { computed, defineComponent, h } from 'vue';

import Sprite from '../src/components/Sprite.vue';
import { useSpecies } from './helpers/harnesses.js';
import { mountWithClient } from './helpers/app.js';
import { createMockTransport, FIXTURE_SPECIES } from './helpers/mock-transport.js';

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

  /** The image the registry asked for, by URL. */
  public static of(url: string): GatedImage {
    const found = GatedImage.created.find((image) => image.src === url);
    if (found === undefined) {
      throw new Error(`the registry never asked for ${url}`);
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

/** Mounts one plate with the handed-over bitmap, and the species query that fills it in. */
const PlateHarness = defineComponent({
  name: 'PlateHarness',
  props: {
    pendingSrc: { type: String, default: '' },
  },
  setup(props) {
    const species = useSpecies(() => 1);
    const pending = computed(() =>
      props.pendingSrc === '' ? null : { src: props.pendingSrc, alt: 'the species before' },
    );
    return () =>
      h(Sprite, {
        id: 'species-sprite',
        eager: true,
        species: species.value,
        pending: pending.value,
      });
  },
});

/** Runs the microtask queue until the registry has asked for `url`. */
async function untilAsked(url: string): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    // oxlint-disable-next-line no-await-in-loop -- the registry's queue is driven one microtask at a time
    await flushPromises();
    if (GatedImage.asked().includes(url)) {
      return;
    }
  }
  throw new Error(`the registry never asked for ${url}: ${GatedImage.asked().join(', ')}`);
}

beforeEach(() => {
  GatedImage.created.length = 0;
  Object.defineProperty(globalThis, 'Image', {
    configurable: true,
    writable: true,
    value: GatedImage,
  });
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'Image');
});

describe('the plate’s bitmap', () => {
  it('paints the handed-over sprite in the frame it mounts', () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 1 });
    const plate = mountWithClient(PlateHarness, {
      transport: mock.transport,
      props: { pendingSrc: 'https://sprites.test/17.png' },
    });
    const { wrapper } = plate;
    // the hand-over came off this document's own screen: it is decoded by definition and is painted
    // without passing through the load and decode gates
    expect(wrapper.find('img').attributes('src')).toBe('https://sprites.test/17.png');
    expect(wrapper.find('img').classes()).not.toContain('is-hidden');
    expect(wrapper.find('.sprite-placeholder').exists()).toBe(false);
    plate.dispose();
  });

  it('keeps painting it until the incoming bitmap is decoded', async () => {
    const mock = createMockTransport({ species: FIXTURE_SPECIES, delayMs: 1 });
    const plate = mountWithClient(PlateHarness, {
      transport: mock.transport,
      props: { pendingSrc: 'https://sprites.test/17.png' },
    });
    const { wrapper } = plate;
    const painted = (): string | undefined => wrapper.find('img').attributes('src');
    const hidden = (): boolean => wrapper.find('img').classes().includes('is-hidden');
    expect(painted()).toBe('https://sprites.test/17.png');

    // The destination's own read lands. Its file is on the wire and cannot be painted yet, so the
    // plate keeps painting the species the reader is leaving: this is the frame an empty plate was.
    await untilAsked('https://sprites.test/1.png');
    expect(painted()).toBe('https://sprites.test/17.png');
    expect(hidden()).toBe(false);
    expect(wrapper.find('.sprite-placeholder').exists()).toBe(false);

    // ... and the moment it can be painted, the one element swaps to it
    GatedImage.of('https://sprites.test/1.png').load();
    GatedImage.of('https://sprites.test/1.png').settleDecode();
    await flushPromises();
    expect(painted()).toBe('https://sprites.test/1.png');
    expect(hidden()).toBe(false);
    plate.dispose();
  });
});
