/**
 * The shared sprite slot's own bookkeeping (`src/sprite-slot.ts`), without a browser.
 *
 * The module is the app's side of the View Transition, and it is deliberately small now: it owns the
 * one constant `view-transition-name` (`SPRITE_SLOT_NAME`), decides which row wears it for a move, and
 * hands the row's own bitmap to the hero so a cold route's plate is not empty when the browser captures
 * it. The browser does the rest: it interpolates the group's box between the row's plate and the hero's
 * plate, which is the whole animation. jsdom has no layout, so the elements' rects are stubbed: the
 * test is about which row is chosen and what is handed over, not about geometry.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import {
  SPRITE_SLOT_NAME,
  clearSpriteMorph,
  heroPendingSprite,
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

/** A row's sprite, painted and decoded, so it can be handed to the hero. */
function paintRow(id: number, src: string): void {
  const sprite = document.querySelector(`.dex-row[data-id="${String(id)}"] .dex-row-sprite`);
  if (sprite === null) {
    throw new Error('the fixture row is missing');
  }
  const image = document.createElement('img');
  Object.defineProperty(image, 'complete', { value: true });
  Object.defineProperty(image, 'naturalWidth', { value: 96 });
  image.src = src;
  image.alt = 'a sprite';
  sprite.append(image);
}

beforeEach(() => {
  document.body.innerHTML = `
    <ul>
      <li class="dex-row" data-id="4"><span class="dex-row-sprite"></span></li>
      <li class="dex-row" data-id="299"><span class="dex-row-sprite"></span></li>
    </ul>
    <div class="species-sprite-frame"></div>
  `;
  spriteSlotSource.value = null;
  heroPendingSprite.value = null;
  clearSpriteMorph();
});

describe('prepareSpriteMorph', () => {
  it('offers the name to the row the reader pressed', () => {
    stubRect(document.querySelector('.dex-row[data-id="4"] .dex-row-sprite'), {
      x: 191,
      y: 580,
      width: 52,
      height: 52,
    });
    prepareSpriteMorph(4);
    // the list decides whether that row actually wears the name (`DexList.isSpriteSlotSource`)
    expect(spriteSlotSource.value).toBe(4);
  });

  it('hands the destination its own bitmap while its payload is in flight', () => {
    // a background route mounts the hero before its documents land: without this the plate the browser
    // captures is empty and the move is a frame travelling rather than a sprite growing
    stubRect(document.querySelector('.dex-row[data-id="4"] .dex-row-sprite'), {
      x: 191,
      y: 580,
      width: 52,
      height: 52,
    });
    paintRow(4, '/sprites/4.png');
    prepareSpriteMorph(4);
    // jsdom resolves `src` against the document base, so the handed-over URL is absolute
    expect(heroPendingSprite.value?.src.endsWith('/sprites/4.png')).toBe(true);
    expect(heroPendingSprite.value?.alt).toBe('a sprite');
  });

  it('hands nothing over for a row the reader cannot see', () => {
    // a row scrolled above the viewport would fly in over the device's chrome, so it is not a source
    stubRect(document.querySelector('.dex-row[data-id="4"] .dex-row-sprite'), {
      x: 120,
      y: -400,
      width: 52,
      height: 52,
    });
    paintRow(4, '/sprites/4.png');
    prepareSpriteMorph(4);
    expect(heroPendingSprite.value).toBeNull();
  });

  it('hands nothing over when the id has no row at all (a species to species move)', () => {
    document.querySelector('.dex-row[data-id="299"]')?.remove();
    prepareSpriteMorph(299);
    expect(spriteSlotSource.value).toBe(299);
    expect(heroPendingSprite.value).toBeNull();
  });

  it('hands nothing over when the caller has no id (a history move)', () => {
    prepareSpriteMorph(null);
    expect(spriteSlotSource.value).toBeNull();
    expect(heroPendingSprite.value).toBeNull();
  });
});

describe('the shared name', () => {
  it('is the one constant the list and the hero both wear', () => {
    expect(SPRITE_SLOT_NAME).toBe('sprite-slot');
  });

  it('is released when the move ends, so no two elements can wear it at once', () => {
    prepareSpriteMorph(4);
    expect(spriteSlotSource.value).toBe(4);
    clearSpriteMorph();
    // two elements sharing a name abort the *next* transition, so the row must give it back
    expect(spriteSlotSource.value).toBeNull();
  });
});
