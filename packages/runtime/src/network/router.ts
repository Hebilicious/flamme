/**
 * Operation-level routing across multiple subscription transports (§5.1, §8.6).
 *
 * `ClientConfig.subscribe` accepts one `SubscribeFn`, while an app can have both custom
 * non-GraphQL feeds (Cloudflare Durable Object WebSockets, SSE `EventSource`, worker channels)
 * and standard `graphql-transport-ws` / `graphql-sse` subscriptions. `createSubscriptionRouter`
 * dispatches by `request.operationName` to named routes or an optional fallback and implements
 * `SubscriptionTransport` so one `dispose()` tears down every open subscription and child
 * transport together.
 */
import type { SubscribeFn, TransportRequest } from '../client.js';
import { NetworkError, SubscriptionTransportError } from '../errors.js';
import type { SubscriptionTransport } from './websocket.js';

/** Configuration for {@link createSubscriptionRouter}. */
export interface SubscriptionRouterOptions {
  /**
   * Operation name → subscription transport (`SubscribeFn` or `SubscriptionTransport`). Matched
   * against `request.operationName` with own-property lookup before `fallback`.
   */
  readonly routes: Readonly<Record<string, SubscribeFn | SubscriptionTransport>>;
  /**
   * Transport used when `request.operationName` is not in `routes`. When omitted, unmatched
   * operations report `SubscriptionTransportError` (FLM3004).
   */
  readonly fallback?: SubscribeFn | SubscriptionTransport;
}

interface ActiveRouteSubscription {
  ended: boolean;
  closeChild: (() => void) | null;
  readonly handlers: Parameters<SubscribeFn>[1];
  readonly isTransport: boolean;
}

function closeOnce(entry: ActiveRouteSubscription): void {
  const close = entry.closeChild;
  entry.closeChild = null;
  close?.();
}

function isSubscriptionTransport(
  target: SubscribeFn | SubscriptionTransport,
): target is SubscriptionTransport {
  return (
    typeof target === 'function' &&
    'dispose' in target &&
    typeof target.dispose === 'function' &&
    'disposed' in target &&
    'connected' in target &&
    'active' in target
  );
}

/**
 * Composes named `SubscribeFn` / `SubscriptionTransport` routes and an optional fallback into one
 * {@link SubscriptionTransport} for `ClientConfig.subscribe`.
 */
export function createSubscriptionRouter(
  options: SubscriptionRouterOptions,
): SubscriptionTransport {
  const routes = new Map<string, SubscribeFn | SubscriptionTransport>(
    Object.entries(options.routes),
  );
  const fallback = options.fallback;
  const childSet = new Set<SubscriptionTransport>();
  for (const target of routes.values()) {
    if (isSubscriptionTransport(target)) {
      childSet.add(target);
    }
  }
  if (fallback !== undefined && isSubscriptionTransport(fallback)) {
    childSet.add(fallback);
  }
  const childTransports = [...childSet];
  const active = new Set<ActiveRouteSubscription>();
  let disposed = false;

  const subscribe = (
    request: TransportRequest,
    handlers: Parameters<SubscribeFn>[1],
  ): (() => void) => {
    if (disposed) {
      handlers.error(
        new NetworkError('The subscription transport was disposed, so no subscription can open.', {
          hint: 'create a new transport, or subscribe before dispose()',
        }),
      );
      return () => undefined;
    }
    const target = routes.get(request.operationName) ?? fallback;
    if (target === undefined) {
      handlers.error(
        new SubscriptionTransportError(
          `No subscription route is configured for "${request.operationName}".`,
          {
            hint: 'add the operation to createSubscriptionRouter({ routes }) or configure a fallback transport',
          },
        ),
      );
      return () => undefined;
    }

    const entry: ActiveRouteSubscription = {
      ended: false,
      closeChild: null,
      handlers,
      isTransport: isSubscriptionTransport(target),
    };
    active.add(entry);

    const wrappedHandlers: Parameters<SubscribeFn>[1] = {
      next: (value) => {
        if (!entry.ended) {
          handlers.next(value);
        }
      },
      error: (error) => {
        if (entry.ended) {
          return;
        }
        entry.ended = true;
        active.delete(entry);
        try {
          handlers.error(error);
        } finally {
          if (!entry.isTransport) {
            closeOnce(entry);
          }
        }
      },
      complete: () => {
        if (entry.ended) {
          return;
        }
        entry.ended = true;
        active.delete(entry);
        try {
          handlers.complete();
        } finally {
          if (!entry.isTransport) {
            closeOnce(entry);
          }
        }
      },
    };

    let closeChild: () => void;
    try {
      closeChild = target(request, wrappedHandlers);
    } catch (error) {
      if (!entry.ended) {
        entry.ended = true;
        active.delete(entry);
        handlers.error(error);
      }
      return () => undefined;
    }

    if (disposed || entry.ended) {
      if (disposed || !entry.isTransport) {
        try {
          closeChild();
        } catch {}
      }
      return () => undefined;
    }
    entry.closeChild = closeChild;

    return () => {
      entry.ended = true;
      active.delete(entry);
      closeOnce(entry);
    };
  };

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    const open = [...active];
    active.clear();
    for (const entry of open) {
      entry.ended = true;
      if (entry.isTransport) {
        entry.closeChild = null;
      }
    }
    let failure: unknown;
    for (const entry of open) {
      if (!entry.isTransport) {
        try {
          closeOnce(entry);
        } catch (error) {
          failure ??= error;
        }
      }
    }
    for (const child of childTransports) {
      try {
        child.dispose();
      } catch (error) {
        failure ??= error;
      }
    }
    for (const entry of open) {
      try {
        entry.handlers.complete();
      } catch (error) {
        failure ??= error;
      }
    }
    if (failure !== undefined) {
      throw failure;
    }
  };

  Object.defineProperties(subscribe, {
    dispose: { value: dispose, enumerable: true },
    disposed: {
      get: (): boolean => disposed,
      enumerable: true,
    },
    active: {
      get: (): number => active.size,
      enumerable: true,
    },
    connected: {
      get: (): boolean => {
        if (disposed) {
          return false;
        }
        for (const child of childTransports) {
          if (child.connected) {
            return true;
          }
        }
        for (const entry of active) {
          if (!entry.isTransport) {
            return true;
          }
        }
        return false;
      },
      enumerable: true,
    },
  });

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- live SubscriptionTransport properties are defined above on `subscribe`
  return subscribe as SubscriptionTransport;
}
