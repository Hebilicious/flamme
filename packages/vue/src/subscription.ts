/**
 * `useSubscription` (§8.6).
 *
 * The transport seam is `ClientConfig.subscribe` (the raw `SubscribeFn`), because `Client.subscribe`
 * returns only a closer and therefore has no payload channel for the handle's `data`. Each payload is
 * written into the cache through the subscription's own selection, so a mounted query or fragment that
 * reads the same records updates without the subscription knowing about it.
 *
 * An account switch (`Cache.clearData()`) restarts the subscription: the stream opened for the
 * previous user is closed and reopened, and anything the old stream still delivers is dropped. A
 * subscription that had already errored or completed is not reopened, but its last payload and
 * errors are cleared, so nothing of the previous user stays on the handle.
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
  SubscribeFn,
  TransportRequest,
  Variables,
} from '@flamme-graphql/runtime';

import { useClientFor } from './client.js';
import { warnOnce } from './dev.js';
import { asVariables } from './keys.js';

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

/** The error list of a transport failure, as one response-shaped entry. */
function failure(error: unknown): readonly GraphQLResponseError[] {
  return [{ message: error instanceof Error ? error.message : String(error) }];
}

/**
 * Opens the subscription transport for `artifact` and streams its payloads into the cache. Without a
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
  let closeTransport: (() => void) | null = null;
  let activeVars: Variables | null = null;

  function readBack(vars: Variables): void {
    const read = client.cache.read<TData>({
      selection: document.selection,
      parent: '_ROOT_',
      variables: asVariables(vars),
      mask: true,
    });
    data.value = read.data;
  }

  function open(): void {
    close();
    const subscribe: SubscribeFn | undefined = client.config.subscribe;
    if (subscribe === undefined) {
      warnOnce(
        `no-subscribe:${document.name}`,
        `${document.name}: the client has no subscribe transport, so useSubscription() stays disconnected (FLM3004).`,
      );
      return;
    }
    const vars = asVariables(toValue(variables));
    const request: TransportRequest = {
      query: document.raw,
      operationName: document.name,
      hash: document.hash,
      variables: vars,
      artifact: document,
    };
    let settled = false;
    const epoch = client.cache.dataEpoch;
    closeTransport = subscribe(request, {
      next: (value) => {
        if (epoch !== client.cache.dataEpoch) {
          return;
        }
        errors.value = value.errors ?? null;
        if (value.data !== undefined && value.data !== null) {
          client.cache.write({ selection: document.selection, data: value.data, variables: vars });
          readBack(vars);
        }
        if ((import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env?.DEV) {
          notifySubscriptionObservers(client, {
            type: 'next',
            name: document.name,
            variables: vars,
            errors: (value.errors ?? []).map((entry) => entry.message),
          });
        }
      },
      error: (error) => {
        if (epoch !== client.cache.dataEpoch) {
          return;
        }
        settled = true;
        connected.value = false;
        activeVars = null;
        const list = failure(error);
        errors.value = list;
        if ((import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env?.DEV) {
          notifySubscriptionObservers(client, {
            type: 'error',
            name: document.name,
            variables: vars,
            errors: list.map((entry) => entry.message),
          });
        }
      },
      complete: () => {
        if (epoch !== client.cache.dataEpoch) {
          return;
        }
        settled = true;
        connected.value = false;
        activeVars = null;
        if ((import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env?.DEV) {
          notifySubscriptionObservers(client, {
            type: 'complete',
            name: document.name,
            variables: vars,
            errors: [],
          });
        }
      },
    });
    connected.value = !settled;
    if (!settled) {
      activeVars = vars;
      if ((import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env?.DEV) {
        notifySubscriptionObservers(client, {
          type: 'open',
          name: document.name,
          variables: vars,
          errors: [],
        });
      }
    }
    readBack(vars);
  }

  function close(): void {
    const hadTransport = closeTransport !== null;
    const closingVars = activeVars;
    activeVars = null;
    closeTransport?.();
    closeTransport = null;
    connected.value = false;
    if (
      hadTransport &&
      (import.meta as ImportMeta & { readonly env?: { readonly DEV?: boolean } }).env?.DEV
    ) {
      notifySubscriptionObservers(client, {
        type: 'close',
        name: document.name,
        variables: closingVars ?? asVariables(toValue(variables)),
        errors: [],
      });
    }
  }

  const stopVariables = watch(() => (variables === undefined ? null : toValue(variables)), open, {
    flush: 'pre',
  });
  open();

  const stopRestart = client.cache.onDataCleared(() => {
    if (connected.value) {
      open();
      return;
    }
    data.value = null;
    errors.value = null;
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
    stopRestart();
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
