/**
 * Explicit refresh controller for `useQuery`: visibility-aware polling, `refetchOnFocus`, and
 * `refetchOnReconnect` with single-authority timer and listener lifecycles.
 */

declare const process: { readonly env?: { readonly NODE_ENV?: string } };

const DEV: boolean =
  ((import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env !== undefined &&
    (import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env!.DEV ===
      true) ||
  ((import.meta as ImportMeta & { readonly env?: { readonly PROD?: boolean } }).env?.PROD !==
    true &&
    (import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env === undefined &&
    typeof process !== 'undefined' &&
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
  update(config: QueryRefreshConfig): void;
  dispose(): void;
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

function normalizeInterval(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return value;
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
  let config: QueryRefreshConfig = {
    enabled: initial.enabled,
    pollInterval: normalizeInterval(initial.pollInterval),
    refetchOnFocus: initial.refetchOnFocus,
    refetchOnReconnect: initial.refetchOnReconnect,
  };
  let poll: PollState = { status: 'stopped' };
  let nextRequestId = 0;
  let visibilityListener: (() => void) | null = null;
  let focusListener: (() => void) | null = null;
  let onlineListener: (() => void) | null = null;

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
    if (typeof window === 'undefined' || !config.enabled || config.pollInterval === null) {
      clearTimer();
      poll = { status: 'stopped' };
      return;
    }
    if (isDocumentHidden()) {
      clearTimer();
      poll = { status: 'paused' };
      return;
    }
    if (poll.status === 'in_flight') {
      return;
    }
    if (poll.status === 'scheduled' && poll.intervalMs === config.pollInterval) {
      return;
    }
    clearTimer();
    const intervalMs = config.pollInterval;
    const timer = setTimeout(() => {
      if (poll.status !== 'scheduled' || poll.timer !== timer) {
        return;
      }
      if (!config.enabled || config.pollInterval === null) {
        poll = { status: 'stopped' };
        return;
      }
      if (isDocumentHidden()) {
        poll = { status: 'paused' };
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

  function detachVisibility(): void {
    if (visibilityListener !== null && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', visibilityListener);
      visibilityListener = null;
    }
  }

  function detachFocus(): void {
    if (focusListener !== null && typeof window !== 'undefined') {
      window.removeEventListener('focus', focusListener);
      focusListener = null;
    }
  }

  function detachOnline(): void {
    if (onlineListener !== null && typeof window !== 'undefined') {
      window.removeEventListener('online', onlineListener);
      onlineListener = null;
    }
  }

  function syncListeners(): void {
    if (poll.status === 'disposed' || typeof window === 'undefined') {
      return;
    }
    const wantVisibility =
      config.enabled && (config.pollInterval !== null || config.refetchOnFocus);
    const wantFocus = config.enabled && config.refetchOnFocus;
    const wantOnline = config.enabled && config.refetchOnReconnect;

    if (wantVisibility && visibilityListener === null && typeof document !== 'undefined') {
      visibilityListener = () => {
        if (poll.status === 'disposed') {
          return;
        }
        if (isDocumentHidden()) {
          reconcilePoll();
          return;
        }
        if (config.refetchOnFocus) {
          void (DEV ? triggerRefetch('focus') : triggerRefetch());
        }
        reconcilePoll();
      };
      document.addEventListener('visibilitychange', visibilityListener);
    } else if (!wantVisibility) {
      detachVisibility();
    }

    if (wantFocus && focusListener === null) {
      focusListener = () => {
        if (poll.status === 'disposed' || isDocumentHidden()) {
          return;
        }
        void (DEV ? triggerRefetch('focus') : triggerRefetch());
      };
      window.addEventListener('focus', focusListener);
    } else if (!wantFocus) {
      detachFocus();
    }

    if (wantOnline && onlineListener === null) {
      onlineListener = () => {
        if (poll.status === 'disposed') {
          return;
        }
        void (DEV ? triggerRefetch('reconnect') : triggerRefetch());
      };
      window.addEventListener('online', onlineListener);
    } else if (!wantOnline) {
      detachOnline();
    }
  }

  syncListeners();
  reconcilePoll();

  return {
    update(next: QueryRefreshConfig): void {
      if (poll.status === 'disposed') {
        return;
      }
      config = {
        enabled: next.enabled,
        pollInterval: normalizeInterval(next.pollInterval),
        refetchOnFocus: next.refetchOnFocus,
        refetchOnReconnect: next.refetchOnReconnect,
      };
      syncListeners();
      reconcilePoll();
    },
    dispose(): void {
      if (poll.status === 'disposed') {
        return;
      }
      clearTimer();
      poll = { status: 'disposed' };
      detachVisibility();
      detachFocus();
      detachOnline();
    },
  };
}
