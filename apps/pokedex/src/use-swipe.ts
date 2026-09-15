/**
 * Horizontal swipe navigation for the species page.
 *
 * A phone-sized screen has no room for the previous/next controls the desktop page shows, and the
 * gesture is the one a reader already expects from a gallery. `useSwipeNavigation` turns a
 * left/right drag on the element it is bound to into `next`/`previous`, and ignores everything that
 * is not a deliberate horizontal swipe:
 *
 * - a vertical drag (scrolling the page) never navigates;
 * - a short drag (under {@link SWIPE_THRESHOLD} px) never navigates, so a tap on the star or a link
 *   still works;
 * - a multi-touch gesture (pinch, two-finger scroll) never navigates.
 *
 * The keyboard equivalent is the arrow keys, wired in the page next to the gesture, because a swipe
 * is not available to every reader.
 */

/** How far the finger has to travel, in pixels, before it counts as a swipe. */
export const SWIPE_THRESHOLD = 48;

/** How much more horizontal than vertical the drag has to be. */
const SWIPE_RATIO = 1.5;

/** A pointer-down position. */
interface TouchPoint {
  readonly x: number;
  readonly y: number;
  readonly touches: number;
}

/** Options for {@link useSwipeNavigation}. */
export interface SwipeNavigationOptions {
  /** Called for a right-to-left swipe (the next species). */
  readonly next: () => void;
  /** Called for a left-to-right swipe (the previous species). */
  readonly previous: () => void;
}

/** The two handlers the template binds. */
export interface SwipeNavigation {
  onTouchStart(event: TouchEvent): void;
  onTouchEnd(event: TouchEvent): void;
}

/**
 * Reads the swipe out of the touch events. The start point is kept in the closure, not in a
 * `ref`: nothing renders from it, and a re-render must not lose it mid-gesture.
 */
export function useSwipeNavigation(options: SwipeNavigationOptions): SwipeNavigation {
  let origin: TouchPoint | null = null;

  return {
    onTouchStart(event: TouchEvent): void {
      const touch = event.touches[0];
      if (touch === undefined || event.touches.length > 1) {
        origin = null;
        return;
      }
      origin = { x: touch.clientX, y: touch.clientY, touches: event.touches.length };
    },

    onTouchEnd(event: TouchEvent): void {
      const start = origin;
      origin = null;
      const touch = event.changedTouches[0];
      if (start === null || start.touches !== 1 || touch === undefined) {
        return;
      }
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (Math.abs(dx) < SWIPE_THRESHOLD || Math.abs(dx) < Math.abs(dy) * SWIPE_RATIO) {
        return;
      }
      if (dx < 0) {
        options.next();
      } else {
        options.previous();
      }
    },
  };
}
