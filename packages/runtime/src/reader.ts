/**
 * The document read/write helpers the client shares between the lifecycle, the cache subscription
 * and the plugins.
 *
 * They exist so there is exactly one place that knows how an artifact maps onto the cache (a masked
 * read rooted at `_ROOT_`, a write of the artifact's selection) and so the client never re-implements
 * a cache decision: record ids, embedded-vs-link, masking and invalidation all stay inside `cache/**`.
 */
import type { Artifact, ArtifactKind, RecordId, Variables } from './artifact.js';
import type { Cache, CacheLayer } from './cache.js';
import { DEV, devWarn } from './dev.js';
import { markCompleteSnapshot } from './complete.js';
import { isLoadingFrame, markLoadingFrame, Pending } from './loading.js';

/** Root fields live under this fixed record id (§6.1). */
export const ROOT_RECORD: RecordId = '_ROOT_';

/** The masked read of one document (or fragment) rooted at a record. */
export interface DocumentRead<TData> {
  readonly data: TData | null;
  /** Masked render completeness: `true` when any field this component itself asked for is missing. */
  readonly partial: boolean;
  /** Whole-operation fetch completeness: `true` when any field in the operation or its child fragments is missing. */
  readonly fetchPartial: boolean;
  readonly stale: boolean;
  readonly hasData: boolean;
  readonly requiredNullPath?: readonly (string | number)[];
  readonly missingField?: string;
  readonly unannotatedMissing?: boolean;
  readonly optimisticTouched?: boolean;
}

export interface ReadDocumentOptions {
  readonly parent?: RecordId;
  /** Produce a loading frame instead of stored values (§7.1). */
  readonly loading?: boolean;
  /** Previous snapshot for structural sharing (§6.5 rule 1). */
  readonly previous?: unknown;
  readonly layer?: CacheLayer;
  /** Optional deferred request id stamped onto fragment markers for per-occurrence tracking. */
  readonly deferredRequestId?: number;
  /** Base response path when reading a nested fragment within a deferred request. */
  readonly deferredBasePath?: readonly (string | number)[];
}

export interface WriteDocumentOptions {
  readonly parent?: RecordId;
  readonly layer?: CacheLayer;
  readonly applyUpdates?: readonly ('append' | 'prepend')[];
  readonly optimistic?: boolean;
}

/** The one masked read of a document's selection, with structural sharing when `previous` is given. */
export function readDocument<TData>(
  cache: Cache,
  artifact: Artifact<ArtifactKind, TData>,
  variables: Variables,
  options: ReadDocumentOptions = {},
): DocumentRead<TData> {
  const parent = options.parent ?? ROOT_RECORD;
  const result = cache.read<TData>({
    selection: artifact.selection,
    parent,
    variables,
    checkFetch: options.loading !== true,
    ...(artifact.partial === true ? { partialDocument: true } : {}),
    ...(options.deferredRequestId === undefined
      ? {}
      : { deferredRequestId: options.deferredRequestId }),
    ...(options.deferredBasePath === undefined
      ? {}
      : { deferredBasePath: options.deferredBasePath }),
    ...(options.loading === undefined ? {} : { loading: options.loading }),
    ...(options.previous === undefined ? {} : { previous: options.previous }),
    ...(options.layer === undefined ? {} : { layer: options.layer }),
    ...(artifact.scalars === undefined ? {} : { scalars: artifact.scalars }),
  });
  const stored: DocumentRead<TData> = {
    data: result.data,
    partial: result.partial,
    fetchPartial: result.fetchPartial ?? result.partial,
    stale: result.stale,
    hasData: result.hasData,
    ...(result.requiredNullPath === undefined ? {} : { requiredNullPath: result.requiredNullPath }),
    ...(result.missingField === undefined ? {} : { missingField: result.missingField }),
    ...(result.unannotatedMissing === true ? { unannotatedMissing: true } : {}),
    optimisticTouched: result.optimisticTouched === true,
  };
  if (
    options.loading === true ||
    artifact.enableLoadingState === undefined ||
    result.requiredNullPath !== undefined
  ) {
    return stored;
  }
  const frame = cache.read<TData>({
    selection: artifact.selection,
    parent: options.parent ?? ROOT_RECORD,
    variables,
    loading: true,
    ...(options.layer === undefined ? {} : { layer: options.layer }),
  });
  return {
    ...stored,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the merge preserves the read's shape
    data: (stored.data === null
      ? frame.data
      : mergeLoadingView(stored.data, frame.data)) as TData | null,
  };
}

/**
 * Fills only the fields the stored read is missing with the frame's placeholders. Every key the
 * stored read produced keeps its identity (structural sharing survives), and the stored container
 * itself is returned when the frame adds nothing.
 *
 * A container that ends up holding a placeholder of its own **is** a frame; one whose pending-ness
 * lives only in a nested field is not. That is the `continue` consequence of §7.1: `isPending`
 * answers "is this level loading?" at the level being rendered.
 */
function mergeLoadingView(stored: unknown, frame: unknown): unknown {
  if (stored === undefined) {
    return frame;
  }
  if (stored === null) {
    return null;
  }
  if (frame === undefined || frame === null) {
    return stored;
  }
  if (Array.isArray(stored) && Array.isArray(frame)) {
    let changed = false;
    const out: unknown[] = stored.slice();
    const shared = Math.min(stored.length, frame.length);
    for (let index = 0; index < shared; index += 1) {
      const merged = mergeLoadingView(out[index], frame[index]);
      if (merged !== out[index]) {
        out[index] = merged;
        changed = true;
      }
    }
    return changed ? out : stored;
  }
  if (isPlainRecord(stored) && isPlainRecord(frame)) {
    let changed = false;
    const out: Record<string, unknown> = { ...stored };
    for (const [key, value] of Object.entries(frame)) {
      if (!(key in out)) {
        out[key] = value;
        changed = true;
        continue;
      }
      const merged = mergeLoadingView(out[key], value);
      if (merged !== out[key]) {
        out[key] = merged;
        changed = true;
      }
    }
    if (!changed) {
      return stored;
    }
    return hasDirectPlaceholder(out) ? markLoadingFrame(out) : out;
  }
  return stored;
}

/**
 * `true` when a container holds a `Pending` placeholder directly, or an array of `Pending`/frame
 * placeholders (from `@loading(count: n)`), which is what makes the container itself a frame.
 */
function hasDirectPlaceholder(value: Record<string, unknown>): boolean {
  return Object.values(value).some(
    (entry) =>
      entry instanceof Pending ||
      (Array.isArray(entry) &&
        entry.some((item) => item instanceof Pending || isLoadingFrame(item))),
  );
}

/** `true` for an object created by an object literal (never an array, never a `Pending`). */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Writes a payload and its nested records through the artifact's selection. */
export function writeDocument(
  cache: Cache,
  artifact: Artifact,
  data: unknown,
  variables: Variables,
  options: WriteDocumentOptions = {},
): void {
  const selection = artifact.selection;
  const parent = options.parent ?? ROOT_RECORD;
  cache.write({
    selection,
    parent,
    data,
    variables,
    ...(options.layer === undefined ? {} : { layer: options.layer }),
    ...(options.applyUpdates === undefined ? {} : { applyUpdates: options.applyUpdates }),
    ...(options.optimistic === undefined ? {} : { optimistic: options.optimistic }),
    ...(artifact.scalars === undefined ? {} : { scalars: artifact.scalars }),
  });
}

/** The `partial` flag a store reports: `@partial` declares missing fields acceptable. */
export function reportPartial(partial: boolean, partialAllowed: boolean): boolean {
  return partial && !partialAllowed;
}

/**
 * Resolves the `data` a component receives from a cache read while enforcing holdback and
 * retention boundaries (FLM-130).
 *
 * Incomplete non-partial data is held back as `null` (or keeps `retained`, the last confirmed
 * non-optimistic complete snapshot for the same record/variables). Optimistic writes never update
 * `nextRetained` so rollback can never retain optimistic values, and an incomplete optimistic read
 * emits a DEV warning naming the missing field. A root-reaching `@required` null cascade clears
 * retained data so stale complete values never conceal it.
 */
export function resolveExposedData<TData>(options: {
  readonly read: DocumentRead<TData>;
  readonly partialAllowed: boolean;
  readonly allowLoadingFrame?: boolean;
  readonly retained: TData | null;
  readonly optimistic: boolean;
  readonly artifactName: string;
}): { readonly data: TData | null; readonly nextRetained: TData | null } {
  const {
    read,
    partialAllowed,
    allowLoadingFrame = false,
    retained,
    optimistic,
    artifactName,
  } = options;
  if (read.requiredNullPath !== undefined) {
    return { data: null, nextRetained: null };
  }
  const loadingFrame = read.data !== null && isLoadingFrame(read.data);
  if (allowLoadingFrame && read.data !== null && read.unannotatedMissing !== true) {
    if (!read.partial && !loadingFrame) {
      markCompleteSnapshot(read.data);
    }
    const nextRetained = !read.partial && !loadingFrame && !optimistic ? read.data : retained;
    return { data: read.data, nextRetained };
  }
  if (!read.partial || partialAllowed) {
    if (loadingFrame) {
      return { data: retained, nextRetained: retained };
    }
    if (!read.partial && read.data !== null) {
      markCompleteSnapshot(read.data);
    }
    const nextRetained = !read.partial && read.data !== null && !optimistic ? read.data : retained;
    return { data: read.data, nextRetained };
  }
  if ((read.optimisticTouched ?? optimistic) && read.missingField !== undefined && DEV) {
    const field = read.missingField;
    devWarn(
      `An optimistic update for "${artifactName}" omitted field "${field}" which is not cached; holding back the incomplete value until the server answers.`,
      `include "${field}" in the optimistic payload so the optimistic state is complete`,
    );
  }
  return { data: retained, nextRetained: retained };
}
