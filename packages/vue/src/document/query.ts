/**
 * Reactive `useQuery` composable for `@flamme-graphql/vue/document`.
 *
 * State machine: `idle` -> `fetching(requestId, controller)` -> `idle` | `disposed`.
 * Any variable change, explicit `refetch()`, transition to `enabled: false`, or unmounting
 * synchronously aborts the prior `AbortController`, ensuring superseded or post-unmount responses
 * never overwrite newer state.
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
import type {
  Artifact,
  ArtifactData,
  ArtifactInput,
  CachePolicy,
  DataSource,
  GraphQLResponseError,
  Variables,
} from '@flamme-graphql/runtime';

import { isVariables } from '../keys.js';
import {
  normalizeDocumentErrors,
  useDocumentClient,
  type DocumentClient,
  type DocumentQueryResult,
  type DocumentRequestOptions,
} from './client.js';

/** Options accepted by {@link useQuery} in `@flamme-graphql/vue/document`. */
export interface DocumentUseQueryOptions extends DocumentRequestOptions {
  /** Explicit document client instance for calls outside a Vue `setup()` injection context. */
  readonly client?: DocumentClient;
  /** Cache policy for this query (`'CacheOrNetwork'` cache-first by default). */
  readonly policy?: CachePolicy;
  /** `false` pauses automatic fetching without clearing visible data. Default `true`. */
  readonly enabled?: MaybeRefOrGetter<boolean>;
  /** Default `true`; `false` defers the first request to `refetch()`. */
  readonly fetchOnMount?: boolean;
  /** Keep previous data visible while a variable change is in flight. Default `true`. */
  readonly keepPreviousData?: boolean;
}

/** Reactive query handle returned by {@link useQuery} in `@flamme-graphql/vue/document`. */
export interface DocumentQueryHandle<TData> {
  /** The query result data, or `null` before data arrives or on error without data. */
  readonly data: ComputedRef<TData | null>;
  /** The GraphQL or transport errors of the last response, or `null`. */
  readonly errors: ComputedRef<readonly GraphQLResponseError[] | null>;
  /** `true` while a network request is in flight for this handle. */
  readonly fetching: ComputedRef<boolean>;
  /** `true` when cached data has exceeded `staleTime`. */
  readonly stale: ComputedRef<boolean>;
  /** Where the current data came from (`'cache'`, `'network'`, or `null`). */
  readonly source: ComputedRef<DataSource | null>;
  /** Current resolved variables, or `null` when none were provided. */
  readonly variables: ShallowRef<Variables | null>;
  /** Re-sends the query with `'NetworkOnly'`, aborting any prior in-flight request. */
  refetch(): Promise<void>;
  /** Resolves once the current in-flight request settles (resolves immediately when idle). */
  settled(): Promise<void>;
}

type QueryMachineState =
  | { readonly kind: 'idle' }
  | {
      readonly kind: 'fetching';
      readonly requestId: number;
      readonly controller: AbortController;
    }
  | { readonly kind: 'disposed' };

interface QueryView<TData> {
  readonly data: TData | null;
  readonly errors: readonly GraphQLResponseError[] | null;
  readonly fetching: boolean;
  readonly stale: boolean;
  readonly source: DataSource | null;
}

function readVariables<A extends Artifact<'query'>>(
  variables: MaybeRefOrGetter<ArtifactInput<A>> | undefined,
): Variables | null {
  const value: unknown = toValue(variables);
  return isVariables(value) ? value : null;
}

/**
 * Runs a compiled Flamme query artifact against the injected (or explicit) {@link DocumentClient}
 * with reactive variables, document caching, and abort-on-unmount/supersede.
 */
export function useQuery<A extends Artifact<'query'>>(
  artifact: A,
  variables?: MaybeRefOrGetter<ArtifactInput<A>>,
  options?: DocumentUseQueryOptions,
): DocumentQueryHandle<ArtifactData<A>> {
  type TData = ArtifactData<A>;

  const client = useDocumentClient(options?.client);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- phantom carriers are not reachable through the Artifact constraint
  const document = artifact as Artifact<'query', TData>;
  const fetchOnMount = options?.fetchOnMount ?? true;
  const keepPreviousData = options?.keepPreviousData ?? true;
  const requestOptions: DocumentRequestOptions | undefined =
    options?.context === undefined && options?.headers === undefined
      ? undefined
      : {
          ...(options.context !== undefined && { context: options.context }),
          ...(options.headers !== undefined && { headers: options.headers }),
        };

  const resolvedInitial = readVariables(variables);
  const variablesRef = shallowRef<Variables | null>(resolvedInitial);
  const initialVars: Variables = resolvedInitial ?? {};
  const initialSeed = client.readQuery<TData>(document, initialVars, requestOptions);

  const view = shallowRef<QueryView<TData>>({
    data: initialSeed.data,
    errors: initialSeed.errors,
    fetching: false,
    stale: initialSeed.stale,
    source: initialSeed.source,
  });

  let state: QueryMachineState = { kind: 'idle' };
  let nextRequestId = 0;
  let inFlightPromise: Promise<void> = Promise.resolve();
  let hasFetched = false;
  let lastCacheKey = client.cacheKey(document, initialVars, requestOptions);
  let unsubscribeCache: (() => void) | null = null;

  function applyResult(result: DocumentQueryResult<TData>, fetching = false): void {
    view.value = {
      data: result.data,
      errors: result.errors,
      fetching,
      stale: result.stale,
      source: result.source,
    };
  }

  function enabled(): boolean {
    return toValue(options?.enabled) ?? true;
  }

  function effectivePolicy(override?: CachePolicy): CachePolicy {
    return override ?? options?.policy ?? document.policy ?? client.config.cachePolicy;
  }

  function abortActive(): void {
    if (state.kind === 'fetching') {
      state.controller.abort();
      state = { kind: 'idle' };
    }
  }

  function isCurrent(requestId: number, controller: AbortController): boolean {
    return (
      state.kind === 'fetching' &&
      state.requestId === requestId &&
      state.controller === controller &&
      !controller.signal.aborted
    );
  }

  function subscribeCacheKey(key: string): void {
    unsubscribeCache?.();
    unsubscribeCache = client.subscribe(key, () => {
      if (state.kind === 'disposed') {
        return;
      }
      applyResult(
        client.readQuery<TData>(document, variablesRef.value ?? {}, requestOptions),
        state.kind === 'fetching',
      );
    });
  }

  function syncVariables(next: Variables | null): boolean {
    const nextVars = next ?? {};
    const nextCacheKey = client.cacheKey(document, nextVars, requestOptions);
    if (nextCacheKey === lastCacheKey) {
      return false;
    }
    lastCacheKey = nextCacheKey;
    variablesRef.value = next;
    subscribeCacheKey(nextCacheKey);
    return true;
  }

  function execute(policyOverride?: CachePolicy, isAuto = false): Promise<void> {
    if (state.kind === 'disposed') {
      return Promise.resolve();
    }
    const vars = variablesRef.value ?? {};
    const policy = effectivePolicy(policyOverride);
    const seed = client.readQuery<TData>(document, vars, requestOptions);

    if (isAuto && !enabled()) {
      abortActive();
      view.value = {
        data: seed.data !== null ? seed.data : keepPreviousData ? view.value.data : null,
        errors: seed.errors,
        fetching: false,
        stale: seed.stale,
        source: seed.data !== null ? seed.source : keepPreviousData ? view.value.source : null,
      };
      return Promise.resolve();
    }

    if (isAuto && !fetchOnMount && !hasFetched) {
      applyResult(seed);
      return Promise.resolve();
    }

    if (policy === 'CacheOnly') {
      abortActive();
      applyResult(seed);
      return Promise.resolve();
    }

    if (policy === 'CacheOrNetwork' && seed.data !== null && !seed.stale) {
      abortActive();
      applyResult({ ...seed, stale: false, source: 'cache' });
      return Promise.resolve();
    }

    abortActive();
    hasFetched = true;
    const controller = new AbortController();
    const requestId = ++nextRequestId;
    state = { kind: 'fetching', requestId, controller };

    const visibleData =
      policy === 'CacheAndNetwork' && seed.data !== null
        ? seed.data
        : keepPreviousData
          ? view.value.data
          : null;
    const visibleSource =
      policy === 'CacheAndNetwork' && seed.data !== null
        ? 'cache'
        : keepPreviousData
          ? view.value.source
          : null;

    view.value = {
      data: visibleData,
      errors: null,
      fetching: true,
      stale: policy === 'CacheAndNetwork' ? seed.stale : false,
      source: visibleSource,
    };

    const networkPolicy: CachePolicy = policy === 'CacheAndNetwork' ? 'NetworkOnly' : policy;
    const settled = client
      .query<TData>(document, {
        variables: vars,
        policy: networkPolicy,
        signal: controller.signal,
        ...(requestOptions?.context !== undefined && { context: requestOptions.context }),
        ...(requestOptions?.headers !== undefined && { headers: requestOptions.headers }),
      })
      .then(
        (outcome) => {
          if (!isCurrent(requestId, controller)) {
            return undefined;
          }
          state = { kind: 'idle' };
          applyResult(outcome);
          return undefined;
        },
        (error: unknown) => {
          if (!isCurrent(requestId, controller)) {
            return undefined;
          }
          state = { kind: 'idle' };
          applyResult({
            data: null,
            errors: normalizeDocumentErrors(error),
            stale: false,
            source: 'network',
          });
          return undefined;
        },
      );

    inFlightPromise = settled;
    return settled;
  }

  subscribeCacheKey(lastCacheKey);

  const stopVariables = watch(
    () => (variables === undefined ? null : readVariables(variables)),
    (next) => {
      if (state.kind !== 'disposed' && syncVariables(next)) {
        void execute(undefined, true);
      }
    },
    { deep: true, flush: 'pre' },
  );

  const stopEnabled = watch(
    () => enabled(),
    (isOn) => {
      if (state.kind === 'disposed') {
        return;
      }
      if (!isOn) {
        if (state.kind === 'fetching') {
          abortActive();
          view.value = { ...view.value, fetching: false };
        }
        return;
      }
      if (variables !== undefined) {
        syncVariables(readVariables(variables));
      }
      void execute(undefined, true);
    },
    { flush: 'pre' },
  );

  void execute(undefined, true);

  let releaseRetain: (() => void) | null = null;
  function dispose(): void {
    if (state.kind === 'disposed') {
      return;
    }
    abortActive();
    state = { kind: 'disposed' };
    stopVariables();
    stopEnabled();
    unsubscribeCache?.();
    unsubscribeCache = null;
    releaseRetain?.();
    releaseRetain = null;
  }

  if (getCurrentScope()) {
    onScopeDispose(dispose);
  } else {
    releaseRetain = client.retain({ dispose });
  }

  return {
    data: computed(() => view.value.data),
    errors: computed(() => view.value.errors),
    fetching: computed(() => view.value.fetching),
    stale: computed(() => view.value.stale),
    source: computed(() => view.value.source),
    variables: variablesRef,
    refetch(): Promise<void> {
      return execute('NetworkOnly', false);
    },
    async settled(): Promise<void> {
      await inFlightPromise;
    },
  };
}
