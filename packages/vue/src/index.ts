/**
 * `@houdini-vue/vue` — the Vue side of a Houdini artifact: the app plugin and one composable per
 * document kind, all reading the injected client (§8).
 *
 * Everything reactive this package owns is a `shallowRef` written by a cache callback plus
 * `computed` selectors over it; the cache itself is never wrapped in `reactive`/`ref` (D6). The two
 * loading predicates come from `@houdini-vue/runtime` and are re-exported for template use (§8.7).
 */
export { HOUDINI_KEY, HoudiniVue, createHoudini, useHoudini } from './client.js';
export type { HoudiniApp, HoudiniOptions, HoudiniVueOptions } from './client.js';

export { useQuery } from './query.js';
export type { QueryHandle, UseQueryOptions } from './query.js';

export { useFragment } from './fragment.js';
export type { FragmentHandle } from './fragment.js';

export { useMutation } from './mutation.js';
export type { DeepPartial, MutateOptions, MutationHandle } from './mutation.js';

export { useSubscription } from './subscription.js';
export type { SubscriptionHandle } from './subscription.js';

/* The predicates and the sentinel, re-exported so a template can import them from one place (§8.7). */
export { Pending, PendingValue, isLoaded, isPending } from '@houdini-vue/runtime';
export { fragmentKey, isFragmentRef } from '@houdini-vue/runtime';

/* Types a component or its `defineProps` names without importing the runtime directly (§8 intro). */
export type {
  Artifact,
  ArtifactData,
  ArtifactInput,
  ArtifactKey,
  CachePolicy,
  Client,
  DataSource,
  FragmentRef,
  FragmentReference,
  GraphQLResponseError,
  LoadedBranchOf,
  LoadingType,
  PageInfo,
  QueryResult,
  SerializedCache,
  Variables,
} from '@houdini-vue/runtime';
