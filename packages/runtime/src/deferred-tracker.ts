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
import type { Cache } from './cache.js';
import type { GraphQLResponseError } from './client.js';
import { evaluateValue } from './directives.js';
import { NO_DEFERRED } from './incremental.js';
import { isPending } from './loading.js';

/** Reactive deferred state for one fragment occurrence (`useFragment().deferred` + `hasNext`). */
export interface FragmentDeferredSnapshot {
  readonly deferred: DeferredState;
  readonly hasNext: boolean;
  readonly errors: readonly GraphQLResponseError[] | null;
}

/** One announced deferred occurrence for a streaming or client-mode request. */
export interface DeferredAnnouncement {
  readonly path: readonly (string | number)[];
  readonly recordId: RecordId;
  readonly wireLabel: string;
  readonly sourceLabel?: string;
  readonly ownerFragment?: string;
  readonly parentRequestId?: number;
}

/** Serializable record of a deferred occurrence left pending during SSR. */
export interface SerializedDeferredOccurrence {
  readonly recordId: RecordId;
  readonly label: string;
  readonly wireLabel?: string;
  readonly ownerFragment?: string;
  readonly path: readonly (string | number)[];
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
  state: 'pending' | 'ready' | 'failed';
  errors: readonly GraphQLResponseError[] | null;
}

interface HydratedPendingEntry {
  readonly recordId: RecordId;
  readonly path: readonly (string | number)[];
  readonly pathKey: string;
  readonly label: string;
  readonly wireLabel: string;
  readonly ownerFragment?: string;
}

const IDLE_DEFERRED: FragmentDeferredSnapshot = Object.freeze({
  deferred: NO_DEFERRED,
  hasNext: false,
  errors: null,
});

function pathKeyOf(path: readonly (string | number)[]): string {
  return path.length === 0 ? '' : JSON.stringify(path);
}

function occurrenceKey(
  requestId: number,
  pathKey: string,
  recordId: RecordId,
  wireLabel: string,
): string {
  return `${String(requestId)}\0${pathKey}\0${recordId}\0${wireLabel}`;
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
): string {
  return `${recordId}\0${pathKey}\0${ownerFragment ?? ''}\0${label}`;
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
  readonly #byOccurrence = new Map<string, OccurrenceEntry>();
  readonly #companionByOccurrence = new Map<string, OccurrenceEntry>();
  readonly #byRequest = new Map<number, OccurrenceEntry[]>();
  readonly #settledEntriesByRequest = new Map<number, OccurrenceEntry[]>();
  readonly #settledOrder: number[] = [];
  readonly #latestByOwnerLabel = new Map<string, OccurrenceEntry>();
  readonly #hydratedPending = new Map<string, HydratedPendingEntry>();
  readonly #listeners = new Map<RecordId, Set<() => void>>();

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
    let list = this.#byRequest.get(requestId);
    if (list === undefined) {
      list = [];
      this.#byRequest.set(requestId, list);
    }
    const affected = new Set<RecordId>();
    for (const item of announcements) {
      const label = item.sourceLabel ?? item.wireLabel;
      const pk = pathKeyOf(item.path);
      const key = occurrenceKey(requestId, pk, item.recordId, item.wireLabel);
      if (this.#byOccurrence.has(key)) {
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
        state: 'pending',
        errors: null,
      };
      this.#byOccurrence.set(key, entry);
      if (item.parentRequestId !== undefined) {
        this.#companionByOccurrence.set(
          companionKey(item.parentRequestId, pk, item.recordId, item.ownerFragment, label),
          entry,
        );
      }
      list.push(entry);
      const olKey = ownerLabelKey(item.recordId, item.ownerFragment, label);
      const prev = this.#latestByOwnerLabel.get(olKey);
      if (prev === undefined || requestId >= prev.requestId) {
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
    for (const entry of entries) {
      entry.state = 'ready';
      entry.errors = null;
      this.#clearHydratedMatch(entry);
      affected.add(entry.recordId);
    }
    this.#notify(affected);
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
    for (const entry of entries) {
      entry.state = 'failed';
      entry.errors = frozenErrors;
      this.#clearHydratedMatch(entry);
      affected.add(entry.recordId);
    }
    this.#notify(affected);
  }

  /** Cancels in-flight pending occurrences for `requestId` without marking them `failed`. */
  cancel(requestId: number): void {
    const list = this.#byRequest.get(requestId);
    if (list === undefined) {
      return;
    }
    this.#byRequest.delete(requestId);
    const affected = new Set<RecordId>();
    const settled: OccurrenceEntry[] = [];
    for (const entry of list) {
      if (entry.state !== 'pending') {
        settled.push(entry);
        continue;
      }
      const key = occurrenceKey(entry.requestId, entry.pathKey, entry.recordId, entry.wireLabel);
      this.#byOccurrence.delete(key);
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
      affected.add(entry.recordId);
    }
    if (settled.length > 0) {
      this.#recordSettledRequest(requestId, settled);
    }
    this.#notify(affected);
  }

  /** Transitions any remaining undelivered `pending` occurrences of `requestId` to `failed`. */
  finish(requestId: number, errors?: readonly GraphQLResponseError[]): void {
    const list = this.#byRequest.get(requestId);
    if (list === undefined) {
      return;
    }
    this.#byRequest.delete(requestId);
    const frozenErrors =
      errors === undefined || errors.length === 0 ? null : Object.freeze([...errors]);
    const affected = new Set<RecordId>();
    for (const entry of list) {
      if (entry.state !== 'pending') {
        continue;
      }
      entry.state = 'failed';
      if (entry.errors === null && frozenErrors !== null) {
        entry.errors = frozenErrors;
      }
      this.#clearHydratedMatch(entry);
      affected.add(entry.recordId);
    }
    this.#recordSettledRequest(requestId, list);
    this.#notify(affected);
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
      const present = fragmentDeferredFieldsPresent(cache, artifact, reference, spec);
      const entry = this.#lookupOccurrence(
        reference.deferredOccurrence,
        reference.parent,
        spec,
        artifact.name,
      );

      if (present) {
        deferred[spec.label] = 'ready';
        if (entry?.state === 'failed' && entry.errors !== null) {
          errors = appendUniqueErrors(errors, seenErrors, entry.errors);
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

  /** Serializes still-pending deferred occurrences for SSR hydration. */
  serializePending(): readonly SerializedDeferredOccurrence[] {
    const out: SerializedDeferredOccurrence[] = [];
    for (const list of this.#byRequest.values()) {
      for (const entry of list) {
        if (entry.state === 'pending') {
          out.push({
            recordId: entry.recordId,
            label: entry.label,
            ...(entry.wireLabel === entry.label ? {} : { wireLabel: entry.wireLabel }),
            ...(entry.ownerFragment === undefined ? {} : { ownerFragment: entry.ownerFragment }),
            path: [...entry.path],
          });
        }
      }
    }
    return out;
  }

  /** Restores SSR-pending deferred occurrences before the browser renders. */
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
      const key = hydratedKey(entry.recordId, pk, entry.ownerFragment, entry.label);
      this.#hydratedPending.set(key, {
        recordId: entry.recordId,
        path: [...entry.path],
        pathKey: pk,
        label: entry.label,
        wireLabel,
        ...(entry.ownerFragment === undefined ? {} : { ownerFragment: entry.ownerFragment }),
      });
      affected.add(entry.recordId);
    }
    if (this.#hydratedPending.size > 0 && this.#hydratedReqId === undefined) {
      this.#hydratedReqId = this.allocateRequestId();
    }
    this.#notify(affected);
  }

  /** Clears all occurrence tracking on `cache.clearData()` or client disposal. */
  clear(): void {
    const affected = new Set<RecordId>(this.#listeners.keys());
    this.#hydratedReqId = undefined;
    this.#byOccurrence.clear();
    this.#companionByOccurrence.clear();
    this.#byRequest.clear();
    this.#settledEntriesByRequest.clear();
    this.#settledOrder.length = 0;
    this.#latestByOwnerLabel.clear();
    this.#hydratedPending.clear();
    this.#notify(affected);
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
    for (const list of this.#byRequest.values()) {
      for (const entry of list) {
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
      const direct = this.#byOccurrence.get(
        occurrenceKey(occurrence.requestId, pk, recordId, spec.label),
      );
      if (
        direct !== undefined &&
        (direct.ownerFragment === undefined || direct.ownerFragment === ownerFragment)
      ) {
        return direct;
      }
      for (const candidate of this.#byOccurrence.values()) {
        if (
          candidate.requestId === occurrence.requestId &&
          candidate.pathKey === pk &&
          candidate.recordId === recordId &&
          candidate.label === label &&
          (candidate.ownerFragment === undefined || candidate.ownerFragment === ownerFragment)
        ) {
          return candidate;
        }
      }
      return (
        this.#companionByOccurrence.get(
          companionKey(occurrence.requestId, pk, recordId, ownerFragment, label),
        ) ??
        this.#companionByOccurrence.get(
          companionKey(occurrence.requestId, pk, recordId, undefined, label),
        )
      );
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
    if (this.#hydratedPending.size === 0) {
      return false;
    }
    const label = spec.sourceLabel ?? spec.label;
    if (occurrence !== undefined) {
      const fullPath =
        spec.path.length === 0 ? occurrence.path : [...occurrence.path, ...spec.path];
      const pk = pathKeyOf(fullPath);
      return (
        this.#hydratedPending.has(hydratedKey(recordId, pk, ownerFragment, label)) ||
        this.#hydratedPending.has(hydratedKey(recordId, pk, undefined, label))
      );
    }
    for (const entry of this.#hydratedPending.values()) {
      if (
        entry.recordId === recordId &&
        entry.label === label &&
        (entry.ownerFragment === undefined || entry.ownerFragment === ownerFragment)
      ) {
        return true;
      }
    }
    return false;
  }

  #clearHydratedMatch(entry: OccurrenceEntry): void {
    this.#hydratedPending.delete(
      hydratedKey(entry.recordId, entry.pathKey, entry.ownerFragment, entry.label),
    );
    this.#hydratedPending.delete(
      hydratedKey(entry.recordId, entry.pathKey, undefined, entry.label),
    );
    if (this.#hydratedPending.size === 0) {
      this.#hydratedReqId = undefined;
    }
  }

  #recordSettledRequest(requestId: number, entries: OccurrenceEntry[]): void {
    this.#settledEntriesByRequest.set(requestId, entries);
    this.#settledOrder.push(requestId);
    while (this.#settledOrder.length > MAX_SETTLED_REQUESTS) {
      const oldestId = this.#settledOrder.shift();
      if (oldestId === undefined) {
        break;
      }
      const oldestEntries = this.#settledEntriesByRequest.get(oldestId);
      this.#settledEntriesByRequest.delete(oldestId);
      if (oldestEntries === undefined) {
        continue;
      }
      for (const entry of oldestEntries) {
        this.#byOccurrence.delete(
          occurrenceKey(entry.requestId, entry.pathKey, entry.recordId, entry.wireLabel),
        );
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
  ): OccurrenceEntry[] {
    const list = this.#byRequest.get(requestId);
    if (list === undefined) {
      return [];
    }
    const pk = pathKeyOf(path);
    return list.filter((entry) => {
      if (wireLabel !== undefined && entry.wireLabel !== wireLabel) {
        return false;
      }
      if (recordId !== undefined && entry.recordId !== recordId) {
        return false;
      }
      return entry.pathKey === pk;
    });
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
}

function appendUniqueErrors(
  target: GraphQLResponseError[] | null,
  seen: Set<string>,
  incoming: readonly GraphQLResponseError[],
): GraphQLResponseError[] {
  const out = target ?? [];
  for (const error of incoming) {
    const key = `${JSON.stringify(error.path ?? [])}\0${error.message}`;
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
