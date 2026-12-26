/**
 * Request-scoped SSR `@defer` and `@stream` streaming protocol (`Client.createSsrStream` / `Client.applyStreamPatch`).
 *
 * Implements Strategy A (post-hydration patch buffer) at the runtime layer:
 *
 * 1. During SSR, `createSsrDeferredStream` attaches to the client's `DeferredOccurrenceTracker` in
 *    `buffering` state. Patches that settle before `captureInitial()` are already part of the
 *    initial shell snapshot (including `@stream` `initialCount` items) and are never double-streamed.
 * 2. Calling `captureInitial()` drains `client.serializeChanges()` to establish a delta baseline
 *    and returns `{ snapshot, pendingDeferred }`. If any `@defer` or `@stream` target is still
 *    pending, the stream transitions to `'streaming'` and emits one `SerializedStreamPatch` per
 *    subsequent settlement or incremental list-item chunk (diffed at field/link granularity against
 *    already-sent records) until all pending occurrences finish or `AbortSignal` / `close()`
 *    cancels it.
 * 3. On the browser, `Client.applyStreamPatch` validates and merges missing fields/links and
 *    incremental `@stream` list chunks into the base layer (never overwriting committed browser
 *    writes or touching optimistic layers), updates `DeferredOccurrenceTracker`, and flushes cache
 *    + deferred subscribers.
 */
import type { RecordId } from './artifact.js';
import type { Client, GraphQLResponseError } from './client.js';
import type {
  DeferredOccurrenceTracker,
  SerializedDeferredOccurrence,
} from './deferred-tracker.js';
import type {
  PageKey,
  SerializedCache,
  SerializedChanges,
  SerializedList,
  SerializedPage,
  SerializedRecordFields,
  SerializedRecordLinks,
} from './serialize.js';

/** One deferred or streamed occurrence transition carried inside a streamed SSR patch. */
export interface SerializedDeferredSettlement {
  readonly recordId: RecordId;
  readonly label: string;
  readonly wireLabel?: string;
  readonly ownerFragment?: string;
  readonly path: readonly (string | number)[];
  readonly fieldKey?: string;
  readonly status: 'ready' | 'failed';
  readonly errors?: readonly GraphQLResponseError[];
}

/** Initial SSR shell payload serialized right after the initial shell renders. */
export interface SerializedSsrBootstrap {
  readonly snapshot: SerializedCache;
  readonly pendingDeferred: readonly SerializedDeferredOccurrence[];
}

/** One incremental `@stream` list-item append patch carried inside {@link SerializedStreamPatch}. */
export interface SerializedStreamListPatch {
  /** Parent record holding the streamed list field (for example `_ROOT_` or `Species:1`). */
  readonly recordId: RecordId;
  /** Cache storage field/link key on `recordId` (for example `products(category: 1)` or `moves`). */
  readonly fieldKey: string;
  /** Response-key path to the list field (without the trailing item index). */
  readonly path: readonly (string | number)[];
  /** Source label of the `@stream` target. */
  readonly label: string;
  /** Wire label when distinct from source `label`. */
  readonly wireLabel?: string;
  /** Fragment owner when declared inside a fragment. */
  readonly ownerFragment?: string;
  /** Zero-based index at which `items` are appended or spliced into the streamed list. */
  readonly index: number;
  /** Storage representation of `items`: `'links'` for keyed record IDs, `'values'` for inline/scalar items. */
  readonly storage: 'links' | 'values';
  /** Normalized items to splice at `index` (record IDs / nulls for `'links'`, or values for `'values'`). */
  readonly items: readonly unknown[];
  /** `true` once this `@stream` list has finished streaming (no more items will arrive). */
  readonly done: boolean;
  /** Errors scoped to this chunk or stream failure, if any. */
  readonly errors?: readonly GraphQLResponseError[];
}

/** One normalized cache + deferred-state delta emitted by a streaming SSR request. */
export interface SerializedStreamPatch {
  readonly v: 2;
  readonly client?: string;
  readonly records?: Readonly<Record<RecordId, SerializedRecordFields>>;
  readonly links?: Readonly<Record<RecordId, SerializedRecordLinks>>;
  readonly lists?: Readonly<Record<string, SerializedList>>;
  readonly pages?: Readonly<Record<PageKey, SerializedPage>>;
  readonly fetchedAt?: number;
  readonly deferred: readonly SerializedDeferredSettlement[];
  /** Newly discovered pending `@defer` / `@stream` occurrences introduced by this patch. */
  readonly pendingDeferred?: readonly SerializedDeferredOccurrence[];
  /** Incremental `@stream` list-item append patches delivered in this chunk. */
  readonly streamItems?: readonly SerializedStreamListPatch[];
  readonly hasNext: boolean;
}

/** Options accepted by {@link Client.createSsrStream}. */
export interface SsrStreamOptions {
  /** Cancels the stream (for example, on HTTP client disconnect). */
  readonly signal?: AbortSignal;
  /** Invoked once when the stream is aborted by `signal` or cancelled early by the consumer. */
  readonly onAbort?: () => void;
}

/** Lifecycle state of a request-scoped {@link SsrDeferredStream}. */
export type SsrDeferredStreamState = 'buffering' | 'streaming' | 'closed';

/** Request-scoped controller that captures the initial SSR snapshot and streams `@defer` deltas. */
export interface SsrDeferredStream {
  readonly state: SsrDeferredStreamState;
  /**
   * Captures `{ snapshot, pendingDeferred }`, drains the cache change log baseline, and enters
   * `'streaming'` (or `'closed'` when nothing is pending). Safe to call more than once.
   */
  captureInitial(): SerializedSsrBootstrap;
  /** Post-shell incremental cache + deferred-state deltas in settlement order. */
  readonly patches: AsyncIterable<SerializedStreamPatch>;
  /** Closes the stream idempotently and unsubscribes from the client. */
  close(): void;
}

interface SentBaseline {
  readonly records: Map<RecordId, Map<string, string>>;
  readonly links: Map<RecordId, Map<string, string>>;
}

function diffRecordEntries<V>(
  incoming: Iterable<readonly [RecordId, Readonly<Record<string, V>> | null]>,
  sentMap: Map<RecordId, Map<string, string>>,
): Record<RecordId, Record<string, V>> | undefined {
  let out: Record<RecordId, Record<string, V>> | undefined;
  for (const [recordId, fields] of incoming) {
    if (fields === null) {
      continue;
    }
    let sent = sentMap.get(recordId);
    let delta: Record<string, V> | undefined;
    for (const [field, value] of Object.entries(fields)) {
      const encoded = JSON.stringify(value);
      if (sent?.get(field) === encoded) {
        continue;
      }
      if (sent === undefined) {
        sent = new Map();
        sentMap.set(recordId, sent);
      }
      sent.set(field, encoded);
      delta ??= {};
      delta[field] = value;
    }
    if (delta !== undefined) {
      out ??= {};
      out[recordId] = delta;
    }
  }
  return out;
}

function collectNonNullMap<V>(
  source: ReadonlyMap<string, V | null>,
): Record<string, V> | undefined {
  let out: Record<string, V> | undefined;
  for (const [key, value] of source) {
    if (value === null) {
      continue;
    }
    out ??= {};
    out[key] = value;
  }
  return out;
}

function isNonEmptyRecord(value: Readonly<Record<string, unknown>> | undefined): boolean {
  return value !== undefined && Object.keys(value).length > 0;
}

function stripStreamedListFields<V>(
  table: Record<RecordId, Record<string, V>> | undefined,
  streamItems: readonly SerializedStreamListPatch[],
  storage: 'links' | 'values',
): Record<RecordId, Record<string, V>> | undefined {
  if (table === undefined || streamItems.length === 0) {
    return table;
  }
  for (const item of streamItems) {
    if (item.storage !== storage) {
      continue;
    }
    const entry = table[item.recordId];
    if (entry === undefined) {
      continue;
    }
    delete entry[item.fieldKey];
    if (Object.keys(entry).length === 0) {
      delete table[item.recordId];
    }
  }
  return Object.keys(table).length === 0 ? undefined : table;
}

function pendingOccurrenceKey(entry: SerializedDeferredOccurrence): string {
  return `${entry.recordId}\0${JSON.stringify(entry.path)}\0${entry.ownerFragment ?? ''}\0${entry.label}\0${entry.fieldKey ?? ''}`;
}

function buildStreamPatch(
  clientName: string | undefined,
  changes: SerializedChanges,
  baseline: SentBaseline,
  deferred: readonly SerializedDeferredSettlement[],
  streamItems: readonly SerializedStreamListPatch[],
  pendingDeferred: readonly SerializedDeferredOccurrence[],
  hasNext: boolean,
): SerializedStreamPatch {
  if (changes.full) {
    const snap = changes.snapshot;
    const records = stripStreamedListFields(
      diffRecordEntries(Object.entries(snap.records), baseline.records),
      streamItems,
      'values',
    );
    const links = stripStreamedListFields(
      diffRecordEntries(Object.entries(snap.links), baseline.links),
      streamItems,
      'links',
    );
    return {
      v: 2,
      ...(clientName === undefined ? {} : { client: clientName }),
      ...(records === undefined ? {} : { records }),
      ...(links === undefined ? {} : { links }),
      ...(isNonEmptyRecord(snap.lists) ? { lists: snap.lists } : {}),
      ...(isNonEmptyRecord(snap.pages) ? { pages: snap.pages } : {}),
      fetchedAt: snap.fetchedAt,
      deferred,
      ...(pendingDeferred.length === 0 ? {} : { pendingDeferred }),
      ...(streamItems.length === 0 ? {} : { streamItems }),
      hasNext,
    };
  }
  const records = stripStreamedListFields(
    diffRecordEntries(changes.records, baseline.records),
    streamItems,
    'values',
  );
  const links = stripStreamedListFields(
    diffRecordEntries(changes.links, baseline.links),
    streamItems,
    'links',
  );
  const lists = collectNonNullMap(changes.lists);
  const pages = collectNonNullMap(changes.pages);
  return {
    v: 2,
    ...(clientName === undefined ? {} : { client: clientName }),
    ...(records === undefined ? {} : { records }),
    ...(links === undefined ? {} : { links }),
    ...(lists === undefined ? {} : { lists }),
    ...(pages === undefined ? {} : { pages }),
    fetchedAt: changes.fetchedAt,
    deferred,
    ...(pendingDeferred.length === 0 ? {} : { pendingDeferred }),
    ...(streamItems.length === 0 ? {} : { streamItems }),
    hasNext,
  };
}

/** Creates a request-scoped {@link SsrDeferredStream} bound to `client` and its `tracker`. */
export function createSsrDeferredStream(
  client: Client,
  tracker: DeferredOccurrenceTracker,
  options: SsrStreamOptions = {},
): SsrDeferredStream {
  let state: SsrDeferredStreamState = options.signal?.aborted === true ? 'closed' : 'buffering';
  let initial: SerializedSsrBootstrap | null = null;
  let abortedNotified = false;
  const baseline: SentBaseline = { records: new Map(), links: new Map() };
  const announcedPending = new Set<string>();
  const queue: SerializedStreamPatch[] = [];
  const waiters: ((result: IteratorResult<SerializedStreamPatch>) => void)[] = [];
  const cleanups: (() => void)[] = [];

  const notifyAbortOnce = (): void => {
    if (!abortedNotified) {
      abortedNotified = true;
      options.onAbort?.();
    }
  };

  const cleanupListeners = (): void => {
    for (const off of cleanups.splice(0)) {
      off();
    }
  };

  const closeStream = (aborted: boolean): void => {
    if (state === 'closed') {
      if (aborted) {
        notifyAbortOnce();
      }
      return;
    }
    state = 'closed';
    cleanupListeners();
    for (const resolve of waiters.splice(0)) {
      resolve({ value: undefined, done: true });
    }
    if (aborted) {
      notifyAbortOnce();
    }
  };

  const pushPatch = (patch: SerializedStreamPatch): void => {
    const nextWaiter = waiters.shift();
    if (nextWaiter !== undefined) {
      nextWaiter({ value: patch, done: false });
      return;
    }
    queue.push(patch);
  };

  if (state !== 'closed') {
    cleanups.push(
      tracker.onSettlement((settlements, hasPending, streamItems) => {
        if (state !== 'streaming') {
          return;
        }
        if (settlements.length === 0 && streamItems.length === 0 && !hasPending) {
          closeStream(false);
          return;
        }
        const newlyPending: SerializedDeferredOccurrence[] = [];
        for (const entry of client.serializePendingDeferred()) {
          const key = pendingOccurrenceKey(entry);
          if (!announcedPending.has(key)) {
            announcedPending.add(key);
            newlyPending.push(entry);
          }
        }
        const changes = client.serializeChanges();
        const patch = buildStreamPatch(
          client.config.name,
          changes,
          baseline,
          settlements,
          streamItems,
          newlyPending,
          hasPending,
        );
        pushPatch(patch);
        if (!hasPending) {
          closeStream(false);
        }
      }),
    );
    if (options.signal !== undefined) {
      const signal = options.signal;
      const onSignalAbort = (): void => {
        closeStream(true);
      };
      signal.addEventListener('abort', onSignalAbort, { once: true });
      cleanups.push(() => signal.removeEventListener('abort', onSignalAbort));
    }
    client.retain({
      dispose: () => {
        closeStream(false);
      },
    });
  } else {
    notifyAbortOnce();
  }

  const captureInitial = (): SerializedSsrBootstrap => {
    if (initial !== null) {
      return initial;
    }
    void client.serializeChanges();
    const snapshot = client.serialize();
    const pendingDeferred = client.serializePendingDeferred();
    for (const entry of pendingDeferred) {
      announcedPending.add(pendingOccurrenceKey(entry));
    }
    diffRecordEntries(Object.entries(snapshot.records), baseline.records);
    diffRecordEntries(Object.entries(snapshot.links), baseline.links);
    initial = { snapshot, pendingDeferred };
    if (state === 'buffering') {
      if (pendingDeferred.length === 0 || options.signal?.aborted === true) {
        closeStream(options.signal?.aborted === true);
      } else {
        state = 'streaming';
      }
    }
    return initial;
  };

  const patches: AsyncIterable<SerializedStreamPatch> = {
    [Symbol.asyncIterator](): AsyncIterator<SerializedStreamPatch> {
      return {
        next(): Promise<IteratorResult<SerializedStreamPatch>> {
          const buffered = queue.shift();
          if (buffered !== undefined) {
            return Promise.resolve({ value: buffered, done: false });
          }
          if (state === 'closed') {
            return Promise.resolve({ value: undefined, done: true });
          }
          return new Promise<IteratorResult<SerializedStreamPatch>>((resolve) => {
            waiters.push(resolve);
          });
        },
        return(): Promise<IteratorResult<SerializedStreamPatch>> {
          const hadPending = state === 'streaming' || state === 'buffering';
          queue.length = 0;
          closeStream(hadPending);
          return Promise.resolve({ value: undefined, done: true });
        },
      };
    },
  };

  return {
    get state() {
      return state;
    },
    captureInitial,
    patches,
    close: () => {
      closeStream(false);
    },
  };
}
