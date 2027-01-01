/**
 * Modular window `focus` / `online` auto-refetch coordinator capability.
 *
 * Extracted from `client.ts` so SPAs that do not use `refetchOnFocus` or `refetchOnReconnect` ship
 * 0 bytes of window event listener coordination.
 */
import type { WindowRefetchCapability, WindowRefetchCoordinator } from './capabilities.js';
import type { RequestCause } from './causality.js';
import type { CoreClient } from './client.js';
import type { DocumentStore } from './store.js';

declare const process: { readonly env?: { readonly NODE_ENV?: string } };

type ViteImportMeta = ImportMeta & {
  readonly env?: { readonly DEV?: boolean };
};

const DEV: boolean =
  (import.meta as ViteImportMeta).env?.DEV ??
  (typeof process !== 'undefined' &&
    process.env !== undefined &&
    process.env.NODE_ENV !== 'production');

function createCoordinator(options: {
  readonly client: CoreClient;
  readonly stores: ReadonlySet<DocumentStore>;
  readonly storePolicies: WeakMap<
    DocumentStore,
    { readonly refetchOnFocus?: boolean; readonly refetchOnReconnect?: boolean }
  >;
}): WindowRefetchCoordinator {
  let focusListener: (() => void) | null = null;
  let onlineListener: (() => void) | null = null;
  let disposed = false;

  function effectiveFocus(store: DocumentStore): boolean {
    const policy = options.storePolicies.get(store);
    return policy?.refetchOnFocus ?? options.client.config.refetchOnFocus ?? false;
  }

  function effectiveReconnect(store: DocumentStore): boolean {
    const policy = options.storePolicies.get(store);
    return policy?.refetchOnReconnect ?? options.client.config.refetchOnReconnect ?? false;
  }

  function refetchMatching(
    predicate: (store: DocumentStore) => boolean,
    cause?: RequestCause,
  ): void {
    if (disposed || !options.client.config.enabled) {
      return;
    }
    for (const store of Array.from(options.stores)) {
      if (
        store.kind === 'query' &&
        store.subscriberCount > 0 &&
        store.enabled &&
        !store.state.fetching &&
        predicate(store)
      ) {
        void store
          .send({
            policy: 'NetworkOnly',
            ...(DEV && cause !== undefined ? { cause } : {}),
          })
          .catch(() => undefined);
      }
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

  return {
    sync(): void {
      if (disposed || typeof window === 'undefined') {
        return;
      }
      let wantFocus = options.client.config.refetchOnFocus ?? false;
      let wantOnline = options.client.config.refetchOnReconnect ?? false;
      if (!wantFocus || !wantOnline) {
        for (const store of options.stores) {
          if (store.kind !== 'query') {
            continue;
          }
          if (!wantFocus && effectiveFocus(store)) {
            wantFocus = true;
          }
          if (!wantOnline && effectiveReconnect(store)) {
            wantOnline = true;
          }
          if (wantFocus && wantOnline) {
            break;
          }
        }
      }

      if (wantFocus && focusListener === null) {
        focusListener = () => {
          refetchMatching(effectiveFocus, DEV ? { reason: 'focus' } : undefined);
        };
        window.addEventListener('focus', focusListener);
      } else if (!wantFocus) {
        detachFocus();
      }

      if (wantOnline && onlineListener === null) {
        onlineListener = () => {
          refetchMatching(effectiveReconnect, DEV ? { reason: 'reconnect' } : undefined);
        };
        window.addEventListener('online', onlineListener);
      } else if (!wantOnline) {
        detachOnline();
      }
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      detachFocus();
      detachOnline();
    },
  };
}

/** Standard window focus/reconnect auto-refetch capability hook. */
export const windowRefetchCapability: WindowRefetchCapability =
  /* @__PURE__ */ Object.freeze<WindowRefetchCapability>({
    create: createCoordinator,
  });
