/**
 * The app's Flamme container (`apps/pokedex/src/client.ts` is the same shape).
 *
 * Two things make this app's client different from a networked one, and both are deliberate:
 *
 *   - the transport is the **local** transport (`src/transport.ts`), which resolves every compiled
 *     document against the generated content module. There is no endpoint, no `/graphql`, and no
 *     request to fail when the browser is offline;
 *   - `local` is on, so the container also builds the durable cache and the queue of local writes.
 *     `await flamme.ready` restores them before the router exists, which is what makes a warm reload
 *     paint from the device and an offline write come back with it.
 *
 * The client is built once per page load and never at module scope (§8.11), so nothing leaks between
 * a reload and its predecessor, and `test/` can build as many as it likes.
 */

import { browserAdapter, type LocalAdapter, type LocalFirst, type OnlineSource } from '@flamme/local';
import {
  createClient,
  type ClientPlugin,
  type PersistedQueryConfig,
  type SerializedCache,
  type SubscribeFn,
  type TransportFn,
} from '@flamme/runtime';
import { createFlamme, type FlammeApp } from '@flamme/vue';
import { cacheKeys, defaultKeys } from '$flamme';

import { createLocalTransport } from './transport.js';

/**
 * The adapter key of the app's durable snapshot. Named here so a proof can say exactly which record
 * it read, and so the app and `test/` never disagree about it.
 */
export const LOCAL_SNAPSHOT_KEY = 'flamme.docs.v1';

/** Options for {@link createDocsClient}: what a proof and the SSR entry replace. */
export interface DocsClientOptions {
  /** Transport override. Default {@link createLocalTransport}. */
  readonly transport?: TransportFn;
  /**
   * Subscription transport. The app itself has none, because the docs app has no server to stream
   * from; the subscription proof passes one so the frame path is exercised against the real client.
   */
  readonly subscribe?: SubscribeFn;
  /**
   * Client plugins, appended to the default pipeline. An app adds them the same way through
   * `createFlamme`; the client-plugin proof passes a recorder and reads what it saw.
   */
  readonly plugins?: readonly ClientPlugin[];
  /** A cache payload to hydrate synchronously before the app mounts (§8.11). */
  readonly hydrate?: SerializedCache;
  /** Where the durable snapshot lives. Default `browserAdapter()`. */
  readonly adapter?: LocalAdapter;
  /** The adapter key of the snapshot. Default {@link LOCAL_SNAPSHOT_KEY}. */
  readonly key?: string;
  /** Connectivity source; default the platform's (`navigator.onLine`). */
  readonly online?: OnlineSource;
  /** `false` builds a plain client with no durable store (the SSR entry, and a stateless check). */
  readonly local?: boolean;
  /**
   * Persisted queries. `createFlamme` forwards a fixed set of client options and this is not one of
   * them, so the option is applied through a `createClient` factory, which is the path an app takes.
   */
  readonly persistedQueries?: PersistedQueryConfig;
}

/** The app's container plus the store that makes it durable. */
export interface DocsClient extends FlammeApp {
  /** The durable cache, the queue of local writes and their replay; `null` when `local` was off. */
  readonly local: LocalFirst | null;
}

/** Builds the app's container. Await `flamme.ready` before the router and the first render. */
export function createDocsClient(options: DocsClientOptions = {}): DocsClient {
  const useLocal = options.local ?? true;
  // Held in a const so the factory below narrows it: a property read inside a closure would not.
  const persistedQueries = options.persistedQueries;
  const flamme = createFlamme({
    fetch: options.transport ?? createLocalTransport(),
    keys: cacheKeys,
    defaultKeys,
    ...(options.subscribe === undefined ? {} : { subscribe: options.subscribe }),
    ...(options.plugins === undefined ? {} : { plugins: options.plugins }),
    ...(options.hydrate === undefined ? {} : { hydrate: options.hydrate }),
    ...(persistedQueries === undefined
      ? {}
      : {
          createClient: (config: Parameters<typeof createClient>[0]) =>
            createClient({ ...config, persistedQueries }),
        }),
    ...(useLocal
      ? {
          local: {
            adapter: options.adapter ?? browserAdapter(),
            key: options.key ?? LOCAL_SNAPSHOT_KEY,
            ...(options.online === undefined ? {} : { online: options.online }),
          },
        }
      : {}),
  });
  return flamme;
}
