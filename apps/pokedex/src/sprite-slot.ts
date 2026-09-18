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
 * The animation itself is the browser's: it interpolates the group's box between the row's plate and
 * the hero's plate while the two snapshots cross-fade, and `styles.css` only states the duration and the
 * easing. Nothing is measured here, because nothing needs to be: the two named boxes are the two ends.
 *
 * ## The flying side has to have a sprite in it
 *
 * The destination's documents load in the background, so at the moment the browser captures the new
 * side the hero holds no `<img>`: a morph of an empty slot is a frame moving, not the sprite growing.
 * {@link heroPendingSprite} is how the destination has a bitmap to fly: the row's own sprite, which is
 * the destination species' own sprite, handed to the hero until its read lands. A species → species
 * move has no row to take a bitmap from, so there the plate keeps painting the hero the reader is
 * leaving ({@link heroSprite}) until the destination's own bitmap is decoded, and
 * `components/Sprite.vue` never swaps a painted bitmap for one that is not ready.
 *
 * ## The move back out names the row it shrinks into
 *
 * A dex → species move is a row's plate growing into the hero; the reverse is the hero shrinking back
 * into a row, and it needs the destination row named in the **new** snapshot exactly the way the
 * source row is named in the old one ({@link spriteSlotTarget}). The row is the species being left,
 * and it is on screen because the list scrolls it into view as it arrives (`src/dex-scroll.ts`).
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
 *
 * ## The bitmap comes from any element that is painting the destination's sprite
 *
 * The source is not always a list row. An **evolution-chain entry** is a link into that form's species
 * screen, and the entry is painting exactly that species' sprite; a link press inside a species screen
 * is the same shape of hand-over. So the bitmap lookup asks the **pressed element** first (whatever it
 * is: an `<a>`, a slab, a slot) and takes the `<img>` it holds, and falls back to the list row of
 * `id` for the moves that carry no element (the keyboard, the swipe, a history move). A source whose
 * box the reader cannot see is refused in both cases.
 */
import { shallowRef } from 'vue';

/** The shared name: the list row's sprite slot and the species screen's hero are the same element. */
export const SPRITE_SLOT_NAME = 'sprite-slot';

/** The row that is becoming (or has become) the species screen's sprite slot. */
export const spriteSlotSource = shallowRef<number | null>(null);

/**
 * The row that is **receiving** the hero back: the destination of a species → dex move.
 *
 * The morph is symmetric. A move into a species screen names the plate the sprite leaves (a list row,
 * or the hero it is already on) and the hero it lands on; a move out of one names the hero it leaves
 * and **the list row of the species being left**, which is the row the sprite has to shrink back
 * into. That row can only be named while it is rendered, and it is only rendered if the list's window
 * contains it, which is what `src/dex-scroll.ts` is for: the list scrolls that species' row into view
 * as it arrives, so the destination exists to be named.
 *
 * It is set by {@link prepareSpriteMorph} for a move whose destination is not a species (`id: null`:
 * the lid's `dex` slab, the brand link, a tab bar, the browser's back button) and read by
 * `DexList.vue`. Nothing else may name a row as a destination: a destination name that is not the
 * species the reader is leaving would put two elements with the same name in one snapshot, which
 * aborts the transition entirely.
 */
export const spriteSlotTarget = shallowRef<number | null>(null);

/**
 * The bitmap the species hero may paint while its **own** read is still in flight, and the text to
 * describe it with.
 *
 * A dex → species move commits its route at once and lets the destination's documents load in the
 * background (`flamme.config.ts`: `routing.loaders: 'background'`), so at the moment the browser
 * captures the two sides the hero's own `<img>` does not exist yet: the slot it captures is empty,
 * and a morph of an empty slot is not the sprite growing and moving. The element the reader pressed,
 * however, is already painting exactly the destination's sprite, and this module keeps that bitmap's
 * URL for the hero to paint until the payload lands.
 *
 * It is the **destination's own** sprite by construction when the source is a list row or an
 * evolution entry: a row of species N, or an evolution entry for species N, only ever travels to
 * species N, so the bitmap is the one the settled screen shows, at its own resolution, with no
 * hand-off artefact. A move whose source is the **hero** (a species → species move: the arrows, the
 * swipe, the random button, a prev/next slab) hands over the species the reader is leaving instead,
 * because that is what the plate is painting and something painted beats an empty plate. The hero
 * keeps it only until its own bitmap can be painted (`components/Sprite.vue` holds the outgoing
 * bitmap across the hand-over), so the wrong species is never on screen once the move has settled.
 * A history move onto a species screen is the same case. A move with no visible source at all (a cold
 * URL, the first load, a row the window has clipped away) hands nothing over, and the hero paints its
 * own placeholder. It is deliberately not cleared when the morph ends: the payload may land after the
 * transition, and an empty slot in the meantime is the flash this exists to prevent. The next
 * navigation resets it.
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

/** The rendered list row of one species, if the window holds it. */
function rowSlot(id: number): Element | null {
  return typeof document === 'undefined'
    ? null
    : document.querySelector(`.dex-row[data-id="${String(id)}"] .dex-row-sprite`);
}

/** The hero plate of the species screen on screen, when there is one. */
function heroSlot(): Element | null {
  return typeof document === 'undefined' ? null : document.querySelector('.species-sprite-frame');
}

/**
 * The species the page on screen belongs to, read from the page's own root (`[[id]]/+page.vue` publishes
 * it), or `null` on a screen that is not a species.
 *
 * A move out of a species screen does not tell the app which species it is leaving: the lid's slab
 * and the brand link go to `/dex`, and the address bar is still the species' own when
 * {@link prepareSpriteMorph} runs, but the router is the only thing that knows how to read a URL and
 * this module deliberately has no router. The page publishes its id instead, which works for the
 * same reason the row lookup does: the source screen is still in the document.
 */
function shownSpecies(): number | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const raw = document.querySelector('[data-species-id]')?.getAttribute('data-species-id') ?? null;
  const parsed = raw === null ? Number.NaN : Number(raw);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : null;
}

/**
 * The bitmap one element is painting right now, if it has one, as the hero would paint it.
 *
 * The element **is** the source, whether it is a slot with an `<img>` inside it (a row's sprite, an
 * evolution slot) or the `<img>` itself, and it is the destination's own sprite by construction: a
 * chain entry for species N only ever travels to species N. An element whose bytes are still in
 * flight (or whose file failed) has nothing to hand over: the hero then keeps its own placeholder,
 * which is the state a cold move has always shown.
 */
function elementSprite(element: Element | null): { readonly src: string; readonly alt: string } | null {
  const image =
    element instanceof HTMLImageElement ? element : (element?.querySelector('img') ?? null);
  if (!(image instanceof HTMLImageElement) || !image.complete || image.naturalWidth === 0) {
    return null;
  }
  const src = image.currentSrc === '' ? image.src : image.currentSrc;
  return src === '' ? null : { src, alt: image.alt };
}

/**
 * Names and measures the sprite slot the reader is leaving, for a navigation that is about to start.
 *
 * Called from a link press (or an imperative move) **before** the transition begins, because the old
 * snapshot has to already carry the name (a name that appears after the capture is a name with
 * nothing to pair) and because the row's rect is only measurable while the row is in the document.
 *
 * `id` is the species being opened, or `null` when the caller only knows it is leaving the screen it
 * is on (the lid's `dex` slab, a `popstate`: the destination is the browser's business, the source is
 * this screen's hero). `source` is the element the reader pressed, when there is one; the list row of
 * `id` is the fallback for the moves that carry no element (the keyboard, the swipe, a history move).
 *
 * Naming and measuring are two decisions, and they are deliberately separate:
 *
 * - the **name** is offered to the row of `id`, and the list is what decides whether that row exists
 *   and whether the reader can see it (`DexList.isSpriteSlotSource`). A row the scroll container has
 *   clipped away is in the DOM but not on screen, and it must not be named: the transition overlay
 *   paints a named element unclipped, so its snapshot would fly over the device's chrome;
 * - the **rect** is measured only for a source the reader can actually see ({@link offScreen}). A
 *   source that is invisible measures nothing, and a morph with no source is declined rather than
 *   flown in from somewhere off screen.
 *
 * The **bitmap** handed to the hero is decided in the same call, and it falls through three answers,
 * because there are three ways a move can have something on screen to hand over: the element the
 * reader pressed (a row, a chain entry: both are painting the destination's own sprite), the list row
 * of `id` (a keyboard or swipe move from the list, which carries no element), and **the hero the
 * reader is leaving** (a species → species move: the arrows, the swipe, the random pick, a prev/next
 * slab). The last one is what keeps the hero plate from being captured empty between two species:
 * the plate paints the species the reader just left for the frame or two the new payload takes to
 * land, and `components/Sprite.vue` then swaps in the destination's own decoded bitmap without ever
 * passing through a blank frame.
 */
export function prepareSpriteMorph(id: number | null, source?: Element | null): void {
  spriteSlotSource.value = id;
  // A move whose destination is not a species is a move back to the list: the row of the species
  // being left is the element the sprite shrinks into (`DexList.isSpriteSlotTarget`).
  spriteSlotTarget.value = id === null ? shownSpecies() : null;
  // The element the reader pressed is the source when the caller has one (a chain entry, a slab, a
  // row's own link); the row of `id` is the fallback, so a move from a screen with no such element
  // (the arrow keys, the swipe, a history move) still measures the hero the reader is leaving.
  const element = source ?? (id === null ? null : rowSlot(id));
  const box = boxOf(element);
  const leaving = box !== null && !offScreen(box);
  const handed = leaving ? elementSprite(element) : null;
  // ... and when neither the pressed element nor a visible row is painting anything, the hero on
  // screen is: a species → species move's source is the plate the reader is looking at, and it keeps
  // painting until the destination's own bitmap is decoded.
  heroPendingSprite.value = handed ?? heroSprite();
}

/**
 * The bitmap the hero plate on screen is painting right now, if there is one.
 *
 * It is the source of a species → species move, and it is by construction *not* the destination's
 * sprite: the plate paints the species the reader is leaving. That is deliberately acceptable, and it
 * is better than the alternative: a hero plate the browser captures with no `<img>` in it is a frame
 * moving rather than a sprite, and the payload's own bitmap follows a frame or two later.
 */
function heroSprite(): { readonly src: string; readonly alt: string } | null {
  const hero = heroSlot();
  if (hero === null) {
    return null;
  }
  const box = boxOf(hero);
  return box === null || offScreen(box) ? null : elementSprite(hero);
}

/**
 * Ends the move: no row keeps a name between navigations.
 *
 * A name left on a row is a name the browser validates on the **next** transition, and two elements
 * sharing one name abort it entirely.
 */
export function clearSpriteMorph(): void {
  spriteSlotSource.value = null;
  spriteSlotTarget.value = null;
}
