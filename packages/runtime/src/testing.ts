/**
 * Server-free testing utilities for `@flamme-graphql/runtime` (`@flamme-graphql/runtime/testing`).
 *
 * Ships as a separate subpath entry with `sideEffects: false`, contributing 0 bytes to production
 * application bundles. Respects the runtime dependency boundary (zero imports from `vue`,
 * `@flamme-graphql/core`, `graphql`, or Node builtins).
 */
import type {
  Artifact,
  ArtifactKey,
  Client,
  ClientConfig,
  GraphQLResponseError,
  IncrementalPatch,
  SubscribeFn,
  TransportFn,
  TransportRequest,
  TransportResponse,
  Variables,
} from '@flamme-graphql/runtime';
import { Client as RuntimeClient, createClient } from './client.js';
import { canonicalJSON, fnv1a32, isRecord, keyFieldsForType } from './cache/keys.js';
import { HttpError, MissingRecordError } from './errors.js';
import { createFragmentRef, fragmentKey, isFragmentRef } from './mask.js';
import { writeDocument } from './reader.js';
import { marshalInputs } from './variables.js';

/** Configuration for {@link createMockClient}. */
export interface MockClientOptions extends Omit<ClientConfig, 'fetch' | 'subscribe'> {
  /**
   * Behaviour when a request arrives with no queued response or handler.
   *
   * - `'throw'` (default): rejects immediately with a descriptive error naming the operation.
   * - `'park'`: leaves the request pending until `respond(...)`, `reset()`, or `AbortSignal` settles it.
   */
  readonly unmatched?: 'throw' | 'park';
}

/** One declarative incremental (`@defer` / `@stream`) patch delivered after the initial response. */
export interface MockIncrementalPart extends Omit<IncrementalPatch, 'hasNext'> {
  readonly hasNext?: boolean;
  /** Optional delay in milliseconds before emitting this patch. */
  readonly delayMs?: number;
}

/** A mocked transport response for a query or mutation. */
export interface MockResponse {
  readonly data?: Readonly<Record<string, unknown>> | null;
  readonly errors?: readonly GraphQLResponseError[] | null;
  readonly extensions?: Readonly<Record<string, unknown>> | null;
  /** Optional delay in milliseconds before resolving. */
  readonly delayMs?: number;
  /** Simulate a transport failure (`'network'`, `{ status, statusText? }`, or a custom `Error`). */
  readonly fail?: 'network' | { readonly status: number; readonly statusText?: string } | Error;
  /** Incremental `@defer` / `@stream` patches delivered after the initial payload. */
  readonly incremental?: readonly MockIncrementalPart[] | AsyncIterable<IncrementalPatch>;
}

/** Dynamic responder invoked when no queued response remains for an operation. */
export type MockResponseHandler = (
  request: TransportRequest,
  signal: AbortSignal,
) => MockResponse | Promise<MockResponse>;

/** Source of payloads for a mocked GraphQL subscription. */
export type MockSubscriptionSource =
  | Iterable<TransportResponse>
  | AsyncIterable<TransportResponse>
  | ((
      request: TransportRequest,
      signal: AbortSignal,
    ) => Iterable<TransportResponse> | AsyncIterable<TransportResponse>);

/** Options for {@link MockClient.reset}. */
export interface MockResetOptions {
  /** Clear normalized cache data in addition to mock transport state. Default `true`. */
  readonly clearCache?: boolean;
}

/** A deterministic, server-free `Client` harness for unit and component tests. */
export interface MockClient {
  /** The real normalized-cache `Client` wired to the mock transport. */
  readonly client: Client;
  /** The underlying mock `TransportFn`. */
  readonly fetch: TransportFn;
  /** The underlying mock `SubscribeFn`. */
  readonly subscribe: SubscribeFn;
  /** Every query and mutation transport request observed since construction or last `reset()`. */
  readonly requests: readonly TransportRequest[];
  /** Every subscription transport request observed since construction or last `reset()`. */
  readonly subscriptionRequests: readonly TransportRequest[];
  /** Count of currently unsettled query/mutation transport requests. */
  readonly inFlight: number;
  /** Count of transport requests that observed an `AbortSignal` cancellation. */
  readonly aborted: number;
  /** Returns all recorded query/mutation requests matching an operation name or artifact. */
  requestsFor(operation: string | Artifact): readonly TransportRequest[];
  /**
   * Queues a one-shot response (FIFO) or registers a persistent handler for an operation.
   *
   * When `unmatched: 'park'` is active, also immediately delivers to any matching parked requests.
   */
  respond(operation: string | Artifact, response: MockResponse | MockResponseHandler): void;
  /** Queues a one-shot subscription iterable (FIFO) or registers a persistent subscription factory. */
  respondSubscription(operation: string | Artifact, source: MockSubscriptionSource): void;
  /** Resets recorded requests, queued mocks, handlers, active mocks, and (by default) cache data. */
  reset(options?: MockResetOptions): void;
  /** Tears down active mock requests/subscriptions and disposes the underlying `Client`. */
  dispose(): void;
}

/** Options for {@link mockFragment}. */
export interface MockFragmentOptions {
  /** Fragment `@arguments` or referenced operation variables. */
  readonly variables?: Variables;
  /** Explicit key value(s) overriding automatic extraction from `data`. */
  readonly key?: string | number | readonly (string | number)[];
  /** Child fragment artifacts referenced by spreads in `artifact.selection`. */
  readonly fragments?: readonly Artifact<'fragment'>[];
}

interface ParkedRequest {
  readonly request: TransportRequest;
  readonly signal: AbortSignal;
  readonly resolve: (response: TransportResponse) => void;
  readonly reject: (error: unknown) => void;
  readonly onAbort: () => void;
}

/**
 * Creates a deterministic server-free {@link MockClient} backed by a real Flamme `Client` and
 * normalized `Cache`.
 */
export function createMockClient(options: MockClientOptions = {}): MockClient {
  const { unmatched = 'throw', ...clientConfig } = options;
  const requests: TransportRequest[] = [];
  const subscriptionRequests: TransportRequest[] = [];
  const responseQueues = new Map<string, MockResponse[]>();
  const responseHandlers = new Map<string, MockResponseHandler>();
  const subscriptionQueues = new Map<
    string,
    (Iterable<TransportResponse> | AsyncIterable<TransportResponse>)[]
  >();
  const subscriptionHandlers = new Map<
    string,
    (
      request: TransportRequest,
      signal: AbortSignal,
    ) => Iterable<TransportResponse> | AsyncIterable<TransportResponse>
  >();
  const parked: ParkedRequest[] = [];
  const activeCancels = new Set<() => void>();
  const activeSubscriptions = new Set<() => void>();
  let resetController = new AbortController();
  let inFlightCount = 0;
  let abortedCount = 0;

  const unpark = (entry: ParkedRequest): void => {
    const index = parked.indexOf(entry);
    if (index >= 0) {
      parked.splice(index, 1);
      entry.signal.removeEventListener('abort', entry.onAbort);
    }
  };

  const deliverMockResponse = (
    entry: ParkedRequest,
    response: MockResponse,
    resetSignal: AbortSignal,
  ): void => {
    if (resetSignal.aborted) {
      inFlightCount -= 1;
      entry.reject(new Error('MockClient: reset'));
      return;
    }
    if (entry.signal.aborted) {
      abortedCount += 1;
      inFlightCount -= 1;
      entry.reject(abortErrorOf(entry.signal));
      return;
    }
    if (response.fail === 'network') {
      inFlightCount -= 1;
      entry.reject(new Error(`MockClient: network failure for "${entry.request.operationName}".`));
      return;
    }
    if (response.fail instanceof Error) {
      inFlightCount -= 1;
      entry.reject(response.fail);
      return;
    }
    if (response.fail !== undefined) {
      inFlightCount -= 1;
      const statusText = response.fail.statusText ?? 'Error';
      entry.reject(
        new HttpError(
          `The GraphQL endpoint answered ${response.fail.status} ${statusText}.`,
          response.fail.status,
          `{"status":${response.fail.status}}`,
        ),
      );
      return;
    }

    const resolveNow = (): void => {
      if (resetSignal.aborted) {
        inFlightCount -= 1;
        entry.reject(new Error('MockClient: reset'));
        return;
      }
      if (entry.signal.aborted) {
        abortedCount += 1;
        inFlightCount -= 1;
        entry.reject(abortErrorOf(entry.signal));
        return;
      }
      inFlightCount -= 1;
      const incremental = response.incremental;
      const patches =
        incremental === undefined
          ? undefined
          : toPatchIterable(incremental, entry.signal, resetSignal, () => {
              abortedCount += 1;
            });
      const hasNext =
        incremental === undefined
          ? false
          : Array.isArray(incremental)
            ? incremental.length > 0
            : true;
      entry.resolve({
        ...(response.data === undefined ? {} : { data: response.data }),
        ...(response.errors === undefined ? {} : { errors: response.errors }),
        ...(response.extensions === undefined ? {} : { extensions: response.extensions }),
        ...(hasNext ? { hasNext: true } : {}),
        ...(patches === undefined ? {} : { patches }),
      });
    };

    if (response.delayMs === undefined || response.delayMs <= 0) {
      resolveNow();
      return;
    }

    let settled = false;
    const onAbort = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      activeCancels.delete(cancel);
      entry.signal.removeEventListener('abort', onAbort);
      abortedCount += 1;
      inFlightCount -= 1;
      entry.reject(abortErrorOf(entry.signal));
    };
    const cancel = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      activeCancels.delete(cancel);
      entry.signal.removeEventListener('abort', onAbort);
      inFlightCount -= 1;
      entry.reject(new Error('MockClient: reset'));
    };
    const timer = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      activeCancels.delete(cancel);
      entry.signal.removeEventListener('abort', onAbort);
      resolveNow();
    }, response.delayMs);
    activeCancels.add(cancel);
    entry.signal.addEventListener('abort', onAbort, { once: true });
  };

  const dispatchResponse = (
    entry: ParkedRequest,
    resolved: MockResponse | Promise<MockResponse>,
    resetSignal: AbortSignal,
  ): void => {
    if (!isPromiseLike(resolved)) {
      deliverMockResponse(entry, resolved, resetSignal);
      return;
    }
    let settled = false;
    const onAbort = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      activeCancels.delete(cancel);
      abortedCount += 1;
      inFlightCount -= 1;
      entry.reject(abortErrorOf(entry.signal));
    };
    const cancel = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      activeCancels.delete(cancel);
      entry.signal.removeEventListener('abort', onAbort);
      inFlightCount -= 1;
      entry.reject(new Error('MockClient: reset'));
    };
    activeCancels.add(cancel);
    entry.signal.addEventListener('abort', onAbort, { once: true });
    void (async () => {
      try {
        const value = await resolved;
        if (settled) {
          return;
        }
        settled = true;
        activeCancels.delete(cancel);
        entry.signal.removeEventListener('abort', onAbort);
        deliverMockResponse(entry, value, resetSignal);
      } catch (error) {
        if (settled) {
          return;
        }
        settled = true;
        activeCancels.delete(cancel);
        entry.signal.removeEventListener('abort', onAbort);
        inFlightCount -= 1;
        entry.reject(error);
      }
    })();
  };

  const matchOperation = (
    request: TransportRequest,
    signal: AbortSignal,
  ):
    | { readonly matched: true; readonly result: MockResponse | Promise<MockResponse> }
    | { readonly matched: false } => {
    const queue = responseQueues.get(request.operationName);
    const queued = queue?.shift();
    if (queued !== undefined) {
      return { matched: true, result: queued };
    }
    const handler = responseHandlers.get(request.operationName);
    if (handler !== undefined) {
      return { matched: true, result: handler(request, signal) };
    }
    return { matched: false };
  };

  const pump = (): void => {
    const resetSignal = resetController.signal;
    for (const entry of parked.slice()) {
      let outcome: ReturnType<typeof matchOperation>;
      try {
        outcome = matchOperation(entry.request, entry.signal);
      } catch (error) {
        unpark(entry);
        inFlightCount -= 1;
        entry.reject(error);
        continue;
      }
      if (!outcome.matched) {
        continue;
      }
      unpark(entry);
      dispatchResponse(entry, outcome.result, resetSignal);
    }
  };

  const fetch: TransportFn = (request, signal) =>
    new Promise<TransportResponse>((resolve, reject) => {
      const resetSignal = resetController.signal;
      requests.push(request);
      if (signal.aborted) {
        abortedCount += 1;
        reject(abortErrorOf(signal));
        return;
      }
      inFlightCount += 1;
      const entry: ParkedRequest = {
        request,
        signal,
        resolve,
        reject,
        onAbort: () => {
          if (parked.includes(entry)) {
            unpark(entry);
            abortedCount += 1;
            inFlightCount -= 1;
            reject(abortErrorOf(signal));
          }
        },
      };
      let outcome: ReturnType<typeof matchOperation>;
      try {
        outcome = matchOperation(request, signal);
      } catch (error) {
        inFlightCount -= 1;
        reject(error);
        return;
      }
      if (outcome.matched) {
        dispatchResponse(entry, outcome.result, resetSignal);
        return;
      }
      if (unmatched === 'throw') {
        inFlightCount -= 1;
        reject(
          new Error(
            `MockClient: unexpected request for operation "${request.operationName}" (no queued response or handler registered).`,
          ),
        );
        return;
      }
      signal.addEventListener('abort', entry.onAbort, { once: true });
      parked.push(entry);
    });

  const subscribe: SubscribeFn = (request, handlers) => {
    subscriptionRequests.push(request);
    const queue = subscriptionQueues.get(request.operationName);
    const queued = queue?.shift();
    const factory = subscriptionHandlers.get(request.operationName);
    if (queued === undefined && factory === undefined) {
      if (unmatched === 'throw') {
        handlers.error(
          new Error(
            `MockClient: unexpected subscription "${request.operationName}" (no subscription source registered).`,
          ),
        );
      }
      return () => undefined;
    }

    const controller = new AbortController();
    let closed = false;
    let iterator: AsyncIterator<TransportResponse> | Iterator<TransportResponse> | null = null;
    const close = (): void => {
      if (closed) {
        return;
      }
      closed = true;
      activeSubscriptions.delete(close);
      controller.abort();
      const active = iterator;
      iterator = null;
      if (active !== null && typeof active.return === 'function') {
        void Promise.resolve(active.return()).catch(() => undefined);
      }
    };
    activeSubscriptions.add(close);

    void (async () => {
      try {
        const iterable = queued ?? factory?.(request, controller.signal);
        if (iterable === undefined) {
          return;
        }
        if (isAsyncIterable(iterable)) {
          const asyncIter = iterable[Symbol.asyncIterator]();
          iterator = asyncIter;
          const drain = async (): Promise<void> => {
            if (closed) {
              return;
            }
            const step = await asyncIter.next();
            if (closed) {
              return;
            }
            if (step.done === true) {
              closed = true;
              activeSubscriptions.delete(close);
              handlers.complete();
              return;
            }
            handlers.next(step.value);
            return drain();
          };
          await drain();
          return;
        }
        const syncIter = iterable[Symbol.iterator]();
        iterator = syncIter;
        while (!closed) {
          const step = syncIter.next();
          if (closed) {
            break;
          }
          if (step.done === true) {
            closed = true;
            activeSubscriptions.delete(close);
            handlers.complete();
            return;
          }
          handlers.next(step.value);
        }
      } catch (error) {
        if (!closed) {
          closed = true;
          activeSubscriptions.delete(close);
          handlers.error(error);
        }
      }
    })();

    return close;
  };

  const client = createClient({
    ...clientConfig,
    fetch,
    subscribe,
  });

  const resetTransport = (): void => {
    resetController.abort();
    resetController = new AbortController();
    requests.length = 0;
    subscriptionRequests.length = 0;
    responseQueues.clear();
    responseHandlers.clear();
    subscriptionQueues.clear();
    subscriptionHandlers.clear();
    for (const cancel of Array.from(activeCancels)) {
      cancel();
    }
    activeCancels.clear();
    for (const stopSub of Array.from(activeSubscriptions)) {
      stopSub();
    }
    activeSubscriptions.clear();
    for (const entry of parked.splice(0)) {
      entry.signal.removeEventListener('abort', entry.onAbort);
      inFlightCount -= 1;
      entry.reject(new Error('MockClient: reset'));
    }
    abortedCount = 0;
  };

  return {
    client,
    fetch,
    subscribe,
    get requests() {
      return requests;
    },
    get subscriptionRequests() {
      return subscriptionRequests;
    },
    get inFlight() {
      return inFlightCount;
    },
    get aborted() {
      return abortedCount;
    },
    requestsFor(operation) {
      const name = operationNameOf(operation);
      return requests.filter((request) => request.operationName === name);
    },
    respond(operation, response) {
      const name = operationNameOf(operation);
      if (typeof response === 'function') {
        responseHandlers.set(name, response);
      } else {
        const queue = responseQueues.get(name) ?? [];
        queue.push(response);
        responseQueues.set(name, queue);
      }
      pump();
    },
    respondSubscription(operation, source) {
      const name = operationNameOf(operation);
      if (typeof source === 'function') {
        subscriptionHandlers.set(name, source);
      } else {
        const queue = subscriptionQueues.get(name) ?? [];
        queue.push(source);
        subscriptionQueues.set(name, queue);
      }
    },
    reset(resetOptions = {}) {
      resetTransport();
      if (resetOptions.clearCache !== false) {
        client.cache.clearData();
      }
    },
    dispose() {
      resetTransport();
      client.dispose();
    },
  };
}

/**
 * Validates `data` strictly against `artifact.selection`, writes normalized records into the real
 * cache, and returns the branded `$key` for passing to `useFragment` or `client.readFragment`.
 *
 * Throws an `Error` naming every missing selected dotted path (scalars, nested objects, list
 * elements, aliases, union/interface branches, and transitive spreads).
 */
export function mockFragment<A extends Artifact<'fragment'>>(
  target: Client | MockClient,
  artifact: A,
  data: Readonly<Record<string, unknown>>,
  options: MockFragmentOptions = {},
): ArtifactKey<A> {
  const client = resolveClient(target);
  if (!isRecord(data)) {
    throw new Error(`mockFragment(${artifact.name}) expects a plain object payload.`);
  }

  client.cache.registerFragment(artifact.name, artifact.selection);
  if (options.fragments !== undefined) {
    for (const child of options.fragments) {
      client.cache.registerFragment(child.name, child.selection);
    }
  }

  const variables = marshalInputs(artifact, options.variables, client.config.scalars);
  const omissions = client.cache.detectPayloadOmissions(artifact.selection, data, variables, null, {
    requireAbstractTypename: true,
  });
  if (omissions.length > 0) {
    const paths = omissions.map((entry) => entry.path?.join('.') ?? entry.message);
    throw new Error(
      `mockFragment(${artifact.name}) payload is missing selected field${paths.length === 1 ? '' : 's'}: ${paths.join(', ')}.`,
    );
  }

  const effectiveType =
    artifact.selection.abstractFields !== undefined && typeof data['__typename'] === 'string'
      ? data['__typename']
      : artifact.rootType;
  const keyValue = resolveFragmentKeyValue(client, effectiveType, data, options.key);
  const refArtifact =
    effectiveType === artifact.rootType ? artifact : { ...artifact, rootType: effectiveType };
  const maskedKey = createFragmentRef(refArtifact, keyValue, variables);
  const parent = extractParentId(maskedKey, artifact.name);
  const payload =
    artifact.selection.abstractFields === undefined && !Object.hasOwn(data, '__typename')
      ? { __typename: effectiveType, ...data }
      : data;

  writeDocument(client.cache, artifact, payload, variables, { parent });
  return maskedKey;
}

function resolveClient(target: Client | MockClient): Client {
  return target instanceof RuntimeClient ? target : target.client;
}

function operationNameOf(operation: string | Artifact): string {
  return typeof operation === 'string' ? operation : operation.name;
}

function resolveFragmentKeyValue(
  client: Client,
  typeName: string,
  data: Readonly<Record<string, unknown>>,
  explicitKey: MockFragmentOptions['key'],
): string | number | readonly (string | number)[] {
  if (explicitKey !== undefined) {
    return explicitKey;
  }
  const fields = keyFieldsForType(client.cache.config, typeName);
  if (fields.length > 0) {
    const extracted: (string | number)[] = [];
    let complete = true;
    for (const field of fields) {
      const value = data[field];
      if (value === undefined || value === null) {
        complete = false;
        break;
      }
      if (typeof value === 'string' || typeof value === 'number') {
        extracted.push(value);
      } else if (typeof value === 'boolean' || typeof value === 'bigint') {
        extracted.push(String(value));
      } else {
        extracted.push(canonicalJSON(value));
      }
    }
    if (complete) {
      return extracted.length === 1 ? extracted[0]! : extracted;
    }
    if (client.cache.config.keys?.[typeName] !== undefined) {
      throw new MissingRecordError(
        `Type "${typeName}" is configured with key fields [${fields.join(', ')}] but the payload provides no value for every one of them.`,
        typeName,
        {
          hint: `include [${fields.join(', ')}] in the payload or pass { key } to mockFragment`,
        },
      );
    }
  }
  return `embedded-${fnv1a32(canonicalJSON(data))}`;
}

function extractParentId(maskedKey: unknown, fragmentName: string): string {
  if (!isRecord(maskedKey)) {
    throw new Error(`mockFragment(${fragmentName}) failed to construct a fragment marker.`);
  }
  const marker = maskedKey[fragmentKey];
  if (!isRecord(marker)) {
    throw new Error(`mockFragment(${fragmentName}) failed to construct a fragment marker.`);
  }
  const ref = marker[fragmentName];
  if (!isFragmentRef(ref)) {
    throw new Error(`mockFragment(${fragmentName}) failed to construct a fragment reference.`);
  }
  return ref.parent;
}

function isAsyncIterable<T>(value: Iterable<T> | AsyncIterable<T>): value is AsyncIterable<T> {
  return Symbol.asyncIterator in value;
}

function isMockIncrementalParts(
  value: readonly MockIncrementalPart[] | AsyncIterable<IncrementalPatch>,
): value is readonly MockIncrementalPart[] {
  return Array.isArray(value);
}

async function* emitIncrementalParts(
  parts: readonly MockIncrementalPart[],
  index: number,
  signal: AbortSignal,
  resetSignal: AbortSignal,
  onAbort: () => void,
): AsyncGenerator<IncrementalPatch, void, undefined> {
  if (index >= parts.length || resetSignal.aborted) {
    return;
  }
  const part = parts[index]!;
  if (part.delayMs !== undefined && part.delayMs > 0) {
    const cancelledByReset = await delayWithSignal(part.delayMs, signal, resetSignal, onAbort);
    if (cancelledByReset) {
      return;
    }
  } else if (signal.aborted) {
    onAbort();
    throw abortErrorOf(signal);
  }
  if (resetSignal.aborted) {
    return;
  }
  const { delayMs: _delay, ...rest } = part;
  yield {
    ...rest,
    hasNext: part.hasNext ?? index < parts.length - 1,
  };
  yield* emitIncrementalParts(parts, index + 1, signal, resetSignal, onAbort);
}

function raceNextPatch(
  nextPromise: Promise<IteratorResult<IncrementalPatch>>,
  signal: AbortSignal,
  resetSignal: AbortSignal,
): Promise<
  | { readonly kind: 'step'; readonly result: IteratorResult<IncrementalPatch> }
  | { readonly kind: 'abort' }
  | { readonly kind: 'reset' }
> {
  return new Promise((resolve, reject) => {
    if (resetSignal.aborted) {
      resolve({ kind: 'reset' });
      return;
    }
    if (signal.aborted) {
      resolve({ kind: 'abort' });
      return;
    }
    let settled = false;
    const cleanup = (): void => {
      signal.removeEventListener('abort', onAbort);
      resetSignal.removeEventListener('abort', onReset);
    };
    const onAbort = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve({ kind: 'abort' });
    };
    const onReset = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve({ kind: 'reset' });
    };
    signal.addEventListener('abort', onAbort, { once: true });
    resetSignal.addEventListener('abort', onReset, { once: true });
    void nextPromise.then(
      (result) => {
        if (settled) {
          return undefined;
        }
        settled = true;
        cleanup();
        resolve({ kind: 'step', result });
        return undefined;
      },
      (error: unknown) => {
        if (settled) {
          return undefined;
        }
        settled = true;
        cleanup();
        reject(error);
        return undefined;
      },
    );
  });
}

function toPatchIterable(
  incremental: readonly MockIncrementalPart[] | AsyncIterable<IncrementalPatch>,
  signal: AbortSignal,
  resetSignal: AbortSignal,
  onAbort: () => void,
): AsyncIterable<IncrementalPatch> {
  if (!isMockIncrementalParts(incremental)) {
    return {
      async *[Symbol.asyncIterator]() {
        const iterator = incremental[Symbol.asyncIterator]();
        let finished = false;
        const closeProducer = (): void => {
          if (finished) {
            return;
          }
          finished = true;
          if (typeof iterator.return === 'function') {
            void Promise.resolve(iterator.return()).catch(() => undefined);
          }
        };
        try {
          const drain = async function* (): AsyncGenerator<IncrementalPatch, void, undefined> {
            const raced = await raceNextPatch(iterator.next(), signal, resetSignal);
            if (raced.kind === 'reset') {
              closeProducer();
              return;
            }
            if (raced.kind === 'abort') {
              closeProducer();
              onAbort();
              throw abortErrorOf(signal);
            }
            if (raced.result.done === true) {
              finished = true;
              return;
            }
            yield raced.result.value;
            yield* drain();
          };
          yield* drain();
        } finally {
          closeProducer();
        }
      },
    };
  }
  const parts = incremental;
  return {
    [Symbol.asyncIterator]() {
      return emitIncrementalParts(parts, 0, signal, resetSignal, onAbort);
    },
  };
}

function delayWithSignal(
  ms: number,
  signal: AbortSignal,
  resetSignal: AbortSignal,
  onAbort: () => void,
): Promise<boolean> {
  return new Promise<boolean>((resolve, reject) => {
    if (resetSignal.aborted) {
      resolve(true);
      return;
    }
    if (signal.aborted) {
      onAbort();
      reject(abortErrorOf(signal));
      return;
    }
    const cleanup = (): void => {
      signal.removeEventListener('abort', handleAbort);
      resetSignal.removeEventListener('abort', handleReset);
    };
    const finish = (): void => {
      cleanup();
      resolve(false);
    };
    const handleAbort = (): void => {
      clearTimeout(timer);
      cleanup();
      onAbort();
      reject(abortErrorOf(signal));
    };
    const handleReset = (): void => {
      clearTimeout(timer);
      cleanup();
      resolve(true);
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', handleAbort, { once: true });
    resetSignal.addEventListener('abort', handleReset, { once: true });
  });
}

function isPromiseLike<T>(value: T | Promise<T>): value is Promise<T> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'then' in value &&
    typeof value.then === 'function'
  );
}

function abortErrorOf(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  if (reason instanceof Error) {
    return reason;
  }
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
}
