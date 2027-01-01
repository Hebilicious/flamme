/**
 * `@flamme-graphql/runtime` — the shared contract module.
 *
 * This module owns every artifact, result, pipeline, lifecycle and cache **type** the other slices
 * compile against, plus the three pieces of runtime behaviour that are pure and framework-agnostic:
 * the `Pending` sentinel with its frame marker (`./loading.js`), the ` $fragments` masking channel
 * (`./mask.js`), and the public runtime error classes (`./errors.js`).
 *
 * The §5 client (its plugins, the pipeline runner, the document store and the lifecycle) and the
 * §6 cache are real implementations behind those declarations. Dependency direction: this package
 * imports nothing from the workspace, never `vue` and never `@flamme-graphql/core` (§2.2 rule 3, D1).
 */

export { isLoaded, isPending, Pending, PendingValue } from './loading.js';
export { isComplete } from './complete.js';
export type { CompleteResultOf, PartialResult } from './complete.js';
export type { IncrementalPatch } from './incremental.js';
export { INCREMENTAL_ACCEPT, isMultipart } from './network/accept.js';
export { readMultipartResponse } from './network/incremental.js';
export { createFragmentRef, fragmentKey, hasFragment, isFragmentRef } from './mask.js';
export { resolveRefetchArtifact } from './artifact.js';
export { isClientDeferredReference } from './deferred-lite.js';
export { REQUIRED_MISSING_TYPENAME } from './required.js';
export {
  ClientDisposedError,
  GraphQLHttpError,
  FlammeRuntimeError,
  HttpError,
  MissingFragmentSpreadError,
  MissingRecordError,
  NetworkError,
  SnapshotLimitExceededError,
  SnapshotScopeMismatchError,
  SnapshotVersionMismatchError,
  SubscriptionTransportError,
  UnknownListError,
  UnknownPaginationError,
} from './errors.js';
export type { SnapshotLimitKey } from './errors.js';

export type {
  Artifact,
  ArtifactData,
  ArtifactInput,
  ArtifactKey,
  ArtifactKind,
  CachePolicy,
  DataSource,
  DeferredOccurrenceId,
  DeferredSpec,
  DeferredState,
  DeferredStatus,
  DirectiveSpec,
  FieldSpec,
  FragmentAliasSpec,
  FragmentKey,
  FragmentMarker,
  FragmentRef,
  FragmentReference,
  FragmentSpec,
  FrameKey,
  GraphQLValue,
  Incremental,
  InputObject,
  ListInsertMode,
  ListOperation,
  ListSpec,
  ListWhen,
  LoadingSpec,
  PaginationSpec,
  RecordId,
  RefetchSpec,
  RefetchTargetSpec,
  SubscriptionSelection,
  Variables,
  WhenCondition,
} from './artifact.js';

export type { LoadedBranchOf, LoadingType } from './loading.js';

export { Client, createClient } from './client-full.js';
export {
  attachObserverPlugin,
  createClientResolver,
  createModularClient,
  isClientDisposed,
  pluginsFor,
} from './client.js';
export type {
  CacheCapabilities,
  ClientDeferCapability,
  ClientPagesCapability,
  ClientRefetchCapability,
  ClientSubscriptionsCapability,
  DeferReadCapability,
  EmbeddedMergeCapability,
  ListsCapability,
  LoadingCapability,
  OptimisticCapability,
  PagesCapability,
  RequiredReadCapability,
  RuntimeCapabilities,
  ScalarsCapability,
  SnapshotCapability,
  WindowRefetchCapability,
} from './capabilities.js';
export {
  hydrateCache,
  hydrateCacheJSON,
  hydrateCacheMissing,
  hasSerializedCacheChanges,
  serializeCache,
  serializeCacheChanges,
  serializeCacheJSON,
  snapshotCapability,
} from './cache/snapshot.js';
export { loadingCapability } from './cache/read-loading.js';
export { deferReadCapability } from './cache/read-defer.js';
export { requiredReadCapability } from './cache/read-required.js';
export { listsCapability } from './cache/lists-capability.js';
export { pagesCapability } from './cache/page-store.js';
export { optimisticCapability } from './cache/optimistic-capability.js';
export { scalarsCapability } from './cache/scalars-capability.js';
export { embeddedMergeCapability } from './cache/write-merge.js';
export { clientDeferCapability } from './client-defer.js';
export { clientPagesCapability } from './client-pagination.js';
export { clientRefetchCapability } from './client-refetch.js';
export { clientSubscriptionsCapability } from './client-subscriptions.js';
export { windowRefetchCapability } from './client-window-refetch.js';
export type {
  ClientConfig,
  ClientResolver,
  FlammeClients,
  GraphQLResponseError,
  MutationOptions,
  ObserveOptions,
  PersistedQueryConfig,
  PersistedQueryOptions,
  PersistedQuerySpec,
  QueryOptions,
  ResolvedClientConfig,
  ResolvedPersistedQueryConfig,
  SubscribeFn,
  SubscriptionHandlers,
  TransportFn,
  TransportRequest,
  TransportResponse,
} from './client.js';

export { requestStateOf } from './pipeline.js';
export type { ClientPlugin, PipelineStage, RequestContext } from './pipeline.js';
export {
  allocateCorrelationId,
  emitRequestTrace,
  formatRequestCause,
  observeRequestTrace,
} from './causality.js';
export type {
  RequestCause,
  RequestCauseReason,
  RequestOutcomeKind,
  RequestTraceEvent,
  RequestTraceListener,
} from './causality.js';

export { createQueryLifecycle, DefaultQueryLifecycle } from './lifecycle.js';
export type {
  QueryLifecycle,
  QueryLifecycleOptions,
  RequestOutcome,
  StoreLifecycle,
} from './lifecycle.js';

export { DocumentStore } from './store.js';
export type { DocumentStoreOptions, SendOptions } from './store.js';
export type { QueryResult } from './result.js';

export { stableStringify } from './requests.js';

export {
  CACHE_MISS,
  applyOperations,
  cachePlugin,
  defaultPlugins,
  fetchPlugin,
  fragmentPlugin,
  isAbortError,
  isCacheMiss,
  kindPlugin,
  mutationPlugin,
  queryPlugin,
  subscriptionPlugin,
  throwOnError,
} from './plugins/index.js';
export type { DefaultPluginsOptions, ThrowOnErrorOptions } from './plugins/index.js';

export { createFetchTransport, isPersistedQueryMiss } from './network/transport.js';
export type { FetchHeaders, FetchLike, FetchTransportOptions } from './network/transport.js';
export { createWebSocketTransport } from './network/websocket.js';
export type {
  SubscriptionTransport,
  WebSocketEventLike,
  WebSocketFactory,
  WebSocketLike,
  WebSocketTransportOptions,
} from './network/websocket.js';
export { createSseTransport } from './network/sse.js';
export type { SseMode, SseTransportOptions } from './network/sse.js';
export { createSubscriptionRouter } from './network/router.js';
export type { SubscriptionRouterOptions } from './network/router.js';

export { isOptimisticId, OPTIMISTIC_ID_PREFIX } from './optimistic.js';
export type { OptimisticKeySite } from './optimistic.js';
export { marshalInputs } from './variables.js';
export type { ScalarCodec, ScalarCodecFn, ScalarCodecs } from './scalars.js';
export { readDocument, writeDocument, ROOT_RECORD } from './reader.js';
export type { DocumentRead, ReadDocumentOptions, WriteDocumentOptions } from './reader.js';
export type { FragmentStatus } from './fragment-status.js';

export {
  Cache,
  GarbageCollector,
  countPage,
  createModularCache,
  extractPageInfo,
  subscriptionEntriesOf,
} from './cache.js';
export { cursorHandlers, offsetHandlers } from './cache/page-handlers.js';
export type {
  CacheConfig,
  CacheFieldModifier,
  CacheGcConfig,
  CacheLayer,
  CacheMessage,
  ConnectionSnapshot,
  GarbageCollectorOptions,
  InvalidateOptions,
  ListHandle,
  ListMutationOptions,
  ListSnapshot,
  OffsetHandlers,
  PageInfo,
  ReadOptions,
  ReadResult,
  StorageSnapshot,
  SubscriptionEntrySnapshot,
  SubscriptionSpec,
  WriteOptions,
  WriteResult,
} from './cache.js';
export { checkSnapshotScope, computeSnapshotScope, DEFAULT_SNAPSHOT_LIMITS } from './serialize.js';
export type {
  HydrateMergeMode,
  HydrateOptions,
  PageKey,
  SerializedCache,
  SerializedChanges,
  SerializedList,
  SerializedPage,
  SerializedRecordFields,
  SerializedRecordLinks,
  SnapshotLimits,
  SnapshotScopeInput,
} from './serialize.js';

export type { FlammeRuntimeErrorOptions } from './errors.js';
export type { FragmentDeferredSnapshot, SerializedDeferredOccurrence } from './deferred-tracker.js';
export type {
  SerializedDeferredSettlement,
  SerializedSsrBootstrap,
  SerializedStreamListPatch,
  SerializedStreamPatch,
  SsrDeferredStream,
  SsrDeferredStreamState,
  SsrStreamOptions,
} from './ssr-stream.js';
