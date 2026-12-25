/**
 * Deterministic release gate for the fixture's `@defer` GraphQL endpoint so tests can observe the
 * initial SSR HTML shell on the wire (and painted in Chromium) before the deferred patch resolves,
 * without relying on wall-clock timers.
 */

interface GateState {
  held: boolean;
  waiting: number;
  aborted: number;
  waiters: Set<() => void>;
}

const KEY = Symbol.for('flamme.nuxt-ssr.deferGate');

function stateOf(): GateState {
  const host = globalThis as Record<PropertyKey, unknown>;
  const existing = host[KEY];
  if (typeof existing === 'object' && existing !== null) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- process-local singleton created below
    return existing as GateState;
  }
  const created: GateState = {
    held: false,
    waiting: 0,
    aborted: 0,
    waiters: new Set(),
  };
  host[KEY] = created;
  return created;
}

/** Holds future `@defer` patches until {@link releaseDeferGate} is called. */
export function holdDeferGate(): {
  readonly held: boolean;
  readonly waiting: number;
  readonly aborted: number;
} {
  const state = stateOf();
  state.held = true;
  return { held: state.held, waiting: state.waiting, aborted: state.aborted };
}

/** Releases all waiting `@defer` patches and leaves the gate open. */
export function releaseDeferGate(): {
  readonly held: boolean;
  readonly waiting: number;
  readonly aborted: number;
} {
  const state = stateOf();
  state.held = false;
  for (const resolve of state.waiters) {
    resolve();
  }
  state.waiters.clear();
  return { held: state.held, waiting: state.waiting, aborted: state.aborted };
}

/** Returns a promise that resolves when the gate is open, or `false` if `signal` aborts first. */
export function waitDeferGate(signal?: AbortSignal): Promise<boolean> {
  const state = stateOf();
  if (signal?.aborted === true) {
    state.aborted += 1;
    return Promise.resolve(false);
  }
  if (!state.held) {
    return Promise.resolve(true);
  }
  state.waiting += 1;
  return new Promise<boolean>((resolve) => {
    const finish = (proceed: boolean): void => {
      state.waiters.delete(onRelease);
      signal?.removeEventListener('abort', onAbort);
      state.waiting = Math.max(0, state.waiting - 1);
      if (!proceed) {
        state.aborted += 1;
      }
      resolve(proceed);
    };
    const onRelease = (): void => {
      finish(true);
    };
    const onAbort = (): void => {
      finish(false);
    };
    state.waiters.add(onRelease);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
