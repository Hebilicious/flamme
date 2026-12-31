/**
 * The per-client document-store registry (§8.3, §8.10).
 *
 * Two components asking for the same document and variables must get **one** store, because that is
 * what makes dedupe, the cache subscription and teardown correct: the first subscriber starts it, the
 * last release runs `cleanup()` and drops the entry. The registry is keyed by the *client instance*
 * in a `WeakMap`, so it is per app/request and never a module-level cache of records (D6, SSR
 * pitfall 1); a client that goes away takes its registry with it.
 */
import { shallowRef, type ShallowRef } from 'vue';
import type {
  Artifact,
  ArtifactKind,
  Client,
  DocumentStore,
  Variables,
} from '@flamme-graphql/runtime';

import { storeKey } from './keys.js';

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

/** State machine governing `StoreEntry.pendingFetch` across frame-0 send scheduling and store settlement. */
export type PendingFetchState = 'idle' | 'starting' | 'active';

/** One shared store: its identity, its subscribers and whether the initial request ran. */
export interface StoreEntry<TData> {
  /** The one `DocumentStore` every composable with these variables talks to. */
  readonly store: DocumentStore<TData>;
  /** The registry key (`artifact.hash` plus the stable variables). */
  readonly key: string;
  /** Live composables holding this entry. */
  refs: number;
  /** Live composables currently eligible for automatic background refetches on this entry. */
  enabledRefs: number;
  /** `true` once the initial `send` has been issued, so two mounts make one request. */
  started: boolean;
  /** `true` while a tracked network send is in flight for this entry. */
  readonly pendingFetch: ShallowRef<boolean>;
  /** Current phase of the tracked fetch handoff between `useQuery` and `DocumentStore`. */
  pendingState: PendingFetchState;
  /** Monotonic generation preventing an earlier settled promise from clearing a newer tracked send. */
  pendingGeneration: number;
}

/** Dev-only metadata for an active store, read by DevTools inspection. */
export interface ActiveStoreSnapshot {
  readonly entry: StoreEntry<unknown>;
  readonly artifactName: string;
  readonly artifactKind: ArtifactKind;
}

/**
 * The registry is type-erased: a store's data type is only known to the composable that acquired it,
 * and `ArtifactData<A>` is a deferred conditional type that cannot be carried through a `Map`.
 */
type StoredEntry = StoreEntry<unknown>;

/** Restores the caller's own data type at the one erasure boundary of this module. */
function asTyped<TData>(entry: StoredEntry): StoreEntry<TData> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the registry is type-erased on purpose; the caller's own handle restores the data type
  return entry as StoreEntry<TData>;
}

/** Client instance → its registry. Never holds records, only stores the client owns anyway. */
const registries = new WeakMap<Client, Map<string, StoredEntry>>();

const storeMeta = new WeakMap<
  StoredEntry,
  { readonly artifactName: string; readonly artifactKind: ArtifactKind }
>();

/** The registry of one client, created on first use. */
function registryOf(client: Client): Map<string, StoredEntry> {
  let registry = registries.get(client);
  if (registry === undefined) {
    registry = new Map();
    registries.set(client, registry);
  }
  return registry;
}

/**
 * Returns the shared entry for `(artifact, variables)`, creating and observing the store with a
 * synchronous cache seed on first use. `seed` is the value the store starts with, which is what makes
 * the first render on the server (and the first render after hydration) read the cache directly.
 */
export function acquireStore<TData>(
  client: Client,
  artifact: Artifact<ArtifactKind, TData>,
  variables: Variables,
  seed: TData | null,
  requestOptions?: {
    readonly context?: Readonly<Record<string, unknown>>;
    readonly headers?: Readonly<Record<string, string>>;
  },
): StoreEntry<TData> {
  const key = storeKey(artifact, variables, requestOptions?.context, requestOptions?.headers);
  const registry = registryOf(client);
  const existing = registry.get(key);
  if (existing !== undefined) {
    existing.refs += 1;
    return asTyped<TData>(existing);
  }
  const store = client.observe<TData>({
    artifact,
    variables,
    initialValue: seed,
    enabled: false,
    refetchOnFocus: false,
    refetchOnReconnect: false,
  });
  const entry: StoreEntry<TData> = {
    store,
    key,
    refs: 1,
    enabledRefs: 0,
    started: false,
    pendingFetch: shallowRef(false),
    pendingState: 'idle',
    pendingGeneration: 0,
  };
  if (DEV) {
    storeMeta.set(entry, { artifactName: artifact.name, artifactKind: artifact.kind });
  }
  registry.set(key, entry);
  return entry;
}

/** Read-only snapshot of every active store held by `client`, used by DevTools inspection. */
export function activeStoresOf(client: Client): readonly ActiveStoreSnapshot[] {
  const registry = registries.get(client);
  if (registry === undefined) {
    return [];
  }
  const result: ActiveStoreSnapshot[] = [];
  for (const entry of registry.values()) {
    const meta = storeMeta.get(entry);
    result.push({
      entry,
      artifactName: meta?.artifactName ?? entry.key,
      artifactKind: meta?.artifactKind ?? 'query',
    });
  }
  return result;
}

/**
 * Single transition authority for `StoreEntry.pendingFetch`: marks `pendingFetch` synchronously
 * before invoking `run()`, hands off to `store.state.fetching` once active, and clears either
 * synchronously on store settlement or when the send promise finishes without starting a fetch.
 */
export function trackStoreSend<TData>(
  entry: StoreEntry<TData>,
  run: () => Promise<unknown>,
): Promise<unknown> {
  const generation = entry.pendingGeneration + 1;
  entry.pendingGeneration = generation;
  entry.pendingState = entry.store.state.fetching ? 'active' : 'starting';
  entry.pendingFetch.value = true;
  const finish = (): undefined => {
    if (entry.pendingGeneration !== generation) {
      return undefined;
    }
    entry.pendingState = 'idle';
    entry.pendingFetch.value = false;
    return undefined;
  };
  try {
    const request = run();
    void request.then(finish, finish);
    return request;
  } catch (error) {
    finish();
    throw error;
  }
}

/** Transitions `entry` from `starting` to `active` once `entry.store` commits `fetching: true`. */
export function markStoreFetching<TData>(entry: StoreEntry<TData>): void {
  if (entry.pendingState === 'starting') {
    entry.pendingState = 'active';
  }
}

/** Clears `pendingFetch` synchronously when an active store transitions to `fetching: false`. */
export function settleStoreFetching<TData>(entry: StoreEntry<TData>): void {
  if (entry.pendingState !== 'active') {
    return;
  }
  entry.pendingGeneration += 1;
  entry.pendingState = 'idle';
  entry.pendingFetch.value = false;
}

/** Updates how many active consumers permit automatic background refetches on `entry`. */
export function updateStoreEnabled(entry: StoreEntry<unknown>, delta: 1 | -1): void {
  entry.enabledRefs = Math.max(0, entry.enabledRefs + delta);
  entry.store.setEnabled(entry.enabledRefs > 0);
}

/** Drops one reference; the last one cleans the store up and forgets the entry (§8.10). */
export function releaseStore(client: Client, entry: StoreEntry<unknown>): void {
  entry.refs -= 1;
  if (entry.refs > 0) {
    return;
  }
  const registry = registries.get(client);
  if (registry?.get(entry.key) === entry) {
    registry.delete(entry.key);
  }
  entry.store.cleanup();
}
