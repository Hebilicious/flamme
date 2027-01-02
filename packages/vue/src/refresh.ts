/**
 * Explicit refresh controller for `useQuery`: visibility-aware polling, `refetchOnFocus`, and
 * `refetchOnReconnect` with single-authority timer and listener lifecycles.
 */

declare const process: { readonly env?: { readonly NODE_ENV?: string } };

type EnvMeta = ImportMeta & { readonly env?: { readonly DEV?: boolean } };

const DEV: boolean =
  (import.meta as EnvMeta).env?.DEV ??
  (typeof process !== 'undefined' &&
    process.env !== undefined &&
    process.env.NODE_ENV !== 'production');

/** Trigger reason emitted by {@link createQueryRefreshController}. */
export type QueryRefreshReason = 'poll' | 'focus' | 'reconnect';

export interface QueryRefreshConfig {
  readonly enabled: boolean;
  readonly pollInterval: number | null;
  readonly refetchOnFocus: boolean;
  readonly refetchOnReconnect: boolean;
}

export interface QueryRefreshController {
  readonly update: (config: QueryRefreshConfig) => void;
  readonly dispose: () => void;
}

type PollState =
  | { readonly status: 'stopped' }
  | { readonly status: 'paused' }
  | {
      readonly status: 'scheduled';
      readonly timer: ReturnType<typeof setTimeout>;
      readonly intervalMs: number;
    }
  | { readonly status: 'in_flight'; readonly requestId: number }
  | { readonly status: 'disposed' };

function normalizeConfig(input: QueryRefreshConfig): QueryRefreshConfig {
  const value = input.pollInterval;
  return {
    enabled: input.enabled,
    pollInterval: typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null,
    refetchOnFocus: input.refetchOnFocus,
    refetchOnReconnect: input.refetchOnReconnect,
  };
}

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

/**
 * Owns one query handle's polling timer and browser `visibilitychange` / `focus` / `online`
 * listeners. Transitions stay explicit so timers never overlap in-flight polls and listeners always
 * detach on disable or unmount.
 */
export function createQueryRefreshController(
  initial: QueryRefreshConfig,
  onRefetch: (reason?: QueryRefreshReason) => Promise<void> | undefined,
): QueryRefreshController {
  let config = normalizeConfig(initial);
  let poll: PollState = { status: 'stopped' };
  let nextRequestId = 0;
  const hasWindow = typeof window !== 'undefined';
  const listeners = new Map<string, () => void>();

  function clearTimer(): void {
    if (poll.status === 'scheduled') {
      clearTimeout(poll.timer);
    }
  }

  function triggerRefetch(reason?: QueryRefreshReason): Promise<void> | undefined {
    if (poll.status === 'disposed' || !config.enabled) {
      return undefined;
    }
    return DEV ? onRefetch(reason) : onRefetch();
  }

  function reconcilePoll(): void {
    if (poll.status === 'disposed') {
      return;
    }
    if (!hasWindow || !config.enabled || config.pollInterval === null) {
      clearTimer();
      poll = { status: 'stopped' };
      return;
    }
    if (isDocumentHidden()) {
      clearTimer();
      poll = { status: 'paused' };
      return;
    }
    if (
      poll.status === 'in_flight' ||
      (poll.status === 'scheduled' && poll.intervalMs === config.pollInterval)
    ) {
      return;
    }
    clearTimer();
    const intervalMs = config.pollInterval;
    const timer = setTimeout(() => {
      if (poll.status !== 'scheduled' || poll.timer !== timer) {
        return;
      }
      if (!config.enabled || config.pollInterval === null || isDocumentHidden()) {
        poll = { status: isDocumentHidden() ? 'paused' : 'stopped' };
        return;
      }
      const pending = DEV ? triggerRefetch('poll') : triggerRefetch();
      if (pending === undefined) {
        poll = { status: 'stopped' };
        reconcilePoll();
        return;
      }
      const requestId = ++nextRequestId;
      poll = { status: 'in_flight', requestId };
      void pending.finally(() => {
        if (poll.status !== 'in_flight' || poll.requestId !== requestId) {
          return;
        }
        poll = { status: 'stopped' };
        reconcilePoll();
      });
    }, intervalMs);
    poll = { status: 'scheduled', timer, intervalMs };
  }

  function setListener(
    event: string,
    want: boolean,
    target: EventTarget | undefined,
    handler: () => void,
  ): void {
    const off = listeners.get(event);
    if (want && off === undefined && target !== undefined) {
      target.addEventListener(event, handler);
      listeners.set(event, () => target.removeEventListener(event, handler));
    } else if (!want && off !== undefined) {
      off();
      listeners.delete(event);
    }
  }

  function syncListeners(): void {
    if (poll.status === 'disposed' || !hasWindow) {
      return;
    }
    setListener(
      'visibilitychange',
      config.enabled && (config.pollInterval !== null || config.refetchOnFocus),
      typeof document === 'undefined' ? undefined : document,
      () => {
        if (poll.status === 'disposed') {
          return;
        }
        if (!isDocumentHidden() && config.refetchOnFocus) {
          void (DEV ? triggerRefetch('focus') : triggerRefetch());
        }
        reconcilePoll();
      },
    );
    setListener('focus', config.enabled && config.refetchOnFocus, window, () => {
      if (poll.status !== 'disposed' && !isDocumentHidden()) {
        void (DEV ? triggerRefetch('focus') : triggerRefetch());
      }
    });
    setListener('online', config.enabled && config.refetchOnReconnect, window, () => {
      if (poll.status !== 'disposed') {
        void (DEV ? triggerRefetch('reconnect') : triggerRefetch());
      }
    });
  }

  syncListeners();
  reconcilePoll();

  return {
    update(next: QueryRefreshConfig): void {
      if (poll.status === 'disposed') {
        return;
      }
      config = normalizeConfig(next);
      syncListeners();
      reconcilePoll();
    },
    dispose(): void {
      if (poll.status === 'disposed') {
        return;
      }
      clearTimer();
      poll = { status: 'disposed' };
      for (const off of listeners.values()) {
        off();
      }
      listeners.clear();
    },
  };
}
