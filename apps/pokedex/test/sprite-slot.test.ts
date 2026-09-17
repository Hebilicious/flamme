/**
 * The shared sprite slot's own arithmetic (`src/sprite-slot.ts`), without a browser.
 *
 * The module is the app's side of the View Transition: it names the slot the reader is leaving,
 * measures it, and publishes the travel between that box and the destination's as the custom
 * properties `styles.css` animates. jsdom has no layout, so the elements' rects are stubbed: the test
 * is about which element is measured, which numbers come out, and what happens when there is nothing
 * to measure (a direct URL, a first load, a history move, a row the reader cannot see), not about
 * layout.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import {
  SPRITE_MORPH_ATTRIBUTE,
  SPRITE_SLOT_NAME,
  clearSpriteMorph,
  morphSpriteSlot,
  prepareSpriteMorph,
  spriteSlotSource,
} from '../src/sprite-slot.js';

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

/**
 * The morph the app published, as CSS would read it: the group is laid out at the viewport origin, so
 * both the first frame (`--sprite-travel-*`) and the last (`--sprite-end-*`) are viewport coordinates.
 */
function morph(): {
  readonly x: string;
  readonly y: string;
  readonly scale: string;
  readonly endX: string;
  readonly endY: string;
} {
  const style = document.documentElement.style;
  return {
    x: style.getPropertyValue('--sprite-travel-x'),
    y: style.getPropertyValue('--sprite-travel-y'),
    scale: style.getPropertyValue('--sprite-travel-scale'),
    endX: style.getPropertyValue('--sprite-end-x'),
    endY: style.getPropertyValue('--sprite-end-y'),
  };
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
    // The row's own box for the first frame (the row is 52 of the hero's 168, so the scale is 52/168
    // and the group's centre lands on the row's centre) and the hero's own position for the last.
    expect(morph()).toEqual({
      x: '191px',
      y: '580px',
      scale: '0.30952380952380953',
      endX: '87px',
      endY: '297px',
    });
    expect(document.documentElement.hasAttribute(SPRITE_MORPH_ATTRIBUTE)).toBe(true);
  });

  it('falls back to the species hero when the row is not rendered (a species to species move)', () => {
    // a species screen: this id has no row anywhere in the document
    document.querySelector('.dex-row[data-id="299"]')?.remove();
    stubRect(document.querySelector('#species-sprite'), { x: 87, y: 297, width: 168, height: 168 });
    prepareSpriteMorph(299);
    morphSpriteSlot();
    // the hero does not move between two species screens: the move is a swap at scale 1, placed on the
    // hero's own position
    expect(morph()).toEqual({ x: '87px', y: '297px', scale: '1', endX: '87px', endY: '297px' });
    // the row of that id does not exist, so nothing wears the name; the measured source is the hero
    expect(spriteSlotSource.value).toBe(299);
  });

  it('measures the hero the reader is leaving when the caller has no id (a history move)', () => {
    stubRect(document.querySelector('#species-sprite'), { x: 87, y: 297, width: 168, height: 168 });
    prepareSpriteMorph(null);
    morphSpriteSlot();
    expect(morph()).toEqual({ x: '87px', y: '297px', scale: '1', endX: '87px', endY: '297px' });
  });

  it('measures nothing for a row the reader cannot see, so nothing flies in from off screen', () => {
    // the dex screen: the only source is a row, and a row scrolled above the viewport still has a rect
    // whose distance from the hero is exactly the travel that would fly the sprite over the device's
    // chrome. The name is still offered to that row (`DexList.isSpriteSlotSource` is what refuses it,
    // because a named snapshot is painted unclipped), but nothing is measured, so no morph runs.
    document.querySelector('#species-sprite')?.remove();
    stubRect(document.querySelector('.dex-row[data-id="4"] .dex-row-sprite'), {
      x: 120,
      y: -400,
      width: 52,
      height: 52,
    });

    prepareSpriteMorph(4);
    morphSpriteSlot();
    expect(document.documentElement.hasAttribute(SPRITE_MORPH_ATTRIBUTE)).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--sprite-travel-scale')).toBe('');
  });
});

describe('morphSpriteSlot', () => {
  it('leaves the default in place when nothing was measured', () => {
    morphSpriteSlot();
    expect(document.documentElement.hasAttribute(SPRITE_MORPH_ATTRIBUTE)).toBe(false);
  });

  it('does not morph when the destination cannot be measured', () => {
    // the source is measured, the destination is not: a sprite flown to a guessed rect is the defect
    // this guards, so the slot swaps in place instead
    stubRect(document.querySelector('.dex-row[data-id="4"] .dex-row-sprite'), {
      x: 191,
      y: 580,
      width: 52,
      height: 52,
    });
    prepareSpriteMorph(4);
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

  it('releases the source row when the morph ends, so no name can be captured twice', () => {
    stubRect(document.querySelector('.dex-row[data-id="4"] .dex-row-sprite'), {
      x: 191,
      y: 580,
      width: 52,
      height: 52,
    });
    prepareSpriteMorph(4);
    expect(spriteSlotSource.value).toBe(4);
    clearSpriteMorph();
    // two elements sharing a name abort the *next* transition, so the row must give it back
    expect(spriteSlotSource.value).toBeNull();
  });
});
