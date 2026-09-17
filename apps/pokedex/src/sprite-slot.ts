/**
 * The app's **one shared element**: the sprite slot.
 *
 * A dex row's sprite and the species screen's sprite are the same idea in two places, so a navigation
 * that moves between them morphs one box into the other rather than cross-fading two screens. View
 * Transitions pairs two elements only when they carry the **same** `view-transition-name`, and it
 * insists that a name identify exactly one element in a snapshot, so the name cannot be per species:
 * the version before this one named each slot `sprite-<id>`, which made a list row and its detail
 * screen share a name and made two species screens share nothing at all (the sprite of species 4 left,
 * the sprite of species 5 arrived, and the browser had no pair to interpolate).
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
 *
 * ## The flying side has to have a sprite in it
 *
 * The destination's documents load in the background, so at the moment the browser captures the new
 * side the hero holds no `<img>`: a morph of an empty slot is a frame moving, not the sprite growing.
 * {@link heroPendingSprite} is how the destination has a bitmap to fly: the row's own sprite, which is
 * the destination species' own sprite, handed to the hero until its read lands.
 *
 * ## Every trigger measures a source, and a trigger with no visible one swaps in place
 *
 * {@link prepareSpriteMorph} is called for a link press that lands on a species (`NavLink` reads the
 * destination's own `:id` param, so a row click, the lid's `species` slab, a prev/next slab, the tab
 * bar, an evolution link and the favourites drawer all take the same path), for the imperative moves
 * (`src/dex-navigation.ts`: the Enter key, the arrow keys, the swipe, the random button) and for the
 * browser's own back/forward (`installHistoryTransitions` measures the hero it is leaving). When the
 * reader is on the list, the source is the activated row **if the reader can see it**; when they are
 * on a species screen it is the hero they are leaving; when neither exists (a direct URL, the first
 * load, the dex tab, a scrolled-away row) nothing is named or measured and the sprite appears in
 * place at the hero, which is the documented fallback.
 *
 * A source the reader cannot see is deliberately **not** measured. Naming a row the scroll container
 * has clipped away would lift its snapshot into the transition overlay, which is not clipped, and the
 * sprite would fly in from somewhere off screen, over the device's chrome.
 */
import { shallowRef } from 'vue';

/** The shared name: the list row's sprite slot and the species screen's hero are the same element. */
export const SPRITE_SLOT_NAME = 'sprite-slot';

/** Set on `<html>` while an explicit morph runs; `styles.css` keys the group animation off it. */
export const SPRITE_MORPH_ATTRIBUTE = 'data-sprite-morph';

/** The row that is becoming (or has become) the species screen's sprite slot. */
export const spriteSlotSource = shallowRef<number | null>(null);

/**
 * The bitmap the species hero may paint while its **own** read is still in flight, and the text to
 * describe it with.
 *
 * A dex → species move commits its route at once and lets the destination's documents load in the
 * background (`flamme.config.ts`: `routing.loaders: 'background'`), so at the moment the browser
 * captures the two sides the hero's own `<img>` does not exist yet: the slot it captures is empty,
 * and a morph of an empty slot is not the sprite growing and moving. The row the reader pressed,
 * however, is already painting exactly the destination's sprite, and this module keeps that bitmap's
 * URL for the hero to paint until the payload lands.
 *
 * It is the **destination's own** sprite by construction: a row of species N only ever travels to
 * species N, so the bitmap is the one the settled screen shows, at its own resolution, with no
 * hand-off artefact. A move whose source is not a row (a species → species move, the arrows, the
 * swipe, the random button, a history move) clears it, because the hero there would otherwise paint
 * the species the reader just left. It is deliberately not cleared when the morph ends: the payload
 * may land after the transition, and an empty slot in the meantime is the flash this exists to
 * prevent. The next navigation resets it.
 */
export const heroPendingSprite = shallowRef<{ readonly src: string; readonly alt: string } | null>(
  null,
);

/** One element's box, in viewport coordinates. */
interface SlotRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The box of one element, or `null` when it is not rendered. */
function rectOf(element: Element | null): SlotRect | null {
  const box = boxOf(element);
  return box !== null && box.width > 0 && box.height > 0 ? box : null;
}

/**
 * An element's box whether or not it has a size, or `null` when the element is not there.
 *
 * A box with no size is a document without layout (jsdom, a hidden frame) as much as it is an element
 * that paints nothing, so the two are told apart by {@link offScreen}: a sizeless box is measured and
 * the morph then declines on the destination instead of guessing.
 */
function boxOf(element: Element | null): SlotRect | null {
  if (element === null) {
    return null;
  }
  const rect = element.getBoundingClientRect();
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
}

/**
 * `true` when the box's own geometry says the reader cannot see it.
 *
 * A row outside the viewport still has a rect, and its distance from the hero is exactly the travel
 * that would fly the sprite in from off screen, over the device's chrome. The list's own window
 * (`src/use-virtual-window.ts`) keeps its rows inside the scroll container, so this and the list's
 * `onScreen` agree on the rows that matter.
 */
function offScreen(box: SlotRect): boolean {
  if (typeof window === 'undefined' || (box.width === 0 && box.height === 0)) {
    return false;
  }
  return (
    box.x + box.width <= 0 ||
    box.x >= window.innerWidth ||
    box.y + box.height <= 0 ||
    box.y >= window.innerHeight
  );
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

/**
 * The sprite bitmap a row is painting right now, if it has one, as the hero would paint it.
 *
 * A row whose bytes are still in flight (or whose file failed) has nothing to hand over: the hero
 * then keeps its own placeholder, which is the state a cold move has always shown.
 */
function rowSprite(id: number): { readonly src: string; readonly alt: string } | null {
  const image = rowSlot(id)?.querySelector('img');
  if (!(image instanceof HTMLImageElement) || !image.complete || image.naturalWidth === 0) {
    return null;
  }
  const src = image.currentSrc === '' ? image.src : image.currentSrc;
  return src === '' ? null : { src, alt: image.alt };
}

/** The rect the last morph left from: the row the reader clicked. Consumed by the next morph. */
let sourceRect: SlotRect | null = null;

/**
 * Names and measures the sprite slot the reader is leaving, for a navigation that is about to start.
 *
 * Called from a link press (or an imperative move) **before** the transition begins, because the old
 * snapshot has to already carry the name (a name that appears after the capture is a name with
 * nothing to pair) and because the row's rect is only measurable while the row is in the document.
 *
 * `id` is the species being opened, or `null` when the caller only knows it is leaving the screen it
 * is on (a `popstate`: the destination is the browser's business, the source is this screen's hero).
 *
 * Naming and measuring are two decisions, and they are deliberately separate:
 *
 * - the **name** is offered to the row of `id`, and the list is what decides whether that row exists
 *   and whether the reader can see it (`DexList.isSpriteSlotSource`). A row the scroll container has
 *   clipped away is in the DOM but not on screen, and it must not be named: the transition overlay
 *   paints a named element unclipped, so its snapshot would fly over the device's chrome;
 * - the **rect** is measured only for a row the reader can actually see ({@link offScreen}). An
 *   invisible row measures nothing, and a morph with no source is declined rather than flown in from
 *   somewhere off screen.
 */
export function prepareSpriteMorph(id: number | null): void {
  spriteSlotSource.value = id;
  const row = id === null ? null : boxOf(rowSlot(id));
  const leaving = row !== null && !offScreen(row);
  // No visible row to leave from: the source of a species → species move is the hero itself, and the
  // source of a move that starts anywhere else is nothing at all (the documented in-place fallback).
  sourceRect = leaving ? row : rectOf(speciesSlot());
  heroPendingSprite.value = leaving && id !== null ? rowSprite(id) : null;
}

/**
 * Runs the explicit morph for a transition that is about to take its new snapshot: the source box
 * (measured above) is where the sprite is now, the destination slot is where it lands.
 *
 * ## The group is placed by the app, in viewport coordinates
 *
 * A `::view-transition-group(name)` is laid out at the **viewport origin** with the destination
 * element's size; what puts it on screen at the element's box is the browser's own group animation,
 * which also carries the box interpolation and the cross-fade. The moment the app states an
 * `animation` on the group it replaces that animation, position included, so every number written
 * here is a viewport coordinate: the keyframe lays the group out itself.
 *
 * That is why the values are what they are. The sprite is centred in its slot on both sides
 * (`object-fit: contain`), so the two ends are the **sprites' own boxes**:
 *
 * - `--sprite-end-x/y` is the destination box's own position, and the last frame of the keyframe is
 *   `translate(end) scale(1)`: the group's box lands **on the hero**, which is the only place the
 *   sprite may end;
 * - `--sprite-travel-x/y` moves the group's **centre** onto the source sprite's centre under a uniform
 *   `--sprite-travel-scale` about the group's top-left corner, so the first frame is the row's own
 *   sprite box. Walking those two frames is the whole move: the sprite grows from the row into the
 *   hero without a second animation anywhere.
 *
 * ## When it runs, and why twice
 *
 * The pseudo tree exists from the moment the new snapshot is taken, but `transition.ready` resolves a
 * rendering opportunity later (`runViewTransition`): a group with the stylesheet's default placement
 * would be painted at the viewport origin for that frame, with the sprite in the page's top-left
 * corner. So this runs **inside the transition's own update**, after the route has committed and the
 * destination screen is in the DOM, and that first painted frame already carries the travel. It runs
 * again on `ready`, which is the last moment before the animations start: the destination is measured
 * a second time, so a payload that landed in between cannot leave the travel stale.
 *
 * The destination is measured from the DOM: a cold route mounts its pending screen in the transition's
 * own update, and the pending hero is the same fixed box as the loaded one (`SpeciesPanel.vue`), so
 * the sprite that flies in has a real slot to land in and the payload fills it when it arrives. When
 * the destination cannot be measured there is no morph and no placement: a sprite that flew to a
 * guessed rect is the defect this guards.
 */
export function morphSpriteSlot(): void {
  if (typeof document === 'undefined') {
    return;
  }
  const root = document.documentElement;
  const destination =
    speciesSlot() ?? (spriteSlotSource.value === null ? null : rowSlot(spriteSlotSource.value));
  const to = rectOf(destination);
  // a source with no size is a document without layout, and there is nothing to travel from
  const measured = sourceRect;
  const from = measured !== null && measured.width > 0 && measured.height > 0 ? measured : null;
  root.removeAttribute(SPRITE_MORPH_ATTRIBUTE);
  if (to === null) {
    // No measurable destination: nothing to place, nothing to travel to. The slot swaps in place,
    // which is the default the stylesheet already states for a group with nothing to travel between.
    return;
  }
  root.style.setProperty('--sprite-end-x', `${String(to.x)}px`);
  root.style.setProperty('--sprite-end-y', `${String(to.y)}px`);
  if (from === null) {
    // A trigger with no visible source (a direct URL, a first load, the dex tab, a row the scroll
    // container clipped away): the sprite appears at the hero, and it is the placement above that puts
    // it there rather than at the viewport origin.
    return;
  }
  const scale = spriteSize(from) / spriteSize(to);
  // The destination sprite's centre, in the group's own coordinates (its box starts at the origin).
  const centreX = to.width / 2;
  const centreY = to.height / 2;
  const fromCentreX = from.x + from.width / 2;
  const fromCentreY = from.y + from.height / 2;
  root.style.setProperty('--sprite-travel-x', `${String(fromCentreX - scale * centreX)}px`);
  root.style.setProperty('--sprite-travel-y', `${String(fromCentreY - scale * centreY)}px`);
  root.style.setProperty('--sprite-travel-scale', String(scale));
  root.setAttribute(SPRITE_MORPH_ATTRIBUTE, '');
}

/**
 * Ends the explicit morph: the keyframe is off again until the next measured move, and no row keeps a
 * name between navigations.
 *
 * Both halves matter. A name left on a row is a name the browser validates on the **next** transition,
 * and two elements sharing one name abort it entirely. Every published number goes with it, so no
 * custom property outlives the move it describes and the next transition starts from the stylesheet's
 * own defaults rather than from the last move's geometry.
 */
export function clearSpriteMorph(): void {
  if (typeof document === 'undefined') {
    return;
  }
  const root = document.documentElement;
  root.removeAttribute(SPRITE_MORPH_ATTRIBUTE);
  root.style.removeProperty('--sprite-travel-x');
  root.style.removeProperty('--sprite-travel-y');
  root.style.removeProperty('--sprite-travel-scale');
  root.style.removeProperty('--sprite-end-x');
  root.style.removeProperty('--sprite-end-y');
  spriteSlotSource.value = null;
  sourceRect = null;
}
