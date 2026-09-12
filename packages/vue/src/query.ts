/**
 * `useQuery` (§8.3).
 *
 * One `shallowRef` for the store's snapshot, seeded synchronously from the cache read at setup so SSR
 * and the first client render see the same values, plus `computed` selectors the template reads.
 * The pagination surface lives here and nowhere else; a page request goes through
 * `Client.fetchNextPage` and never flips `fetching`.
 */
import {
  computed,
  getCurrentScope,
  onScopeDispose,
  shallowRef,
  toValue,
  watch,
  type ComputedRef,
  type MaybeRefOrGetter,
  type ShallowRef,
} from 'vue';
import {
  extractPageInfo,
  type Artifact,
  type ArtifactData,
  type ArtifactInput,
  type CachePolicy,
  type DataSource,
  type DocumentStore,
  type GraphQLResponseError,
  type PageInfo,
  type QueryResult,
  type Variables,
} from '@houdini-vue/runtime';

import { useHoudini } from './client.js';
import { warnOnce } from './dev.js';
import { isVariables, sameVariables } from './keys.js';
import { acquireStore, releaseStore, type StoreEntry } from './stores.js';

/** The reactive query handle of §8.3. */
export interface QueryHandle<TData> {
  /** The result's data, including the loading branch of a `@loading` selection. */
  readonly data: ShallowRef<TData | null>;
  /** The GraphQL errors of the last response, or `null`. */
  readonly errors: ShallowRef<readonly GraphQLResponseError[] | null>;
  /** A request is in flight for the current variables. */
  readonly fetching: ComputedRef<boolean>;
  /** Some selected fields are absent from the cache. */
  readonly partial: ComputedRef<boolean>;
  /** The data is present but known to be out of date. */
  readonly stale: ComputedRef<boolean>;
  /** Where the current data came from. */
  readonly source: ComputedRef<DataSource | null>;
  /** The variables the handle is currently using. */
  readonly variables: ShallowRef<Variables | null>;
  /** The paginated connection's `pageInfo`, or `null` when the artifact has no `refetch` spec. */
  readonly pageInfo: ComputedRef<PageInfo | null>;
  /** `pageInfo.hasNextPage`, `false` when there is no pagination. */
  readonly hasNextPage: ComputedRef<boolean>;
  /** `pageInfo.hasPreviousPage`, `false` when there is no pagination. */
  readonly hasPreviousPage: ComputedRef<boolean>;
  /** A next-page request is in flight. */
  readonly loadingNextPage: ComputedRef<boolean>;
  /** A previous-page request is in flight. */
  readonly loadingPreviousPage: ComputedRef<boolean>;
  /** Fetches and merges the next page. */
  loadNextPage(): Promise<void>;
  /** Fetches and merges the previous page. */
  loadPreviousPage(): Promise<void>;
  /** Re-sends with `NetworkOnly` and replaces the data. */
  refetch(): Promise<void>;
  /** The shared store behind this handle (advanced). */
  readonly store: DocumentStore<TData>;
}

/** The `useQuery` options of §8.3. */
export interface UseQueryOptions {
  /** Cache policy for the requests this handle makes. */
  readonly policy?: CachePolicy;
  /** `false` pauses the query without unsubscribing (the data stays). */
  readonly enabled?: MaybeRefOrGetter<boolean>;
  /** Default `true`; `false` defers the first request to `refetch()`. */
  readonly fetchOnMount?: boolean;
  /** Keep the previous data visible while a variable change is in flight. Default `true`. */
  readonly keepPreviousData?: boolean;
}

/** Reads the resolved variables of a `MaybeRefOrGetter`, or `null` when none were given. */
function readVariables<A extends Artifact<'query'>>(
  variables: MaybeRefOrGetter<ArtifactInput<A>> | undefined,
): Variables | null {
  if (variables === undefined) {
    return null;
  }
  const value: unknown = toValue(variables);
  return isVariables(value) ? value : null;
}

/** The `DocumentStore` behind a query handle, shared per `(artifact, variables)` (§8.3). */
export function useQuery<A extends Artifact<'query'>>(
  artifact: A,
  variables?: MaybeRefOrGetter<ArtifactInput<A>>,
  options?: UseQueryOptions,
): QueryHandle<ArtifactData<A>> {
  type TData = ArtifactData<A>;

  const client = useHoudini();
  const fetchOnMount = options?.fetchOnMount ?? true;
  const keepPreviousData = options?.keepPreviousData ?? true;
  const resolvedVariables = readVariables(variables);
  // The generated artifact is `Artifact<'query', TData>`; the generic `A` only guarantees the
  // constraint, so the document is re-typed once at this boundary (the same narrowing the generated
  // module performs with `const document: Info = artifact as unknown as Info`, §3.1).
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the phantom carriers are not reachable through the constraint, so the document is re-typed once here (the generated module performs the same narrow)
  const document = artifact as Artifact<'query', TData>;

  const initialVariables: Variables = resolvedVariables ?? {};
  const seed = client.readQuery<TData>(document, initialVariables);
  let entry: StoreEntry<TData> = acquireStore(client, document, initialVariables, seed.data);

  const result = shallowRef<QueryResult<TData>>(entry.store.state);
  // seeded in two steps: `shallowRef` cannot pick an overload for a deferred conditional type
  const data: ShallowRef<TData | null> = shallowRef<TData | null>(null);
  data.value = seed.data;
  const errors = shallowRef<readonly GraphQLResponseError[] | null>(seed.errors);
  const variablesRef = shallowRef<Variables | null>(resolvedVariables);
  const loadingNext = shallowRef(false);
  const loadingPrevious = shallowRef(false);
  let hasFetched = false;
  /** The data on screen when the variables changed, kept there until the new store settles. */
  let switchedFrom: TData | null = null;

  /** The one place a new snapshot reaches the refs, with the `keepPreviousData` rule. */
  function apply(next: QueryResult<TData>): void {
    result.value = next;
    errors.value = next.errors;
    // a variable change is in flight: the previous panel stays until the new one has data (§8.3)
    if (keepPreviousData && switchedFrom !== null && next.fetching && next.errors === null) {
      return;
    }
    switchedFrom = null;
    data.value = next.data;
  }

  function subscribeCurrent(): () => void {
    return entry.store.subscribe(apply);
  }

  let unsubscribe: () => void = subscribeCurrent();

  function enabled(): boolean {
    return options?.enabled === undefined ? true : toValue(options.enabled);
  }

  /** Fires the store's request, swallowing the rejection: failures surface through `errors`. */
  function sendInBackground(target: StoreEntry<TData>, policy?: CachePolicy): void {
    hasFetched = true;
    target.started = true;
    const request = target.store.send({
      variables: variablesRef.value ?? {},
      ...(policy === undefined ? {} : { policy }),
    });
    void request.catch(() => undefined);
  }

  /** The automatic send: once per store, gated by `enabled` and by `fetchOnMount` on first mount. */
  function startIfNeeded(): void {
    if (entry.started || !enabled()) {
      return;
    }
    if (!fetchOnMount && !hasFetched) {
      return;
    }
    sendInBackground(entry, options?.policy);
  }

  /** Re-points the handle at the store for the new variables, keeping the old data on screen. */
  function switchVariables(next: Variables | null): void {
    const vars = next ?? {};
    if (variablesRef.value !== null && sameVariables(variablesRef.value, vars)) {
      return;
    }
    variablesRef.value = next;
    switchedFrom = keepPreviousData ? data.value : null;
    const previous = entry;
    unsubscribe();
    const nextSeed = client.readQuery<TData>(document, vars);
    entry = acquireStore(client, document, vars, nextSeed.data);
    unsubscribe = subscribeCurrent();
    startIfNeeded();
    releaseStore(client, previous);
  }

  const stopVariables = watch(() => (variables === undefined ? null : readVariables(variables)), switchVariables, {
    flush: 'pre',
  });
  const stopEnabled = watch(
    () => enabled(),
    (on) => {
      if (on) {
        startIfNeeded();
      }
    },
    { flush: 'pre' },
  );

  startIfNeeded();

  function dispose(): void {
    stopVariables();
    stopEnabled();
    unsubscribe();
    releaseStore(client, entry);
  }

  // `getCurrentScope()` is `undefined` (not `null`) outside a scope, so the check is truthiness
  if (getCurrentScope()) {
    onScopeDispose(dispose);
  } else {
    client.retain({ dispose });
    warnOnce(
      'detached-use',
      'useQuery() was called outside a component scope (a plain function, a test or a route loader); ' +
        'the query is retained by the client and disposed with it (D6, §8.10).',
    );
  }

  const pageInfo = computed(() =>
    artifact.refetch === undefined ? null : extractPageInfo(data.value, artifact.refetch.path),
  );

  return {
    data,
    errors,
    fetching: computed(() => result.value.fetching),
    partial: computed(() => result.value.partial),
    stale: computed(() => result.value.stale),
    source: computed(() => result.value.source),
    variables: variablesRef,
    pageInfo,
    hasNextPage: computed(() => pageInfo.value?.hasNextPage ?? false),
    hasPreviousPage: computed(() => pageInfo.value?.hasPreviousPage ?? false),
    loadingNextPage: computed(() => loadingNext.value),
    loadingPreviousPage: computed(() => loadingPrevious.value),
    async loadNextPage(): Promise<void> {
      loadingNext.value = true;
      try {
        await client.fetchNextPage(document, variablesRef.value ?? {});
      } finally {
        loadingNext.value = false;
      }
    },
    async loadPreviousPage(): Promise<void> {
      loadingPrevious.value = true;
      try {
        await client.fetchPreviousPage(document, variablesRef.value ?? {});
      } finally {
        loadingPrevious.value = false;
      }
    },
    async refetch(): Promise<void> {
      hasFetched = true;
      entry.started = true;
      await entry.store.send({ variables: variablesRef.value ?? {}, policy: 'NetworkOnly' });
    },
    get store(): DocumentStore<TData> {
      return entry.store;
    },
  };
}
