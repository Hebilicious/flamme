/**
 * The favourite star's own feedback.
 *
 * A toggle is a state change of **one control**, so its feedback belongs to that control: the star
 * pops (the `favorite-pop` keyframe in `src/styles.css`) and its glyph's fill transitions to the new
 * colour. That is the whole animation, and it is the only thing a toggle animates.
 *
 * The version this replaces wrapped the write in `document.startViewTransition`, which snapshots the
 * document and cross-fades `root` plus every named element for a change that touches one star: the
 * browser animated `::view-transition-old(root)` (a full-page bitmap) and the page blinked on every
 * toggle. A toggle now starts no view transition at all, so nothing outside the star is captured,
 * and the browser check (`test/browser-checks.ts`) pins that down by sampling frames of the lid
 * across a toggle.
 *
 * The module tracks which species' star is popping. One at a time: a second toggle (of any species)
 * takes the mark, and the class is removed before it is re-applied so the keyframe replays instead of
 * sitting finished on the element.
 */
import { nextTick, ref } from 'vue';

/** The class the star carries while it pops; the keyframe lives in `src/styles.css`. */
export const FAVORITE_POP_CLASS = 'favorite-pop';

/**
 * How long the pop lasts, in ms: the keyframe's own duration in `src/styles.css`. The write may settle
 * long before it (the fixture answers in tens of milliseconds), and a class removed early would cancel
 * the animation mid-flight, so the mark outlives a fast write.
 */
export const FAVORITE_POP_MS = 240;

/** Resolves after `ms`. */
function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** The species whose star is popping right now, or `null`. */
const popping = ref<number | null>(null);

/** `true` when this species' star should carry the pop class. */
export function favoritePopping(id: number | undefined): boolean {
  return id !== undefined && popping.value === id;
}

/** `true` while a star is popping; exposed for the tests. */
export function favoriteFeedbackActive(): boolean {
  return popping.value !== null;
}

/**
 * Runs one favourite write with the star's own feedback, and answers what the write answered.
 *
 * The class is dropped and re-applied across a tick first: a class that is still on the element from
 * the previous click would not restart its animation, and a reader who clicks twice is asking for
 * two pops. The mark is then held for the whole write **and** for the animation's own duration,
 * whichever is longer, so a write that settles in 20ms still gets the full 240ms pop rather than a
 * truncated one. It is cleared whatever the write's outcome, so a refused or queued write does not
 * leave the star marked.
 *
 * The update's value passes through: the favourite state machine reads the write's own outcome
 * (`src/favorite-write.ts`), so the feedback cannot swallow it.
 */
export async function withFavoriteFeedback<T>(
  id: number,
  update: () => Promise<T> | T,
): Promise<T> {
  if (popping.value === id) {
    // a class that is still on this star from the previous click would not restart its keyframe
    popping.value = null;
    await nextTick();
  }
  popping.value = id;
  await nextTick();
  const startedAt = Date.now();
  try {
    return await update();
  } finally {
    const remaining = FAVORITE_POP_MS - (Date.now() - startedAt);
    if (remaining > 0) {
      await wait(remaining);
    }
    popping.value = null;
  }
}
