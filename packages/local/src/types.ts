/**
 * The public types of `@flamme-graphql/local` (the local-first layer).
 *
 * Nothing here imports `vue`: the framework-agnostic entry is the store, the queue, the adapters and
 * the status object, and the composable lives in `@flamme-graphql/local/vue` (a separate entry point that
 * may import `vue`).
 */
import type {
  Artifact,
  Client,
  ClientPlugin,
  GraphQLResponseError,
  PageKey,
  RecordId,
  SerializedCache,
  Variables,
} from '@flamme-graphql/runtime';

/**
 * The persistence boundary: a string-keyed blob store, injectable so tests and non-browser hosts can
 * substitute their own (a memory map, `localStorage`, IndexedDB, or a server-side file).
 *
 * Values are strings because that is the one shape `localStorage` and IndexedDB agree on; the
 * snapshot is written with `JSON.stringify` by the store and never by the adapter.
 */
export interface LocalAdapter {
  /** Reads the record under `key`, or `null` when there is none. */
  get(key: string): Promise<string | null>;
  /** Writes `value` under `key`, replacing whatever was stored there. */
  set(key: string, value: string): Promise<void>;
  /** Removes `key`; removing a missing key is not an error. */
  remove(key: string): Promise<void>;
}

/** Why the queue stopped, for the UI and for the event payloads. */
export type LocalErrorKind =
  /** The server answered a GraphQL error (`errors` with no `data`): the entry is parked. */
  | 'graphql'
  /** The transport failed in a way that will not succeed on retry (a 4xx, or `maxAttempts` spent). */
  | 'transport'
  /** The adapter failed; the store keeps working in memory and reports this. */
  | 'storage'
  /**
   * The request carried no valid credentials: HTTP 401, or a GraphQL error whose `extensions.code`
   * is `UNAUTHENTICATED` (whatever the status). The entry is neither parked nor retried: it stays
   * pending, and the queue waits for {@link LocalFirst.resume} once the user signs back in.
   */
  | 'auth'
  /**
   * The user may not run this write: HTTP 403, or a GraphQL error whose `extensions.code` is
   * `FORBIDDEN`. Signing in again changes nothing, so the entry is parked like any rejection, for the
   * app to show and to `discard()` or `retry()`.
   */
  | 'forbidden'
  /**
   * The server refused to run the entry for the user the request is authenticated as, because it
   * was queued for another one (HTTP 409, `QUEUED_FOR_ANOTHER_USER`). The entry is parked.
   */
  | 'user'
  /** An optimistic layer could not be rebuilt because another layer sat above it. */
  | 'stack';

/** One failure the local-first layer wants the app to see. */
export interface LocalError {
  /** Which rule produced the failure; the queue's reaction depends on it. */
  readonly kind: LocalErrorKind;
  /** The queue entry the failure belongs to, or `null` for a failure outside a delivery. */
  readonly mutationId: string | null;
  /** A human-readable message; for a GraphQL failure it is the first error's message. */
  readonly message: string;
  /** The response's GraphQL errors, when the failure carried them. */
  readonly errors: readonly GraphQLResponseError[] | null;
  /** The HTTP status of a transport failure that had one, else `null`. */
  readonly status: number | null;
  /** The clock reading of the failure. */
  readonly at: number;
}

/** The sync state a UI renders: `{ online, pending, syncing, lastSyncedAt, error }`. */
export interface LocalStatus {
  /** Whether the platform reports connectivity (and no `offline` event has arrived since). */
  readonly online: boolean;
  /** Queue entries the server has not confirmed yet. */
  readonly pending: number;
  /** A delivery pass is running. */
  readonly syncing: boolean;
  /** The clock reading of the last full drain, or `null` when the queue never drained. */
  readonly lastSyncedAt: number | null;
  /** The failure that last stopped the queue, or `null`. */
  readonly error: LocalError | null;
  /**
   * The server answered 401 or an `UNAUTHENTICATED` error, so delivery is on hold until
   * {@link LocalFirst.resume} (or {@link LocalFirst.retry}). The entries stay pending and visible;
   * nothing is parked. A 403 or a `FORBIDDEN` error parks the entry instead (kind `'forbidden'`).
   */
  readonly awaitingCredentials: boolean;
  /**
   * Deliveries are serialized across the tabs that share the adapter key (Web Locks), and the tabs
   * tell each other about every queue change (BroadcastChannel). `false` is the single-tab fallback
   * of a host without `navigator.locks`: two tabs on one key can then deliver the same entry, and
   * only the server's idempotency receipt keeps it from running twice.
   */
  readonly coordinated: boolean;
  /** The signed-in user, `null` when signed out, `undefined` when the store has no user. */
  readonly user: string | null | undefined;
  /**
   * Entries a store **without** a user left under the plain key. They are never delivered and
   * never moved on their own: only the app knows whose they are, and it adopts them for the
   * signed-in user with {@link LocalFirst.adoptUnscoped}. Always `0` for a store without a user.
   */
  readonly unscopedPending: number;
  /**
   * The queue is durable: the latest snapshot write succeeded and the snapshot was readable. `false`
   * while the adapter refuses writes (or reads): entries are still delivered while online, and their
   * idempotency keys keep the server from running any twice, but an entry that never reached the
   * adapter is lost by a crash or a reload. The `storage` error stays on the status until a write
   * succeeds, and the write is retried on the transport's backoff.
   */
  readonly durable: boolean;
}

/** One queued mutation, as persisted. */
export interface StoredMutation {
  /**
   * Stable id, unique within the queue and used by `discard()`. It is also the entry's idempotency
   * key: every attempt sends it as `extensions.idempotencyKey`, so a server that keeps receipts runs
   * the mutation once however many times it arrives.
   */
  readonly id: string;
  /** The mutation artifact, stored verbatim so replay needs no app-side registry. */
  readonly artifact: Artifact<'mutation'>;
  /** The variables the mutation was queued with. */
  readonly variables: Variables;
  /** The optimistic payload written locally, when the caller supplied one. */
  readonly optimistic?: Variables;
  /** The clock reading of the enqueue. */
  readonly createdAt: number;
  /** Delivery attempts that ended in a retryable failure. */
  readonly attempts: number;
  /**
   * An attempt left the client, so the server may have committed the mutation even though no answer
   * arrived. Written durably before the first send. A store that finds it on an entry it did not send
   * itself (after a reload, a crash, or another tab's delivery) first asks for the receipt with
   * `extensions.replayOnly`, which never runs the mutation.
   */
  readonly sent?: true;
  /**
   * The user the entry was queued for, when the store has a user. Sent as `extensions.queuedFor`,
   * so a server refuses to run it under any other authenticated user.
   */
  readonly user?: string;
  /**
   * Set when this entry has been parked (for example after an incompatible snapshot scope, GraphQL
   * refusal, or exhausted retries). Persisted across reloads until `retry()` or `discard()`.
   */
  readonly parked?: LocalError;
  /**
   * Monotonic counter incremented on every park and explicit `retry()` (unpark), so coordinated
   * queue merges pick the newer park/unpark decision across tabs.
   */
  readonly parkRevision?: number;
}

/**
 * A recent confirmation, kept in the envelope so another tab that learns from the stored queue that
 * an entry left it can still apply the server's answer, whether or not the broadcast reached it.
 */
export interface ConfirmedMutation {
  /** The confirmed entry's id. */
  readonly id: string;
  /** The response's `data`, exactly as the confirming tab wrote it into its base layer. */
  readonly data: unknown;
  /** The clock reading of the confirmation; a merged log keeps the most recent ones. */
  readonly at: number;
}

/** Per-document persistence lifetime metadata recorded for `maxAge` and `maxBytes` eviction. */
export interface StoredDocumentMeta {
  /** Stable document key (`${artifact.hash}::${stableStringify(variables)}`). */
  readonly key: string;
  /** Clock reading when this document was last fetched from the network. */
  readonly fetchedAt: number;
  /** Clock reading when this document was last fetched or read (for LRU eviction). */
  readonly lastUsedAt: number;
  /** Absolute expiry timestamp (`fetchedAt + maxAge`), omitted when the document does not expire. */
  readonly expiresAt?: number;
  /** Map of `recordId -> field keys` referenced by this document. */
  readonly fields: Readonly<Record<RecordId, readonly string[]>>;
  /** Page keys referenced by this document, when paginated. */
  readonly pages?: readonly PageKey[];
}

/** Optional persistence bookkeeping stored alongside the cache for `maxAge` and `maxBytes`. */
export interface LocalSnapshotMeta {
  /** Tracked documents with fetch/read timestamps, expiry, and field ownership. */
  readonly documents: readonly StoredDocumentMeta[];
}

/** Per-query `maxAge` override by operation name or resolver function (milliseconds). */
export type LocalQueryMaxAge =
  | Readonly<Record<string, number>>
  | ((artifact: Artifact, variables: Variables) => number | undefined);

/**
 * The persisted envelope: the **confirmed** cache plus the **pending** queue.
 *
 * The layer invariant is what makes a reload safe: `cache` is `client.serialize()`, which is
 * base-layer only, so it never contains a local write; the local writes are derived from `queue` on
 * restore. A snapshot can therefore never double-apply an optimistic payload.
 */
export interface LocalSnapshot {
  /** The envelope version; a different value is refused and reported as a storage error. */
  readonly v: 2;
  /** Optional application build or content scope (`local: { scope }`); rotating it discards the cached data half while keeping the queue. */
  readonly scope?: string;
  /** `client.serialize()` verbatim: records, links, lists, pages and `fetchedAt`. */
  readonly cache: SerializedCache;
  /** The pending mutations, oldest first. */
  readonly queue: readonly StoredMutation[];
  /** The last full drain, carried across reloads. */
  readonly lastSyncedAt: number | null;
  /**
   * The most recent confirmations (at most 32), written only when the tabs coordinate. Absent when
   * empty, so a single-tab snapshot is byte-identical to one written before this member existed.
   */
  readonly confirmed?: readonly ConfirmedMutation[];
  /** Optional per-document persistence metadata for `maxAge` expiry and `maxBytes` eviction. */
  readonly meta?: LocalSnapshotMeta;
}

/**
 * What `mutate()` did with the call.
 *
 * `TData` is the confirmed payload's type, named by the caller's artifact exactly as
 * `Client.mutate<TData>` names it; the default keeps `LocalMutationOutcome` nameable on its own.
 */
export type LocalMutationOutcome<TData = unknown> =
  /** The server confirmed it during this call, and its payload is in the cache. */
  | { readonly status: 'confirmed'; readonly id: string; readonly data: TData }
  /** It is queued (offline, or an earlier entry is still pending) and visible locally. */
  | { readonly status: 'queued'; readonly id: string }
  /** The server rejected it with a GraphQL error; it stays parked until `retry()`/`discard()`. */
  | { readonly status: 'parked'; readonly id: string; readonly error: LocalError };

/** The options of one local mutation. */
export interface LocalMutateOptions {
  /** The mutation's variables. */
  readonly variables: Variables;
  /**
   * The payload written into an optimistic layer before anything is sent, which is what makes the
   * write visible immediately and derivable after a reload. Without it the mutation is still queued,
   * but nothing changes locally until the server answers.
   */
  readonly optimistic?: Variables;
}

/** The backoff of a retryable transport failure. */
export interface LocalRetryOptions {
  /** The first retry's delay. Default `1000`. */
  readonly initialDelayMs?: number;
  /** The delay's ceiling. Default `30000`. */
  readonly maxDelayMs?: number;
  /** The multiplier between attempts. Default `2`. */
  readonly factor?: number;
}

/** The minimal event target the browser wiring attaches to; `window` satisfies it structurally. */
export interface LocalEventTarget {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

/** Schedules one delayed callback and returns its canceller; tests inject a fake timer. */
export type LocalScheduler = (run: () => void, delayMs: number) => () => void;

/**
 * The part of the Web Locks API (`navigator.locks`) the store uses: one exclusive lock per name, held
 * for as long as the callback's promise is pending. `navigator.locks` satisfies it; a test passes one
 * fake shared by two stores to simulate two tabs.
 */
export interface LocalLockManager {
  request(name: string, callback: () => Promise<void>): Promise<void>;
}

/** The part of `BroadcastChannel` the store uses; a test passes a fake hub. */
export interface LocalChannel {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { readonly data: unknown }) => void): void;
  close(): void;
}

/** Opens the channel of one name; the default is `(name) => new BroadcastChannel(name)`. */
export type LocalChannelFactory = (name: string) => LocalChannel;

/** The payload of every event `LocalFirst.on()` delivers. */
export interface LocalEvents {
  /** The status changed (any field). */
  readonly change: LocalStatus;
  /** A mutation was written locally and queued. */
  readonly queued: StoredMutation;
  /** The server confirmed a queued mutation and its payload is in the cache. */
  readonly confirmed: { readonly mutation: StoredMutation; readonly data: unknown };
  /** A mutation is parked: it failed with a GraphQL error, or spent `maxAttempts`. */
  readonly parked: { readonly mutation: StoredMutation; readonly error: LocalError };
  /** Any failure, including the storage failures that do not stop the queue. */
  readonly error: LocalError;
  /** The queue drained to empty. */
  readonly synced: { readonly lastSyncedAt: number };
}

/** The event names {@link LocalFirst.subscribe} delivers. */
export type LocalEventName = keyof LocalEvents;

/**
 * One delivered event, as a discriminated union.
 *
 * The union is what keeps `subscribe()` free of assertions: the payload type follows the `type`
 * member through an ordinary `if (event.type === 'change')` check.
 */
export type LocalEvent = {
  readonly [K in LocalEventName]: { readonly type: K; readonly payload: LocalEvents[K] };
}[LocalEventName];

/** What {@link LocalFirstOptions.online} overrides. */
export type OnlineSource = () => boolean;

/**
 * How a burst of cache writes is coalesced into one adapter write.
 *
 * A navigation writes several payloads into the cache (the route's loader, a route group, a bar),
 * each in its own task, so a per-task persist wrote the whole snapshot several times per navigation.
 * The window is **trailing**: the write happens `delayMs` after the last change, but never later
 * than `maxDelayMs` after the first one, so a stream of changes cannot defer durability forever. A
 * mutation's own queue write and `pagehide`/`freeze`/a hidden tab do not wait for the window at all:
 * they call {@link LocalFirst.persist} directly.
 */
export interface LocalPersistOptions {
  /** The trailing window. Default `250`. `0` writes as soon as the current task ends. */
  readonly delayMs?: number;
  /** The ceiling on the deferral, however many changes arrive. Default `1000`. */
  readonly maxDelayMs?: number;
  /**
   * Schedules the window and returns its canceller; tests inject a fake. The default is the window
   * (`setTimeout(delayMs)`), and the write then runs at the first idle moment when the host offers
   * `requestIdleCallback`, with `delayMs` as that callback's own deadline.
   */
  readonly schedule?: LocalScheduler;
}

/** Everything {@link createLocalFirst} accepts. */
export interface LocalFirstOptions {
  /**
   * The client whose cache and transport the layer mirrors. Optional: an app that builds its client
   * inside `createFlamme()` passes {@link LocalFirst.plugin} to the factory and calls
   * {@link LocalFirst.connect} with the client it got back.
   */
  readonly client?: Client;
  /** Where the snapshot lives. Default {@link browserAdapter}: IndexedDB, then `localStorage`. */
  readonly adapter?: LocalAdapter;
  /** The adapter key of the snapshot. Default `'flamme.local.v1'`. */
  readonly key?: string;
  /**
   * Optional build or content scope stored in the snapshot header. When a deploy rotates `scope`
   * (while schema and keys remain compatible), `restore()` discards the older build's cached data
   * so bundled or fresh responses are never shadowed, while keeping the pending mutation queue
   * active and replayable.
   */
  readonly scope?: string;
  /** Connectivity source; default reads `navigator.onLine` and is `true` outside a browser. */
  readonly online?: OnlineSource;
  /** The backoff of a retryable transport failure. */
  readonly retry?: LocalRetryOptions;
  /** How a burst of cache writes is coalesced. Defaults to a 250 ms trailing window. */
  readonly persist?: LocalPersistOptions;
  /** Attempts before a retryable failure parks the entry. Default `Infinity`. */
  readonly maxAttempts?: number;
  /** The clock every timestamp comes from. Default `Date.now`. */
  readonly now?: () => number;
  /** The delayed-retry scheduler. Default `setTimeout`; tests inject a fake. */
  readonly schedule?: LocalScheduler;
  /**
   * The event target for the browser wiring: `online`/`offline` update the status,
   * `pagehide`/`freeze`/a hidden tab persist, and `focus`, a visible tab and `online` try a queue
   * held for credentials once. Default `globalThis.window`; `null` disables it.
   */
  readonly events?: LocalEventTarget | null;
  /**
   * The lock manager that keeps two tabs from delivering the same entry. Default `navigator.locks`;
   * `null`, or a host without it, is the single-tab fallback and reports `coordinated: false`.
   */
  readonly locks?: LocalLockManager | null;
  /**
   * Opens the channel the tabs tell each other about queue changes on. Default `BroadcastChannel`.
   * Only used when {@link LocalFirstOptions.locks} is available; `null` turns the messages off, and the
   * tabs then converge through the stored queue alone.
   */
  readonly channel?: LocalChannelFactory | null;
  /**
   * The signed-in user's stable id, or `null` when nobody is signed in. With a user, the snapshot
   * and the queue live under `<key>:user:<id>` (and `<key>:signed-out` for `null`), every entry is
   * stamped with the user, and {@link LocalFirst.setUser} switches users without a reload.
   * `mutate()` refuses while nobody is signed in. Absent, the store keeps one unattributed snapshot
   * under `key`.
   */
  readonly user?: string | null;
  /**
   * Default time-to-live for persisted query data in milliseconds, measured from the fetch (not
   * from the last read). Expired fields are dropped on `restore()` and never painted. When two
   * queries select the same record with different `maxAge`, each field expires under the longest
   * of the queries that fetched it.
   */
  readonly maxAge?: number;
  /**
   * Per-query `maxAge` overrides (in milliseconds), keyed by operation name or resolved via a
   * callback `(artifact, variables) => number | undefined`.
   */
  readonly queryMaxAge?: LocalQueryMaxAge;
  /**
   * Maximum persisted snapshot size in UTF-8 bytes. When exceeded, expired data is dropped first,
   * then least-recently-used documents while preserving records still referenced by kept documents
   * and never evicting pending mutations. A single response too large to store stays in memory
   * without evicting other documents; a mutation that cannot fit rejects before its optimistic
   * write.
   */
  readonly maxBytes?: number;
}

/**
 * The local-first store: the durable cache, the queued local writes and their replay.
 *
 * ```ts
 * const local = createLocalFirst({ client, adapter: indexedDBAdapter() })
 * await local.restore()          // before the first render
 * app.use(localFirstPlugin(local))
 * await local.mutate(ToggleFavorite, { variables: { id }, optimistic: { … } })
 * ```
 */
export interface LocalFirst {
  /** The current sync state; a fresh object per change, safe to compare by reference. */
  readonly status: LocalStatus;
  /** The pending queue, oldest first. */
  readonly queue: readonly StoredMutation[];
  /**
   * The pipeline hook that persists after every request, and lifts a credentials hold when a request
   * succeeds; pass it to `createFlamme({ plugins })`.
   */
  readonly plugin: ClientPlugin;
  /** Binds the store to the client it mirrors, when the options carried none. */
  connect(client: Client): void;
  /**
   * Restores the durable snapshot: the confirmed cache is hydrated, the queue is adopted, and every
   * queued local write is re-applied into its own optimistic layer.
   *
   * The restore **fills, it does not replace**: a record, link, list or page this page load's fresh
   * payload already carries wins, and the snapshot supplies what it does not. `createFlamme({
   * hydrate })` hydrates that payload before `ready` (which is this promise), so the device's copy
   * of a record can never outrank the server's: after a deploy the page renders the new build's
   * values and still paints from the device whatever the payload never carried.
   *
   * Named `restore`, not `hydrate`: `hydrate` is SSR cache hydration throughout Flamme
   * (`createFlamme({ hydrate })`, `Client.hydrate`, `Cache.hydrate`), and this method does something
   * else — it brings back what this device persisted and replays it.
   */
  restore(): Promise<void>;
  /**
   * The retired name of {@link LocalFirst.restore}.
   *
   * @deprecated Use {@link LocalFirst.restore}. This member only names its replacement.
   */
  readonly hydrate: never;
  /**
   * Opens (or re-arms) the coalescing window; the adapter is written once, when it closes.
   *
   * A no-op until a client is bound, and a no-op when the cache and the queue hold nothing the
   * adapter does not already have, so a read that writes an identical payload schedules nothing.
   */
  schedulePersist(): void;
  /** Writes the confirmed cache plus the queue to the adapter, now rather than at the window. */
  persist(): Promise<void>;
  /** Sends the queued mutations in order; a no-op while offline, syncing, or parked. */
  flush(): Promise<void>;
  /** Applies a mutation locally, queues it durably, and delivers it when it is the queue's turn. */
  mutate<TData = unknown>(
    artifact: Artifact<'mutation', TData>,
    options: LocalMutateOptions,
  ): Promise<LocalMutationOutcome<TData>>;
  /** Drops a queued entry and undoes its local write; the queue becomes replayable again. */
  discard(id: string): Promise<void>;
  /** Clears the parked failure, the retry backoff and a credentials hold, then flushes. */
  retry(): Promise<void>;
  /**
   * Lifts the hold a 401 or an `UNAUTHENTICATED` error put on the queue, and flushes. The hold also
   * lifts by itself when another request through the client succeeds (seen by
   * {@link LocalFirst.plugin}) and is retried once when the tab regains focus, becomes visible or
   * comes back online; this is the manual override for when nothing has reached the server since
   * the user signed back in. Parked entries stay parked: only {@link LocalFirst.retry} re-sends those.
   */
  resume(): Promise<void>;
  /** The signed-in user, `null` when signed out, `undefined` when the store has no user. */
  readonly user: string | null | undefined;
  /**
   * Switches to another user, or to nobody (`null`), without a reload: delivery stops, the previous
   * user's local writes and every record leave memory (their snapshot and queue stay on disk), and
   * the next user's snapshot is restored and replayed. Signing back in resumes their pending writes.
   */
  setUser(user: string | null): Promise<void>;
  /**
   * Moves the queue a store without a user left under the plain key into the signed-in user's
   * queue, keeping each entry's id, and answers how many entries it adopted. Call it only for the
   * user those writes belong to; {@link LocalStatus.unscopedPending} says whether there are any.
   */
  adoptUnscoped(): Promise<number>;
  /** Subscribes to every queue event; the returned function unsubscribes. */
  subscribe(listener: (event: LocalEvent) => void): () => void;
  /** Removes the browser listeners, cancels the retry timer and detaches from the client. */
  dispose(): void;
}
