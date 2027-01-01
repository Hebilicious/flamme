/**
 * `@flamme-graphql/vue/lite` — opt-in thin document-cache Vue 3 client preset for compiled Flamme
 * query and mutation artifacts.
 *
 * Keeps full `$result`/`$input` type inference, reactive variables, cache policies
 * (`'CacheOrNetwork'` cache-first, `'NetworkOnly'`, `'CacheOnly'`, `'CacheAndNetwork'`), and
 * abort-on-unmount/supersede without bundling the normalized entity cache, layers, lists,
 * pagination, or fragment subscriptions. Upgrading to full `@flamme-graphql/vue` requires only
 * changing the import from `@flamme-graphql/vue/lite` to `@flamme-graphql/vue`.
 */
export {
  FLAMME_LITE_KEY,
  FlammePlugin,
  createFlamme,
  createLiteClient,
  useFlamme,
} from './lite/client.js';
export type {
  LiteCachePolicy,
  LiteClient,
  LiteClientMutationOptions,
  LiteClientOptions,
  LiteClientQueryOptions,
  LiteFlammeApp,
  LiteFlammeOptions,
  LitePluginOptions,
  LiteQueryResult,
  LiteRequestOptions,
} from './lite/client.js';

export { useQuery } from './lite/query.js';
export type { LiteQueryHandle, LiteUseQueryOptions } from './lite/query.js';

export { useMutation } from './lite/mutation.js';
export type {
  LiteMutateArgs,
  LiteMutateOptions,
  LiteMutationHandle,
  LiteMutationOutcome,
  LiteUseMutationOptions,
} from './lite/mutation.js';

export type {
  Artifact,
  ArtifactData,
  ArtifactInput,
  CachePolicy,
  DataSource,
  GraphQLResponseError,
  ScalarCodecs,
  TransportFn,
  TransportRequest,
  TransportResponse,
  Variables,
} from '@flamme-graphql/runtime';
