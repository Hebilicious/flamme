/**
 * Reactive `useQuery` composable for `@flamme-graphql/vue/lite`.
 *
 * Explicit request lifecycle state machine:
 * - `'idle'`: no request owned by this handle is in flight.
 * - `'fetching'`: owns an active `requestId` and `AbortController`.
 * - `'disposed'`: scope or client disposed; all transitions are terminal no-ops.
 *
 * Changing reactive variables, calling `refetch()`, toggling `enabled` to `false`, or unmounting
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
  DataSource,
  GraphQLResponseError,
  Variables,
} from '@flamme-graphql/runtime';

import { isVariables, stableStringify } from '../keys.js';
import {
  normalizeLiteErrors,
  useLiteClient,
  type LiteCachePolicy,
  type LiteClient,
  type LiteRequestOptions,
} from './client.js';

/** Options accepted by {@link useQuery} in `@flamme-graphql/vue/lite`. */
export interface LiteUseQueryOptions extends LiteRequestOptions {
  /** Explicit lite client instance for calls outside a Vue `setup()` injection context. */
  readonly client?: LiteClient;
  /** Cache policy for this query (`'CacheOrNetwork'` cache-first by default). */
  readonly policy?: LiteCachePolicy;
  /** `false` pauses automatic fetching without clearing visible data. Default `true`. */
  readonly enabled?: MaybeRefOrGetter<boolean>;
  /** Default `true`; `false` defers the first request to `refetch()`. */
  readonly fetchOnMount?: boolean;
  /** Keep previous data visible while a variable change is in flight. Default `true`. */
  readonly keepPreviousData?: boolean;
}

/** Reactive query handle returned by {@link useQuery} in `@flamme-graphql/vue/lite`. */
export interface LiteQueryHandle<TData> {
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
 * Runs a compiled Flamme query artifact against the injected (or explicit) {@link LiteClient} with
 * reactive variables, document caching, and abort-on-unmount/supersede.
 */
export function useQuery<A extends Artifact<'query'>>(
  artifact: A,
  variables?: MaybeRefOrGetter<ArtifactInput<A>>,
  options?: LiteUseQueryOptions,
): LiteQueryHandle<ArtifactData<A>> {
  type TData = ArtifactData<A>;

  const client = useLiteClient(options?.client);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- phantom carriers are not reachable through the Artifact constraint
  const document = artifact as Artifact<'query', TData>;
  const fetchOnMount = options?.fetchOnMount ?? true;
  const keepPreviousData = options?.keepPreviousData ?? true;
  const requestOptions: LiteRequestOptions | undefined =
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
  let currentKey = client.cacheKey(document, initialVars, requestOptions);
  let lastVarsSignature = stableStringify(initialVars);
  let unsubscribeCache: (() => void) | null = null;

  function enabled(): boolean {
    return toValue(options?.enabled) ?? true;
  }

  function effectivePolicy(override?: LiteCachePolicy): LiteCachePolicy {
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
    currentKey = key;
    unsubscribeCache = client.subscribe(key, () => {
      if (state.kind === 'disposed') {
        return;
      }
      const next = client.readQuery<TData>(document, variablesRef.value ?? {}, requestOptions);
      view.value = {
        data: next.data,
        errors: next.errors,
        fetching: state.kind === 'fetching',
        stale: next.stale,
        source: next.source,
      };
    });
  }

  function execute(policyOverride?: LiteCachePolicy, isAuto = false): Promise<void> {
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
      view.value = {
        data: seed.data,
        errors: seed.errors,
        fetching: false,
        stale: seed.stale,
        source: seed.source,
      };
      return Promise.resolve();
    }

    if (policy === 'CacheOnly') {
      abortActive();
      view.value = {
        data: seed.data,
        errors: seed.errors,
        fetching: false,
        stale: seed.stale,
        source: seed.source,
      };
      return Promise.resolve();
    }

    if (policy === 'CacheOrNetwork' && seed.data !== null && !seed.stale) {
      abortActive();
      view.value = {
        data: seed.data,
        errors: seed.errors,
        fetching: false,
        stale: false,
        source: 'cache',
      };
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

    const genAtStart = client.generationOf(document.hash);
    const networkPolicy: LiteCachePolicy = policy === 'CacheAndNetwork' ? 'NetworkOnly' : policy;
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
          if (client.generationOf(document.hash) !== genAtStart) {
            const fresh = client.readQuery<TData>(
              document,
              variablesRef.value ?? {},
              requestOptions,
            );
            view.value = {
              data: fresh.data,
              errors: fresh.errors,
              fetching: false,
              stale: fresh.stale,
              source: fresh.source,
            };
            return undefined;
          }
          view.value = {
            data: outcome.data,
            errors: outcome.errors,
            fetching: false,
            stale: outcome.stale,
            source: outcome.source,
          };
          return undefined;
        },
        (error: unknown) => {
          if (!isCurrent(requestId, controller)) {
            return undefined;
          }
          state = { kind: 'idle' };
          if (client.generationOf(document.hash) !== genAtStart) {
            const fresh = client.readQuery<TData>(
              document,
              variablesRef.value ?? {},
              requestOptions,
            );
            view.value = {
              data: fresh.data,
              errors: fresh.errors,
              fetching: false,
              stale: fresh.stale,
              source: fresh.source,
            };
            return undefined;
          }
          view.value = {
            data: null,
            errors: normalizeLiteErrors(error),
            fetching: false,
            stale: false,
            source: 'network',
          };
          return undefined;
        },
      );

    inFlightPromise = settled;
    return settled;
  }

  subscribeCacheKey(currentKey);

  const stopVariables = watch(
    () => (variables === undefined ? null : readVariables(variables)),
    (next) => {
      if (state.kind === 'disposed') {
        return;
      }
      const nextVars = next ?? {};
      const nextSignature = stableStringify(nextVars);
      if (nextSignature === lastVarsSignature) {
        return;
      }
      lastVarsSignature = nextSignature;
      variablesRef.value = next;
      subscribeCacheKey(client.cacheKey(document, nextVars, requestOptions));
      void execute(undefined, true);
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
        const latest = readVariables(variables);
        const latestVars = latest ?? {};
        const latestSignature = stableStringify(latestVars);
        if (latestSignature !== lastVarsSignature) {
          lastVarsSignature = latestSignature;
          variablesRef.value = latest;
          subscribeCacheKey(client.cacheKey(document, latestVars, requestOptions));
        }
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
