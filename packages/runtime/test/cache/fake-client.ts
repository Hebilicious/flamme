/**
 * A typed `Client` double for the cache tests. The cache slice owns `cursorHandlers`, whose declared
 * signature takes a `Client`; rather than casting an object into shape (which would hide a future
 * signature change), this implements the whole declared surface and fails loudly on the members the
 * cache never touches.
 */
import type {
  Artifact,
  Cache,
  Client,
  ConnectionSnapshot,
  DocumentStore,
  FragmentReference,
  GraphQLResponseError,
  MutationOptions,
  ObserveOptions,
  PageInfo,
  QueryLifecycle,
  QueryLifecycleOptions,
  QueryOptions,
  QueryResult,
  ResolvedClientConfig,
  SerializedCache,
  SerializedChanges,
  Variables,
} from '../../src/index.js';

/** One recorded page request. */
export interface PageFetch {
  readonly direction: 'next' | 'previous';
  readonly variables: Variables;
}

/** A `Client` whose only working members are the ones the cache’s page helpers use. */
export interface FakeClient extends Client {
  /** Every page request the handlers made, in order. */
  readonly fetches: readonly PageFetch[];
  /** Install the write a page request performs; the cache tests own the payload. */
  onFetchPage(handler: (direction: 'next' | 'previous', variables: Variables) => void): void;
}

export const EMPTY_PAGE_INFO: PageInfo = {
  startCursor: null,
  endCursor: null,
  hasNextPage: false,
  hasPreviousPage: false,
};

const EMPTY_RESULT = {
  data: null,
  errors: null,
  fetching: false,
  partial: false,
  stale: false,
  source: null,
  variables: null,
  extensions: null,
  hasNext: false,
  deferred: {},
};

function notImplemented(member: string): never {
  throw new Error(`the cache test double does not implement Client.${member}`);
}

/** Builds the double around a real cache. */
export function createFakeClient(cache: Cache): FakeClient {
  const fetches: PageFetch[] = [];
  let handler: ((direction: 'next' | 'previous', variables: Variables) => void) | undefined;

  const lifecycle = <TData>(_options: QueryLifecycleOptions<TData>): QueryLifecycle<TData> => ({
    result: EMPTY_RESULT,
    snapshot: null,
    subscribe: () => () => {},
    fetch: async () => EMPTY_RESULT,
    invalidate: () => {},
    dispose: () => {},
  });

  const config: ResolvedClientConfig = {
    fetch: async () => ({ data: null }),
    cache,
    plugins: [],
    cachePolicy: 'CacheOrNetwork',
    keys: {},
    defaultKeys: ['id'],
    scalars: {},
    enabled: true,
    fetchMissing: false,
    lifecycle,
  };

  return {
    cache,
    config,
    epoch: 0,
    observe: <TData>(_options: ObserveOptions<TData>): DocumentStore<TData> =>
      notImplemented('observe'),
    query: async <TData>(_artifact: Artifact<'query', TData>, _options?: QueryOptions<unknown>) =>
      EMPTY_RESULT,
    mutate: async <TData>(
      _artifact: Artifact<'mutation', TData>,
      _options?: Omit<MutationOptions<unknown>, 'variables'> & { readonly variables?: unknown },
    ) => EMPTY_RESULT,
    subscribe: () => () => {},
    readFragment: <TData, TKey>(
      _artifact: Artifact<'fragment', TData, unknown, TKey>,
      _reference: FragmentReference | null | undefined,
    ): QueryResult<TData> => EMPTY_RESULT,
    writeFragment: (): void => {},
    subscribeFragment: () => () => {},
    fragmentStatus: () => ({ pending: false, errors: null }),
    subscribeFragmentStatus: () => () => {},
    fragmentDeferredState: () => ({ deferred: {}, hasNext: false, errors: null }),
    subscribeFragmentDeferred: () => () => {},
    fetchFragmentDeferred: async (): Promise<void> => undefined,
    canRetryFragmentDeferred: () => false,
    retryFragmentDeferred: async (): Promise<void> => undefined,
    canRetryQueryDeferred: () => false,
    retryQueryDeferred: async (): Promise<void> => undefined,
    serializePendingDeferred: () => [],
    hydratePendingDeferred: (): void => {},
    createSsrStream: () => notImplemented('createSsrStream'),
    applyStreamPatch: (): void => {},
    readQuery: <TData>(
      _artifact: Artifact<'query', TData>,
      _variables: Variables,
    ): QueryResult<TData> => EMPTY_RESULT,
    readConnection: (artifact: Artifact, variables: Variables): ConnectionSnapshot =>
      cache.connection(artifact, variables) ?? {
        path: [],
        ids: [],
        edges: [],
        pageInfo: EMPTY_PAGE_INFO,
        complete: false,
      },
    fetchNextPage: async (_artifact: Artifact, variables: Variables): Promise<void> => {
      fetches.push({ direction: 'next', variables });
      handler?.('next', variables);
    },
    fetchPreviousPage: async (_artifact: Artifact, variables: Variables): Promise<void> => {
      fetches.push({ direction: 'previous', variables });
      handler?.('previous', variables);
    },
    fetchFragmentPage: async (
      _companion: Artifact,
      _reference: FragmentReference,
      direction: 'forward' | 'backward',
      variables: Variables,
    ): Promise<void> => {
      fetches.push({ direction: direction === 'forward' ? 'next' : 'previous', variables });
      handler?.(direction === 'forward' ? 'next' : 'previous', variables);
    },
    fetchMissingFields: async (): Promise<readonly GraphQLResponseError[]> => [],
    refetchFragment: async <TData>(): Promise<QueryResult<TData>> => EMPTY_RESULT,
    serialize: (): SerializedCache => cache.serialize(),
    serializeChanges: (): SerializedChanges => cache.serializeChanges(),
    hasSerializedChanges: (): boolean => cache.hasSerializedChanges(),
    hydrate: (snapshot: SerializedCache): void => {
      cache.hydrate(snapshot);
    },
    hydrateMissing: (snapshot: SerializedCache): void => {
      cache.hydrateMissing(snapshot);
    },
    flushNow: (): void => {
      cache.flush();
    },
    retain: (): void => {},
    dispose: (): void => {},
    fetches,
    onFetchPage: (next): void => {
      handler = next;
    },
  };
}
