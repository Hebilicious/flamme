/**
 * The shared sprite slot's own arithmetic (`src/sprite-slot.ts`), without a browser.
 *
 * The module is the app's side of the View Transition: it names the slot the reader is leaving,
 * measures it, and publishes the travel between that box and the destination's as the custom
 * properties `styles.css` animates. jsdom has no layout, so the elements' rects are stubbed: the test
 * is about which element is measured, which numbers come out, and what happens when there is nothing
 * to measure (a direct URL, a history move), not about layout.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { SPRITE_MORPH_ATTRIBUTE, SPRITE_SLOT_NAME, clearSpriteMorph, morphSpriteSlot, prepareSpriteMorph, spriteSlotSource } from '../src/sprite-slot.js';

/** One box, as `getBoundingClientRect` would report it. */
function stubRect(
  element: Element | null,
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
): void {
  if (element === null) {
    throw new Error('the fixture element is missing');
  }
  element.getBoundingClientRect = () => ({
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    top: box.y,
    left: box.x,
    right: box.x + box.width,
    bottom: box.y + box.height,
    toJSON: () => box,
  });
}

beforeEach(() => {
  document.body.innerHTML = `
    <ul>
      <li class="dex-row" data-id="4"><span class="dex-row-sprite"></span></li>
      <li class="dex-row" data-id="299"><span class="dex-row-sprite"></span></li>
    </ul>
    <div id="species-sprite"></div>
  `;
  spriteSlotSource.value = null;
  clearSpriteMorph();
});

describe('prepareSpriteMorph', () => {
  it('names the row and measures it, so the transition has a source box', () => {
    stubRect(document.querySelector('.dex-row[data-id="4"] .dex-row-sprite'), {
      x: 191,
      y: 580,
      width: 52,
      height: 52,
    });
    stubRect(document.querySelector('#species-sprite'), { x: 87, y: 297, width: 168, height: 168 });

    prepareSpriteMorph(4);
    expect(spriteSlotSource.value).toBe(4);

    morphSpriteSlot();
    const root = document.documentElement;
    // the row's top-left relative to the destination's, and the ratio the sprite has to grow by
    expect(root.style.getPropertyValue('--sprite-travel-x')).toBe('104px');
    expect(root.style.getPropertyValue('--sprite-travel-y')).toBe('283px');
    expect(root.style.getPropertyValue('--sprite-travel-scale')).toBe('0.30952380952380953');
    expect(root.hasAttribute(SPRITE_MORPH_ATTRIBUTE)).toBe(true);
  });

  it('falls back to the species hero when the row is not rendered (a species to species move)', () => {
    stubRect(document.querySelector('#species-sprite'), { x: 87, y: 297, width: 168, height: 168 });
    prepareSpriteMorph(299);
    morphSpriteSlot();
    const root = document.documentElement;
    expect(root.style.getPropertyValue('--sprite-travel-x')).toBe('0px');
    expect(root.style.getPropertyValue('--sprite-travel-y')).toBe('0px');
    expect(root.style.getPropertyValue('--sprite-travel-scale')).toBe('1');
  });
});

describe('morphSpriteSlot', () => {
  it('leaves the default in place when nothing was measured', () => {
    morphSpriteSlot();
    expect(document.documentElement.hasAttribute(SPRITE_MORPH_ATTRIBUTE)).toBe(false);
  });

  it('consumes the measured rect: a second transition cannot reuse it', () => {
    stubRect(document.querySelector('.dex-row[data-id="4"] .dex-row-sprite'), {
      x: 191,
      y: 580,
      width: 52,
      height: 52,
    });
    stubRect(document.querySelector('#species-sprite'), { x: 87, y: 297, width: 168, height: 168 });
    prepareSpriteMorph(4);
    morphSpriteSlot();
    expect(document.documentElement.hasAttribute(SPRITE_MORPH_ATTRIBUTE)).toBe(true);

    clearSpriteMorph();
    expect(document.documentElement.hasAttribute(SPRITE_MORPH_ATTRIBUTE)).toBe(false);

    morphSpriteSlot();
    expect(document.documentElement.hasAttribute(SPRITE_MORPH_ATTRIBUTE)).toBe(false);
  });

  it('names the slot the app shares between the two screens', () => {
    expect(SPRITE_SLOT_NAME).toBe('sprite-slot');
  });
});
