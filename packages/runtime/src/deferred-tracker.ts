/**
 * Per-client deferred occurrence tracker (FLM-130 Part 2 / FLM-164).
 *
 * Tracks each `@defer` occurrence per `(requestId, path, recordId, label)` with explicit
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
}

/** Serializable record of a deferred occurrence left pending during SSR. */
export interface SerializedDeferredOccurrence {
  readonly recordId: RecordId;
  readonly label: string;
  readonly path: readonly (string | number)[];
}

interface OccurrenceEntry {
  readonly requestId: number;
  readonly path: readonly (string | number)[];
  readonly pathKey: string;
  readonly recordId: RecordId;
  readonly wireLabel: string;
  readonly label: string;
  state: 'pending' | 'ready' | 'failed';
  errors: readonly GraphQLResponseError[] | null;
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
  label: string,
): string {
  return `${String(requestId)}\0${pathKey}\0${recordId}\0${label}`;
}

function recordLabelKey(recordId: RecordId, label: string): string {
  return `${recordId}\0${label}`;
}

/** Per-client deferred occurrence state machine (zero module-level state; SSR-safe). */
export class DeferredOccurrenceTracker {
  #nextRequestId = 0;
  readonly #byOccurrence = new Map<string, OccurrenceEntry>();
  readonly #byRequest = new Map<number, OccurrenceEntry[]>();
  readonly #latestByRecordLabel = new Map<string, OccurrenceEntry>();
  readonly #hydratedPending = new Set<string>();
  readonly #listeners = new Map<RecordId, Set<() => void>>();

  /** Allocates a client-unique monotonic request id for occurrence identity. */
  allocateRequestId(): number {
    return ++this.#nextRequestId;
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
      const key = occurrenceKey(requestId, pk, item.recordId, label);
      if (this.#byOccurrence.has(key)) {
        continue;
      }
      const entry: OccurrenceEntry = {
        requestId,
        path: [...item.path],
        pathKey: pk,
        recordId: item.recordId,
        wireLabel: item.wireLabel,
        label,
        state: 'pending',
        errors: null,
      };
      this.#byOccurrence.set(key, entry);
      list.push(entry);
      const rlKey = recordLabelKey(item.recordId, label);
      const prev = this.#latestByRecordLabel.get(rlKey);
      if (prev === undefined || requestId >= prev.requestId) {
        this.#latestByRecordLabel.set(rlKey, entry);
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
      this.#hydratedPending.delete(recordLabelKey(entry.recordId, entry.label));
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
      this.#hydratedPending.delete(recordLabelKey(entry.recordId, entry.label));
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
    for (const entry of list) {
      if (entry.state !== 'pending') {
        continue;
      }
      const key = occurrenceKey(entry.requestId, entry.pathKey, entry.recordId, entry.label);
      this.#byOccurrence.delete(key);
      const rlKey = recordLabelKey(entry.recordId, entry.label);
      if (this.#latestByRecordLabel.get(rlKey) === entry) {
        this.#latestByRecordLabel.delete(rlKey);
      }
      affected.add(entry.recordId);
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
      this.#hydratedPending.delete(recordLabelKey(entry.recordId, entry.label));
      affected.add(entry.recordId);
    }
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
      const entry = this.#lookupOccurrence(reference.deferredOccurrence, reference.parent, spec);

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
        this.#hydratedPending.has(recordLabelKey(reference.parent, spec.label))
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
          out.push({ recordId: entry.recordId, label: entry.label, path: [...entry.path] });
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
      this.#hydratedPending.add(recordLabelKey(entry.recordId, entry.label));
      affected.add(entry.recordId);
    }
    this.#notify(affected);
  }

  /** Clears all occurrence tracking on `cache.clearData()`. */
  clear(): void {
    const affected = new Set<RecordId>(this.#listeners.keys());
    this.#byOccurrence.clear();
    this.#byRequest.clear();
    this.#latestByRecordLabel.clear();
    this.#hydratedPending.clear();
    this.#notify(affected);
  }

  /** `true` when an in-flight request is already tracking `(recordId, label)`. */
  isPending(recordId: RecordId, label: string): boolean {
    const entry = this.#latestByRecordLabel.get(recordLabelKey(recordId, label));
    return entry?.state === 'pending';
  }

  #lookupOccurrence(
    occurrence: DeferredOccurrenceId | undefined,
    recordId: RecordId,
    spec: DeferredSpec,
  ): OccurrenceEntry | undefined {
    const label = spec.sourceLabel ?? spec.label;
    if (occurrence !== undefined) {
      const fullPath =
        spec.path.length === 0 ? occurrence.path : [...occurrence.path, ...spec.path];
      const exact = this.#byOccurrence.get(
        occurrenceKey(occurrence.requestId, pathKeyOf(fullPath), recordId, label),
      );
      if (exact !== undefined) {
        return exact;
      }
    }
    return this.#latestByRecordLabel.get(recordLabelKey(recordId, label));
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
      if (wireLabel !== undefined && entry.wireLabel !== wireLabel && entry.label !== wireLabel) {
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
