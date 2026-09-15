/**
 * `src/view-transition.ts` and `src/favorite-transition.ts`: the three behaviours the app promises
 * around `document.startViewTransition`.
 *
 * jsdom has no such API, which is the point of the first test: the fallback has to run the update
 * anyway. The other tests install a stub that records the calls and runs the callback, so "the
 * transition ran" and "the update is part of it" are both observable without a browser (the browser
 * itself is where the pseudo-element tree is asserted).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  FAVORITE_TRANSITION_NAME,
  favoriteTransitionActive,
  favoriteTransitionName,
  withFavoriteTransition,
} from '../src/favorite-transition.js';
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

describe('the favourite toggle transition', () => {
  it('names the toggling element for the duration of its own update', async () => {
    const calls = installViewTransitions();
    const observed: (string | undefined)[] = [];

    expect(favoriteTransitionName(25)).toBeUndefined();
    expect(favoriteTransitionActive()).toBe(false);

    await withFavoriteTransition(25, async () => {
      observed.push(favoriteTransitionName(25));
      // a different species is never named: two elements under one name would abort the transition
      observed.push(favoriteTransitionName(26));
    });

    expect(calls).toHaveLength(1);
    expect(observed).toEqual([FAVORITE_TRANSITION_NAME, undefined]);
    // cleared afterwards, so the next unrelated transition does not carry the star
    expect(favoriteTransitionName(25)).toBeUndefined();
    expect(favoriteTransitionActive()).toBe(false);
  });

  it('clears the name even when the update rejects', async () => {
    installViewTransitions();
    await expect(
      withFavoriteTransition(1, () => {
        throw new Error('the server refused');
      }),
    ).rejects.toThrow('the server refused');
    expect(favoriteTransitionName(1)).toBeUndefined();
  });

  it('clears the name when the API is missing', async () => {
    removeViewTransitions();
    let ran = false;
    await withFavoriteTransition(4, () => {
      ran = true;
    });
    expect(ran).toBe(true);
    expect(favoriteTransitionActive()).toBe(false);
  });

  it('never names a species that is not being toggled', () => {
    expect(favoriteTransitionName(undefined)).toBeUndefined();
    expect(favoriteTransitionName(7)).toBeUndefined();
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
