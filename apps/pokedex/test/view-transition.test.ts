/**
 * `src/view-transition.ts` and `src/favorite-feedback.ts`: the behaviours the app promises around
 * `document.startViewTransition`.
 *
 * jsdom has no such API, which is the point of the first test: the fallback has to run the update
 * anyway. The other tests install a stub that records the calls and runs the callback, so "the
 * transition ran" and "the update is part of it" are both observable without a browser (the browser
 * itself is where the pseudo-element tree is asserted).
 *
 * The favourite section is the reverse assertion: a toggle is a state change of one control, so it
 * must start **no** transition at all, and its feedback is a class the star carries instead.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { watch } from 'vue';

import {
  FAVORITE_POP_CLASS,
  favoriteFeedbackActive,
  favoritePopping,
  withFavoriteFeedback,
} from '../src/favorite-feedback.js';
import {
  installHistoryTransitions,
  prefersReducedMotion,
  runViewTransition,
  setTransitionDirection,
  TRANSITION_DIRECTION_ATTRIBUTE,
  viewTransitionsSupported,
} from '../src/view-transition.js';

interface RecordedTransition {
  readonly update: () => unknown;
  /** `true` once the update the transition carried has finished. */
  ran?: boolean;
}

/** Replaces `document.startViewTransition` and records every call. */
function installViewTransitions(): RecordedTransition[] {
  const calls: RecordedTransition[] = [];
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    writable: true,
    value: (callback: () => unknown) => {
      const record: RecordedTransition = { update: callback, ran: false };
      calls.push(record);
      // the real API runs the callback and settles `finished` when the update is done
      const finished = (async (): Promise<void> => {
        await callback();
        record.ran = true;
      })();
      return { finished, ready: finished, updateCallbackDone: finished, skipTransition: () => {} };
    },
  });
  return calls;
}

/** Removes the API, the way an older browser has it. */
function removeViewTransitions(): void {
  Reflect.deleteProperty(document, 'startViewTransition');
}

/** Makes `matchMedia('(prefers-reduced-motion: reduce)')` answer `matches`. */
function setReducedMotion(matches: boolean): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: matches && query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      onchange: null,
      dispatchEvent: () => false,
    }),
  });
}

afterEach(() => {
  removeViewTransitions();
  Reflect.deleteProperty(window, 'matchMedia');
  document.documentElement.removeAttribute(TRANSITION_DIRECTION_ATTRIBUTE);
});

describe('runViewTransition', () => {
  it('runs the update plainly when the API is missing, and reports that no transition ran', async () => {
    removeViewTransitions();
    expect(viewTransitionsSupported()).toBe(false);

    let ran = false;
    const transitioned = await runViewTransition(() => {
      ran = true;
    });

    expect(ran).toBe(true);
    expect(transitioned).toBe(false);
  });

  it('starts a transition when the API exists, and publishes the direction for CSS', async () => {
    const calls = installViewTransitions();
    expect(viewTransitionsSupported()).toBe(true);

    let ran = false;
    const transitioned = await runViewTransition(
      () => {
        ran = true;
      },
      { direction: 'back' },
    );

    expect(transitioned).toBe(true);
    expect(calls).toHaveLength(1);
    expect(ran).toBe(true);
    expect(document.documentElement.getAttribute(TRANSITION_DIRECTION_ATTRIBUTE)).toBe('back');
  });

  it('skips the transition entirely under prefers-reduced-motion', async () => {
    const calls = installViewTransitions();
    setReducedMotion(true);
    expect(prefersReducedMotion()).toBe(true);

    let ran = false;
    const transitioned = await runViewTransition(() => {
      ran = true;
    });

    expect(ran).toBe(true);
    expect(transitioned).toBe(false);
    expect(calls).toEqual([]);
  });

  it('still applies the update when startViewTransition throws', async () => {
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      writable: true,
      value: () => {
        throw new Error('the document is not displayed');
      },
    });

    let ran = false;
    const transitioned = await runViewTransition(() => {
      ran = true;
    });

    expect(ran).toBe(true);
    expect(transitioned).toBe(false);
  });

  it('defaults to the forward direction', async () => {
    installViewTransitions();
    await runViewTransition(() => undefined);
    expect(document.documentElement.getAttribute(TRANSITION_DIRECTION_ATTRIBUTE)).toBe('forward');
  });

  it('sets the direction even without the API, so the CSS state cannot go stale', async () => {
    removeViewTransitions();
    setTransitionDirection('none');
    await runViewTransition(() => undefined, { direction: 'none' });
    expect(document.documentElement.getAttribute(TRANSITION_DIRECTION_ATTRIBUTE)).toBe('none');
  });
});

describe('the favourite star feedback', () => {
  it('marks the toggling star and starts no view transition', async () => {
    const calls = installViewTransitions();
    const observed: boolean[] = [];

    expect(favoritePopping(25)).toBe(false);
    expect(favoriteFeedbackActive()).toBe(false);

    await withFavoriteFeedback(25, async () => {
      observed.push(favoritePopping(25));
      // another species' star is never marked: the feedback belongs to the control that was pressed
      observed.push(favoritePopping(26));
    });

    // The whole point: a state change of one control takes no document snapshot. The old version
    // wrapped this write in `startViewTransition`, which cross-faded `::view-transition-old(root)`
    // (a bitmap of the entire page) and made every toggle blink.
    expect(calls).toEqual([]);
    expect(observed).toEqual([true, false]);
    // cleared afterwards, so a later write does not start from a marked star
    expect(favoritePopping(25)).toBe(false);
    expect(favoriteFeedbackActive()).toBe(false);
  });

  it('removes and re-applies the class on a second write, so the keyframe replays', async () => {
    const events: boolean[] = [];
    const stop = watch(() => favoritePopping(4), (value) => events.push(value), { flush: 'sync' });

    await withFavoriteFeedback(4, () => undefined);
    await withFavoriteFeedback(4, () => undefined);
    stop();

    expect(events).toEqual([true, false, true, false]);
    expect(FAVORITE_POP_CLASS).toBe('favorite-pop');
  });

  it('clears the mark even when the update rejects', async () => {
    installViewTransitions();
    await expect(
      withFavoriteFeedback(1, () => {
        throw new Error('the server refused');
      }),
    ).rejects.toThrow('the server refused');
    expect(favoritePopping(1)).toBe(false);
    expect(favoriteFeedbackActive()).toBe(false);
  });

  it('never marks a species that is not being written', () => {
    expect(favoritePopping(undefined)).toBe(false);
    expect(favoritePopping(7)).toBe(false);
  });
});

describe('setTransitionDirection', () => {
  it('writes the direction attribute on the document element', () => {
    setTransitionDirection('forward');
    expect(document.documentElement.dataset['vtDirection']).toBe('forward');
    vi.restoreAllMocks();
  });
});

describe('installHistoryTransitions', () => {
  it('wraps a popstate in a back transition, and waits for the route to settle', async () => {
    const calls = installViewTransitions();
    const listeners: (() => void)[] = [];
    const stop = vi.fn<() => void>();
    const uninstall = installHistoryTransitions({
      afterEach: (listener) => {
        listeners.push(listener);
        return stop;
      },
    });

    window.dispatchEvent(new Event('popstate'));

    // the transition starts *synchronously*, before vue-router's own popstate handler touches the
    // DOM: that is the whole reason this wrapper exists rather than a `router.afterEach`
    expect(calls).toHaveLength(1);
    expect(document.documentElement.getAttribute(TRANSITION_DIRECTION_ATTRIBUTE)).toBe('back');
    // and it is still waiting for the navigation
    expect(calls[0]?.ran).toBe(false);

    listeners[0]?.();
    await vi.waitFor(() => {
      expect(calls[0]?.ran).toBe(true);
    });
    expect(stop).toHaveBeenCalledOnce();

    uninstall();
    window.dispatchEvent(new Event('popstate'));
    expect(calls).toHaveLength(1);
  });

  it('gives up on a popstate that navigates nowhere, so the transition cannot hang', async () => {
    const calls = installViewTransitions();
    const uninstall = installHistoryTransitions(
      { afterEach: () => () => undefined },
      { timeoutMs: 5 },
    );

    window.dispatchEvent(new Event('popstate'));
    await vi.waitFor(() => {
      expect(calls[0]?.ran).toBe(true);
    });
    uninstall();
  });

  it('still runs the update through the fallback when the API is missing', async () => {
    removeViewTransitions();
    let waited = false;
    const uninstall = installHistoryTransitions({
      afterEach: (listener) => {
        waited = true;
        listener();
        return () => undefined;
      },
    });

    window.dispatchEvent(new Event('popstate'));
    await vi.waitFor(() => {
      expect(waited).toBe(true);
    });
    uninstall();
  });
});
