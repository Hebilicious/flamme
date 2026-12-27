/**
 * `useSubscription` (§8.6).
 *
 * Routes every subscription through `Client.subscribe` (`subscriptionPlugin`) so `@list` operations
 * and `ClientPlugin` hooks (including local persistence and telemetry) fire identically to queries
 * and mutations, while sharing one refcounted upstream stream per `(client, artifact.hash,
 * variables)`.
 *
 * An account switch (`Cache.clearData()`) restarts live streams via `subscriptionPlugin` while
 * clearing the last payload and errors of handles whose stream had already ended.
 */
import {
  getCurrentScope,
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
import { asVariables, storeKey } from './keys.js';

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

/** The reactive subscription handle of §8.6. */
export interface SubscriptionHandle<TData> {
  /** The masked result of the last payload, or `null` before the first one. */
  readonly data: ShallowRef<TData | null>;
  /** The errors of the last payload or transport failure, or `null`. */
  readonly errors: ShallowRef<readonly GraphQLResponseError[] | null>;
  /** The transport accepted the subscription and has not closed it. */
  readonly connected: ShallowRef<boolean>;
  /** Closes the transport; idempotent. */
  close(): void;
}

type SharedPhase = 'opening' | 'connected' | 'errored' | 'completed' | 'closed';

interface SharedSubscriptionListener {
  onConnected(value: boolean): void;
  onPayload(data: unknown, errors: readonly GraphQLResponseError[] | null): void;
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
  lastData: unknown;
  lastErrors: readonly GraphQLResponseError[] | null;
  closeUpstream: (() => void) | null;
}

const activeSubscriptions = new WeakMap<Client, Map<string, SharedSubscription>>();

function registryOf(client: Client): Map<string, SharedSubscription> {
  let registry = activeSubscriptions.get(client);
  if (registry === undefined) {
    registry = new Map();
    activeSubscriptions.set(client, registry);
  }
  return registry;
}

/** `true` when `error` is a runtime `SubscriptionTransportError` (FLM3004). */
function isTransportError(error: unknown): error is Error & { readonly cause?: unknown } {
  return error instanceof Error && Reflect.get(error, 'code') === 'FLM3004';
}

/** Unwraps `SubscriptionTransportError` causes into plain response-shaped error entries. */
function normalizeErrors(errors: readonly GraphQLResponseError[]): readonly GraphQLResponseError[] {
  return errors.map((entry) => {
    if (isTransportError(entry) && entry.cause !== undefined) {
      const cause = entry.cause;
      if (cause instanceof Error) {
        return { message: cause.message };
      }
      return { message: typeof cause === 'string' ? cause : entry.message };
    }
    if (entry instanceof Error) {
      return { message: entry.message };
    }
    return entry;
  });
}

function removeFromRegistry(shared: SharedSubscription): void {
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
  if ((import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env?.DEV) {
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
): SharedSubscription {
  const key = storeKey(document, variables);
  const registry = registryOf(client);
  const existing = registry.get(key);
  if (existing !== undefined && (existing.phase === 'opening' || existing.phase === 'connected')) {
    existing.listeners.add(listener);
    if (existing.lastData !== null || existing.lastErrors !== null) {
      listener.onPayload(existing.lastData, existing.lastErrors);
    }
    listener.onConnected(existing.phase === 'connected');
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
    lastData: initialRead.data,
    lastErrors: null,
    closeUpstream: null,
  };
  registry.set(key, shared);
  if (initialRead.data !== null) {
    listener.onPayload(initialRead.data, null);
  }

  const handleOpen = (): void => {
    if (shared.phase !== 'opening') {
      return;
    }
    shared.phase = 'connected';
    for (const target of Array.from(shared.listeners)) {
      target.onConnected(true);
    }
    emitDevEvent(shared, 'open');
  };

  const handleError = (rawErrors: readonly GraphQLResponseError[]): void => {
    if (shared.phase !== 'opening' && shared.phase !== 'connected') {
      return;
    }
    shared.phase = 'errored';
    removeFromRegistry(shared);
    const list = normalizeErrors(rawErrors);
    shared.lastErrors = list;
    for (const target of Array.from(shared.listeners)) {
      target.onError(list);
    }
    emitDevEvent(shared, 'error', list);
  };

  const handlePayload = (result: QueryResult<TData>): void => {
    if (shared.phase !== 'opening' && shared.phase !== 'connected') {
      return;
    }
    if (shared.phase === 'opening') {
      handleOpen();
    }
    const list = result.errors === null ? null : normalizeErrors(result.errors);
    shared.lastData = result.data;
    shared.lastErrors = list;
    for (const target of Array.from(shared.listeners)) {
      target.onPayload(result.data, list);
    }
    emitDevEvent(shared, 'next', list);
  };

  const handleClose = (): void => {
    if (shared.phase !== 'opening' && shared.phase !== 'connected') {
      return;
    }
    shared.phase = 'completed';
    removeFromRegistry(shared);
    for (const target of Array.from(shared.listeners)) {
      target.onComplete();
    }
    emitDevEvent(shared, 'complete');
  };

  shared.closeUpstream = client.subscribe<TData>(
    document,
    { variables },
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
  const wasActive = shared.phase === 'opening' || shared.phase === 'connected';
  const wasConnected = shared.phase === 'connected';
  shared.phase = 'closed';
  removeFromRegistry(shared);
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
 * deduplicates concurrent callers sharing `(client, artifact.hash, variables)`. Without a
 * `ClientConfig.subscribe` the handle stays disconnected and warns once (FLM3004).
 */
export function useSubscription<A extends Artifact<'subscription'>>(
  artifact: A,
  variables?: MaybeRefOrGetter<ArtifactInput<A>>,
): SubscriptionHandle<ArtifactData<A>> {
  type TData = ArtifactData<A>;
  type TInput = ArtifactInput<A>;

  const client = useClientFor(artifact);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the phantom carriers are not reachable through the constraint, so the document is re-typed once here (the generated module performs the same narrow)
  const document = artifact as Artifact<'subscription', TData, TInput>;
  const data: ShallowRef<TData | null> = shallowRef<TData | null>(null);
  const errors = shallowRef<readonly GraphQLResponseError[] | null>(null);
  const connected = shallowRef(false);
  let active: SharedSubscription | null = null;

  const listener: SharedSubscriptionListener = {
    onConnected: (value) => {
      connected.value = value;
    },
    onPayload: (nextData, nextErrors) => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- shared registry erases TData; this listener belongs to document's TData
      data.value = (nextData as TData | null) ?? null;
      errors.value = nextErrors;
    },
    onError: (nextErrors) => {
      connected.value = false;
      errors.value = nextErrors;
    },
    onComplete: () => {
      connected.value = false;
    },
  };

  function open(): void {
    close();
    if (client.config.subscribe === undefined) {
      warnOnce(
        `no-subscribe:${document.name}`,
        `${document.name}: the client has no subscribe transport, so useSubscription() stays disconnected (FLM3004).`,
      );
      return;
    }
    const vars = asVariables(toValue(variables));
    active = acquireSharedSubscription(client, document, vars, listener);
  }

  function close(): void {
    if (active !== null) {
      const current = active;
      active = null;
      detachSharedSubscription(current, listener);
    }
    connected.value = false;
  }

  const stopVariables = watch(() => (variables === undefined ? null : toValue(variables)), open, {
    flush: 'pre',
  });
  open();

  const stopClear = client.cache.onDataCleared(() => {
    if (active === null || active.phase === 'errored' || active.phase === 'completed') {
      data.value = null;
      errors.value = null;
    }
  });

  let unregisterLive: (() => void) | null = null;
  if (
    (import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env?.DEV &&
    subscriptionObservers.has(client)
  ) {
    unregisterLive = registerLiveSubscription(client, {
      id: nextLiveSubscriptionId++,
      name: document.name,
      variables: () => asVariables(toValue(variables)),
      connected: () => connected.value,
      hasData: () => data.value !== null,
      errorCount: () => errors.value?.length ?? 0,
    });
  }

  function dispose(): void {
    unregisterLive?.();
    unregisterLive = null;
    stopVariables();
    stopClear?.();
    close();
  }

  if (getCurrentScope()) {
    onScopeDispose(dispose);
  } else {
    client.retain({ dispose });
    warnOnce(
      'detached-use',
      'useSubscription() was called outside a component scope (a plain function, a test or a route loader); ' +
        'the subscription is retained by the client and disposed with it (D6, §8.10).',
    );
  }

  return { data, errors, connected, close };
}
