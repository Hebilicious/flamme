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
  released: boolean;
  closeChild: (() => void) | null;
  readonly handlers: Parameters<SubscribeFn>[1];
  readonly isTransport: boolean;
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

/** Collects every unique child {@link SubscriptionTransport} from `routes` and `fallback`. */
function collectChildTransports(
  options: SubscriptionRouterOptions,
): readonly SubscriptionTransport[] {
  const transports = new Set<SubscriptionTransport>();
  for (const target of Object.values(options.routes)) {
    if (isSubscriptionTransport(target)) {
      transports.add(target);
    }
  }
  if (options.fallback !== undefined && isSubscriptionTransport(options.fallback)) {
    transports.add(options.fallback);
  }
  return [...transports];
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
  const childTransports = collectChildTransports(options);
  const active = new Set<ActiveRouteSubscription>();
  const unreleased = new Set<ActiveRouteSubscription>();
  let disposed = false;

  const release = (entry: ActiveRouteSubscription): void => {
    if (entry.released) {
      return;
    }
    entry.released = true;
    unreleased.delete(entry);
    const close = entry.closeChild;
    entry.closeChild = null;
    close?.();
  };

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

    const isTransport = isSubscriptionTransport(target);
    const entry: ActiveRouteSubscription = {
      ended: false,
      released: false,
      closeChild: null,
      handlers,
      isTransport,
    };
    active.add(entry);
    if (!isTransport) {
      unreleased.add(entry);
    }

    const wrappedHandlers: Parameters<SubscribeFn>[1] = {
      next: (value) => {
        if (entry.ended) {
          return;
        }
        handlers.next(value);
      },
      error: (error) => {
        if (entry.ended) {
          return;
        }
        entry.ended = true;
        active.delete(entry);
        handlers.error(error);
      },
      complete: () => {
        if (entry.ended) {
          return;
        }
        entry.ended = true;
        active.delete(entry);
        handlers.complete();
      },
    };

    let closeChild: () => void;
    try {
      closeChild = target(request, wrappedHandlers);
    } catch (error) {
      entry.released = true;
      unreleased.delete(entry);
      if (!entry.ended) {
        entry.ended = true;
        active.delete(entry);
        handlers.error(error);
      }
      return () => undefined;
    }

    entry.closeChild = closeChild;
    if (entry.released || disposed) {
      entry.released = true;
      unreleased.delete(entry);
      entry.closeChild = null;
      try {
        closeChild();
      } catch {}
      return () => undefined;
    }

    return () => {
      entry.ended = true;
      active.delete(entry);
      release(entry);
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
        entry.released = true;
        entry.closeChild = null;
      }
    }
    const pendingRelease = [...unreleased];
    unreleased.clear();
    let failure: unknown;
    for (const entry of pendingRelease) {
      if (!entry.released) {
        entry.released = true;
        const close = entry.closeChild;
        entry.closeChild = null;
        if (close !== null) {
          try {
            close();
          } catch (error) {
            failure ??= error;
          }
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
