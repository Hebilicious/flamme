/**
 * Modular capability interfaces and compile-time capability flags for `Cache` and `Client`.
 *
 * Each optional runtime subsystem (SSR snapshots, `@loading` frame synthesis, `@defer`/`@stream`,
 * `@required` bubbling, `@list`, `@paginate`, `@optimisticKey`, refetch/missing-field recovery,
 * and subscriptions) sits behind a small capability interface. Direct `new Cache()` / `new Client()`
 * / `createClient()` callers receive full capabilities by default (preserving 100% backward
 * compatibility), while `createModularCache()` / `createModularClient()` and compiler-emitted
 * `virtual:flamme/runtime` wiring pass only the capabilities the project uses so bundlers drop
 * unused modules completely.
 */
import type {
  Artifact,
  ArtifactKind,
  CachePolicy,
  DeferredSpec,
  FieldSpec,
  FragmentReference,
  RecordId,
  SubscriptionSelection,
  Variables,
} from './artifact.js';
import type { Cache, CacheConfig, CacheLayer, ConnectionSnapshot, ListHandle } from './cache.js';
import type { ReadContext, WriteContext } from './cache/internal.js';
import type { ListManager } from './cache/lists.js';
import type { CoreStorage, MergeListLinksHook, ResolvedField } from './cache/core-storage.js';
import type { ScalarCodecs } from './scalars.js';
import type { Client, GraphQLResponseError, TransportResponse } from './client.js';
import type { OptimisticKeySite } from './optimistic.js';
import type {
  DeferredOccurrenceTracker,
  FragmentDeferredSnapshot,
  SerializedDeferredOccurrence,
} from './deferred-tracker.js';
import type { ClientPlugin, RequestContext } from './pipeline.js';
import type { QueryResult } from './result.js';
import type {
  HydrateOptions,
  PageKey,
  SerializedCache,
  SerializedChanges,
  SerializedList,
  SerializedPage,
  SerializedRecordFields,
  SerializedRecordLinks,
} from './serialize.js';
import type {
  SerializedStreamListPatch,
  SerializedStreamPatch,
  SsrDeferredStream,
  SsrStreamOptions,
} from './ssr-stream.js';
import type { DocumentStore } from './store.js';
import type { RequestCause } from './causality.js';

/** Internal cache hooks exposed to capability modules without expanding the public `Cache` shape. */
export interface CacheCapabilityHost {
  readonly cache: Cache;
  readonly markRecordsDirty: (records: Iterable<RecordId>) => void;
  readonly markDirty: (keys: Iterable<string>) => string[];
  readonly notifyClear: () => void;
}

/** Input payload shape accepted by `Cache.applyStreamDelta`. */
export interface SsrStreamDeltaInput {
  readonly records?: Readonly<Record<RecordId, SerializedRecordFields>>;
  readonly links?: Readonly<Record<RecordId, SerializedRecordLinks>>;
  readonly lists?: Readonly<Record<string, SerializedList>>;
  readonly pages?: Readonly<Record<PageKey, SerializedPage>>;
  readonly streamItems?: readonly SerializedStreamListPatch[];
  readonly fetchedAt?: number;
}

/** Optional SSR snapshot, JSON codec, delta serialization, and streaming delta capability. */
export interface SnapshotCapability {
  readonly createStorage: (mergeListLinks?: MergeListLinksHook) => CoreStorage;
  readonly computeScope: (config: CacheConfig) => string;
  readonly serialize: (host: CacheCapabilityHost) => SerializedCache;
  readonly serializeJSON: (host: CacheCapabilityHost) => string;
  readonly hydrate: (
    host: CacheCapabilityHost,
    snapshot: SerializedCache,
    options?: HydrateOptions,
  ) => void;
  readonly hydrateJSON: (host: CacheCapabilityHost, text: string, options?: HydrateOptions) => void;
  readonly hydrateMissing: (
    host: CacheCapabilityHost,
    snapshot: SerializedCache,
    options?: Omit<HydrateOptions, 'merge'>,
  ) => void;
  readonly serializeChanges: (host: CacheCapabilityHost) => SerializedChanges;
  readonly hasSerializedChanges: (host: CacheCapabilityHost) => boolean;
  readonly trackSsrStreamList: (
    host: CacheCapabilityHost,
    recordId: RecordId,
    fieldKey: string,
    options?: { readonly browserOwned?: boolean },
  ) => void;
  readonly releaseSsrStreamList: (
    host: CacheCapabilityHost,
    recordId: RecordId,
    fieldKey: string,
  ) => void;
  readonly clearSsrStreamLists: (host: CacheCapabilityHost) => void;
  readonly syncSsrStreamOwnership: (host: CacheCapabilityHost) => void;
  readonly applyStreamDelta: (
    host: CacheCapabilityHost,
    delta: SsrStreamDeltaInput,
    options?: Omit<HydrateOptions, 'merge'>,
  ) => void;
  readonly clear: (host: CacheCapabilityHost) => void;
}

/** Callback allowing `@loading` frame synthesis to read non-`@loading` fields via the core walker. */
export type LoadingFieldReader = (
  spec: FieldSpec,
  recordId: RecordId,
  fieldKey: string,
) => { readonly missing: boolean; readonly value: unknown };

/** Optional `@loading` placeholder frame synthesis and view merging capability. */
export interface LoadingCapability {
  readonly buildFrame: (params: {
    readonly context: ReadContext;
    readonly selection: SubscriptionSelection;
    readonly recordId: RecordId | null;
    readonly variables: Variables;
    readonly mask: boolean;
    readonly top: CacheLayer | undefined;
    readonly track: (record: RecordId, field: string) => void;
    readonly readField: LoadingFieldReader;
    readonly markPartial: () => void;
  }) => Record<string, unknown> | null;
  readonly mergeLoadingView: (stored: unknown, frame: unknown) => unknown;
  readonly isLoadingFrame: (value: unknown) => value is Record<string, unknown>;
}

/** Optional `@defer` read-path capability for `Cache.read` and fragment markers. */
export interface DeferReadCapability {
  readonly isDeferActive: (spec: DeferredSpec, variables: Variables) => boolean;
  readonly markClientDeferred: (reference: FragmentReference) => FragmentReference;
  readonly isClientDeferred: (reference: FragmentReference) => boolean;
  readonly sameOccurrence: (
    left: FragmentReference['deferredOccurrence'],
    right: FragmentReference['deferredOccurrence'],
  ) => boolean;
}

/** Optional `@required` bubbling, poison value, and synthetic error capability. */
export interface RequiredReadCapability {
  readonly poison: () => Record<string, unknown>;
  readonly warnMissing: (owner: string, field: string) => void;
  readonly nullError: (path: readonly (string | number)[]) => GraphQLResponseError;
}

/** Read-side callbacks passed to `@list` read hooks so list helpers stay decoupled from `read.ts`. */
export interface ListsReadHelpers {
  readonly context: ReadContext;
  readonly top: CacheLayer | undefined;
  readonly baseLayer: CacheLayer | undefined;
  readonly partialDocument: boolean;
  readonly deferredRequestId: number | undefined;
  readonly path: (string | number)[];
  readonly track: (record: RecordId, field: string) => void;
  readonly markOptimisticTouched: () => void;
  readonly readRecord: (
    spec: FieldSpec,
    recordId: RecordId,
    previous: unknown,
  ) => {
    readonly value: Record<string, unknown> | null;
    readonly cascaded: boolean;
    readonly requiredNullPath?: readonly (string | number)[];
  };
  readonly readElementArray: (
    spec: FieldSpec,
    value: readonly unknown[],
    ownerRecordId: RecordId,
    previous: unknown,
  ) => {
    readonly missing: boolean;
    readonly value: unknown;
    readonly cascaded?: boolean;
    readonly requiredNullPath?: readonly (string | number)[];
  };
  readonly poison: () => Record<string, unknown>;
  readonly reuseArray: (previous: unknown, elements: readonly unknown[]) => unknown;
}

/** Write-side callbacks passed to `@list` write hooks so list helpers stay decoupled from `write.ts`. */
export interface ListsWriteHelpers {
  readonly context: WriteContext;
  readonly variables: Variables;
  readonly layer: CacheLayer;
  readonly applyUpdates: readonly ('append' | 'prepend')[];
}

/** Optional `@list` capability covering cache manager, read/write hooks, mutation ops, and snapshots. */
export interface ListsCapability {
  readonly mergeListLinks: MergeListLinksHook;
  readonly getManager: (host: CacheCapabilityHost) => ListManager;
  readonly getManagerIfLoaded: (host: CacheCapabilityHost) => ListManager | null;
  readonly listHandle: (host: CacheCapabilityHost, name: string) => ListHandle;
  readonly ensureLoaded: (cache: Cache, artifact?: Artifact) => Promise<void>;
  readonly artifactHasLists: (artifact: Artifact) => boolean;
  readonly applyOperations: (
    cache: Cache,
    artifact: Artifact,
    data: unknown,
    variables: Variables,
    layer: CacheLayer,
  ) => void;
  readonly listRecordId: (name: string) => RecordId;
  readonly listIdsField: string;
  readonly listNameOf: (recordId: RecordId) => string | null;
  readonly readKnownListIds: (
    context: ReadContext,
    name: string,
    top?: CacheLayer,
  ) => readonly RecordId[] | null;
  readonly readListField: (
    helpers: ListsReadHelpers,
    spec: FieldSpec,
    recordId: RecordId,
    previous: unknown,
  ) => {
    readonly missing: boolean;
    readonly value: unknown;
    readonly cascaded?: boolean;
    readonly requiredNullPath?: readonly (string | number)[];
  };
  readonly readInlineListField: (
    helpers: ListsReadHelpers,
    spec: FieldSpec,
    value: unknown,
    ownerRecordId: RecordId,
    previous: unknown,
  ) => {
    readonly missing: boolean;
    readonly value: unknown;
    readonly cascaded?: boolean;
    readonly requiredNullPath?: readonly (string | number)[];
  };
  readonly listIDOf: (spec: FieldSpec, parentId: RecordId) => string | undefined;
  readonly recordConnectionList: (
    helpers: ListsWriteHelpers,
    spec: FieldSpec,
    parentId: RecordId,
    fieldKey: string,
    connectionId: RecordId,
    single: Readonly<Record<string, unknown>>,
  ) => void;
  readonly seedMembership: (
    helpers: ListsWriteHelpers,
    spec: FieldSpec,
    ids: readonly RecordId[],
    direction: 'append' | 'prepend' | null,
    parentId?: RecordId,
  ) => void;
  readonly reconcileOffsetPage: (
    helpers: ListsWriteHelpers,
    spec: FieldSpec,
    targetIds: readonly RecordId[],
    direction: 'append' | 'prepend' | null,
  ) => void;
  readonly forgetSite: (
    helpers: ListsWriteHelpers,
    name: string,
    recordId: RecordId,
    fieldKey: string,
  ) => void;
  readonly forgetEmbeddedLists: (
    helpers: ListsWriteHelpers,
    selection: SubscriptionSelection,
    ownerRecordId: RecordId,
    rootPath: string,
  ) => void;
  readonly mergeDirection: (
    helpers: ListsWriteHelpers,
    spec: FieldSpec,
  ) => 'append' | 'prepend' | null;
  readonly mergeScalar: (
    helpers: ListsWriteHelpers,
    spec: FieldSpec,
    before: ResolvedField,
    value: unknown,
  ) => unknown;
  readonly mergeLinkArray: (
    helpers: ListsWriteHelpers,
    spec: FieldSpec,
    before: ResolvedField,
    targets: readonly (RecordId | null)[],
  ) => (RecordId | null)[];
  readonly removeRecord: (host: CacheCapabilityHost, recordId: RecordId, layer: CacheLayer) => void;
  readonly forgetParent: (host: CacheCapabilityHost, recordId: RecordId) => void;
  readonly pinnedRecords: (host: CacheCapabilityHost, into: Set<RecordId>) => void;
  readonly serializeLists: (
    host: CacheCapabilityHost,
    base: CacheLayer,
  ) => Record<string, SerializedList>;
  readonly serializeList: (
    host: CacheCapabilityHost,
    name: string,
    base: CacheLayer,
  ) => SerializedList | null;
  readonly drainDirtyListNames: (host: CacheCapabilityHost) => readonly string[];
  readonly hasDirtyLists: (host: CacheCapabilityHost) => boolean;
  readonly restoreLists: (
    host: CacheCapabilityHost,
    mode: 'replace' | 'preserve',
    entries: Readonly<Record<string, SerializedList>>,
    touched?: Set<RecordId>,
  ) => void;
  readonly clear: (host: CacheCapabilityHost) => void;
}

/** Optional `@paginate` cache page table and tracking capability. */
export interface PagesCapability {
  readonly ensureLoaded: (cache: Cache) => Promise<void>;
  readonly pageKey: (
    host: CacheCapabilityHost,
    artifact: Artifact,
    variables: Variables,
  ) => PageKey | null;
  readonly page: (host: CacheCapabilityHost, key: PageKey) => ConnectionSnapshot | null;
  readonly pageMode: (host: CacheCapabilityHost, key: PageKey) => 'SinglePage' | 'Infinite' | null;
  readonly knownPages: (host: CacheCapabilityHost, key: PageKey) => readonly ConnectionSnapshot[];
  readonly setPage: (
    host: CacheCapabilityHost,
    key: PageKey,
    page: ConnectionSnapshot,
    mode: 'SinglePage' | 'Infinite',
    pageVariables?: Variables,
  ) => void;
  readonly connection: (
    host: CacheCapabilityHost,
    artifact: Artifact,
    variables: Variables,
  ) => ConnectionSnapshot | null;
  readonly capturePage: (
    host: CacheCapabilityHost,
    artifact: Artifact,
    variables: Variables,
    pageVariables?: Variables,
  ) => ConnectionSnapshot | null;
  readonly adoptPage: (
    host: CacheCapabilityHost,
    artifact: Artifact,
    variables: Variables,
    options: { readonly direction: 'forward' | 'backward'; readonly pageVariables?: Variables },
  ) => boolean;
  readonly pinnedRecords: (host: CacheCapabilityHost, into: Set<RecordId>) => void;
  readonly serializePages: (
    host: CacheCapabilityHost,
    base: CacheLayer,
  ) => Record<PageKey, SerializedPage>;
  readonly drainDirtyPages: (
    host: CacheCapabilityHost,
    base: CacheLayer,
    existence: ReadonlySet<RecordId>,
  ) => Map<PageKey, SerializedPage | null>;
  readonly hasDirtyPages: (host: CacheCapabilityHost) => boolean;
  readonly restorePages: (
    host: CacheCapabilityHost,
    mode: 'replace' | 'preserve',
    entries: Readonly<Record<PageKey, SerializedPage>>,
  ) => void;
  readonly clear: (host: CacheCapabilityHost) => void;
}

/** Optional `@optimisticKey` stamping and remapping capability. */
export interface OptimisticCapability {
  readonly remapOptimistic: (
    host: CacheCapabilityHost,
    from: RecordId,
    to: RecordId,
    layer: CacheLayer,
  ) => boolean;
  readonly prepareAndStamp: (
    artifact: Artifact,
    optimistic: Readonly<Record<string, unknown>>,
    apply: (stamped: {
      readonly data: unknown;
      readonly sites: readonly OptimisticKeySite[];
    }) => void,
    waitBeforeApply?: Promise<void>,
  ) => void | Promise<void>;
  readonly remapKeys: (ctx: RequestContext, layer: CacheLayer) => void;
}

/** Optional client-side `@defer` / `@stream` tracking, retry, and incremental runner capability. */
export interface ClientDeferCapability {
  readonly trackerIfActive: (client: Client) => DeferredOccurrenceTracker | null;
  readonly getTrackerSync: (client: Client) => DeferredOccurrenceTracker | null;
  readonly ensureTracker: (client: Client) => Promise<DeferredOccurrenceTracker>;
  readonly subscribeStreamed: (client: Client, listener: () => void) => () => void;
  readonly initialState: (
    artifact: Artifact,
    variables: Variables,
    hasNext: boolean,
  ) => QueryResult['deferred'];
  readonly cacheInitialState: (
    client: Client,
    artifact: Artifact,
    variables: Variables,
  ) => QueryResult['deferred'];
  readonly activeClientSpecs: (artifact: Artifact) => readonly DeferredSpec[];
  readonly fragmentDeferredState: (
    client: Client,
    artifact: Artifact<'fragment'>,
    reference: FragmentReference | null | undefined,
  ) => FragmentDeferredSnapshot;
  readonly subscribeFragmentDeferred: (
    client: Client,
    artifact: Artifact<'fragment'>,
    reference: FragmentReference,
    listener: (snapshot: FragmentDeferredSnapshot) => void,
  ) => () => void;
  readonly fetchFragmentDeferred: (
    client: Client,
    artifact: Artifact<'fragment'>,
    reference: FragmentReference,
  ) => Promise<void>;
  readonly canRetryFragmentDeferred: (
    client: Client,
    artifact: Artifact<'fragment'>,
    reference: FragmentReference | null | undefined,
    label: string,
  ) => boolean;
  readonly retryFragmentDeferred: (
    client: Client,
    artifact: Artifact<'fragment'>,
    reference: FragmentReference,
    label: string,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<void>;
  readonly canRetryQueryDeferred: (
    client: Client,
    artifact: Artifact<'query'>,
    variables: Variables,
    label: string,
  ) => boolean;
  readonly retryQueryDeferred: <TData>(
    client: Client,
    store: DocumentStore<TData>,
    artifact: Artifact<'query', TData>,
    variables: Variables,
    label: string,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<void>;
  readonly serializePendingDeferred: (client: Client) => readonly SerializedDeferredOccurrence[];
  readonly hydratePendingDeferred: (
    client: Client,
    entries: readonly SerializedDeferredOccurrence[] | undefined,
  ) => void;
  readonly createSsrStream: (client: Client, options?: SsrStreamOptions) => SsrDeferredStream;
  readonly applyStreamPatch: (
    client: Client,
    patch: SerializedStreamPatch,
    options?: Omit<HydrateOptions, 'merge'>,
  ) => void;
  readonly runIncremental: (params: {
    readonly ctx: RequestContext;
    readonly response: TransportResponse;
    readonly clientDeferred: readonly DeferredSpec[];
    readonly queryKey: string;
    readonly effectiveErrors: readonly GraphQLResponseError[] | null;
    readonly commitInitial: (deferredRequestId: number | undefined) => void;
    readonly finishFragment: (outcome: {
      readonly aborted: boolean;
      readonly errors: readonly GraphQLResponseError[] | null;
      readonly hasData: boolean;
    }) => void;
  }) => Promise<void>;
  readonly clear: (client: Client) => void;
  readonly dispose: (client: Client) => void;
}

/** Optional client-side `@paginate` connection reading and page-fetching capability. */
export interface ClientPagesCapability {
  readonly readConnection: <TData>(
    client: Client,
    artifact: Artifact<'query', TData>,
    variables: Variables,
  ) => ConnectionSnapshot;
  readonly fetchPage: (
    client: Client,
    artifact: Artifact,
    variables: Variables,
    direction: 'forward' | 'backward',
    member?: string,
  ) => Promise<void>;
  readonly fetchFragmentPage: (
    client: Client,
    companion: Artifact,
    reference: FragmentReference,
    direction: 'forward' | 'backward',
    pageVariables: Variables,
  ) => Promise<void>;
}

/** Optional client-side missing-field recovery and `@refetchable` fragment refetch capability. */
export interface ClientRefetchCapability {
  readonly fetchMissingFields: <TKey = unknown>(
    client: Client,
    artifact: Artifact<ArtifactKind, unknown, unknown, TKey>,
    reference: FragmentReference | TKey,
    options?: {
      readonly signal?: AbortSignal;
      readonly force?: boolean;
      readonly cause?: RequestCause;
    },
  ) => Promise<readonly GraphQLResponseError[]>;
  readonly refetchFragment: (
    client: Client,
    companion: Artifact<'query'>,
    reference: FragmentReference,
    variables?: Variables,
    options?: { readonly policy?: CachePolicy; readonly signal?: AbortSignal },
  ) => Promise<QueryResult>;
  readonly reset: (client: Client) => void;
  readonly dispose: (client: Client) => void;
}

/** Optional client-side GraphQL subscription plugin and lifecycle capability. */
export interface ClientSubscriptionsCapability {
  readonly plugin: () => ClientPlugin;
}

/** Optional custom-scalar codec and rich leaf-cloning capability. */
export interface ScalarsCapability {
  readonly merge: (primary?: ScalarCodecs, fallback?: ScalarCodecs) => ScalarCodecs | undefined;
  readonly marshal: (
    value: unknown,
    type: string,
    modifiers: string,
    codecs: ScalarCodecs,
  ) => unknown;
  readonly unmarshal: (
    value: unknown,
    type: string,
    modifiers: string,
    codecs: ScalarCodecs,
    previous?: unknown,
  ) => unknown;
  readonly marshalVariable: (
    value: unknown,
    typeStr: string,
    inputTypes: Readonly<Record<string, Readonly<Record<string, string>>>>,
    codecs: ScalarCodecs,
  ) => unknown;
  readonly copyLeaf: (value: unknown, previous: unknown) => unknown;
}

/** Helpers passed to unkeyed embedded-object merge hooks. */
export interface EmbeddedMergeHelpers {
  readonly variables: Variables;
  readonly fragments: ReadonlyMap<string, SubscriptionSelection>;
  readonly mergeTypes: ReadonlySet<string>;
}

/** Optional heuristic unkeyed embedded object/array merging capability for `cache/write.ts`. */
export interface EmbeddedMergeCapability {
  readonly mergeSingle: (
    helpers: EmbeddedMergeHelpers,
    selection: SubscriptionSelection,
    before: ResolvedField,
    incoming: Readonly<Record<string, unknown>>,
    type: string,
    recordId: RecordId,
    fieldKey: string,
  ) => Readonly<Record<string, unknown>>;
  readonly mergeArray: (
    helpers: EmbeddedMergeHelpers,
    spec: FieldSpec,
    previous: readonly unknown[],
    incoming: readonly unknown[],
    recordId: RecordId,
    fieldKey: string,
  ) => readonly unknown[];
}

/** Coordinator handle returned by `WindowRefetchCapability`. */
export interface WindowRefetchCoordinator {
  sync(): void;
  dispose(): void;
}

/** Optional window `focus` / `online` refetch coordinator capability for `Client`. */
export interface WindowRefetchCapability {
  readonly create: (options: {
    readonly client: Client;
    readonly stores: ReadonlySet<DocumentStore>;
    readonly storePolicies: WeakMap<
      DocumentStore,
      { readonly refetchOnFocus?: boolean; readonly refetchOnReconnect?: boolean }
    >;
  }) => WindowRefetchCoordinator;
}

/** Capability hooks accepted by `CacheConfig.capabilities` and `createModularCache`. */
export interface CacheCapabilities {
  readonly snapshot?: SnapshotCapability | false | null;
  readonly loading?: LoadingCapability | false | null;
  readonly defer?: DeferReadCapability | false | null;
  readonly required?: RequiredReadCapability | false | null;
  readonly lists?: ListsCapability | false | null;
  readonly pages?: PagesCapability | false | null;
  readonly optimistic?: OptimisticCapability | false | null;
  readonly scalars?: ScalarsCapability | false | null;
  readonly embeddedMerge?: EmbeddedMergeCapability | false | null;
}

/** Resolved non-optional capability slots held internally by a `Cache` instance. */
export interface ResolvedCacheCapabilities {
  readonly snapshot: SnapshotCapability | null;
  readonly loading: LoadingCapability | null;
  readonly defer: DeferReadCapability | null;
  readonly required: RequiredReadCapability | null;
  readonly lists: ListsCapability | null;
  readonly pages: PagesCapability | null;
  readonly optimistic: OptimisticCapability | null;
  readonly scalars: ScalarsCapability | null;
  readonly embeddedMerge: EmbeddedMergeCapability | null;
}

/** Capability hooks accepted by `ClientConfig.capabilities` and `createModularClient`. */
export interface RuntimeCapabilities extends CacheCapabilities {
  readonly clientDefer?: ClientDeferCapability | false | null;
  readonly clientPages?: ClientPagesCapability | false | null;
  readonly refetch?: ClientRefetchCapability | false | null;
  readonly subscriptions?: ClientSubscriptionsCapability | false | null;
  readonly windowRefetch?: WindowRefetchCapability | false | null;
}

/** Resolved capability slots held internally by a `Client` instance. */
export interface ResolvedRuntimeCapabilities extends ResolvedCacheCapabilities {
  readonly clientDefer: ClientDeferCapability | null;
  readonly clientPages: ClientPagesCapability | null;
  readonly refetch: ClientRefetchCapability | null;
  readonly subscriptions: ClientSubscriptionsCapability | null;
  readonly windowRefetch: WindowRefetchCapability | null;
}

/** Empty cache capability set: every optional subsystem is omitted for minimal SPA bundles. */
export const EMPTY_CACHE_CAPABILITIES: ResolvedCacheCapabilities = /* @__PURE__ */ Object.freeze({
  snapshot: null,
  loading: null,
  defer: null,
  required: null,
  lists: null,
  pages: null,
  optimistic: null,
  scalars: null,
  embeddedMerge: null,
});

/** Empty runtime capability set: every optional subsystem is omitted for minimal SPA bundles. */
export const EMPTY_RUNTIME_CAPABILITIES: ResolvedRuntimeCapabilities =
  /* @__PURE__ */ Object.freeze({
    ...EMPTY_CACHE_CAPABILITIES,
    clientDefer: null,
    clientPages: null,
    refetch: null,
    subscriptions: null,
    windowRefetch: null,
  });

declare const FLAMME_CAP_SNAPSHOT: boolean | undefined;
declare const FLAMME_CAP_LOADING: boolean | undefined;
declare const FLAMME_CAP_DEFER: boolean | undefined;
declare const FLAMME_CAP_REQUIRED: boolean | undefined;
declare const FLAMME_CAP_LISTS: boolean | undefined;
declare const FLAMME_CAP_PAGINATE: boolean | undefined;
declare const FLAMME_CAP_OPTIMISTIC: boolean | undefined;
declare const FLAMME_CAP_SCALARS: boolean | undefined;
declare const FLAMME_CAP_EMBEDDED_MERGE: boolean | undefined;
declare const FLAMME_CAP_REFETCH: boolean | undefined;
declare const FLAMME_CAP_SUBSCRIPTIONS: boolean | undefined;
declare const FLAMME_CAP_WINDOW_REFETCH: boolean | undefined;

const CAP_SNAPSHOT: boolean = typeof FLAMME_CAP_SNAPSHOT === 'undefined' || FLAMME_CAP_SNAPSHOT;
const CAP_LOADING: boolean = typeof FLAMME_CAP_LOADING === 'undefined' || FLAMME_CAP_LOADING;
const CAP_DEFER: boolean = typeof FLAMME_CAP_DEFER === 'undefined' || FLAMME_CAP_DEFER;
const CAP_REQUIRED: boolean = typeof FLAMME_CAP_REQUIRED === 'undefined' || FLAMME_CAP_REQUIRED;
const CAP_LISTS: boolean = typeof FLAMME_CAP_LISTS === 'undefined' || FLAMME_CAP_LISTS;
const CAP_PAGINATE: boolean = typeof FLAMME_CAP_PAGINATE === 'undefined' || FLAMME_CAP_PAGINATE;
const CAP_OPTIMISTIC: boolean =
  typeof FLAMME_CAP_OPTIMISTIC === 'undefined' || FLAMME_CAP_OPTIMISTIC;
const CAP_SCALARS: boolean = typeof FLAMME_CAP_SCALARS === 'undefined' || FLAMME_CAP_SCALARS;
const CAP_EMBEDDED_MERGE: boolean =
  typeof FLAMME_CAP_EMBEDDED_MERGE === 'undefined' || FLAMME_CAP_EMBEDDED_MERGE;
const CAP_REFETCH: boolean = typeof FLAMME_CAP_REFETCH === 'undefined' || FLAMME_CAP_REFETCH;
const CAP_SUBSCRIPTIONS: boolean =
  typeof FLAMME_CAP_SUBSCRIPTIONS === 'undefined' || FLAMME_CAP_SUBSCRIPTIONS;
const CAP_WINDOW_REFETCH: boolean =
  typeof FLAMME_CAP_WINDOW_REFETCH === 'undefined' || FLAMME_CAP_WINDOW_REFETCH;

const ANY_CACHE_CAP: boolean =
  CAP_SNAPSHOT ||
  CAP_LOADING ||
  CAP_DEFER ||
  CAP_REQUIRED ||
  CAP_LISTS ||
  CAP_PAGINATE ||
  CAP_OPTIMISTIC ||
  CAP_SCALARS ||
  CAP_EMBEDDED_MERGE;

const ANY_RUNTIME_CAP: boolean =
  ANY_CACHE_CAP ||
  CAP_DEFER ||
  CAP_PAGINATE ||
  CAP_REFETCH ||
  CAP_SUBSCRIPTIONS ||
  CAP_WINDOW_REFETCH;

function pickCap<T>(value: T | false | null | undefined): T | null {
  return value === false ? null : (value ?? null);
}

/** Normalizes partial `CacheCapabilities` into explicit `null`-filled slots without importing defaults. */
export function resolveModularCacheCapabilities(
  input?: CacheCapabilities,
): ResolvedCacheCapabilities {
  if (!ANY_CACHE_CAP || input === undefined) {
    return EMPTY_CACHE_CAPABILITIES;
  }
  return {
    snapshot: CAP_SNAPSHOT ? pickCap(input.snapshot) : null,
    loading: CAP_LOADING ? pickCap(input.loading) : null,
    defer: CAP_DEFER ? pickCap(input.defer) : null,
    required: CAP_REQUIRED ? pickCap(input.required) : null,
    lists: CAP_LISTS ? pickCap(input.lists) : null,
    pages: CAP_PAGINATE ? pickCap(input.pages) : null,
    optimistic: CAP_OPTIMISTIC ? pickCap(input.optimistic) : null,
    scalars: CAP_SCALARS ? pickCap(input.scalars) : null,
    embeddedMerge: CAP_EMBEDDED_MERGE ? pickCap(input.embeddedMerge) : null,
  };
}

/** Normalizes partial `RuntimeCapabilities` into explicit `null`-filled slots without importing defaults. */
export function resolveModularRuntimeCapabilities(
  input?: RuntimeCapabilities,
): ResolvedRuntimeCapabilities {
  if (!ANY_RUNTIME_CAP || input === undefined) {
    return EMPTY_RUNTIME_CAPABILITIES;
  }
  return {
    ...resolveModularCacheCapabilities(input),
    clientDefer: CAP_DEFER ? pickCap(input.clientDefer) : null,
    clientPages: CAP_PAGINATE ? pickCap(input.clientPages) : null,
    refetch: CAP_REFETCH ? pickCap(input.refetch) : null,
    subscriptions: CAP_SUBSCRIPTIONS ? pickCap(input.subscriptions) : null,
    windowRefetch: CAP_WINDOW_REFETCH ? pickCap(input.windowRefetch) : null,
  };
}

const cacheCapabilitiesMap = new WeakMap<Cache, ResolvedCacheCapabilities>();
const clientCapabilitiesMap = new WeakMap<Client, ResolvedRuntimeCapabilities>();

/** Associates resolved capabilities with a `Cache` instance. */
export function setCacheCapabilities(cache: Cache, capabilities: ResolvedCacheCapabilities): void {
  if (ANY_CACHE_CAP) {
    cacheCapabilitiesMap.set(cache, capabilities);
  }
}

/** Reads the resolved capabilities attached to a `Cache` instance. */
export function cacheCapabilitiesOf(cache: Cache): ResolvedCacheCapabilities {
  return ANY_CACHE_CAP
    ? (cacheCapabilitiesMap.get(cache) ?? EMPTY_CACHE_CAPABILITIES)
    : EMPTY_CACHE_CAPABILITIES;
}

/** Associates resolved capabilities with a `Client` instance. */
export function setClientCapabilities(
  client: Client,
  capabilities: ResolvedRuntimeCapabilities,
): void {
  if (ANY_RUNTIME_CAP) {
    clientCapabilitiesMap.set(client, capabilities);
  }
}

/** Reads the resolved capabilities attached to a `Client` instance. */
export function clientCapabilitiesOf(client: Client): ResolvedRuntimeCapabilities {
  return ANY_RUNTIME_CAP
    ? (clientCapabilitiesMap.get(client) ?? EMPTY_RUNTIME_CAPABILITIES)
    : EMPTY_RUNTIME_CAPABILITIES;
}

/** `true` when `value` is a loading frame according to `cache`'s installed loading capability. */
export function isLoadingFrameFor(cache: Cache, value: unknown): value is Record<string, unknown> {
  return CAP_LOADING ? (cacheCapabilitiesOf(cache).loading?.isLoadingFrame(value) ?? false) : false;
}

/** Throws a clear actionable error when an application invokes a disabled capability method. */
export function missingCapabilityError(capabilityName: string, method: string): Error {
  return new Error(
    `Cannot call ${method}: "${capabilityName}" capability is disabled on this modular instance.`,
  );
}
