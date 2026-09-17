/**
 * The shared sprite slot's own bookkeeping (`src/sprite-slot.ts`), without a browser.
 *
 * The module is the app's side of the View Transition, and it is deliberately small now: it owns the
 * one constant `view-transition-name` (`SPRITE_SLOT_NAME`), decides which row wears it for a move, and
 * hands the **pressed element's** own bitmap to the hero so a cold route's plate is not empty when the
 * browser captures it. The browser does the rest: it interpolates the group's box between the row's
 * plate and the hero's plate, which is the whole animation. jsdom has no layout, so the elements'
 * rects are stubbed: the test is about which element is chosen and what is handed over, not about
 * geometry.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import {
  SPRITE_SLOT_NAME,
  clearSpriteMorph,
  heroPendingSprite,
  prepareSpriteMorph,
  spriteSlotSource,
  spriteSlotTarget,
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
  paintSlot(sprite, src);
}

/** The evolution-chain entry for one form, as `SpeciesPreview.vue` renders it: a link with a slot. */
function chainEntry(href: string, id: number): HTMLAnchorElement {
  const link = document.createElement('a');
  link.className = 'preview';
  link.setAttribute('href', href);
  const slot = document.createElement('span');
  slot.className = 'preview-sprite sprite-panel';
  slot.dataset['id'] = String(id);
  link.append(slot);
  document.body.append(link);
  return link;
}

/** Paints the `<img>` inside `slot`, decoded, so it can be handed to the hero. */
function paintSlot(slot: Element, src: string, alt = 'a sprite'): void {
  const image = document.createElement('img');
  Object.defineProperty(image, 'complete', { value: true });
  Object.defineProperty(image, 'naturalWidth', { value: 96 });
  image.src = src;
  image.alt = alt;
  slot.append(image);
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

  it('hands over the bitmap of the element the reader pressed', () => {
    // An evolution-chain entry is a link into that form's screen, and the entry is painting exactly
    // that form's sprite: the destination hero paints it until its own read lands, which is what makes
    // the plate full in the frame the browser captures.
    const entry = chainEntry('/6', 6);
    stubRect(entry, { x: 500, y: 300, width: 96, height: 96 });
    paintSlot(entry.querySelector('.preview-sprite') ?? entry, '/sprites/6.png', 'Charizard sprite');
    prepareSpriteMorph(6, entry);
    expect(heroPendingSprite.value?.src.endsWith('/sprites/6.png')).toBe(true);
    expect(heroPendingSprite.value?.alt).toBe('Charizard sprite');
  });

  it('hands over an element that is itself the image', () => {
    const entry = chainEntry('/6', 6);
    stubRect(entry, { x: 500, y: 300, width: 96, height: 96 });
    paintSlot(entry, '/sprites/6.png');
    const image = entry.querySelector('img');
    if (!(image instanceof HTMLImageElement)) {
      throw new Error('the fixture image is missing');
    }
    prepareSpriteMorph(6, image);
    expect(heroPendingSprite.value?.src.endsWith('/sprites/6.png')).toBe(true);
  });

  it('hands nothing over for a pressed element the reader cannot see', () => {
    // the same rule as a row's: a source outside the viewport would fly the sprite in over the
    // device's chrome, and its bitmap is refused even though the element exists
    const entry = chainEntry('/6', 6);
    stubRect(entry, { x: 500, y: -300, width: 96, height: 96 });
    paintSlot(entry, '/sprites/6.png');
    prepareSpriteMorph(6, entry);
    expect(spriteSlotSource.value).toBe(6);
    expect(heroPendingSprite.value).toBeNull();
  });

  it('hands nothing over for a pressed element that paints no sprite (a slab)', () => {
    // the lid's slabs and the prev/next links are species links too, and they paint text: the hero
    // then keeps its own placeholder rather than being handed a bitmap that is not the destination's
    const slab = document.createElement('a');
    slab.className = 'nav-slab';
    slab.textContent = 'species';
    document.body.append(slab);
    stubRect(slab, { x: 900, y: 40, width: 120, height: 36 });
    prepareSpriteMorph(4, slab);
    expect(spriteSlotSource.value).toBe(4);
    expect(heroPendingSprite.value).toBeNull();
  });

  it('hands nothing over when the caller has no id (a history move)', () => {
    prepareSpriteMorph(null);
    expect(spriteSlotSource.value).toBeNull();
    expect(heroPendingSprite.value).toBeNull();
  });

  it('hands the hero the bitmap of the hero it is leaving on a species to species move', () => {
    // A species → species move has no row to take a bitmap from (the destination's own documents are
    // in flight and there is no list on screen), so the plate the reader is looking at keeps painting
    // until the destination's own bitmap is decoded (`components/Sprite.vue` holds it across the
    // hand-over). Leaving the plate empty instead is the flash this exists to prevent.
    const hero = document.querySelector('.species-sprite-frame');
    paintSlot(hero ?? document.body, '/sprites/17.png', 'Pidgeotto sprite');
    prepareSpriteMorph(299);
    expect(spriteSlotSource.value).toBe(299);
    expect(heroPendingSprite.value?.src.endsWith('/sprites/17.png')).toBe(true);
    expect(heroPendingSprite.value?.alt).toBe('Pidgeotto sprite');
  });

  it('prefers the pressed element’s bitmap to the hero it is leaving', () => {
    // a chain entry is a link into that form's screen and it is painting exactly that form's sprite:
    // the destination's own bitmap beats the species the reader is leaving
    const hero = document.querySelector('.species-sprite-frame');
    paintSlot(hero ?? document.body, '/sprites/133.png', 'Eevee sprite');
    const entry = chainEntry('/135', 135);
    stubRect(entry, { x: 500, y: 300, width: 96, height: 96 });
    paintSlot(entry.querySelector('.preview-sprite') ?? entry, '/sprites/135.png', 'Jolteon sprite');
    prepareSpriteMorph(135, entry);
    expect(heroPendingSprite.value?.src.endsWith('/sprites/135.png')).toBe(true);
  });

  it('names the row of the species being left as the destination of a move back to the list', () => {
    // The morph is symmetric: a move whose destination is not a species lands on a list row, and that
    // row is the one the sprite shrinks into. The page publishes which species it is showing; the list
    // is what decides whether that row is rendered and on screen (`DexList.isSpriteSlotTarget`).
    const page = document.createElement('div');
    page.dataset['speciesId'] = '1000';
    document.body.append(page);
    prepareSpriteMorph(null);
    expect(spriteSlotTarget.value).toBe(1000);
    expect(spriteSlotSource.value).toBeNull();
  });

  it('names no destination row for a move that lands on a species', () => {
    const page = document.createElement('div');
    page.dataset['speciesId'] = '1000';
    document.body.append(page);
    prepareSpriteMorph(1001);
    expect(spriteSlotTarget.value).toBeNull();
  });

  it('names no destination row on a screen that is not a species', () => {
    prepareSpriteMorph(null);
    expect(spriteSlotTarget.value).toBeNull();
  });

  it('gives the destination name back when the move ends', () => {
    const page = document.createElement('div');
    page.dataset['speciesId'] = '1000';
    document.body.append(page);
    prepareSpriteMorph(null);
    expect(spriteSlotTarget.value).toBe(1000);
    clearSpriteMorph();
    // two rows sharing the name would abort the next transition
    expect(spriteSlotTarget.value).toBeNull();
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
