/**
 * The stale manager (§6.9).
 *
 * Staleness is invalidation-driven by default (`staleTime: 'infinite'`): a record is stale when it
 * was marked stale by a mutation, a layer rollback, `refresh` or `markTypeStale`, and a write makes
 * the written field fresh again. Time-based staleness is opt-in and takes its clock from the
 * injected `clock`, so no cache logic reads `Date.now()` and every test can be deterministic.
 */
import type { RecordId } from '../artifact.js';

declare const FLAMME_CAP_SNAPSHOT: boolean | undefined;
declare const FLAMME_CAP_OPTIMISTIC_LAYERS: boolean | undefined;
const CAP_SNAPSHOT: boolean = typeof FLAMME_CAP_SNAPSHOT === 'undefined' || FLAMME_CAP_SNAPSHOT;
const CAP_OPTIMISTIC_LAYERS: boolean =
  typeof FLAMME_CAP_OPTIMISTIC_LAYERS === 'undefined' || FLAMME_CAP_OPTIMISTIC_LAYERS;

/** Layer 0 is the base layer (§6.1); only it reaches a snapshot, so only it is tracked here. */
const BASE_LAYER_ID = 0;

/** The clock and the two lookups the manager needs from the cache that owns it. */
export interface StaleManagerOptions {
  /** Monotonic millisecond source; defaults to `Date.now`. Tests inject a fake. */
  readonly clock?: () => number;
  /** `type → record ids`, for `markTypeStale` (§6.9). */
  readonly typeIndex?: () => ReadonlyMap<string, ReadonlySet<RecordId>>;
  /** Called by `refresh` so the cache can mark every touching key dirty (§6.12 rule 7). */
  readonly onRefresh?: (recordIds: readonly RecordId[]) => void;
}

/** One uninterrupted run of writes. Explicit timestamps may move backwards. */
interface FieldTime {
  readonly layer: number;
  time: number;
  maximum: number;
}

/** The per-field staleness bookkeeping for one cache instance. */
export class StaleManager {
  readonly #clock: () => number;
  readonly #typeIndex: (() => ReadonlyMap<string, ReadonlySet<RecordId>>) | undefined;
  readonly #onRefresh: ((recordIds: readonly RecordId[]) => void) | undefined;

  /** `recordId → field → the write times recorded for it, oldest layer first`. */
  readonly #fieldTimes = new Map<RecordId, Map<string, FieldTime[]>>();
  /** Records marked stale as a whole. */
  readonly #staleRecords = new Set<RecordId>();
  /** `${recordId}\u0000${field}` pairs marked stale individually. */
  readonly #staleFields = new Set<string>();
  /** The write time of a hydrated snapshot, materialized lazily (§6.10 rule 5). */
  #snapshotTime: number | null = null;
  /**
   * The latest write time recorded **in the base layer**, so `fetchedAt(0)` is a read rather than a
   * walk of every field time. The base layer is layer 0 and is never dropped, which is what keeps
   * the maximum monotonic; `clear()` is the only reset.
   */
  #latestBase: number | null = null;

  constructor(options: StaleManagerOptions = {}) {
    this.#clock = options.clock ?? systemClock;
    this.#typeIndex = options.typeIndex;
    this.#onRefresh = options.onRefresh;
  }

  /** Marks every field of a record stale, whatever its write time. */
  markRecordStale(recordId: RecordId): void {
    this.#staleRecords.add(recordId);
  }

  /** Marks one field stale (a rolled-back layer's writes, §6.2). */
  markFieldStale(recordId: RecordId, field: string): void {
    this.#staleFields.add(fieldKey(recordId, field));
  }

  /** Marks every record of `type` (walking the storage's type index) stale. */
  markTypeStale(type: string): void {
    const records = this.#typeIndex?.().get(type);
    if (records === undefined) {
      return;
    }
    for (const recordId of records) {
      this.#staleRecords.add(recordId);
    }
  }

  /** The write time of a field, the hydrated snapshot time, or `null` when unknown. */
  getFieldTime(recordId: RecordId, field: string): number | null {
    const latest = this.#fieldTimes.get(recordId)?.get(field)?.at(-1);
    if (latest !== undefined) {
      return latest.time;
    }
    return CAP_SNAPSHOT ? this.#snapshotTime : null;
  }

  /** Records an explicit write time and clears the field's staleness. */
  setFieldTime(recordId: RecordId, field: string, time: number): void {
    this.#record(recordId, field, time, 0);
  }

  /** Stamps `now` onto a written field and makes it fresh (called by the writer). */
  markFresh(recordId: RecordId, field: string, layer: number): void {
    this.#record(recordId, field, this.#clock(), layer);
  }

  #record(recordId: RecordId, field: string, time: number, layer: number): void {
    let fields = this.#fieldTimes.get(recordId);
    if (fields === undefined) {
      fields = new Map();
      this.#fieldTimes.set(recordId, fields);
    }
    if (!CAP_OPTIMISTIC_LAYERS) {
      fields.set(field, [{ layer: 0, time, maximum: time }]);
    } else {
      const times = fields.get(field);
      const last = times?.at(-1);
      if (last?.layer === layer) {
        last.time = time;
        last.maximum = Math.max(last.maximum, time);
      } else if (times === undefined) {
        fields.set(field, [{ layer, time, maximum: time }]);
      } else {
        times.push({ layer, time, maximum: time });
      }
    }
    if (
      CAP_SNAPSHOT &&
      layer === BASE_LAYER_ID &&
      (this.#latestBase === null || time > this.#latestBase)
    ) {
      this.#latestBase = time;
    }
    if (this.#staleFields.size !== 0) {
      this.#staleFields.delete(fieldKey(recordId, field));
    }
    this.#staleRecords.delete(recordId);
  }

  /** Forgets every time a rolled-back layer recorded, so the lower layer's time is visible again. */
  dropLayer(layer: number, records: Iterable<RecordId> = this.#fieldTimes.keys()): void {
    if (!CAP_OPTIMISTIC_LAYERS) {
      return;
    }
    for (const id of records) {
      const fields = this.#fieldTimes.get(id);
      if (fields === undefined) continue;
      for (const [field, times] of fields) {
        let write = times.findIndex((entry) => entry.layer === layer);
        if (write < 0) {
          continue;
        }
        for (let read = write + 1; read < times.length; read += 1) {
          const entry = times[read]!;
          if (entry.layer !== layer) {
            times[write++] = entry;
          }
        }
        times.length = write;
        if (write === 0) {
          fields.delete(field);
        }
      }
    }
  }

  /** Marks the records stale and notifies every spec that touches them (§6.12 rule 7). */
  refresh(recordId: RecordId | readonly RecordId[]): void {
    const records = typeof recordId === 'string' ? [recordId] : recordId;
    for (const id of records) {
      this.#staleRecords.add(id);
    }
    this.#onRefresh?.(records);
  }

  /** `true` when the record/field was invalidated or its write time is older than `staleTime`. */
  isStale(recordId: RecordId, field: string, staleTime: number | 'infinite'): boolean {
    if (
      this.#staleRecords.has(recordId) ||
      (this.#staleFields.size !== 0 && this.#staleFields.has(fieldKey(recordId, field)))
    ) {
      return true;
    }
    if (staleTime === 'infinite') {
      return false;
    }
    const time = this.getFieldTime(recordId, field);
    return time !== null && this.#clock() - time > staleTime;
  }

  /** Drops every mark and timestamp. */
  clear(): void {
    this.#fieldTimes.clear();
    this.#staleRecords.clear();
    this.#staleFields.clear();
    if (CAP_SNAPSHOT) {
      this.#snapshotTime = null;
      this.#latestBase = null;
    }
  }

  /** Removes every trace of an evicted record. */
  forget(recordId: RecordId): void {
    this.#fieldTimes.delete(recordId);
    this.#staleRecords.delete(recordId);
    const prefix = `${recordId}\u0000`;
    for (const key of this.#staleFields) {
      if (key.startsWith(prefix)) {
        this.#staleFields.delete(key);
      }
    }
  }

  /** The write time hydration stamps on every record (§6.10 rule 5). */
  setSnapshotTime(time: number): void {
    if (CAP_SNAPSHOT) {
      this.#snapshotTime = time;
    }
  }

  /**
   * The snapshot's `fetchedAt`: the hydrated time, the last **base layer** write time, or the clock.
   * Optimistic layers are dropped at serialize time (§6.10 rule 6), so their write times are too.
   */
  fetchedAt(baseLayer?: number): number {
    if (!CAP_SNAPSHOT) {
      return this.#clock();
    }
    if (baseLayer === BASE_LAYER_ID) {
      return this.#snapshotTime ?? this.#latestBase ?? this.#clock();
    }
    let latest: number | null = null;
    for (const fields of this.#fieldTimes.values()) {
      for (const times of fields.values()) {
        for (const entry of times) {
          if (baseLayer !== undefined && entry.layer !== baseLayer) {
            continue;
          }
          if (latest === null || entry.maximum > latest) {
            latest = entry.maximum;
          }
        }
      }
    }
    return this.#snapshotTime ?? latest ?? this.#clock();
  }
}

function fieldKey(recordId: RecordId, field: string): string {
  return `${recordId}\u0000${field}`;
}

/** The one place this package reads a wall clock; every test injects its own instead. */
function systemClock(): number {
  return Date.now();
}
