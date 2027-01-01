/**
 * The subscription registry (§6.6, E.1).
 *
 * One entry per `FragmentKey` holds the listeners, the `(record, field)` pairs the key reads, and
 * the last snapshot handed to a listener. The pairs are the reverse index that makes a write's dirty
 * set O(changed fields) instead of O(subscriptions), the snapshot is what gives reads structural
 * sharing (§6.5 rule 1), and both are dropped in the same step as the refcount reaches zero, so the
 * registry is never a leak surface or a GC barrier.
 */
import type { FragmentKey, RecordId, SubscriptionSelection, Variables } from '../artifact.js';
import type { CacheMessage, SubscriptionSpec } from '../cache.js';
import type { FieldRef } from './internal.js';
import { evaluateKey } from './keys.js';

declare const process: { readonly env?: { readonly NODE_ENV?: string } };
type EnvMeta = ImportMeta & { readonly env?: { readonly DEV?: boolean } };
const DEV: boolean =
  (import.meta as EnvMeta).env?.DEV ??
  (typeof process !== 'undefined' &&
    process.env !== undefined &&
    process.env.NODE_ENV !== 'production');

declare const FLAMME_CAP_LISTS: boolean | undefined;
const CAP_LISTS: boolean = typeof FLAMME_CAP_LISTS === 'undefined' || FLAMME_CAP_LISTS;

/** What one registry read produced: the data and the fields it resolved. */
export interface SnapshotRead {
  readonly data: unknown;
  readonly refs: readonly FieldRef[];
  readonly stale?: boolean;
}

/** Read-only summary of one live subscription key, used by inspection tooling. */
export interface SubscriptionEntrySnapshot {
  readonly key: FragmentKey;
  readonly rootType: string;
  readonly parentID: RecordId;
  readonly listeners: number;
  readonly fields: readonly (readonly [RecordId, string])[];
}

/** The read and the link lookup the registry needs from the cache that owns it. */
export interface CacheSubscriptionsOptions {
  /** Reads a key's selection; called with the key's last snapshot as `previous`. */
  readonly read?: (spec: SubscriptionSpec, previous: unknown) => SnapshotRead;
  /** Resolves a link so the initial index can follow it (`null` when the field is not a link). */
  readonly lookup?: (
    recordId: RecordId,
    field: string,
  ) => string | readonly (string | null)[] | null;
  /**
   * Called once per listener that threw, after the flush finished delivering every message. The
   * flush never aborts and never rethrows (C2); without a sink the failures are reported once
   * through `console.error`.
   */
  readonly onListenerError?: (error: unknown, key: FragmentKey) => void;
}

/** One live key: its spec, its listeners, its field index and its last snapshot slot. */
interface Entry {
  readonly spec: SubscriptionSpec;
  readonly listeners: Set<(message: CacheMessage) => void>;
  refs: readonly FieldRef[];
  snapshot: unknown;
  stale: boolean;
  hasSnapshot: boolean;
}

const devSubscriptionEntries = new WeakMap<CacheSubscriptions, Map<FragmentKey, Entry>>();

/** Read-only summaries of every live subscription key in `subscriptions` for dev inspection. */
export function subscriptionEntriesOf(
  subscriptions: CacheSubscriptions,
): readonly SubscriptionEntrySnapshot[] {
  const entries = devSubscriptionEntries.get(subscriptions);
  if (entries === undefined) {
    return [];
  }
  const result: SubscriptionEntrySnapshot[] = [];
  for (const entry of entries.values()) {
    result.push({
      key: entry.spec.key,
      rootType: entry.spec.rootType,
      parentID: entry.spec.parentID,
      listeners: entry.listeners.size,
      fields: entry.refs.map(([recordId, field]) => [recordId, field] as const),
    });
  }
  return result;
}

/** The refcounted, microtask-coalesced registry behind `Cache.subscribe`. */
export class CacheSubscriptions {
  readonly #entries = new Map<FragmentKey, Entry>();
  /** `recordId → field → keys`: the reverse index the dirty set is computed from. */
  readonly #fieldSubs = new Map<RecordId, Map<string, Set<FragmentKey>>>();
  /** `recordId → keys`: every key that reads the record, for record-level invalidation (rule 3). */
  readonly #recordSubs = new Map<RecordId, Set<FragmentKey>>();
  readonly #dirty = new Set<FragmentKey>();
  readonly #refetch = new Set<FragmentKey>();
  readonly #read: ((spec: SubscriptionSpec, previous: unknown) => SnapshotRead) | undefined;
  readonly #lookup:
    | ((recordId: RecordId, field: string) => string | readonly (string | null)[] | null)
    | undefined;

  /**
   * Optional sink for a listener that threw. Assignable after construction (the `Cache` facade
   * forwards its own property here), so a caller can install one whenever it wants.
   */
  onListenerError: ((error: unknown, key: FragmentKey) => void) | undefined;

  #scheduled = false;
  #flushes = 0;

  constructor(options: CacheSubscriptionsOptions = {}) {
    this.#read = options.read;
    this.#lookup = options.lookup;
    this.onListenerError = options.onListenerError;
    if (DEV) {
      devSubscriptionEntries.set(this, this.#entries);
    }
  }

  /** Refcounts a listener under its key; the returned function is idempotent. */
  subscribe(spec: SubscriptionSpec): () => void {
    let entry = this.#entries.get(spec.key);
    if (entry === undefined) {
      const walked = this.#walk(spec);
      const initial = this.#read?.(spec, undefined);
      const refs = initial === undefined ? walked : mergeRefs(initial.refs, walked);
      entry = {
        spec,
        listeners: new Set(),
        refs,
        snapshot: initial?.data,
        stale: initial?.stale ?? false,
        hasSnapshot: initial !== undefined,
      };
      this.#entries.set(spec.key, entry);
      this.#index(spec.key, entry.refs);
    }

    const listener = (message: CacheMessage): void => {
      spec.onMessage(message);
    };
    entry.listeners.add(listener);

    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      const current = this.#entries.get(spec.key);
      if (current === undefined) {
        return;
      }
      current.listeners.delete(listener);
      if (current.listeners.size === 0) {
        this.#unindex(spec.key, current);
        this.#entries.delete(spec.key);
        this.#dirty.delete(spec.key);
        this.#refetch.delete(spec.key);
      }
    };
  }

  /** Queues the given keys and schedules exactly one microtask flush. */
  markDirty(keys: Iterable<FragmentKey>): void {
    this.#enqueue(keys, false);
  }

  /** Queues the given keys to emit `{ kind: 'refetch' }` on the next flush, superseding `'update'`. */
  markRefetch(keys: Iterable<FragmentKey>): void {
    this.#enqueue(keys, true);
  }

  #enqueue(keys: Iterable<FragmentKey>, refetch: boolean): void {
    let added = false;
    for (const key of keys) {
      if (this.#entries.has(key)) {
        this.#dirty.add(key);
        if (refetch) {
          this.#refetch.add(key);
        }
        added = true;
      }
    }
    if (!added || this.#scheduled) {
      return;
    }
    this.#scheduled = true;
    queueMicrotask(() => {
      this.flush();
    });
  }

  /** Rebuilds and delivers every pending key now instead of on the next microtask. */
  flush(): void {
    this.#scheduled = false;
    const pending: {
      readonly key: FragmentKey;
      readonly entry: Entry;
      readonly shouldRefetch: boolean;
    }[] = [];
    for (const key of this.#dirty) {
      const entry = this.#entries.get(key);
      if (entry !== undefined) {
        pending.push({ key, entry, shouldRefetch: this.#refetch.has(key) });
      }
    }
    this.#dirty.clear();
    this.#refetch.clear();
    this.#flushes += 1;
    const failures: { readonly error: unknown; readonly key: FragmentKey }[] = [];

    for (const { key, entry, shouldRefetch } of pending) {
      if (this.#entries.get(key) !== entry) {
        continue;
      }
      const previous = entry.hasSnapshot ? entry.snapshot : undefined;
      const outcome = this.#read?.(entry.spec, previous) ?? { data: undefined, refs: entry.refs };
      const unchanged = sameRefs(entry.refs, outcome.refs);
      if (!unchanged || entry.spec.selection.scalarKeys === undefined) {
        const walked = this.#walk(entry.spec);
        if (!unchanged || !sameRefs(entry.refs, walked)) {
          this.#reindex(key, entry, mergeRefs(outcome.refs, walked));
        }
      }

      const nextStale = outcome.stale ?? false;
      if (
        !shouldRefetch &&
        entry.hasSnapshot &&
        Object.is(outcome.data, entry.snapshot) &&
        nextStale === entry.stale
      ) {
        continue;
      }
      entry.snapshot = outcome.data;
      entry.stale = nextStale;
      entry.hasSnapshot = true;
      const message: CacheMessage = shouldRefetch
        ? { kind: 'refetch' }
        : { kind: 'update', data: outcome.data };
      for (const listener of Array.from(entry.listeners)) {
        try {
          listener(message);
        } catch (error) {
          failures.push({ error, key });
        }
      }
    }

    this.#reportFailures(failures);
  }

  /** Surfaces the flush's listener failures without ever throwing out of the flush (C2). */
  #reportFailures(
    failures: readonly { readonly error: unknown; readonly key: FragmentKey }[],
  ): void {
    if (failures.length === 0) {
      return;
    }
    const hook = this.onListenerError;
    if (hook !== undefined) {
      for (const failure of failures) {
        try {
          hook(failure.error, failure.key);
        } catch {}
      }
      return;
    }
    console.error(
      `[flamme] ${failures.length} cache listener${failures.length === 1 ? '' : 's'} threw during a flush; every other listener was still notified.`,
      failures,
    );
  }

  /** Marks every key dirty, so the next flush makes every listener re-read. */
  markAllDirty(): void {
    this.markDirty(this.#entries.keys());
  }

  /** Drops every listener, index entry and snapshot slot. */
  clear(): void {
    this.#entries.clear();
    this.#fieldSubs.clear();
    this.#recordSubs.clear();
    this.#dirty.clear();
    this.#refetch.clear();
  }

  /** The number of live listeners across every key: the refcount (§6.6). */
  get size(): number {
    let total = 0;
    for (const entry of this.#entries.values()) {
      total += entry.listeners.size;
    }
    return total;
  }

  /** How many flushes have run; the cache exposes this as its monotonic `epoch`. */
  get flushes(): number {
    return this.#flushes;
  }

  /** The keys whose registered fields include one of these `(record, field)` pairs (§6.12 rule 2). */
  keysForChanges(changes: Iterable<FieldRef>): FragmentKey[] {
    const keys = new Set<FragmentKey>();
    for (const [recordId, field] of changes) {
      const bucket = this.#fieldSubs.get(recordId)?.get(field);
      if (bucket === undefined) {
        continue;
      }
      for (const key of bucket) {
        keys.add(key);
      }
    }
    return [...keys];
  }

  /** Every key that reads one of these records, whatever field it selected (§6.12 rule 3). */
  keysForRecords(records: Iterable<RecordId>): FragmentKey[] {
    const keys = new Set<FragmentKey>();
    for (const recordId of records) {
      const bucket = this.#recordSubs.get(recordId);
      if (bucket === undefined) {
        continue;
      }
      for (const key of bucket) {
        keys.add(key);
      }
    }
    return [...keys];
  }

  /** The records the live keys read, which the cache pins before garbage collection (§6.11). */
  pinnedRecords(): ReadonlySet<RecordId> {
    const records = new Set<RecordId>();
    for (const entry of this.#entries.values()) {
      for (const [recordId] of entry.refs) {
        records.add(recordId);
      }
    }
    return records;
  }

  /** The field index a fresh key starts from: a walk of its selection, following known links. */
  #walk(spec: SubscriptionSpec): readonly FieldRef[] {
    const refs: FieldRef[] = [];
    const variables: Variables = spec.variables();
    const walk = (selection: SubscriptionSelection, recordId: RecordId | null): void => {
      for (const field of Object.values(selection.fields ?? {})) {
        if (field.visible !== true) {
          continue;
        }
        const fieldKey = evaluateKey(field.keyRaw, variables);
        if (CAP_LISTS && field.list !== undefined) {
          refs.push([`List:${field.list.name}`, 'ids']);
        } else if (recordId !== null) {
          refs.push([recordId, fieldKey]);
        }
        if (field.selection === undefined || field.list?.connection === true) {
          continue;
        }
        const link = recordId === null ? undefined : this.#lookup?.(recordId, fieldKey);
        if (typeof link === 'string') {
          walk(field.selection, link);
        } else if (Array.isArray(link)) {
          for (const target of link) {
            if (typeof target === 'string') {
              walk(field.selection, target);
            }
          }
        } else {
          walk(field.selection, null);
        }
      }
    };
    walk(spec.selection, spec.parentID);
    return refs;
  }

  /** Replaces a key's index entries with the pairs its latest read resolved. */
  #reindex(key: FragmentKey, entry: Entry, refs: readonly FieldRef[]): void {
    this.#unindex(key, entry);
    entry.refs = refs;
    this.#index(key, refs);
  }

  #index(key: FragmentKey, refs: readonly FieldRef[]): void {
    for (const [recordId, field] of refs) {
      let fields = this.#fieldSubs.get(recordId);
      if (fields === undefined) {
        fields = new Map();
        this.#fieldSubs.set(recordId, fields);
      }
      let keys = fields.get(field);
      if (keys === undefined) {
        keys = new Set();
        fields.set(field, keys);
      }
      keys.add(key);

      let records = this.#recordSubs.get(recordId);
      if (records === undefined) {
        records = new Set();
        this.#recordSubs.set(recordId, records);
      }
      records.add(key);
    }
  }

  #unindex(key: FragmentKey, entry: Entry): void {
    for (const [recordId, field] of entry.refs) {
      const fields = this.#fieldSubs.get(recordId);
      const keys = fields?.get(field);
      keys?.delete(key);
      if (keys !== undefined && keys.size === 0) {
        fields?.delete(field);
      }
      if (fields !== undefined && fields.size === 0) {
        this.#fieldSubs.delete(recordId);
      }

      const records = this.#recordSubs.get(recordId);
      records?.delete(key);
      if (records !== undefined && records.size === 0) {
        this.#recordSubs.delete(recordId);
      }
    }
    entry.refs = [];
  }
}

/** The deduplicated union of two ref lists, so a flush's index is never smaller than either input. */
function mergeRefs(left: readonly FieldRef[], right: readonly FieldRef[]): readonly FieldRef[] {
  if (right.length === 0) {
    return left;
  }
  if (left.length === 0) {
    return right;
  }
  const seen = new Set<string>();
  const merged: FieldRef[] = [];
  for (const ref of [...left, ...right]) {
    const id = `${ref[0]}\u0000${ref[1]}`;
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    merged.push(ref);
  }
  return merged;
}

function sameRefs(left: readonly FieldRef[], right: readonly FieldRef[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  return left.every(([id, field], index) => {
    const ref = right[index];
    return ref?.[0] === id && ref[1] === field;
  });
}
