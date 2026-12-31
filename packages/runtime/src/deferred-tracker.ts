/**
 * Per-client deferred occurrence tracker (FLM-130 Part 2 / FLM-164).
 *
 * Tracks each `@defer` occurrence per `(requestId, path, recordId, wireLabel)` with explicit
 * `'pending' | 'ready' | 'failed'` precedence:
 *
 * - `pending`: an active request announced or is fetching this occurrence and its fields are not yet
 *   cached (a refresh over already-cached fields keeps `'ready'`).
 * - `failed`: the latest request ended without delivering this occurrence (early EOF,
 *   `completed[].errors`, or missing target at `hasNext: false`) and its fields are not cached. If
 *   complete cached data already exists (including from a normalized sibling write), status is
 *   `'ready'` while this occurrence's `errors` still surface.
 * - `ready`: delivered, already complete in cache, skipped (`if: false`), or no deferred request
 *   applies.
 * - Cancellation (`AbortError`) drops in-flight `'pending'` state without marking `'failed'`.
 */
import type {
  Artifact,
  DeferredOccurrenceId,
  DeferredSpec,
  DeferredState,
  DeferredStatus,
  FieldSpec,
  FragmentReference,
  RecordId,
  SubscriptionSelection,
} from './artifact.js';
import type { Cache, CacheLayer } from './cache.js';
import {
  applyValidatedStreamItems,
  chargeBytes,
  chargeString,
  checkLimit,
  failSnapshot,
  resolveSnapshotLimits,
  validateInlineValue,
  type PayloadBudget,
} from './cache/index.js';
import { evaluateKey, isRecord } from './cache/keys.js';
import type { Client, GraphQLResponseError } from './client.js';
import { evaluateValue } from './directives.js';
import { NO_DEFERRED } from './deferred-lite.js';
import { isPending } from './loading.js';
import { readDocument } from './reader.js';
import type { HydrateOptions, SnapshotLimits } from './serialize.js';
import type {
  SerializedDeferredSettlement,
  SerializedStreamListPatch,
  SerializedStreamPatch,
} from './ssr-stream.js';

/** Reactive deferred state for one fragment occurrence (`useFragment().deferred` + `hasNext`). */
export interface FragmentDeferredSnapshot {
  readonly deferred: DeferredState;
  readonly hasNext: boolean;
  readonly errors: readonly GraphQLResponseError[] | null;
}

/** One announced deferred or streamed list occurrence for a streaming or client-mode request. */
export interface DeferredAnnouncement {
  readonly path: readonly (string | number)[];
  readonly recordId: RecordId;
  readonly wireLabel: string;
  readonly sourceLabel?: string;
  readonly ownerFragment?: string;
  readonly parentRequestId?: number;
  readonly kind?: 'fragment' | 'list';
  readonly fieldKey?: string;
  readonly initialCount?: number;
}

/** Serializable record of a deferred or streamed occurrence left pending during SSR. */
export interface SerializedDeferredOccurrence {
  readonly recordId: RecordId;
  readonly label: string;
  readonly wireLabel?: string;
  readonly ownerFragment?: string;
  readonly path: readonly (string | number)[];
  readonly kind?: 'fragment' | 'list';
  readonly fieldKey?: string;
  readonly initialCount?: number;
}

interface OccurrenceEntry {
  readonly requestId: number;
  readonly parentRequestId?: number;
  readonly path: readonly (string | number)[];
  readonly pathKey: string;
  readonly recordId: RecordId;
  readonly wireLabel: string;
  readonly label: string;
  readonly ownerFragment?: string;
  readonly kind: 'fragment' | 'list';
  readonly fieldKey?: string;
  cursor: number;
  state: 'pending' | 'ready' | 'failed';
  errors: readonly GraphQLResponseError[] | null;
  previousCompanion?: OccurrenceEntry | undefined;
  previousLatest?: OccurrenceEntry | undefined;
}

/** Query-level deferred status derived from active or hydrated streaming occurrences. */
export interface QueryDeferredSnapshot {
  readonly deferred: DeferredState;
  readonly hasNext: boolean;
  readonly errors: readonly GraphQLResponseError[] | null;
  readonly hasHydratedPending: boolean;
  readonly pendingLabels: ReadonlySet<string>;
}

/** Listener invoked whenever tracked occurrences transition out of `'pending'` or append `@stream` items. */
export type DeferredSettlementListener = (
  settlements: readonly SerializedDeferredSettlement[],
  hasPending: boolean,
  streamItems: readonly SerializedStreamListPatch[],
) => void;

interface HydratedPendingEntry {
  readonly recordId: RecordId;
  readonly path: readonly (string | number)[];
  readonly pathKey: string;
  readonly label: string;
  readonly wireLabel: string;
  readonly ownerFragment?: string;
  readonly kind: 'fragment' | 'list';
  readonly fieldKey?: string;
}

interface StreamedSettledEntry {
  readonly recordId: RecordId;
  readonly path: readonly (string | number)[];
  readonly pathKey: string;
  readonly label: string;
  readonly wireLabel: string;
  readonly ownerFragment?: string;
  readonly fieldKey?: string;
  readonly status: 'ready' | 'failed';
  readonly errors: readonly GraphQLResponseError[] | null;
}

const IDLE_DEFERRED: FragmentDeferredSnapshot = Object.freeze({
  deferred: NO_DEFERRED,
  hasNext: false,
  errors: null,
});

function pathKeyOf(path: readonly (string | number)[]): string {
  return path.length === 0 ? '' : JSON.stringify(path);
}

function entryKey(
  pathKey: string,
  recordId: RecordId,
  wireLabel: string,
  fieldKey?: string,
): string {
  return `${pathKey}\0${recordId}\0${wireLabel}\0${fieldKey ?? ''}`;
}

function ownerLabelKey(
  recordId: RecordId,
  ownerFragment: string | undefined,
  label: string,
): string {
  return `${recordId}\0${ownerFragment ?? ''}\0${label}`;
}

function hydratedKey(
  recordId: RecordId,
  pathKey: string,
  ownerFragment: string | undefined,
  label: string,
  fieldKey?: string,
): string {
  return `${recordId}\0${pathKey}\0${ownerFragment ?? ''}\0${label}\0${fieldKey ?? ''}`;
}

function companionKey(
  parentRequestId: number,
  pathKey: string,
  recordId: RecordId,
  ownerFragment: string | undefined,
  label: string,
): string {
  return `${String(parentRequestId)}\0${pathKey}\0${recordId}\0${ownerFragment ?? ''}\0${label}`;
}

const MAX_SETTLED_REQUESTS = 32;

/** Per-client deferred occurrence state machine (zero module-level state; SSR-safe). */
export class DeferredOccurrenceTracker {
  #nextRequestId = 0;
  #hydratedReqId: number | undefined;
  readonly #companionByOccurrence = new Map<string, OccurrenceEntry>();
  readonly #byRequest = new Map<number, Map<string, OccurrenceEntry>>();
  readonly #settledEntriesByRequest = new Map<number, Map<string, OccurrenceEntry>>();
  readonly #latestByOwnerLabel = new Map<string, OccurrenceEntry>();
  readonly #hydratedPending = new Map<string, HydratedPendingEntry>();
  readonly #streamedSettled = new Map<string, StreamedSettledEntry>();
  readonly #listeners = new Map<RecordId, Set<() => void>>();
  readonly #queryListeners = new Set<() => void>();
  readonly #settlementListeners = new Set<DeferredSettlementListener>();
  readonly #queryRequestIds = new Map<string, number>();
  readonly #queryLabelErrors = new Map<string, Map<string, Set<string>>>();

  /** Subscribes to server-side deferred occurrence settlements (`deliver` / `fail` / `finish`). */
  onSettlement(listener: DeferredSettlementListener): () => void {
    this.#settlementListeners.add(listener);
    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      this.#settlementListeners.delete(listener);
    };
  }

  /** Subscribes to client-side streamed SSR settlement updates (including errors-only failures). */
  subscribeStreamed(listener: () => void): () => void {
    this.#queryListeners.add(listener);
    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      this.#queryListeners.delete(listener);
    };
  }

  /** `true` while any in-flight request still has an unsettled `'pending'` occurrence. */
  hasPending(): boolean {
    for (const map of this.#byRequest.values()) {
      for (const entry of map.values()) {
        if (entry.state === 'pending') {
          return true;
        }
      }
    }
    return false;
  }

  /** Allocates a client-unique monotonic request id for occurrence identity. */
  allocateRequestId(): number {
    return ++this.#nextRequestId;
  }

  /** Returns the active hydration request id while SSR-pending occurrences await resolution. */
  hydratedRequestId(): number | undefined {
    return this.#hydratedPending.size === 0 ? undefined : this.#hydratedReqId;
  }

  announce(requestId: number, announcements: readonly DeferredAnnouncement[]): void {
    if (announcements.length === 0) {
      return;
    }
    let map = this.#byRequest.get(requestId);
    if (map === undefined) {
      map = new Map();
      this.#byRequest.set(requestId, map);
    }
    const affected = new Set<RecordId>();
    for (const item of announcements) {
      const label = item.sourceLabel ?? item.wireLabel;
      const pk = pathKeyOf(item.path);
      const key = entryKey(pk, item.recordId, item.wireLabel, item.fieldKey);
      if (map.has(key)) {
        continue;
      }
      const entry: OccurrenceEntry = {
        requestId,
        ...(item.parentRequestId === undefined ? {} : { parentRequestId: item.parentRequestId }),
        path: [...item.path],
        pathKey: pk,
        recordId: item.recordId,
        wireLabel: item.wireLabel,
        label,
        ...(item.ownerFragment === undefined ? {} : { ownerFragment: item.ownerFragment }),
        kind: item.kind ?? 'fragment',
        ...(item.fieldKey === undefined ? {} : { fieldKey: item.fieldKey }),
        cursor: item.initialCount ?? 0,
        state: 'pending',
        errors: null,
      };
      if (item.parentRequestId !== undefined) {
        const cKey = companionKey(
          item.parentRequestId,
          pk,
          item.recordId,
          item.ownerFragment,
          label,
        );
        const prevCompanion = this.#companionByOccurrence.get(cKey);
        if (prevCompanion !== undefined && prevCompanion.state !== 'pending') {
          entry.previousCompanion = prevCompanion;
        }
        this.#companionByOccurrence.set(cKey, entry);
      }
      map.set(key, entry);
      const olKey = ownerLabelKey(item.recordId, item.ownerFragment, label);
      const prev = this.#latestByOwnerLabel.get(olKey);
      if (prev === undefined || requestId >= prev.requestId) {
        if (prev !== undefined && prev.state !== 'pending') {
          entry.previousLatest = prev;
        }
        this.#latestByOwnerLabel.set(olKey, entry);
      }
      affected.add(item.recordId);
    }
    this.#notify(affected);
  }

  /** Marks matching occurrence(s) delivered (`ready`) and clears their errors. */
  deliver(
    requestId: number,
    path: readonly (string | number)[],
    recordId: RecordId | undefined,
    wireLabel: string | undefined,
  ): void {
    const entries = this.#matchingEntries(requestId, path, recordId, wireLabel);
    if (entries.length === 0) {
      return;
    }
    const affected = new Set<RecordId>();
    const settled: SerializedDeferredSettlement[] = [];
    for (const entry of entries) {
      const wasPending = entry.state === 'pending';
      entry.state = 'ready';
      entry.errors = null;
      entry.previousCompanion = undefined;
      entry.previousLatest = undefined;
      this.#clearHydratedMatch(entry);
      affected.add(entry.recordId);
      if (wasPending) {
        settled.push(toSettlement(entry, 'ready', null));
      }
    }
    this.#notify(affected);
    if (settled.length > 0) {
      this.#emitSettlements(settled);
    }
  }

  /** Marks matching occurrence(s) failed while preserving their occurrence-scoped errors. */
  fail(
    requestId: number,
    path: readonly (string | number)[],
    recordId: RecordId | undefined,
    wireLabel: string | undefined,
    errors: readonly GraphQLResponseError[] | undefined,
  ): void {
    const entries = this.#matchingEntries(requestId, path, recordId, wireLabel);
    if (entries.length === 0) {
      return;
    }
    const frozenErrors =
      errors === undefined || errors.length === 0 ? null : Object.freeze([...errors]);
    const affected = new Set<RecordId>();
    const settled: SerializedDeferredSettlement[] = [];
    for (const entry of entries) {
      const wasPending = entry.state === 'pending';
      entry.state = 'failed';
      entry.errors = frozenErrors;
      entry.previousCompanion = undefined;
      entry.previousLatest = undefined;
      this.#clearHydratedMatch(entry);
      affected.add(entry.recordId);
      if (wasPending) {
        settled.push(toSettlement(entry, 'failed', frozenErrors));
      }
    }
    this.#notify(affected);
    if (settled.length > 0) {
      this.#emitSettlements(settled);
    }
  }

  /** Cancels in-flight pending occurrences for `requestId` without marking them `failed`. */
  cancel(requestId: number): void {
    const map = this.#byRequest.get(requestId);
    if (map === undefined) {
      return;
    }
    this.#byRequest.delete(requestId);
    const affected = new Set<RecordId>();
    const settled = new Map<string, OccurrenceEntry>();
    for (const [key, entry] of map) {
      if (entry.state !== 'pending') {
        settled.set(key, entry);
        continue;
      }
      const olKey = ownerLabelKey(entry.recordId, entry.ownerFragment, entry.label);
      if (this.#latestByOwnerLabel.get(olKey) === entry) {
        if (entry.previousLatest !== undefined) {
          this.#latestByOwnerLabel.set(olKey, entry.previousLatest);
        } else {
          this.#latestByOwnerLabel.delete(olKey);
        }
      }
      if (entry.parentRequestId !== undefined) {
        const cKey = companionKey(
          entry.parentRequestId,
          entry.pathKey,
          entry.recordId,
          entry.ownerFragment,
          entry.label,
        );
        if (this.#companionByOccurrence.get(cKey) === entry) {
          if (entry.previousCompanion !== undefined) {
            this.#companionByOccurrence.set(cKey, entry.previousCompanion);
          } else {
            this.#companionByOccurrence.delete(cKey);
          }
        }
      }
      entry.previousCompanion = undefined;
      entry.previousLatest = undefined;
      affected.add(entry.recordId);
    }
    if (settled.size > 0) {
      this.#recordSettledRequest(requestId, settled);
    }
    this.#notify(affected);
    if (affected.size > 0 && !this.hasPending()) {
      this.#emitSettlements([]);
    }
  }

  /**
   * `true` when matching occurrences for `requestId` exist and every one has already reached a
   * terminal state (`'ready'` or `'failed'`).
   */
  isSettled(
    requestId: number,
    path: readonly (string | number)[],
    recordId: RecordId | undefined,
    wireLabel: string | undefined,
    fieldKey?: string,
  ): boolean {
    const entries = this.#matchingEntries(requestId, path, recordId, wireLabel, fieldKey);
    return entries.length > 0 && entries.every((entry) => entry.state !== 'pending');
  }

  /**
   * Advances an in-flight `@stream` list occurrence cursor, emits its incremental
   * {@link SerializedStreamListPatch} to SSR stream listeners, and settles the occurrence when
   * `chunk.done` or `chunk.failed` is set.
   */
  appendListChunk(
    requestId: number,
    chunk: {
      readonly path: readonly (string | number)[];
      readonly recordId: RecordId | undefined;
      readonly wireLabel: string | undefined;
      readonly fieldKey: string;
      readonly index: number;
      readonly storage: 'links' | 'values';
      readonly items: readonly unknown[];
      readonly done: boolean;
      readonly failed?: boolean;
      readonly errors?: readonly GraphQLResponseError[];
    },
  ): void {
    const entries = this.#matchingEntries(
      requestId,
      chunk.path,
      chunk.recordId,
      chunk.wireLabel,
      chunk.fieldKey,
    );
    if (entries.length === 0) {
      return;
    }
    const frozenErrors =
      chunk.errors === undefined || chunk.errors.length === 0
        ? null
        : Object.freeze([...chunk.errors]);
    const affected = new Set<RecordId>();
    const settled: SerializedDeferredSettlement[] = [];
    const listPatches: SerializedStreamListPatch[] = [];
    for (const entry of entries) {
      if (entry.state !== 'pending') {
        continue;
      }
      entry.cursor = Math.max(entry.cursor, chunk.index + chunk.items.length);
      listPatches.push({
        recordId: entry.recordId,
        fieldKey: chunk.fieldKey,
        path: [...entry.path],
        label: entry.label,
        ...(entry.wireLabel === entry.label ? {} : { wireLabel: entry.wireLabel }),
        ...(entry.ownerFragment === undefined ? {} : { ownerFragment: entry.ownerFragment }),
        index: chunk.index,
        storage: chunk.storage,
        items: [...chunk.items],
        done: chunk.done || chunk.failed === true,
        ...(frozenErrors === null ? {} : { errors: frozenErrors }),
      });
      if (chunk.failed === true) {
        entry.state = 'failed';
        entry.errors = frozenErrors;
        entry.previousCompanion = undefined;
        entry.previousLatest = undefined;
        this.#clearHydratedMatch(entry);
        settled.push(toSettlement(entry, 'failed', frozenErrors));
      } else if (chunk.done) {
        entry.state = 'ready';
        entry.errors = frozenErrors;
        entry.previousCompanion = undefined;
        entry.previousLatest = undefined;
        this.#clearHydratedMatch(entry);
        settled.push(toSettlement(entry, 'ready', frozenErrors));
      }
      affected.add(entry.recordId);
    }
    this.#notify(affected);
    if (settled.length > 0 || listPatches.length > 0) {
      this.#emitSettlements(settled, listPatches);
    }
  }

  /** Transitions any remaining undelivered `pending` occurrences of `requestId` to `failed` (or `ready` for cleanly ended `@stream` lists). */
  finish(
    requestId: number,
    errors?: readonly GraphQLResponseError[],
    options?: { readonly cleanStreamEnd?: boolean },
  ): void {
    const map = this.#byRequest.get(requestId);
    if (map === undefined) {
      return;
    }
    this.#byRequest.delete(requestId);
    const frozenErrors =
      errors === undefined || errors.length === 0 ? null : Object.freeze([...errors]);
    const cleanEnd = options?.cleanStreamEnd === true;
    const affected = new Set<RecordId>();
    const settled: SerializedDeferredSettlement[] = [];
    for (const entry of map.values()) {
      if (entry.state !== 'pending') {
        continue;
      }
      if (entry.kind === 'list' && cleanEnd) {
        entry.state = 'ready';
        entry.previousCompanion = undefined;
        entry.previousLatest = undefined;
        this.#clearHydratedMatch(entry);
        affected.add(entry.recordId);
        settled.push(toSettlement(entry, 'ready', entry.errors));
        continue;
      }
      entry.state = 'failed';
      if (entry.errors === null && frozenErrors !== null) {
        entry.errors = frozenErrors;
      }
      entry.previousCompanion = undefined;
      entry.previousLatest = undefined;
      this.#clearHydratedMatch(entry);
      affected.add(entry.recordId);
      settled.push(toSettlement(entry, 'failed', entry.errors));
    }
    this.#recordSettledRequest(requestId, map);
    this.#notify(affected);
    if (settled.length > 0 || !this.hasPending()) {
      this.#emitSettlements(settled);
    }
  }

  /** Evaluates the current deferred state, `hasNext`, and occurrence errors for a fragment. */
  statusForFragment(
    cache: Cache,
    artifact: Artifact,
    reference: FragmentReference | null | undefined,
  ): FragmentDeferredSnapshot {
    const specs = artifact.deferred;
    if (
      specs === undefined ||
      specs.length === 0 ||
      reference === null ||
      reference === undefined
    ) {
      return IDLE_DEFERRED;
    }
    const deferred: Record<string, DeferredStatus> = {};
    let hasNext = false;
    let errors: GraphQLResponseError[] | null = null;
    const seenErrors = new Set<string>();

    for (const spec of specs) {
      if (spec.if !== undefined && evaluateValue(spec.if, reference.variables) === false) {
        deferred[spec.label] = 'ready';
        continue;
      }
      const present =
        spec.kind === 'list'
          ? false
          : fragmentDeferredFieldsPresent(cache, artifact, reference, spec);
      const entry = this.#lookupOccurrence(
        reference.deferredOccurrence,
        reference.parent,
        spec,
        artifact.name,
      );

      const streamed = this.#lookupStreamed(
        reference.deferredOccurrence,
        reference.parent,
        spec,
        artifact.name,
      );

      if (present) {
        deferred[spec.label] = 'ready';
        if (entry?.state === 'failed' && entry.errors !== null) {
          errors = appendUniqueErrors(errors, seenErrors, entry.errors);
        } else if (streamed?.status === 'failed' && streamed.errors !== null) {
          errors = appendUniqueErrors(errors, seenErrors, streamed.errors);
        }
        continue;
      }
      if (entry !== undefined && entry.state === 'pending') {
        deferred[spec.label] = 'pending';
        hasNext = true;
        continue;
      }
      if (entry !== undefined && entry.state === 'failed') {
        deferred[spec.label] = 'failed';
        if (entry.errors !== null) {
          errors = appendUniqueErrors(errors, seenErrors, entry.errors);
        }
        continue;
      }
      if (streamed !== undefined) {
        deferred[spec.label] = streamed.status;
        if (streamed.status === 'failed' && streamed.errors !== null) {
          errors = appendUniqueErrors(errors, seenErrors, streamed.errors);
        }
        continue;
      }
      if (
        spec.client === true ||
        this.#isHydratedPending(reference.deferredOccurrence, reference.parent, spec, artifact.name)
      ) {
        deferred[spec.label] = 'pending';
        hasNext = true;
        continue;
      }
      deferred[spec.label] = 'ready';
    }

    return Object.freeze({
      deferred: Object.freeze(deferred),
      hasNext,
      errors: errors === null ? null : Object.freeze(errors),
    });
  }

  subscribe(recordId: RecordId, listener: () => void): () => void {
    let bucket = this.#listeners.get(recordId);
    if (bucket === undefined) {
      bucket = new Set();
      this.#listeners.set(recordId, bucket);
    }
    bucket.add(listener);
    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      const current = this.#listeners.get(recordId);
      if (current === undefined) {
        return;
      }
      current.delete(listener);
      if (current.size === 0) {
        this.#listeners.delete(recordId);
      }
    };
  }

  /** Serializes still-pending deferred and `@stream` occurrences for SSR hydration. */
  serializePending(): readonly SerializedDeferredOccurrence[] {
    const out: SerializedDeferredOccurrence[] = [];
    for (const map of this.#byRequest.values()) {
      for (const entry of map.values()) {
        if (entry.state === 'pending') {
          out.push({
            recordId: entry.recordId,
            label: entry.label,
            ...(entry.wireLabel === entry.label ? {} : { wireLabel: entry.wireLabel }),
            ...(entry.ownerFragment === undefined ? {} : { ownerFragment: entry.ownerFragment }),
            path: [...entry.path],
            ...(entry.kind === 'list'
              ? {
                  kind: 'list' as const,
                  ...(entry.fieldKey === undefined ? {} : { fieldKey: entry.fieldKey }),
                  initialCount: entry.cursor,
                }
              : {}),
          });
        }
      }
    }
    return out;
  }

  /** Restores SSR-pending deferred and `@stream` occurrences before the browser renders. */
  hydratePending(entries: readonly SerializedDeferredOccurrence[] | undefined): void {
    if (entries === undefined || entries.length === 0) {
      return;
    }
    const affected = new Set<RecordId>();
    for (const entry of entries) {
      if (
        typeof entry !== 'object' ||
        entry === null ||
        typeof entry.recordId !== 'string' ||
        typeof entry.label !== 'string' ||
        !Array.isArray(entry.path)
      ) {
        continue;
      }
      const pk = pathKeyOf(entry.path);
      const wireLabel = entry.wireLabel ?? entry.label;
      const fieldKey = typeof entry.fieldKey === 'string' ? entry.fieldKey : undefined;
      const key = hydratedKey(entry.recordId, pk, entry.ownerFragment, entry.label, fieldKey);
      const kind = entry.kind === 'list' ? 'list' : 'fragment';
      this.#hydratedPending.set(key, {
        recordId: entry.recordId,
        path: [...entry.path],
        pathKey: pk,
        label: entry.label,
        wireLabel,
        ...(entry.ownerFragment === undefined ? {} : { ownerFragment: entry.ownerFragment }),
        kind,
        ...(fieldKey === undefined ? {} : { fieldKey }),
      });
      affected.add(entry.recordId);
    }
    if (this.#hydratedPending.size > 0 && this.#hydratedReqId === undefined) {
      this.#hydratedReqId = this.allocateRequestId();
    }
    this.#notify(affected);
  }

  /** Applies streamed SSR deferred settlements on the browser after hydration. */
  applyStreamedSettlements(
    settlements: readonly SerializedDeferredSettlement[],
    hasNext: boolean,
  ): void {
    const affected = new Set<RecordId>();
    for (const settlement of settlements) {
      const pk = pathKeyOf(settlement.path);
      const wireLabel = settlement.wireLabel ?? settlement.label;
      const errors =
        settlement.errors === undefined || settlement.errors.length === 0
          ? null
          : Object.freeze([...settlement.errors]);
      const key = hydratedKey(
        settlement.recordId,
        pk,
        settlement.ownerFragment,
        settlement.label,
        settlement.fieldKey,
      );
      this.#hydratedPending.delete(key);
      this.#hydratedPending.delete(
        hydratedKey(settlement.recordId, pk, undefined, settlement.label, settlement.fieldKey),
      );
      this.#streamedSettled.set(key, {
        recordId: settlement.recordId,
        path: [...settlement.path],
        pathKey: pk,
        label: settlement.label,
        wireLabel,
        ...(settlement.ownerFragment === undefined
          ? {}
          : { ownerFragment: settlement.ownerFragment }),
        ...(settlement.fieldKey === undefined ? {} : { fieldKey: settlement.fieldKey }),
        status: settlement.status,
        errors,
      });
      affected.add(settlement.recordId);
    }
    if (!hasNext && this.#hydratedPending.size > 0) {
      for (const [key, entry] of this.#hydratedPending) {
        this.#streamedSettled.set(key, {
          recordId: entry.recordId,
          path: [...entry.path],
          pathKey: entry.pathKey,
          label: entry.label,
          wireLabel: entry.wireLabel,
          ...(entry.ownerFragment === undefined ? {} : { ownerFragment: entry.ownerFragment }),
          ...(entry.fieldKey === undefined ? {} : { fieldKey: entry.fieldKey }),
          status: 'failed',
          errors: null,
        });
        affected.add(entry.recordId);
      }
      this.#hydratedPending.clear();
    }
    if (this.#hydratedPending.size === 0) {
      this.#hydratedReqId = undefined;
    }
    this.#notify(affected);
    this.#notifyQueryListeners();
  }

  /**
   * Evaluates query-level deferred state from active server requests or hydrated/streamed SSR
   * occurrences. Returns `null` when no active or streamed deferred state applies to `artifact`.
   */
  statusForQuery(
    cache: Cache,
    artifact: Artifact,
    variables: Readonly<Record<string, unknown>>,
    queryKey?: string,
  ): QueryDeferredSnapshot | null {
    const specs = artifact.deferred;
    if (specs === undefined || specs.length === 0) {
      return null;
    }
    const activeRequestId =
      queryKey === undefined ? undefined : this.#queryRequestIds.get(queryKey);
    const activeMap =
      activeRequestId === undefined ? undefined : this.#byRequest.get(activeRequestId);
    if (
      activeMap === undefined &&
      this.#byRequest.size === 0 &&
      this.#hydratedPending.size === 0 &&
      this.#streamedSettled.size === 0
    ) {
      return null;
    }

    const deferred: Record<string, DeferredStatus> = {};
    const pendingLabels = new Set<string>();
    let hasNext = false;
    let hasHydratedPending = false;
    let matchedAny = false;
    let errors: GraphQLResponseError[] | null = null;
    const seenErrors = new Set<string>();

    for (const spec of specs) {
      if (spec.if !== undefined && evaluateValue(spec.if, variables) === false) {
        deferred[spec.label] = 'ready';
        continue;
      }
      const sourceLabel = spec.sourceLabel ?? spec.label;
      const targetPath = spec.kind === 'list' ? spec.path.slice(0, -1) : spec.path;
      const targetRecords = resolveQueryTargetRecords(cache, artifact, targetPath, variables);
      const specFieldKey =
        spec.kind === 'list' ? resolveListFieldKey(artifact, spec.path, variables) : undefined;

      const activeEntries =
        activeMap !== undefined
          ? matchEntriesForQuery(
              activeMap,
              spec.path,
              targetRecords,
              spec.label,
              sourceLabel,
              spec.ownerFragment,
              specFieldKey,
            )
          : spec.kind === 'list'
            ? [...this.#byRequest.values()].flatMap((map) =>
                matchEntriesForQuery(
                  map,
                  spec.path,
                  targetRecords,
                  spec.label,
                  sourceLabel,
                  spec.ownerFragment,
                  specFieldKey,
                ),
              )
            : [];
      if (activeEntries.length > 0) {
        matchedAny = true;
        const anyPending = activeEntries.some((entry) => entry.state === 'pending');
        const failedEntries = activeEntries.filter((entry) => entry.state === 'failed');
        if (anyPending) {
          deferred[spec.label] = 'pending';
          hasNext = true;
          pendingLabels.add(spec.label);
        } else if (failedEntries.length > 0) {
          deferred[spec.label] = 'failed';
          for (const entry of failedEntries) {
            if (entry.errors !== null) {
              errors = appendUniqueErrors(errors, seenErrors, entry.errors);
            }
          }
        } else {
          deferred[spec.label] = 'ready';
        }
        continue;
      }

      const hydratedCount = matchEntriesForQuery(
        this.#hydratedPending,
        spec.path,
        targetRecords,
        spec.label,
        sourceLabel,
        spec.ownerFragment,
        specFieldKey,
      ).length;
      const streamedMatches = matchEntriesForQuery(
        this.#streamedSettled,
        spec.path,
        targetRecords,
        spec.label,
        sourceLabel,
        spec.ownerFragment,
        specFieldKey,
      );
      if (hydratedCount > 0) {
        matchedAny = true;
        deferred[spec.label] = 'pending';
        hasNext = true;
        hasHydratedPending = true;
        pendingLabels.add(spec.label);
        for (const entry of streamedMatches) {
          if (entry.status === 'failed' && entry.errors !== null) {
            errors = appendUniqueErrors(errors, seenErrors, entry.errors);
          }
        }
        continue;
      }

      if (streamedMatches.length > 0) {
        matchedAny = true;
        const failedMatches = streamedMatches.filter((entry) => entry.status === 'failed');
        if (failedMatches.length > 0) {
          deferred[spec.label] = 'failed';
          for (const entry of failedMatches) {
            if (entry.errors !== null) {
              errors = appendUniqueErrors(errors, seenErrors, entry.errors);
            }
          }
        } else {
          deferred[spec.label] = 'ready';
        }
        continue;
      }

      deferred[spec.label] = 'ready';
    }

    if (!matchedAny) {
      return null;
    }
    return Object.freeze({
      deferred: Object.freeze(deferred),
      hasNext,
      errors: errors === null ? null : Object.freeze(errors),
      hasHydratedPending,
      pendingLabels,
    });
  }

  /** Clears all occurrence tracking on `cache.clearData()` or client disposal. */
  clear(): void {
    const affected = new Set<RecordId>(this.#listeners.keys());
    const hadPending = this.hasPending();
    this.#hydratedReqId = undefined;
    this.#companionByOccurrence.clear();
    this.#byRequest.clear();
    this.#settledEntriesByRequest.clear();
    this.#latestByOwnerLabel.clear();
    this.#hydratedPending.clear();
    this.#streamedSettled.clear();
    this.#queryRequestIds.clear();
    this.#queryLabelErrors.clear();
    this.#notify(affected);
    this.#notifyQueryListeners();
    if (hadPending) {
      this.#emitSettlements([]);
    }
  }

  /** Associates a query cache key with its latest active `deferredRequestId`. */
  setQueryRequestId(queryKey: string, requestId: number): void {
    this.#queryRequestIds.set(queryKey, requestId);
  }

  /** Returns the latest `deferredRequestId` associated with `queryKey`, if any. */
  queryRequestId(queryKey: string): number | undefined {
    return this.#queryRequestIds.get(queryKey);
  }

  /** Resets per-label error ownership for a fresh query execution. */
  resetQueryLabels(queryKey: string): void {
    this.#queryLabelErrors.delete(queryKey);
  }

  /** Records GraphQL/transport error keys attributed to `label` on `queryKey`. */
  recordQueryLabelErrors(
    queryKey: string,
    label: string,
    errors: readonly GraphQLResponseError[] | undefined,
  ): void {
    if (errors === undefined || errors.length === 0) {
      return;
    }
    let byLabel = this.#queryLabelErrors.get(queryKey);
    if (byLabel === undefined) {
      byLabel = new Map();
      this.#queryLabelErrors.set(queryKey, byLabel);
    }
    let bucket = byLabel.get(label);
    if (bucket === undefined) {
      bucket = new Set();
      byLabel.set(label, bucket);
    }
    for (const error of errors) {
      bucket.add(errorSignature(error));
    }
  }

  /**
   * Replaces errors owned exclusively by `label` on `queryKey` with `nextErrors`, preserving
   * sibling label errors and unscoped query errors.
   */
  replaceQueryLabelErrors(
    queryKey: string,
    label: string,
    currentErrors: readonly GraphQLResponseError[] | null,
    nextErrors: readonly GraphQLResponseError[] | undefined,
    target?: {
      readonly recordIds: ReadonlySet<RecordId>;
      readonly path: readonly string[];
      readonly ownerFragment?: string;
      readonly status: 'ready' | 'failed';
    },
  ): readonly GraphQLResponseError[] | null {
    const byLabel = this.#queryLabelErrors.get(queryKey);
    const owned = new Set<string>(byLabel?.get(label));
    const siblingOwned = new Set<string>();
    if (byLabel !== undefined) {
      for (const [otherLabel, keys] of byLabel) {
        if (otherLabel === label) {
          continue;
        }
        for (const key of keys) {
          siblingOwned.add(key);
        }
      }
    }
    const matchedStreamedKeys: string[] = [];
    if (target !== undefined) {
      for (const [key, entry] of this.#streamedSettled) {
        if (!target.recordIds.has(entry.recordId)) {
          continue;
        }
        const sameOwner =
          (entry.label === label || entry.wireLabel === label) &&
          matchesDeferredPath(entry.path, target.path) &&
          entry.ownerFragment === target.ownerFragment;
        if (sameOwner) {
          matchedStreamedKeys.push(key);
        }
        if (entry.errors === null) {
          continue;
        }
        const bucket = sameOwner ? owned : siblingOwned;
        for (const error of entry.errors) {
          bucket.add(errorSignature(error));
        }
      }
    }
    const kept: GraphQLResponseError[] = [];
    const seen = new Set<string>();
    for (const error of currentErrors ?? []) {
      const sig = errorSignature(error);
      if (owned.has(sig) && !siblingOwned.has(sig)) {
        continue;
      }
      if (!seen.has(sig)) {
        seen.add(sig);
        kept.push(error);
      }
    }
    if (byLabel !== undefined) {
      byLabel.delete(label);
    }
    const updatedErrors =
      nextErrors !== undefined && nextErrors.length > 0 ? Object.freeze([...nextErrors]) : null;
    if (target !== undefined) {
      for (const key of matchedStreamedKeys) {
        const entry = this.#streamedSettled.get(key);
        if (entry === undefined) {
          continue;
        }
        this.#streamedSettled.set(key, {
          ...entry,
          status: target.status,
          errors: updatedErrors,
        });
      }
    }
    if (updatedErrors !== null) {
      this.recordQueryLabelErrors(queryKey, label, updatedErrors);
      for (const error of updatedErrors) {
        const sig = errorSignature(error);
        if (!seen.has(sig)) {
          seen.add(sig);
          kept.push(error);
        }
      }
    }
    return kept.length === 0 ? null : kept;
  }

  /** `true` when an in-flight request is already tracking `(recordId, label)` for `ownerFragment`. */
  isPending(
    recordId: RecordId,
    label: string,
    ownerFragment?: string,
    path?: readonly (string | number)[],
    parentRequestId?: number,
  ): boolean {
    const pk = path === undefined ? undefined : pathKeyOf(path);
    for (const map of this.#byRequest.values()) {
      for (const entry of map.values()) {
        if (
          entry.state === 'pending' &&
          entry.recordId === recordId &&
          entry.label === label &&
          (entry.ownerFragment === undefined ||
            ownerFragment === undefined ||
            entry.ownerFragment === ownerFragment) &&
          (pk === undefined || entry.pathKey === pk) &&
          (parentRequestId === undefined ||
            entry.parentRequestId === parentRequestId ||
            entry.requestId === parentRequestId)
        ) {
          return true;
        }
      }
    }
    return false;
  }

  #lookupOccurrence(
    occurrence: DeferredOccurrenceId | undefined,
    recordId: RecordId,
    spec: DeferredSpec,
    ownerFragment: string,
  ): OccurrenceEntry | undefined {
    const label = spec.sourceLabel ?? spec.label;
    if (occurrence !== undefined) {
      const fullPath =
        spec.path.length === 0 ? occurrence.path : [...occurrence.path, ...spec.path];
      const pk = pathKeyOf(fullPath);
      const map =
        this.#byRequest.get(occurrence.requestId) ??
        this.#settledEntriesByRequest.get(occurrence.requestId);
      let directMatch: OccurrenceEntry | undefined;
      if (map !== undefined) {
        const direct = map.get(entryKey(pk, recordId, spec.label));
        if (
          direct !== undefined &&
          (direct.ownerFragment === undefined || direct.ownerFragment === ownerFragment)
        ) {
          directMatch = direct;
        } else {
          for (const candidate of map.values()) {
            if (
              candidate.pathKey === pk &&
              candidate.recordId === recordId &&
              candidate.label === label &&
              (candidate.ownerFragment === undefined || candidate.ownerFragment === ownerFragment)
            ) {
              directMatch = candidate;
              break;
            }
          }
        }
      }
      const companionMatch =
        this.#companionByOccurrence.get(
          companionKey(occurrence.requestId, pk, recordId, ownerFragment, label),
        ) ??
        this.#companionByOccurrence.get(
          companionKey(occurrence.requestId, pk, recordId, undefined, label),
        );
      if (companionMatch !== undefined && directMatch !== undefined) {
        return companionMatch.requestId >= directMatch.requestId ? companionMatch : directMatch;
      }
      return companionMatch ?? directMatch;
    }
    return (
      this.#latestByOwnerLabel.get(ownerLabelKey(recordId, ownerFragment, label)) ??
      this.#latestByOwnerLabel.get(ownerLabelKey(recordId, undefined, label))
    );
  }

  #isHydratedPending(
    occurrence: DeferredOccurrenceId | undefined,
    recordId: RecordId,
    spec: DeferredSpec,
    ownerFragment: string,
  ): boolean {
    return (
      lookupOccurrenceMap(this.#hydratedPending, occurrence, recordId, spec, ownerFragment) !==
      undefined
    );
  }

  #lookupStreamed(
    occurrence: DeferredOccurrenceId | undefined,
    recordId: RecordId,
    spec: DeferredSpec,
    ownerFragment: string,
  ): StreamedSettledEntry | undefined {
    return lookupOccurrenceMap(this.#streamedSettled, occurrence, recordId, spec, ownerFragment);
  }

  #clearHydratedMatch(entry: OccurrenceEntry): void {
    const exact = hydratedKey(
      entry.recordId,
      entry.pathKey,
      entry.ownerFragment,
      entry.label,
      entry.fieldKey,
    );
    const unscoped = hydratedKey(
      entry.recordId,
      entry.pathKey,
      undefined,
      entry.label,
      entry.fieldKey,
    );
    this.#hydratedPending.delete(exact);
    this.#hydratedPending.delete(unscoped);
    this.#streamedSettled.delete(exact);
    this.#streamedSettled.delete(unscoped);
    if (this.#hydratedPending.size === 0) {
      this.#hydratedReqId = undefined;
    }
  }

  #recordSettledRequest(requestId: number, entries: Map<string, OccurrenceEntry>): void {
    this.#settledEntriesByRequest.set(requestId, entries);
    while (this.#settledEntriesByRequest.size > MAX_SETTLED_REQUESTS) {
      const oldestId = this.#settledEntriesByRequest.keys().next().value;
      if (oldestId === undefined) {
        break;
      }
      const oldestEntries = this.#settledEntriesByRequest.get(oldestId);
      this.#settledEntriesByRequest.delete(oldestId);
      if (oldestEntries === undefined) {
        continue;
      }
      for (const entry of oldestEntries.values()) {
        const olKey = ownerLabelKey(entry.recordId, entry.ownerFragment, entry.label);
        if (this.#latestByOwnerLabel.get(olKey) === entry) {
          this.#latestByOwnerLabel.delete(olKey);
        }
        if (entry.parentRequestId !== undefined) {
          const cKey = companionKey(
            entry.parentRequestId,
            entry.pathKey,
            entry.recordId,
            entry.ownerFragment,
            entry.label,
          );
          if (this.#companionByOccurrence.get(cKey) === entry) {
            this.#companionByOccurrence.delete(cKey);
          }
        }
      }
    }
  }

  #matchingEntries(
    requestId: number,
    path: readonly (string | number)[],
    recordId: RecordId | undefined,
    wireLabel: string | undefined,
    fieldKey?: string,
  ): OccurrenceEntry[] {
    const map = this.#byRequest.get(requestId);
    if (map === undefined) {
      return [];
    }
    const pk = pathKeyOf(path);
    if (recordId !== undefined && wireLabel !== undefined) {
      const exact = map.get(entryKey(pk, recordId, wireLabel, fieldKey));
      if (exact !== undefined) {
        return [exact];
      }
      if (fieldKey !== undefined) {
        const withoutField = map.get(entryKey(pk, recordId, wireLabel));
        if (withoutField !== undefined) {
          return [withoutField];
        }
      }
    }
    const matched: OccurrenceEntry[] = [];
    for (const entry of map.values()) {
      if (wireLabel !== undefined && entry.wireLabel !== wireLabel) {
        continue;
      }
      if (recordId !== undefined && entry.recordId !== recordId) {
        continue;
      }
      if (fieldKey !== undefined && entry.fieldKey !== undefined && entry.fieldKey !== fieldKey) {
        continue;
      }
      if (entry.pathKey === pk) {
        matched.push(entry);
      }
    }
    return matched;
  }

  #notify(records: Iterable<RecordId>): void {
    for (const recordId of records) {
      const bucket = this.#listeners.get(recordId);
      if (bucket === undefined || bucket.size === 0) {
        continue;
      }
      for (const listener of Array.from(bucket)) {
        listener();
      }
    }
  }

  #notifyQueryListeners(): void {
    for (const listener of Array.from(this.#queryListeners)) {
      listener();
    }
  }

  /** `true` when removing fields/fragments under `pendingLabels` leaves a complete cached read. */
  isCoveredByPendingDeferred(
    cache: Cache,
    artifact: Artifact,
    variables: Readonly<Record<string, unknown>>,
    pendingLabels: ReadonlySet<string>,
    layer: CacheLayer | undefined,
  ): boolean {
    if (pendingLabels.size === 0) {
      return false;
    }
    const pruned = pruneDeferredSelection(artifact.selection, pendingLabels);
    const check = readDocument<unknown>(
      cache,
      { ...artifact, selection: pruned },
      variables,
      layer === undefined ? undefined : { layer },
    );
    return check.hasData && !check.fetchPartial && !check.stale;
  }

  /** Applies a validated streaming SSR patch to `client` and settles tracked occurrences. */
  applyStreamPatch(
    client: Client,
    patch: SerializedStreamPatch,
    options: Omit<HydrateOptions, 'merge'> | undefined,
  ): void {
    const hasStreamItems = patch.streamItems !== undefined && patch.streamItems.length > 0;
    const hasCacheDelta =
      patch.records !== undefined ||
      patch.links !== undefined ||
      patch.lists !== undefined ||
      patch.pages !== undefined ||
      hasStreamItems;
    const preExistingLists: (readonly [string, string])[] = [];
    if (patch.pendingDeferred !== undefined && patch.pendingDeferred.length > 0) {
      const base = client.cache.storage.baseLayer();
      for (const entry of patch.pendingDeferred) {
        if (
          entry.kind === 'list' &&
          typeof entry.recordId === 'string' &&
          typeof entry.fieldKey === 'string' &&
          client.cache.storage.has(entry.recordId, entry.fieldKey, base)
        ) {
          preExistingLists.push([entry.recordId, entry.fieldKey]);
        }
      }
    }
    if (hasCacheDelta) {
      client.cache.applyStreamDelta(
        {
          ...(patch.records === undefined ? {} : { records: patch.records }),
          ...(patch.links === undefined ? {} : { links: patch.links }),
          ...(patch.lists === undefined ? {} : { lists: patch.lists }),
          ...(patch.pages === undefined ? {} : { pages: patch.pages }),
          ...(patch.fetchedAt === undefined ? {} : { fetchedAt: patch.fetchedAt }),
        },
        options,
      );
      if (hasStreamItems && patch.streamItems !== undefined) {
        applyStreamListPatches(client.cache, patch.streamItems, options?.limits);
      }
    }
    if (patch.pendingDeferred !== undefined && patch.pendingDeferred.length > 0) {
      for (const [recordId, fieldKey] of preExistingLists) {
        client.cache.trackSsrStreamList(recordId, fieldKey, { browserOwned: true });
      }
      client.hydratePendingDeferred(patch.pendingDeferred);
    }
    this.applyStreamedSettlements(patch.deferred, patch.hasNext);
    for (const settlement of patch.deferred) {
      if (settlement.fieldKey !== undefined) {
        client.cache.releaseSsrStreamList(settlement.recordId, settlement.fieldKey);
      }
    }
    if (!patch.hasNext) {
      client.cache.clearSsrStreamLists();
    }
    if (hasCacheDelta) {
      client.cache.flush();
    }
  }

  #emitSettlements(
    settlements: readonly SerializedDeferredSettlement[],
    streamItems: readonly SerializedStreamListPatch[] = [],
  ): void {
    if (this.#settlementListeners.size === 0) {
      return;
    }
    const pending = this.hasPending();
    for (const listener of Array.from(this.#settlementListeners)) {
      listener(settlements, pending, streamItems);
    }
  }
}

function pruneDeferredSelection(
  selection: SubscriptionSelection,
  pendingLabels: ReadonlySet<string>,
): SubscriptionSelection {
  const fields =
    selection.fields === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(selection.fields)
            .filter(
              ([, field]) => field.defer === undefined || !pendingLabels.has(field.defer.label),
            )
            .map(([key, field]) => [
              key,
              field.selection === undefined
                ? field
                : { ...field, selection: pruneDeferredSelection(field.selection, pendingLabels) },
            ]),
        );
  const fragments =
    selection.fragments === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(selection.fragments).filter(
            ([, frag]) => frag.defer === undefined || !pendingLabels.has(frag.defer.label),
          ),
        );
  return {
    ...(fields === undefined ? {} : { fields }),
    ...(fragments === undefined ? {} : { fragments }),
  };
}

function toSettlement(
  entry: OccurrenceEntry,
  status: 'ready' | 'failed',
  errors: readonly GraphQLResponseError[] | null,
): SerializedDeferredSettlement {
  return {
    recordId: entry.recordId,
    label: entry.label,
    ...(entry.wireLabel === entry.label ? {} : { wireLabel: entry.wireLabel }),
    ...(entry.ownerFragment === undefined ? {} : { ownerFragment: entry.ownerFragment }),
    ...(entry.fieldKey === undefined ? {} : { fieldKey: entry.fieldKey }),
    path: [...entry.path],
    status,
    ...(errors === null || errors.length === 0 ? {} : { errors }),
  };
}

function matchesDeferredPath(
  occurrencePath: readonly (string | number)[],
  specPath: readonly string[],
): boolean {
  let specIndex = 0;
  for (const step of occurrencePath) {
    if (typeof step === 'number') {
      continue;
    }
    if (specPath[specIndex] !== step) {
      return false;
    }
    specIndex += 1;
  }
  return specIndex === specPath.length;
}

interface QueryMatchableOccurrence {
  readonly recordId: RecordId;
  readonly path: readonly (string | number)[];
  readonly label: string;
  readonly wireLabel: string;
  readonly ownerFragment?: string;
  readonly fieldKey?: string;
}

function lookupOccurrenceMap<
  T extends {
    readonly recordId: RecordId;
    readonly label: string;
    readonly ownerFragment?: string;
  },
>(
  map: ReadonlyMap<string, T>,
  occurrence: DeferredOccurrenceId | undefined,
  recordId: RecordId,
  spec: DeferredSpec,
  ownerFragment: string,
): T | undefined {
  if (map.size === 0) {
    return undefined;
  }
  const label = spec.sourceLabel ?? spec.label;
  if (occurrence !== undefined) {
    const fullPath = spec.path.length === 0 ? occurrence.path : [...occurrence.path, ...spec.path];
    const pk = pathKeyOf(fullPath);
    return (
      map.get(hydratedKey(recordId, pk, ownerFragment, label)) ??
      map.get(hydratedKey(recordId, pk, undefined, label))
    );
  }
  for (const entry of map.values()) {
    if (
      entry.recordId === recordId &&
      entry.label === label &&
      (entry.ownerFragment === undefined || entry.ownerFragment === ownerFragment)
    ) {
      return entry;
    }
  }
  return undefined;
}

function matchEntriesForQuery<T extends QueryMatchableOccurrence>(
  map: ReadonlyMap<string, T>,
  specPath: readonly string[],
  targetRecords: ReadonlySet<RecordId> | undefined,
  wireLabel: string,
  sourceLabel: string,
  ownerFragment: string | undefined,
  fieldKey?: string,
): T[] {
  const matched: T[] = [];
  for (const entry of map.values()) {
    if (!matchesDeferredPath(entry.path, specPath)) {
      continue;
    }
    if (targetRecords !== undefined && !targetRecords.has(entry.recordId)) {
      continue;
    }
    if (entry.wireLabel !== wireLabel && entry.label !== sourceLabel) {
      continue;
    }
    if (entry.ownerFragment !== ownerFragment) {
      continue;
    }
    if (fieldKey !== undefined && entry.fieldKey !== undefined && entry.fieldKey !== fieldKey) {
      continue;
    }
    matched.push(entry);
  }
  return matched;
}

function resolveListFieldKey(
  artifact: Artifact,
  path: readonly string[],
  variables: Readonly<Record<string, unknown>>,
): string | undefined {
  const fieldName = path.at(-1);
  if (fieldName === undefined) {
    return undefined;
  }
  let selection: SubscriptionSelection | undefined = artifact.selection;
  for (const step of path.slice(0, -1)) {
    selection = selection?.fields?.[step]?.selection;
  }
  const field = selection?.fields?.[fieldName];
  return field === undefined ? undefined : evaluateKey(field.keyRaw, variables);
}

function resolveQueryTargetRecords(
  cache: Cache,
  artifact: Artifact,
  path: readonly string[],
  variables: Readonly<Record<string, unknown>>,
): ReadonlySet<RecordId> | undefined {
  let selection: SubscriptionSelection | undefined = artifact.selection;
  let currentIds: RecordId[] = ['_ROOT_'];
  for (const step of path) {
    const field: FieldSpec | undefined = selection?.fields?.[step];
    if (field === undefined) {
      return undefined;
    }
    const fieldKey = evaluateKey(field.keyRaw, variables);
    const nextIds: RecordId[] = [];
    for (const currentId of currentIds) {
      const link = cache.storage.getLink(currentId, fieldKey);
      if (typeof link === 'string') {
        nextIds.push(link);
      } else if (Array.isArray(link)) {
        for (const item of link) {
          if (typeof item === 'string') {
            nextIds.push(item);
          }
        }
      }
    }
    if (nextIds.length === 0) {
      return undefined;
    }
    currentIds = nextIds;
    selection = field.selection;
  }
  return new Set(currentIds);
}

function errorSignature(error: GraphQLResponseError): string {
  return `${JSON.stringify(error.path ?? [])}\0${error.message}`;
}

function appendUniqueErrors(
  target: GraphQLResponseError[] | null,
  seen: Set<string>,
  incoming: readonly GraphQLResponseError[],
): GraphQLResponseError[] {
  const out = target ?? [];
  for (const error of incoming) {
    const key = errorSignature(error);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(error);
    }
  }
  return out;
}

/** `true` when every field delivered by `spec` inside `artifact` is already cached on `reference.parent`. */
function fragmentDeferredFieldsPresent(
  cache: Cache,
  artifact: Artifact,
  reference: FragmentReference,
  spec: DeferredSpec,
): boolean {
  let selection: SubscriptionSelection | undefined = artifact.selection;
  let currentId: RecordId = reference.parent;
  for (const step of spec.path) {
    const field: FieldSpec | undefined = selection?.fields?.[step];
    if (field === undefined) {
      return false;
    }
    const link = cache.storage.getLink(currentId, field.keyRaw);
    if (typeof link !== 'string') {
      return false;
    }
    currentId = link;
    selection = field.selection;
  }
  if (selection === undefined) {
    return false;
  }
  const fields: Record<string, NonNullable<SubscriptionSelection['fields']>[string]> = {};
  for (const [key, field] of Object.entries(selection.fields ?? {})) {
    if (field.defer?.label === spec.label) {
      fields[key] = field;
    }
  }
  if (Object.keys(fields).length > 0) {
    const read = cache.read<Record<string, unknown>>({
      selection: { fields },
      parent: currentId,
      variables: reference.variables,
      mask: false,
    });
    if (!read.hasData || read.partial) {
      return false;
    }
    const data = read.data;
    return data !== null && Object.values(data).every((value) => !isPending(value));
  }
  if (spec.fragment !== undefined) {
    const fragmentSelection = cache.fragmentSelection(spec.fragment);
    if (fragmentSelection !== undefined) {
      const read = cache.read({
        selection: fragmentSelection,
        parent: currentId,
        variables: reference.variables,
        mask: false,
      });
      return read.hasData && !read.partial;
    }
  }
  return false;
}

/** Validates and applies streaming SSR `@stream` list patches onto `cache`'s base layer. */
export function applyStreamListPatches(
  cache: Cache,
  rawPatches: unknown,
  limitsOption?: SnapshotLimits,
  existingBudget?: PayloadBudget,
): readonly RecordId[] {
  const limits = resolveSnapshotLimits(limitsOption);
  const budget: PayloadBudget = existingBudget ?? { bytes: 0, maxBytes: limits.maxBytes };
  const validated = validateStreamListPatches(rawPatches, limits, budget);
  if (validated.length === 0) {
    return [];
  }
  const touched = applyValidatedStreamItems(cache, validated);
  return touched;
}

function validateStreamListPatches(
  value: unknown,
  limits: Readonly<Required<SnapshotLimits>>,
  budget: PayloadBudget,
): readonly SerializedStreamListPatch[] {
  if (!Array.isArray(value)) {
    failSnapshot('the streamItems table is not an array');
  }
  checkLimit('maxCollectionLength', value.length, limits.maxCollectionLength);
  chargeBytes(budget, 2);
  const out: SerializedStreamListPatch[] = [];
  for (const entry of value) {
    const patch = isRecord(entry) ? entry : null;
    if (patch === null) {
      failSnapshot('a streamItems entry is not an object');
    }
    const recordId = patch['recordId'];
    const fieldKey = patch['fieldKey'];
    const label = patch['label'];
    const index = patch['index'];
    const storage = patch['storage'];
    const items = patch['items'];
    const done = patch['done'];
    const path = patch['path'];
    if (
      typeof recordId !== 'string' ||
      typeof fieldKey !== 'string' ||
      typeof label !== 'string' ||
      typeof index !== 'number' ||
      !Number.isInteger(index) ||
      index < 0 ||
      (storage !== 'links' && storage !== 'values') ||
      !Array.isArray(items) ||
      typeof done !== 'boolean' ||
      !Array.isArray(path)
    ) {
      failSnapshot('a streamItems entry has an invalid shape');
    }
    checkLimit('maxStringLength', recordId.length, limits.maxStringLength);
    checkLimit('maxStringLength', fieldKey.length, limits.maxStringLength);
    checkLimit('maxStringLength', label.length, limits.maxStringLength);
    checkLimit('maxCollectionLength', items.length, limits.maxCollectionLength);
    chargeString(budget, recordId);
    chargeString(budget, fieldKey);
    chargeString(budget, label);
    chargeBytes(budget, 2);
    if (storage === 'links') {
      for (const item of items) {
        if (item === null) {
          chargeBytes(budget, 4);
          continue;
        }
        if (typeof item !== 'string') {
          failSnapshot(`streamItems "${recordId}.${fieldKey}" links must be strings or null`);
        }
        checkLimit('maxStringLength', item.length, limits.maxStringLength);
        chargeString(budget, item);
      }
    } else {
      for (const item of items) {
        validateInlineValue(item, limits, 0, budget);
      }
    }
    out.push({
      recordId,
      fieldKey,
      path: path.filter(
        (step): step is string | number => typeof step === 'string' || typeof step === 'number',
      ),
      label,
      ...(typeof patch['wireLabel'] === 'string' ? { wireLabel: patch['wireLabel'] } : {}),
      ...(typeof patch['ownerFragment'] === 'string'
        ? { ownerFragment: patch['ownerFragment'] }
        : {}),
      index,
      storage,
      items: [...items],
      done,
    });
  }
  return out;
}
