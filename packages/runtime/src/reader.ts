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
import { cacheCapabilitiesOf } from './capabilities.js';
import { markCompleteSnapshot } from './complete.js';
import { devWarn } from './dev.js';

declare const process: { readonly env?: { readonly NODE_ENV?: string } };
type EnvMeta = ImportMeta & { readonly env?: { readonly DEV?: boolean } };
const DEV: boolean =
  (import.meta as EnvMeta).env?.DEV ??
  (typeof process !== 'undefined' &&
    process.env !== undefined &&
    process.env.NODE_ENV !== 'production');

declare const FLAMME_CAP_LOADING: boolean | undefined;
declare const FLAMME_CAP_REQUIRED: boolean | undefined;
declare const FLAMME_CAP_DEFER: boolean | undefined;
declare const FLAMME_CAP_SCALARS: boolean | undefined;

const CAP_LOADING: boolean = typeof FLAMME_CAP_LOADING === 'undefined' || FLAMME_CAP_LOADING;
const CAP_REQUIRED: boolean = typeof FLAMME_CAP_REQUIRED === 'undefined' || FLAMME_CAP_REQUIRED;
const CAP_DEFER: boolean = typeof FLAMME_CAP_DEFER === 'undefined' || FLAMME_CAP_DEFER;
const CAP_SCALARS: boolean = typeof FLAMME_CAP_SCALARS === 'undefined' || FLAMME_CAP_SCALARS;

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
    checkFetch: !CAP_LOADING || options.loading !== true,
    ...(artifact.partial === true ? { partialDocument: true } : {}),
    ...(CAP_DEFER && options.deferredRequestId !== undefined
      ? { deferredRequestId: options.deferredRequestId }
      : {}),
    ...(CAP_DEFER && options.deferredBasePath !== undefined
      ? { deferredBasePath: options.deferredBasePath }
      : {}),
    ...(CAP_LOADING && options.loading !== undefined ? { loading: options.loading } : {}),
    ...(options.previous === undefined ? {} : { previous: options.previous }),
    ...(options.layer === undefined ? {} : { layer: options.layer }),
    ...(CAP_SCALARS && artifact.scalars !== undefined ? { scalars: artifact.scalars } : {}),
  });
  const stored: DocumentRead<TData> = {
    data: result.data,
    partial: result.partial,
    fetchPartial: result.fetchPartial ?? result.partial,
    stale: result.stale,
    hasData: result.hasData,
    ...(CAP_REQUIRED && result.requiredNullPath !== undefined
      ? { requiredNullPath: result.requiredNullPath }
      : {}),
    ...(result.missingField === undefined ? {} : { missingField: result.missingField }),
    ...(CAP_LOADING && result.unannotatedMissing === true ? { unannotatedMissing: true } : {}),
    optimisticTouched: result.optimisticTouched === true,
  };
  if (!CAP_LOADING) {
    return stored;
  }
  const loadingCap = cacheCapabilitiesOf(cache).loading;
  if (
    loadingCap === null ||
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
      : loadingCap.mergeLoadingView(stored.data, frame.data)) as TData | null,
  };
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
    ...(CAP_SCALARS && artifact.scalars !== undefined ? { scalars: artifact.scalars } : {}),
  });
}

/** The `partial` flag a store reports: `@partial` declares missing fields acceptable. */
export function reportPartial(partial: boolean, partialAllowed: boolean): boolean {
  return partial && !partialAllowed;
}

/**
 * Resolves the `data` a component receives from a cache read while enforcing holdback and
 * retention boundaries (FLM-130).
 */
export function resolveExposedData<TData>(options: {
  readonly read: DocumentRead<TData>;
  readonly partialAllowed: boolean;
  readonly allowLoadingFrame?: boolean;
  readonly retained: TData | null;
  readonly optimistic: boolean;
  readonly artifactName: string;
  readonly isLoadingFrame?: (value: unknown) => boolean;
}): { readonly data: TData | null; readonly nextRetained: TData | null } {
  const {
    read,
    partialAllowed,
    allowLoadingFrame = false,
    retained,
    optimistic,
    artifactName,
    isLoadingFrame: checkLoadingFrame,
  } = options;
  if (CAP_REQUIRED && read.requiredNullPath !== undefined) {
    return { data: null, nextRetained: null };
  }
  const loadingFrame =
    CAP_LOADING &&
    read.data !== null &&
    checkLoadingFrame !== undefined &&
    checkLoadingFrame(read.data);
  if (CAP_LOADING && allowLoadingFrame && read.data !== null && read.unannotatedMissing !== true) {
    if (!read.partial && !loadingFrame) {
      markCompleteSnapshot(read.data);
    }
    const nextRetained = !read.partial && !loadingFrame && !optimistic ? read.data : retained;
    return { data: read.data, nextRetained };
  }
  if (!read.partial || partialAllowed) {
    if (CAP_LOADING && loadingFrame) {
      return { data: retained, nextRetained: retained };
    }
    if (!read.partial && read.data !== null) {
      markCompleteSnapshot(read.data);
    }
    const nextRetained = !read.partial && read.data !== null && !optimistic ? read.data : retained;
    return { data: read.data, nextRetained };
  }
  if (DEV && (read.optimisticTouched ?? optimistic) && read.missingField !== undefined) {
    const field = read.missingField;
    devWarn(
      `An optimistic update for "${artifactName}" omitted field "${field}" which is not cached; holding back the incomplete value until the server answers.`,
      `include "${field}" in the optimistic payload so the optimistic state is complete`,
    );
  }
  return { data: retained, nextRetained: retained };
}
