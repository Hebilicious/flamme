/**
 * The app's **one shared element**: the sprite slot.
 *
 * A dex row's sprite and the species screen's sprite are the same idea in two places, so a navigation
 * that moves between them should morph one box into the other rather than cross-fade two screens.
 * `View Transitions` pairs two elements only when they carry the **same** `view-transition-name`, and
 * it insists that a name identify exactly one element in a snapshot, so the name cannot be per
 * species: the version before this one named each slot `sprite-<id>`, which made a list row and its
 * detail screen share a name and made two species screens share nothing at all (the sprite of species
 * 4 left, the sprite of species 5 arrived, and the browser had no pair to interpolate).
 *
 * So the name is a constant, {@link SPRITE_SLOT_NAME}, and this module owns who wears it:
 *
 * - the species screen's hero always wears it (the destination of a list → detail move and both sides
 *   of a species → species move);
 * - the list gives it to **exactly one** row, the one the reader activated, which
 *   {@link prepareSpriteMorph} names and measures before the navigation starts. That is also why the
 *   rows the scroll container has clipped away can no longer leak into the transition overlay: they
 *   are not named at all.
 *
 * The morph itself is the app's, not the browser's default. The default group animation interpolates
 * the box while the two snapshots cross-fade, which reads as a zoom; `styles.css` hides the old
 * snapshot, lets the new one fill the group, and (when {@link SPRITE_MORPH_ATTRIBUTE} is set) runs an
 * explicit `sprite-morph` keyframe from the measured source rect to the destination rect. The rects
 * are measured here because only the app knows them: the source is gone by the time the pseudo tree
 * exists.
 */
import { shallowRef } from 'vue';

/** The shared name: the list row's sprite slot and the species screen's hero are the same element. */
export const SPRITE_SLOT_NAME = 'sprite-slot';

/** Set on `<html>` while an explicit morph runs; `styles.css` keys the group animation off it. */
export const SPRITE_MORPH_ATTRIBUTE = 'data-sprite-morph';

/** The row that is becoming (or has become) the species screen's sprite slot. */
export const spriteSlotSource = shallowRef<number | null>(null);

/** One element's box, in viewport coordinates. */
interface SlotRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The box of one element, or `null` when it is not rendered. */
function rectOf(element: Element | null): SlotRect | null {
  if (element === null) {
    return null;
  }
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0
    ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
    : null;
}

/**
 * The side of the sprite inside a slot: the bitmap fills the slot's shorter side (`object-fit:
 * contain` on a square image), which is what the morph has to grow, not the slot's own box.
 */
function spriteSize(rect: SlotRect): number {
  return Math.min(rect.width, rect.height);
}

/** The rendered list row of one species, if the window holds it. */
function rowSlot(id: number): Element | null {
  return typeof document === 'undefined'
    ? null
    : document.querySelector(`.dex-row[data-id="${String(id)}"] .dex-row-sprite`);
}

/** The species screen's own slot, if this screen is the species screen. */
function speciesSlot(): Element | null {
  return typeof document === 'undefined' ? null : document.querySelector('#species-sprite');
}

/** The rect the last morph left from: the row the reader clicked. Consumed by the next morph. */
let sourceRect: SlotRect | null = null;

/**
 * Names and measures the sprite slot the reader is leaving, for a navigation that is about to start.
 *
 * Called from the row's link **before** the transition begins, because the old snapshot has to already
 * carry the name (a name that appears after the capture is a name with nothing to pair) and because
 * the row's rect is only measurable while the row is in the document.
 */
export function prepareSpriteMorph(id: number): void {
  spriteSlotSource.value = id;
  sourceRect = rectOf(rowSlot(id)) ?? rectOf(speciesSlot());
}

/**
 * Runs the explicit morph for a transition that was just created: the source box (measured above) is
 * where the sprite is now, the destination slot is where it lands.
 *
 * The sprite is centred in its slot on both sides (`object-fit: contain`), so the two ends are the
 * **sprites' own boxes**, and the travel is expressed the way the group's box can render it: a uniform
 * scale about the destination sprite's centre, plus the translation that moves that centre onto the
 * source sprite's centre. Writing it as `translate(...) scale(...)` with the group's top-left origin
 * is the same transform, and it is what the `sprite-morph` keyframe in `styles.css` animates.
 */
export function morphSpriteSlot(): void {
  if (typeof document === 'undefined') {
    return;
  }
  const root = document.documentElement;
  const destination = speciesSlot() ?? (spriteSlotSource.value === null ? null : rowSlot(spriteSlotSource.value));
  const to = rectOf(destination);
  const from = sourceRect;
  sourceRect = null;
  root.removeAttribute(SPRITE_MORPH_ATTRIBUTE);
  if (from === null || to === null) {
    // No measured source (a direct URL, a history move): the slot swaps in place, which is the
    // default the stylesheet already states for a group with nothing to travel between.
    return;
  }
  const scale = spriteSize(from) / spriteSize(to);
  // The destination sprite's centre, in the destination box's own coordinates and on screen.
  const centreX = to.width / 2;
  const centreY = to.height / 2;
  const fromCentreX = from.x + from.width / 2;
  const fromCentreY = from.y + from.height / 2;
  root.style.setProperty('--sprite-travel-x', `${String(fromCentreX - to.x - scale * centreX)}px`);
  root.style.setProperty('--sprite-travel-y', `${String(fromCentreY - to.y - scale * centreY)}px`);
  root.style.setProperty('--sprite-travel-scale', String(scale));
  root.setAttribute(SPRITE_MORPH_ATTRIBUTE, '');
}

/** Ends the explicit morph: the keyframe is off again until the next measured move. */
export function clearSpriteMorph(): void {
  if (typeof document === 'undefined') {
    return;
  }
  document.documentElement.removeAttribute(SPRITE_MORPH_ATTRIBUTE);
}
