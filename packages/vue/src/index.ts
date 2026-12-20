/**
 * `@flamme-graphql/vue` — the Vue side of a Flamme artifact: the app plugin and one composable per
 * document kind, all reading the injected client (§8).
 *
 * Everything reactive this package owns is a `shallowRef` written by a cache callback plus
 * `computed` selectors over it; the cache itself is never wrapped in `reactive`/`ref` (D6). The two
 * loading predicates come from `@flamme-graphql/runtime` and are re-exported for template use (§8.7).
 */
export {
  FLAMME_CLIENTS_KEY,
  FLAMME_KEY,
  FlammePlugin,
  createFlamme,
  useClientFor,
  useFlamme,
} from './client.js';
export type {
  FlammeApp,
  FlammeClientOptions,
  FlammeLocalOptions,
  FlammeOptions,
  FlammePluginOptions,
} from './client.js';

/** The composables a generated per-client barrel exports (`$flamme/<client>`). */
export { bindClient } from './bind.js';
export type { BoundFlammeComposables } from './bind.js';

export { useSyncStatus } from './sync.js';
export type { SyncStatusHandle } from './sync.js';

export { useQuery } from './query.js';
export type { QueryHandle, UseQueryOptions } from './query.js';

/** The awaited SSR read of a document no route loader covers (§8.11). */
export { useAwaitedQuery } from './ssr.js';

export { useFragment, usePaginatedFragment, useRefetchableFragment } from './fragment.js';
export type {
  FragmentHandle,
  PaginatedFragmentHandle,
  PaginatedFragmentOptions,
  RefetchFragmentOptions,
  RefetchFragmentVariables,
  RefetchableFragmentHandle,
  ThenableFragmentHandle,
  UseFragmentOptions,
} from './fragment.js';

export { Deferred, useDeferred } from './deferred.js';
export type { DeferredBoundary, DeferredInput, DeferredSource } from './deferred.js';

export { useMutation } from './mutation.js';
export type { DeepPartial, MutateOptions, MutationHandle, MutationOutcome } from './mutation.js';

export { useSubscription } from './subscription.js';
export type { SubscriptionHandle } from './subscription.js';

export {
  FLAMME_DEVTOOLS_INSPECTOR_ID,
  FLAMME_DEVTOOLS_PLUGIN_ID,
  FLAMME_DEVTOOLS_TIMELINE_ID,
  buildInspectorState,
  buildInspectorTree,
  createDevtoolsTracker,
  extractDevtoolsSnapshot,
  setupFlammeDevtools,
} from './devtools.js';
export type {
  DevtoolsActiveQuerySnapshot,
  DevtoolsCacheSubscriptionSnapshot,
  DevtoolsClientSnapshot,
  DevtoolsClientTarget,
  DevtoolsHandle,
  DevtoolsHookLike,
  DevtoolsInspectorState,
  DevtoolsLayerKind,
  DevtoolsLayerSnapshot,
  DevtoolsLiveSubscriptionSnapshot,
  DevtoolsNodeTag,
  DevtoolsOperationSnapshot,
  DevtoolsOutboxEntrySnapshot,
  DevtoolsOutboxSnapshot,
  DevtoolsPluginApiLike,
  DevtoolsPluginDescriptor,
  DevtoolsRecordSnapshot,
  DevtoolsSetupOptions,
  DevtoolsSnapshot,
  DevtoolsStateField,
  DevtoolsTracker,
  DevtoolsTreeNode,
} from './devtools.js';

export { Pending, PendingValue, isLoaded, isPending } from '@flamme-graphql/runtime';
export { fragmentKey, isFragmentRef } from '@flamme-graphql/runtime';

export type {
  Artifact,
  ArtifactData,
  ArtifactInput,
  ArtifactKey,
  CachePolicy,
  Client,
  DataSource,
  DeferredState,
  DeferredStatus,
  FragmentRef,
  FragmentReference,
  GraphQLResponseError,
  LoadedBranchOf,
  LoadingType,
  PageInfo,
  QueryResult,
  SerializedCache,
  Variables,
} from '@flamme-graphql/runtime';
