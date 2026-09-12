/**
 * `@houdini-vue/runtime` — the shared contract module.
 *
 * This module owns every artifact, result, pipeline, lifecycle and cache **type** the other slices
 * compile against, plus the three pieces of runtime behaviour that are pure and framework-agnostic:
 * the `Pending` sentinel with its frame marker (`./loading.js`), the ` $fragments` masking channel
 * (`./mask.js`), and the public runtime error classes (`./errors.js`).
 *
 * Everything else is a **contract declaration** (`declare class` / `declare function`): it carries
 * the exact signature the implementing slice fills in, and is exported type-only so the package
 * never exposes a runtime binding it does not have. Dependency direction: this package imports
 * nothing from the workspace, never `vue` and never `@houdini-vue/core` (§2.2 rule 3, D1).
 */

/* -------------------------------------------------------------------------- values (§2.1) */

export { isLoaded, isPending, Pending, PendingValue } from './loading.js';
export { fragmentKey, isFragmentRef } from './mask.js';
export {
  ClientDisposedError,
  FrozenSnapshotError,
  GraphQLHttpError,
  HoudiniRuntimeError,
  HttpError,
  MaskedFieldReadError,
  MissingFragmentSpreadError,
  MissingRecordError,
  NetworkError,
  SnapshotVersionMismatchError,
  SubscriptionTransportError,
  UnknownListError,
  UnknownPaginationError,
} from './errors.js';

/* ------------------------------------------------------------- the artifact format (§3.2) */

export type {
  Artifact,
  ArtifactData,
  ArtifactInput,
  ArtifactKey,
  ArtifactKind,
  CachePolicy,
  DataSource,
  DirectiveSpec,
  FieldSpec,
  FragmentKey,
  FragmentMarker,
  FragmentRef,
  FragmentReference,
  FragmentSpec,
  FrameKey,
  GraphQLValue,
  InputObject,
  ListOperation,
  ListSpec,
  LoadingSpec,
  PaginationSpec,
  RecordId,
  RefetchSpec,
  SubscriptionSelection,
  Variables,
} from './artifact.js';

/* ------------------------------------------------------------------ the sentinel and predicates */

export type { LoadedBranchOf, LoadingType } from './loading.js';

/* ------------------------------------------------------------------------------ the runtime (§5) */

export type {
  Client,
  ClientConfig,
  GraphQLResponseError,
  MutationOptions,
  ObserveOptions,
  QueryOptions,
  ResolvedClientConfig,
  SubscribeFn,
  TransportFn,
  TransportRequest,
  TransportResponse,
  createClient,
} from './client.js';
export type { ClientPlugin, PipelineStage, RequestContext } from './pipeline.js';
export type { DefaultQueryLifecycle, QueryLifecycle, QueryLifecycleOptions, createQueryLifecycle } from './lifecycle.js';
export type { DocumentStore, DocumentStoreOptions, SendOptions } from './store.js';
export type { QueryResult } from './result.js';
export type { DisposalStack } from './disposal.js';

/* -------------------------------------------------------------------------------- the cache (§6) */

export {
  Cache,
  CacheSubscriptions,
  GarbageCollector,
  InMemoryStorage,
  ListManager,
  StaleManager,
  computeID,
  computeKey,
  cursorHandlers,
  evaluateKey,
  extractPageInfo,
  keyFieldsForType,
} from './cache.js';
export type {
  CacheConfig,
  CacheLayer,
  CacheMessage,
  ConnectionSnapshot,
  ListHandle,
  ListSnapshot,
  PageInfo,
  ReadOptions,
  ReadResult,
  StorageSnapshot,
  SubscriptionSpec,
  WriteOptions,
  WriteResult,
} from './cache.js';
export type { PageKey, SerializedCache, SerializedPage } from './serialize.js';

/* ------------------------------------------------------------------------------------ errors (§12) */

export type { HoudiniRuntimeErrorOptions } from './errors.js';
