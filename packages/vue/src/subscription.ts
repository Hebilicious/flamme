/**
 * `useSubscription` (§8.6).
 *
 * Routes every subscription through `Client.subscribe` (`subscriptionPlugin`) so `@list` operations
 * and `ClientPlugin` hooks (including local persistence and telemetry) fire identically to queries
 * and mutations, while sharing one refcounted upstream stream per `(client, artifact.hash,
 * variables)`.
 *
 * An account switch (`Cache.clearData()`) clears shared snapshots and attached handles immediately,
 * restarts live streams via `subscriptionPlugin`, and leaves already-ended handles closed.
 */
import {
  getCurrentScope,
  hasInjectionContext,
  inject,
  onScopeDispose,
  shallowRef,
  toValue,
  watch,
  type MaybeRefOrGetter,
  type ShallowRef,
} from 'vue';
import type {
  Artifact,
  ArtifactData,
  ArtifactInput,
  Client,
  GraphQLResponseError,
  QueryResult,
  Variables,
} from '@flamme-graphql/runtime';

import { useClientFor } from './client.js';
import { warnOnce } from './dev.js';

declare const process: { readonly env?: { readonly NODE_ENV?: string } };

const DEV: boolean =
  ((import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env !== undefined &&
    (import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env!.DEV ===
      true) ||
  ((import.meta as ImportMeta & { readonly env?: { readonly PROD?: boolean } }).env?.PROD !==
    true &&
    (import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env === undefined &&
    typeof process !== 'undefined' &&
    process.env !== undefined &&
    process.env.NODE_ENV !== 'production');
import { asVariables, sameVariables, storeKey } from './keys.js';

/** Live GraphQL subscription record tracked in dev builds for DevTools inspection. */
export interface LiveSubscriptionRecord {
  readonly id: number;
  readonly name: string;
  readonly variables: () => Variables;
  readonly connected: () => boolean;
  readonly hasData: () => boolean;
  readonly errorCount: () => number;
}

/** Dev-only lifecycle event emitted by `useSubscription` when a DevTools observer is attached. */
export interface SubscriptionActivityEvent {
  readonly type: 'open' | 'next' | 'error' | 'complete' | 'close';
  readonly name: string;
  readonly variables: Variables;
  readonly errors: readonly string[];
}

const liveSubscriptions = new WeakMap<Client, Set<LiveSubscriptionRecord>>();
const subscriptionObservers = new WeakMap<
  Client,
  Set<(event: SubscriptionActivityEvent) => void>
>();
let nextLiveSubscriptionId = 1;

/** Returns every live `useSubscription` handle currently open on `client`. */
export function liveSubscriptionsOf(client: Client): readonly LiveSubscriptionRecord[] {
  const bucket = liveSubscriptions.get(client);
  return bucket === undefined ? [] : [...bucket];
}

/** Subscribes a dev-only observer (such as Vue DevTools) to `useSubscription` activity on `client`. */
export function observeSubscriptions(
  client: Client,
  listener: (event: SubscriptionActivityEvent) => void,
): () => void {
  let bucket = subscriptionObservers.get(client);
  if (bucket === undefined) {
    bucket = new Set();
    subscriptionObservers.set(client, bucket);
  }
  bucket.add(listener);
  return () => {
    bucket.delete(listener);
    if (bucket.size === 0) {
      subscriptionObservers.delete(client);
    }
  };
}

function notifySubscriptionObservers(client: Client, event: SubscriptionActivityEvent): void {
  const bucket = subscriptionObservers.get(client);
  if (bucket === undefined) {
    return;
  }
  for (const listener of bucket) {
    listener(event);
  }
}

function registerLiveSubscription(client: Client, record: LiveSubscriptionRecord): () => void {
  let bucket = liveSubscriptions.get(client);
  if (bucket === undefined) {
    bucket = new Set();
    liveSubscriptions.set(client, bucket);
  }
  bucket.add(record);
  return () => {
    bucket.delete(record);
  };
}

/** Options accepted by {@link useSubscription}. */
export interface UseSubscriptionOptions<TData = unknown> {
  /** Explicit client instance for calls outside a Vue `setup()` injection context (D6). */
  readonly client?: Client;
  /**
   * Reactive toggle controlling whether the subscription is active. Default `true`.
   * Setting this to `false` detaches/closes the handle; setting it back to `true` re-subscribes.
   */
  readonly enabled?: MaybeRefOrGetter<boolean>;
  /**
   * Called whenever a live subscription payload delivers non-null `data`.
   * Does not fire on initial cache seeds, shared snapshot joins, or `clearData()` resets.
   */
  readonly onData?: (data: TData) => void;
  /** Per-operation metadata bag forwarded to `RequestContext` and `TransportRequest`. */
  readonly context?: Readonly<Record<string, unknown>>;
  /** Per-operation HTTP headers forwarded to `RequestContext` and `TransportRequest`. */
  readonly headers?: Readonly<Record<string, string>>;
}

/** The reactive subscription handle of §8.6. */
export interface SubscriptionHandle<TData> {
  /** The masked result of the last payload, or `null` before the first one. */
  readonly data: ShallowRef<TData | null>;
  /** The errors of the last payload or transport failure, or `null`. */
  readonly errors: ShallowRef<readonly GraphQLResponseError[] | null>;
  /** The transport accepted the subscription and has not closed it. */
  readonly connected: ShallowRef<boolean>;
  /** Opens the subscription when idle or after a terminal end; idempotent while live and a no-op during SSR. */
  start(): void;
  /** Detaches any active attachment and opens a fresh subscription; a no-op during SSR or after disposal. */
  restart(): void;
  /** Closes the transport; idempotent. */
  close(): void;
}

const SSR_CONTEXT_KEY: symbol = Symbol.for('v-scx');

function isServerRender(): boolean {
  return (
    typeof window === 'undefined' ||
    (hasInjectionContext() && inject(SSR_CONTEXT_KEY, null) !== null)
  );
}

function noop(): void {}

type HandleState = 'idle' | 'active' | 'disposed';

type SharedPhase = 'opening' | 'connected' | 'errored' | 'completed' | 'closed';

interface SharedSubscriptionListener {
  onConnected(value: boolean): void;
  onPayload(data: unknown, errors: readonly GraphQLResponseError[] | null, live: boolean): void;
  onError(errors: readonly GraphQLResponseError[]): void;
  onComplete(): void;
}

interface SharedSubscription {
  readonly key: string;
  readonly client: Client;
  readonly name: string;
  readonly variables: Variables;
  readonly listeners: Set<SharedSubscriptionListener>;
  phase: SharedPhase;
  clearEpoch: number;
  lastData: unknown;
  lastErrors: readonly GraphQLResponseError[] | null;
  closeUpstream: (() => void) | null;
  stopClearData: (() => void) | null;
}

const activeSubscriptions = new WeakMap<Client, Map<string, SharedSubscription>>();

/** `true` when `error` is a runtime `SubscriptionTransportError` (FLM3004). */
function isTransportError(error: unknown): error is Error & { readonly cause?: unknown } {
  return error instanceof Error && Reflect.get(error, 'code') === 'FLM3004';
}

/** Unwraps `SubscriptionTransportError` causes into plain response-shaped error entries. */
function normalizeErrors(errors: readonly GraphQLResponseError[]): readonly GraphQLResponseError[] {
  return errors.map((entry) => {
    const target: unknown =
      isTransportError(entry) && entry.cause !== undefined ? entry.cause : entry;
    if (target instanceof Error) {
      return { message: target.message };
    }
    if (typeof target === 'string') {
      return { message: target };
    }
    return entry instanceof Error ? { message: entry.message } : entry;
  });
}

function isLivePhase(phase: SharedPhase): boolean {
  return phase === 'opening' || phase === 'connected';
}

function broadcast(
  shared: SharedSubscription,
  notify: (listener: SharedSubscriptionListener) => void,
  expectedEpoch?: number,
): void {
  let firstError: unknown;
  let hasError = false;
  for (const target of Array.from(shared.listeners)) {
    if (expectedEpoch !== undefined && shared.clearEpoch !== expectedEpoch) {
      break;
    }
    if (!shared.listeners.has(target)) {
      continue;
    }
    try {
      notify(target);
    } catch (error) {
      if (!hasError) {
        hasError = true;
        firstError = error;
      }
    }
  }
  if (hasError) {
    throw firstError;
  }
}

function retireShared(
  shared: SharedSubscription,
  nextPhase: 'errored' | 'completed' | 'closed',
): void {
  shared.phase = nextPhase;
  shared.stopClearData?.();
  shared.stopClearData = null;
  const registry = activeSubscriptions.get(shared.client);
  if (registry?.get(shared.key) === shared) {
    registry.delete(shared.key);
  }
}

function emitDevEvent(
  shared: SharedSubscription,
  type: SubscriptionActivityEvent['type'],
  errors: readonly GraphQLResponseError[] | null = null,
): void {
  if (DEV) {
    notifySubscriptionObservers(shared.client, {
      type,
      name: shared.name,
      variables: shared.variables,
      errors: (errors ?? []).map((entry) => entry.message),
    });
  }
}

function acquireSharedSubscription<TData>(
  client: Client,
  document: Artifact<'subscription', TData>,
  variables: Variables,
  listener: SharedSubscriptionListener,
  context?: Readonly<Record<string, unknown>>,
  headers?: Readonly<Record<string, string>>,
): SharedSubscription {
  const key = storeKey(document, variables, context, headers);
  let registry = activeSubscriptions.get(client);
  if (registry === undefined) {
    registry = new Map();
    activeSubscriptions.set(client, registry);
  }
  const existing = registry.get(key);
  if (existing !== undefined && isLivePhase(existing.phase)) {
    existing.listeners.add(listener);
    listener.onPayload(existing.lastData, existing.lastErrors, false);
    if (existing.listeners.has(listener)) {
      listener.onConnected(existing.phase === 'connected');
    }
    return existing;
  }

  const initialRead = client.cache.read<TData>({
    selection: document.selection,
    parent: '_ROOT_',
    variables,
    mask: true,
  });
  const shared: SharedSubscription = {
    key,
    client,
    name: document.name,
    variables,
    listeners: new Set([listener]),
    phase: 'opening',
    clearEpoch: 0,
    lastData: initialRead.data,
    lastErrors: null,
    closeUpstream: null,
    stopClearData: null,
  };
  registry.set(key, shared);
  listener.onPayload(initialRead.data, null, false);

  shared.stopClearData = client.cache.onDataCleared(() => {
    shared.clearEpoch += 1;
    if (!isLivePhase(shared.phase)) {
      return;
    }
    shared.lastData = null;
    shared.lastErrors = null;
    broadcast(shared, (target) => target.onPayload(null, null, false));
  });

  const handleOpen = (): void => {
    if (shared.phase !== 'opening') {
      return;
    }
    shared.phase = 'connected';
    broadcast(shared, (target) => target.onConnected(true));
    emitDevEvent(shared, 'open');
  };

  const handleError = (rawErrors: readonly GraphQLResponseError[]): void => {
    if (!isLivePhase(shared.phase)) {
      return;
    }
    const epoch = shared.clearEpoch;
    retireShared(shared, 'errored');
    const list = normalizeErrors(rawErrors);
    shared.lastErrors = list;
    broadcast(shared, (target) => target.onError(list), epoch);
    emitDevEvent(shared, 'error', list);
  };

  const handlePayload = (result: QueryResult<TData>): void => {
    if (!isLivePhase(shared.phase)) {
      return;
    }
    const epoch = shared.clearEpoch;
    if (shared.phase === 'opening') {
      handleOpen();
    }
    if (!isLivePhase(shared.phase) || shared.clearEpoch !== epoch) {
      return;
    }
    const list = result.errors === null ? null : normalizeErrors(result.errors);
    shared.lastData = result.data;
    shared.lastErrors = list;
    try {
      broadcast(shared, (target) => target.onPayload(result.data, list, true), epoch);
    } finally {
      emitDevEvent(shared, 'next', list);
    }
  };

  const handleClose = (): void => {
    if (!isLivePhase(shared.phase)) {
      return;
    }
    retireShared(shared, 'completed');
    broadcast(shared, (target) => target.onComplete());
    emitDevEvent(shared, 'complete');
  };

  shared.closeUpstream = client.subscribe<TData>(
    document,
    {
      variables,
      ...(context === undefined ? {} : { context }),
      ...(headers === undefined ? {} : { headers }),
    },
    {
      open: handleOpen,
      payload: handlePayload,
      next: (result) => {
        if (result.errors !== null && result.errors.some(isTransportError)) {
          handleError(result.errors);
        }
      },
      close: handleClose,
    },
  );
  return shared;
}

function detachSharedSubscription(
  shared: SharedSubscription,
  listener: SharedSubscriptionListener,
): void {
  shared.listeners.delete(listener);
  if (shared.listeners.size > 0) {
    return;
  }
  const wasActive = isLivePhase(shared.phase);
  const wasConnected = shared.phase === 'connected';
  retireShared(shared, 'closed');
  const closeUpstream = shared.closeUpstream;
  shared.closeUpstream = null;
  if (wasActive) {
    closeUpstream?.();
  }
  if (wasConnected) {
    emitDevEvent(shared, 'close');
  }
}

/**
 * Opens the subscription transport for `artifact` via `Client.subscribe` (`subscriptionPlugin`) and
 * deduplicates concurrent callers sharing `(client, artifact.hash, variables)`. During SSR it is a
 * clean no-op (no warning, no socket, no transport error). In the browser without
 * `ClientConfig.subscribe`, the handle stays disconnected and warns once (FLM3004).
 */
export function useSubscription<A extends Artifact<'subscription'>>(
  artifact: A,
  variables?: MaybeRefOrGetter<ArtifactInput<A>>,
  options?: UseSubscriptionOptions<ArtifactData<A>>,
): SubscriptionHandle<ArtifactData<A>> {
  type TData = ArtifactData<A>;
  type TInput = ArtifactInput<A>;

  const client = useClientFor(artifact, options?.client);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the phantom carriers are not reachable through the constraint, so the document is re-typed once here (the generated module performs the same narrow)
  const document = artifact as Artifact<'subscription', TData, TInput>;
  const data: ShallowRef<TData | null> = shallowRef<TData | null>(null);
  const errors = shallowRef<readonly GraphQLResponseError[] | null>(null);
  const connected = shallowRef(false);

  if (isServerRender()) {
    return { data, errors, connected, start: noop, restart: noop, close: noop };
  }

  let active: SharedSubscription | null = null;
  let activeVariables: Variables | null = null;
  let handleState: HandleState = 'idle';
  let clearEpoch = 0;
  const isDisposed = (): boolean => handleState === 'disposed';

  const listener: SharedSubscriptionListener = {
    onConnected: (value) => {
      if (!isDisposed()) {
        connected.value = value;
      }
    },
    onPayload: (nextData, nextErrors, live) => {
      const epoch = clearEpoch;
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- shared registry erases TData; this listener belongs to document's TData
      const typed = (nextData as TData | null) ?? null;
      data.value = typed;
      if (clearEpoch === epoch) {
        errors.value = nextErrors;
      }
      if (live && typed !== null && clearEpoch === epoch && handleState === 'active') {
        options?.onData?.(typed);
      }
    },
    onError: (nextErrors) => {
      connected.value = false;
      errors.value = nextErrors;
    },
    onComplete: () => {
      connected.value = false;
    },
  };

  function detach(): void {
    if (active !== null) {
      const current = active;
      active = null;
      detachSharedSubscription(current, listener);
    }
    connected.value = false;
  }

  function open(): void {
    if (isDisposed()) {
      return;
    }
    detach();
    if (isDisposed()) {
      return;
    }
    if (client.config.subscribe === undefined) {
      handleState = 'idle';
      if (DEV) {
        warnOnce(
          `no-subscribe:${document.name}`,
          `${document.name}: the client has no subscribe transport, so useSubscription() stays disconnected (FLM3004).`,
        );
      }
      return;
    }
    handleState = 'active';
    const vars = asVariables(toValue(variables));
    if (isDisposed()) {
      return;
    }
    activeVariables = vars;
    const nextShared = acquireSharedSubscription(
      client,
      document,
      vars,
      listener,
      options?.context,
      options?.headers,
    );
    if (isDisposed()) {
      detachSharedSubscription(nextShared, listener);
      connected.value = false;
      return;
    }
    active = nextShared;
  }

  function start(): void {
    if (active !== null && isLivePhase(active.phase)) {
      return;
    }
    open();
  }

  function close(): void {
    if (isDisposed()) {
      return;
    }
    handleState = 'idle';
    detach();
  }

  const stopVariables = watch(
    () => (variables === undefined ? null : asVariables(toValue(variables))),
    (next) => {
      const nextVars = next ?? {};
      if (activeVariables !== null && sameVariables(activeVariables, nextVars)) {
        return;
      }
      if (handleState === 'active') {
        open();
      }
    },
    { flush: 'pre' },
  );

  let stopEnabled: (() => void) | null = null;
  if (options?.enabled === undefined) {
    open();
  } else {
    stopEnabled = watch(
      () => toValue(options.enabled),
      (isEnabled) => {
        if (isEnabled) {
          start();
        } else {
          close();
        }
      },
      { immediate: true, flush: 'pre' },
    );
  }

  const stopClear = client.cache.onDataCleared(() => {
    clearEpoch += 1;
    if (active === null || !isLivePhase(active.phase)) {
      data.value = null;
      errors.value = null;
    }
  });

  let unregisterLive: (() => void) | null = null;
  if (DEV && subscriptionObservers.has(client)) {
    const activeVars = (): Variables => asVariables(toValue(variables));
    unregisterLive = registerLiveSubscription(client, {
      id: nextLiveSubscriptionId++,
      name: document.name,
      variables: activeVars,
      connected: () => connected.value,
      hasData: () => data.value !== null,
      errorCount: () => errors.value?.length ?? 0,
    });
  }

  function dispose(): void {
    if (handleState === 'disposed') {
      return;
    }
    handleState = 'disposed';
    unregisterLive?.();
    unregisterLive = null;
    stopVariables();
    stopEnabled?.();
    stopClear?.();
    detach();
  }

  if (getCurrentScope()) {
    onScopeDispose(dispose);
  } else {
    client.retain({ dispose });
    if (DEV) {
      warnOnce(
        'detached-use',
        'useSubscription() was called outside a component scope (a plain function, a test or a route loader); ' +
          'the subscription is retained by the client and disposed with it (D6, §8.10).',
      );
    }
  }

  return { data, errors, connected, start, restart: open, close };
}
