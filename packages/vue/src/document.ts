/**
 * `@flamme-graphql/vue/document` — thin document-cache Vue 3 engine selected by the generated
 * `$flamme/vue` entry when `cacheMode: 'document'` is set in `flamme.config.ts`.
 *
 * Keeps full `$result`/`$input` type inference, reactive variables, cache policies
 * (`'CacheOrNetwork'` cache-first, `'NetworkOnly'`, `'CacheOnly'`, `'CacheAndNetwork'`), custom
 * scalar codecs, and abort-on-unmount/supersede without bundling the normalized entity cache,
 * layers, lists, pagination, or fragment subscriptions. Switching between `'document'` and
 * `'normalized'` is a one-line change to `cacheMode` in `flamme.config.ts`.
 */
export {
  FLAMME_DOCUMENT_KEY,
  FlammePlugin,
  createDocumentClient,
  createFlamme,
  useFlamme,
} from './document/client.js';
export type {
  DocumentClient,
  DocumentClientMutationOptions,
  DocumentClientOptions,
  DocumentClientQueryOptions,
  DocumentFlammeApp,
  DocumentFlammeOptions,
  DocumentPluginOptions,
  DocumentQueryResult,
  DocumentRequestOptions,
} from './document/client.js';

export { useQuery } from './document/query.js';
export type { DocumentQueryHandle, DocumentUseQueryOptions } from './document/query.js';

export { useMutation } from './document/mutation.js';
export type {
  DocumentMutateArgs,
  DocumentMutateOptions,
  DocumentMutationHandle,
  DocumentMutationOutcome,
  DocumentUseMutationOptions,
} from './document/mutation.js';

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
