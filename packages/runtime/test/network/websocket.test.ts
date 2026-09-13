/**
 * The WebSocket subscription transport (§5.1, §8.6).
 *
 * `Client.subscribe` has always taken a `subscribe` function; nothing shipped one, so every app
 * wrote its own. This transport speaks the GraphQL-over-WebSocket protocol
 * (`graphql-transport-ws`: `connection_init` → `connection_ack`, `subscribe` → `next` / `error` /
 * `complete`, `ping` / `pong`) over the platform `WebSocket`, reconnects with exponential backoff and
 * resubscribes, and maps failures to the §12.1 taxonomy. The tests drive it with a fake socket, so
 * nothing here touches a network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createClient,
  createWebSocketTransport,
  NetworkError,
  type Artifact,
  type FieldSpec,
  type QueryResult,
  type SubscriptionSelection,
  type SubscriptionTransport,
  type TransportRequest,
  type TransportResponse,
  type WebSocketEventLike,
  type WebSocketLike,
  type WebSocketTransportOptions,
} from '../../src/index.js';

/* ------------------------------------------------------------------------------- the fake socket */

interface SentFrame {
  readonly id?: string;
  readonly type: string;
  readonly payload?: unknown;
}

/** A socket the test drives by hand: no timers, no network, no DOM. */
class FakeSocket implements WebSocketLike {
  static readonly instances: FakeSocket[] = [];

  static reset(): void {
    FakeSocket.instances.length = 0;
  }

  static get last(): FakeSocket {
    const socket = FakeSocket.instances.at(-1);
    if (socket === undefined) {
      throw new Error('no socket was created');
    }
    return socket;
  }

  readyState = 0;
  readonly sent: string[] = [];
  closed: { readonly code?: number; readonly reason?: string } | null = null;

  readonly #listeners = new Map<string, ((event: WebSocketEventLike) => void)[]>();

  constructor(readonly url: string) {
    FakeSocket.instances.push(this);
  }

  addEventListener(type: string, listener: (event: WebSocketEventLike) => void): void {
    const listeners = this.#listeners.get(type) ?? [];
    listeners.push(listener);
    this.#listeners.set(type, listeners);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    if (this.closed !== null) {
      return;
    }
    this.closed = {
      ...(code === undefined ? {} : { code }),
      ...(reason === undefined ? {} : { reason }),
    };
    this.readyState = 3;
    this.#emit('close', {
      ...(code === undefined ? {} : { code }),
      ...(reason === undefined ? {} : { reason }),
      wasClean: true,
    });
  }

  /** The server's side of the handshake. */
  open(): void {
    this.readyState = 1;
    this.#emit('open', {});
  }

  /** One server frame. */
  message(payload: unknown): void {
    this.#emit('message', { data: JSON.stringify(payload) });
  }

  /** One server frame that is not JSON, which a real socket can deliver. */
  raw(data: string): void {
    this.#emit('message', { data });
  }

  /** A transport-level failure, as a browser reports it (the close event follows). */
  fail(): void {
    this.#emit('error', { error: new Error('socket failure') });
    this.close(1006, 'abnormal');
  }

  /** An `error` event with no payload, which a real socket can deliver before it closes. */
  signalError(): void {
    this.#emit('error', {});
  }

  /** Every JSON frame the client sent, in order. */
  frames(): readonly SentFrame[] {
    return this.sent.map(readFrame);
  }

  /** The frames of one protocol type. */
  framesOfType(type: string): readonly SentFrame[] {
    return this.frames().filter((frame) => frame.type === type);
  }

  #emit(type: string, event: WebSocketEventLike): void {
    for (const listener of this.#listeners.get(type) ?? []) {
      listener(event);
    }
  }
}

/* ------------------------------------------------------------------------------------- the fixture */

const TYPENAME: FieldSpec = { type: 'String', modifiers: 'String!', keyRaw: '__typename' };

const toggledSelection: SubscriptionSelection = {
  fields: {
    speciesFavoriteToggled: {
      type: 'SpeciesFavoriteToggledOutput',
      modifiers: 'SpeciesFavoriteToggledOutput!',
      keyRaw: 'speciesFavoriteToggled',
      visible: true,
      selection: {
        fields: {
          __typename: TYPENAME,
          species: {
            type: 'Species',
            modifiers: 'Species!',
            keyRaw: 'species',
            visible: true,
            selection: {
              fields: {
                __typename: TYPENAME,
                id: { type: 'ID', modifiers: 'ID!', keyRaw: 'id', visible: true },
                name: { type: 'String', modifiers: 'String!', keyRaw: 'name', visible: true },
              },
            },
          },
        },
      },
    },
  },
};

interface ToggledData {
  readonly speciesFavoriteToggled: {
    readonly species: { readonly id?: number; readonly name?: string };
  };
}

function toggledArtifact(): Artifact<'subscription', ToggledData> {
  return {
    name: 'SpeciesFavoriteToggled',
    kind: 'subscription',
    hash: 'toggled-hash',
    raw: 'subscription SpeciesFavoriteToggled { speciesFavoriteToggled { species { id name } } }',
    rootType: 'Subscription',
    selection: toggledSelection,
    stripVariables: [],
    pluginData: {},
  };
}

function request(name = 'SpeciesFavoriteToggled'): TransportRequest {
  return {
    query: `subscription ${name} { speciesFavoriteToggled { species { id name } } }`,
    operationName: name,
    hash: `${name}-hash`,
    variables: {},
    artifact: toggledArtifact(),
  };
}

const payload = (id: number): { readonly data: ToggledData } => ({
  data: { speciesFavoriteToggled: { species: { id, name: `Species ${id}` } } },
});

/** The species id inside a `next` payload, or `undefined` when the shape is not what this test sent. */
function nextSpeciesId(result: TransportResponse | undefined): unknown {
  const toggled = result?.data?.['speciesFavoriteToggled'];
  if (typeof toggled !== 'object' || toggled === null || !('species' in toggled)) {
    return undefined;
  }
  const species = toggled.species;
  return typeof species === 'object' && species !== null && 'id' in species ? species.id : undefined;
}

/** One parsed client frame, or a failure: the fake socket only ever carries what the transport wrote. */
function readFrame(text: string): SentFrame {
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error(`the transport sent a frame that is not an object: ${text}`);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the client's own frame is a plain record
  return parsed as SentFrame;
}

/** An error's message, whatever the caller was handed. */
function messageOf(value: unknown): string {
  return value instanceof Error ? value.message : String(value);
}

/** The `code` of a runtime error, or `undefined` for anything else. */
function errorCode(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || !('code' in value)) {
    return undefined;
  }
  return typeof value.code === 'string' ? value.code : undefined;
}

/** Collects what a raw `SubscribeFn` caller sees. */
function collect(): {
  readonly next: (value: TransportResponse) => void;
  readonly error: (error: unknown) => void;
  readonly complete: () => void;
  readonly results: TransportResponse[];
  readonly errors: unknown[];
  readonly completions: number[];
} {
  const results: TransportResponse[] = [];
  const errors: unknown[] = [];
  const completions: number[] = [];
  return {
    next: (value) => results.push(value),
    error: (error) => errors.push(error),
    complete: () => completions.push(completions.length + 1),
    results,
    errors,
    completions,
  };
}

function transport(options: Partial<WebSocketTransportOptions> = {}): SubscriptionTransport {
  return createWebSocketTransport({
    url: 'wss://example.test/graphql',
    createSocket: (url) => new FakeSocket(url),
    jitter: false,
    initialDelayMs: 100,
    ...options,
  });
}

/** Opens the socket the transport last created and completes the handshake. */
function connect(socket: FakeSocket = FakeSocket.last): FakeSocket {
  socket.open();
  socket.message({ type: 'connection_ack' });
  return socket;
}

/** The id the client sent for the nth subscription, in frame order. */
function subscriptionId(socket: FakeSocket, index = 0): string {
  const frame = socket.framesOfType('subscribe')[index];
  if (frame?.id === undefined) {
    throw new Error(`no subscribe frame at index ${index}`);
  }
  return frame.id;
}

beforeEach(() => {
  FakeSocket.reset();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('createWebSocketTransport', () => {
  it('delivers three payloads in order over one connection', () => {
    const seen = collect();
    const subscribe = transport();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });

    const socket = connect();
    expect(socket.framesOfType('connection_init')).toHaveLength(1);
    expect(socket.framesOfType('subscribe')).toHaveLength(1);
    const id = subscriptionId(socket);

    socket.message({ id, type: 'next', payload: payload(1) });
    socket.message({ id, type: 'next', payload: payload(2) });
    socket.message({ id, type: 'next', payload: payload(3) });

    const ids = seen.results.map(nextSpeciesId);
    expect(ids).toEqual([1, 2, 3]);
    expect(seen.errors).toEqual([]);
    expect(seen.completions).toEqual([]);
    // nothing closed: the stream is still live
    expect(socket.closed).toBeNull();
    subscribe.dispose();
  });

  it('answers a ping and ignores a frame that is not JSON', () => {
    const seen = collect();
    const subscribe = transport();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });
    const socket = connect();
    const id = subscriptionId(socket);

    socket.message({ type: 'ping' });
    expect(socket.framesOfType('pong')).toHaveLength(1);

    // the ignored frame is a DEV warning; the test asserts the frame did not kill the stream
    const original = console.warn;
    console.warn = () => undefined;
    try {
      socket.raw('this is not JSON');
    } finally {
      console.warn = original;
    }
    socket.message({ id, type: 'next', payload: payload(7) });
    expect(seen.results).toHaveLength(1);
    expect(seen.errors).toEqual([]);
    subscribe.dispose();
  });

  it('surfaces an operation error on the result and keeps the socket open', () => {
    const seen = collect();
    const subscribe = transport();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });
    const socket = connect();
    const id = subscriptionId(socket);

    socket.message({ id, type: 'error', payload: [{ message: 'not allowed' }] });

    // the error is delivered through `next`, which is what puts it on the store's result
    expect(seen.results).toHaveLength(1);
    expect(seen.results[0]?.errors).toEqual([{ message: 'not allowed' }]);
    expect(seen.errors).toEqual([]);
    expect(socket.closed).toBeNull();

    // and the socket keeps working: the next payload still arrives
    socket.message({ id, type: 'next', payload: payload(9) });
    expect(seen.results).toHaveLength(2);
    subscribe.dispose();
  });

  it('reconnects with exponential backoff and resubscribes', () => {
    const seen = collect();
    const subscribe = transport();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });
    const first = connect();
    const id = subscriptionId(first);
    first.message({ id, type: 'next', payload: payload(1) });
    expect(seen.results).toHaveLength(1);

    // the socket drops: nothing is reported as an error, because the transport will reconnect
    first.fail();
    expect(FakeSocket.instances).toHaveLength(1);
    expect(seen.errors).toEqual([]);

    vi.advanceTimersByTime(100);
    expect(FakeSocket.instances).toHaveLength(2);
    const second = connect();
    // the same subscription is re-opened on the new socket, under the same id
    expect(second.framesOfType('subscribe')).toHaveLength(1);
    expect(subscriptionId(second)).toBe(id);

    second.message({ id, type: 'next', payload: payload(2) });
    expect(seen.results).toHaveLength(2);

    // the completed handshake reset the backoff, so the next drop waits the initial delay again
    second.fail();
    vi.advanceTimersByTime(100);
    expect(FakeSocket.instances).toHaveLength(3);

    // two failures in a row double the delay: the second attempt waits 200 ms, not 100
    FakeSocket.last.fail();
    vi.advanceTimersByTime(199);
    expect(FakeSocket.instances).toHaveLength(3);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.instances).toHaveLength(4);
    connect();
    expect(FakeSocket.last.framesOfType('connection_init')).toHaveLength(1);
    expect(FakeSocket.last.framesOfType('subscribe')).toHaveLength(1);
    subscribe.dispose();
  });

  it('queues a subscription started while the socket is down and starts it on reconnect', () => {
    const first = collect();
    const subscribe = transport();
    subscribe(request('A'), { next: first.next, error: first.error, complete: first.complete });
    const socket = connect();

    // the socket drops; a reconnect is pending
    socket.fail();
    vi.advanceTimersByTime(100);
    const reconnected = FakeSocket.last;

    // a second subscription arrives before the new handshake completes
    const second = collect();
    subscribe(request('B'), { next: second.next, error: second.error, complete: second.complete });

    // it is queued, not sent on an un-acked socket, and not failed
    expect(reconnected.framesOfType('subscribe')).toHaveLength(0);
    expect(second.errors).toEqual([]);

    reconnected.open();
    reconnected.message({ type: 'connection_ack' });

    const frames = reconnected.framesOfType('subscribe');
    expect(frames).toHaveLength(2);
    reconnected.message({ id: frames[0]?.id ?? '', type: 'next', payload: payload(1) });
    reconnected.message({ id: frames[1]?.id ?? '', type: 'next', payload: payload(2) });
    expect(first.results).toHaveLength(1);
    expect(second.results).toHaveLength(1);
    subscribe.dispose();
  });

  it('reports a subscription started after dispose() and opens no socket for it', () => {
    const subscribe = transport();
    const first = collect();
    subscribe(request(), { next: first.next, error: first.error, complete: first.complete });
    connect();
    subscribe.dispose();
    expect(FakeSocket.last.closed).not.toBeNull();

    const seen = collect();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });

    expect(seen.errors).toHaveLength(1);
    expect(seen.errors[0]).toBeInstanceOf(NetworkError);
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it('dispose() closes the socket and completes the open subscriptions', () => {
    const seen = collect();
    const subscribe = transport();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });
    const socket = connect();
    const id = subscriptionId(socket);

    subscribe.dispose();

    // the client says goodbye to the server, then closes the socket
    expect(socket.framesOfType('complete').map((frame) => frame.id)).toEqual([id]);
    expect(socket.closed).not.toBeNull();
    expect(seen.completions).toHaveLength(1);
    // a second dispose is a no-op, and no reconnect is scheduled
    subscribe.dispose();
    vi.advanceTimersByTime(10_000);
    expect(FakeSocket.instances).toHaveLength(1);
  });
});

describe('createClient with the transport', () => {
  it('drives the subscription store: a payload lands on the result, an error joins it', async () => {
    const subscribe = transport();
    const client = createClient({ fetch: async () => ({ data: null }), subscribe });
    const results: QueryResult<ToggledData>[] = [];
    const off = client.subscribe(toggledArtifact(), {}, { next: (result) => results.push(result) });
    // fake timers are on, so the pipeline's microtasks need an explicit drain
    await vi.advanceTimersByTimeAsync(1);

    const socket = connect();
    const id = subscriptionId(socket);
    socket.message({ id, type: 'next', payload: payload(4) });
    await vi.advanceTimersByTimeAsync(1);

    // the store's seed (the cache read) and every later state reach the caller; the payload is last
    expect(results.length).toBeGreaterThan(0);
    expect(results.at(-1)?.data?.speciesFavoriteToggled.species.name).toBe('Species 4');
    // the payload was written to the cache, not just handed to the caller. The wrapper type has no
    // key field, so the writer inlines it under the root record (the documented embedded case).
    expect(client.cache.storage.resolve('_ROOT_', 'speciesFavoriteToggled').value).toEqual({
      species: { id: 4, name: 'Species 4' },
    });
    expect(results.at(-1)?.errors).toBeNull();

    socket.message({ id, type: 'error', payload: [{ message: 'app-level failure' }] });
    await vi.advanceTimersByTimeAsync(1);
    expect(results.at(-1)?.errors).toEqual([{ message: 'app-level failure' }]);
    expect(socket.closed).toBeNull();

    off();
    client.dispose();
    subscribe.dispose();
  });

  it('reports a socket that closes for good through the subscription taxonomy', async () => {
    const subscribe = transport({ reconnect: false });
    const client = createClient({ fetch: async () => ({ data: null }), subscribe });
    const results: QueryResult<ToggledData>[] = [];
    client.subscribe(toggledArtifact(), {}, { next: (result) => results.push(result) });
    await vi.advanceTimersByTimeAsync(1);

    connect().fail();
    await vi.advanceTimersByTimeAsync(1);

    // the failure is on the result, wrapped by the subscription plugin in the §12.1 taxonomy
    const failure = results.at(-1)?.errors?.[0];
    expect(failure).toBeDefined();
    expect(errorCode(failure)).toBe('FLM3004');
    expect(results.at(-1)?.fetching).toBe(false);
    client.dispose();
    subscribe.dispose();
  });
});

describe('createWebSocketTransport options', () => {
  it('sends connectionInit, as a value and as a function, on every connection', () => {
    const subscribe = transport({ connectionInit: { token: 'abc' } });
    const seen = collect();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });
    let socket = connect();
    expect(socket.framesOfType('connection_init')[0]?.payload).toEqual({ token: 'abc' });

    // the function form is re-read per connection, which is what an expiring token needs
    socket.fail();
    vi.advanceTimersByTime(100);
    socket = connect();
    expect(socket.framesOfType('connection_init')).toHaveLength(1);
    subscribe.dispose();

    const dynamic = transport({ connectionInit: () => ({ token: 'fresh' }) });
    const other = collect();
    dynamic(request(), { next: other.next, error: other.error, complete: other.complete });
    expect(connect().framesOfType('connection_init')[0]?.payload).toEqual({ token: 'fresh' });
    dynamic.dispose();
  });

  it('builds the url from the request and passes the protocols through', () => {
    const seen: { readonly url: string; readonly protocols: readonly string[] }[] = [];
    const subscribe = createWebSocketTransport({
      url: (incoming) => `wss://example.test/${incoming.operationName}`,
      protocols: ['graphql-transport-ws', 'custom'],
      createSocket: (url, protocols) => {
        seen.push({ url, protocols });
        return new FakeSocket(url);
      },
    });
    const other = collect();
    subscribe(request('OnSpecies'), { next: other.next, error: other.error, complete: other.complete });

    expect(seen).toEqual([
      { url: 'wss://example.test/OnSpecies', protocols: ['graphql-transport-ws', 'custom'] },
    ]);
    subscribe.dispose();
  });

  it('gives up after maxRetries and reports the failure', () => {
    const subscribe = transport({ maxRetries: 1 });
    const seen = collect();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });

    connect().fail();
    vi.advanceTimersByTime(100);
    expect(FakeSocket.instances).toHaveLength(2);
    FakeSocket.last.fail();

    // the attempt budget is spent: the failure is final, no third socket, no pending timer
    expect(seen.errors).toHaveLength(1);
    expect(seen.errors[0]).toBeInstanceOf(NetworkError);
    vi.advanceTimersByTime(10_000);
    expect(FakeSocket.instances).toHaveLength(2);
    subscribe.dispose();
  });

  it('reports a socket factory that throws and stops there', () => {
    const onError: unknown[] = [];
    const subscribe = createWebSocketTransport({
      url: 'wss://example.test/graphql',
      createSocket: () => {
        throw new Error('bad url');
      },
      onError: (error) => onError.push(error),
    });
    const seen = collect();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });

    expect(onError).toHaveLength(1); // the observer sees it once
    expect(seen.errors).toEqual([onError[0]]); // and the caller is failed, not left waiting
    vi.advanceTimersByTime(10_000);
    expect(FakeSocket.instances).toHaveLength(0);
    subscribe.dispose();
  });

  it('reports a handshake refusal and reconnects', () => {
    const onError: unknown[] = [];
    const subscribe = transport({ onError: (error) => onError.push(error) });
    const seen = collect();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });
    const socket = connect();

    socket.message({ type: 'connection_error', payload: { message: 'bad token' } });

    expect(onError).toHaveLength(1);
    expect(messageOf(onError[0])).toContain('handshake');
    expect(socket.closed).not.toBeNull();
    vi.advanceTimersByTime(100);
    expect(FakeSocket.instances).toHaveLength(2);
    subscribe.dispose();
  });

  it('jitters the backoff when jitter is on', () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      // delay = 100/2 + 0 * 50 = 50
      const subscribe = transport({ jitter: true, initialDelayMs: 100 });
      const seen = collect();
      subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });
      connect().fail();

      vi.advanceTimersByTime(49);
      expect(FakeSocket.instances).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(FakeSocket.instances).toHaveLength(2);
      subscribe.dispose();
    } finally {
      random.mockRestore();
    }
  });

  it('forwards a socket error with no payload to the observer, and ignores unknown frames', () => {
    const onError: unknown[] = [];
    const subscribe = transport({ onError: (error) => onError.push(error) });
    const seen = collect();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });
    const socket = connect();
    const id = subscriptionId(socket);

    socket.signalError();
    expect(onError).toHaveLength(1);
    expect(onError[0]).toBeInstanceOf(NetworkError);

    // frames that carry no result: a keep-alive, an unknown operation, a JSON scalar
    socket.message({ type: 'ka' });
    socket.message({ id: 'no-such-operation', type: 'next', payload: payload(1) });
    socket.raw('42');
    socket.raw('null');
    expect(seen.results).toEqual([]);

    // ... and a next with no payload at all is an empty response, not a crash
    socket.message({ id, type: 'next' });
    expect(seen.results).toEqual([{}]);
    subscribe.dispose();
  });

  it('does not reconnect once the last subscription completed', () => {
    const subscribe = transport();
    const seen = collect();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });
    const socket = connect();
    const id = subscriptionId(socket);

    socket.message({ id, type: 'complete' });
    expect(seen.completions).toHaveLength(1);

    socket.fail();
    vi.advanceTimersByTime(10_000);
    expect(FakeSocket.instances).toHaveLength(1);
    expect(seen.errors).toEqual([]);
    subscribe.dispose();
  });

  it('reports an error frame whose payload is not a GraphQL error array', () => {
    const subscribe = transport();
    const seen = collect();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });
    const socket = connect();
    const id = subscriptionId(socket);

    socket.message({ id, type: 'error', payload: { message: 'single', extensions: { code: 'NOPE' } } });
    expect(seen.results).toEqual([{ errors: [{ message: 'single', extensions: { code: 'NOPE' } }] }]);

    socket.message({ id, type: 'error', payload: 'not an error' });
    expect(seen.results[1]?.errors).toEqual([{ message: 'The subscription failed.' }]);
    subscribe.dispose();
  });

  it('disposes while a reconnect is pending, and closes nothing twice', () => {
    const subscribe = transport();
    const seen = collect();
    subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });
    connect().fail();
    // the retry is scheduled, the socket is gone
    subscribe.dispose();

    vi.advanceTimersByTime(10_000);
    expect(FakeSocket.instances).toHaveLength(1);
    expect(seen.errors).toEqual([]);
    // the open subscription was completed by the dispose, not by a transport failure
    expect(seen.completions).toHaveLength(1);
    expect(subscribe.disposed).toBe(true);
    expect(subscribe.connected).toBe(false);
    expect(subscribe.active).toBe(0);
  });

  it('reports when the platform has no WebSocket at all', () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket');
    Object.defineProperty(globalThis, 'WebSocket', { value: undefined, configurable: true, writable: true });
    try {
      const subscribe = createWebSocketTransport({ url: 'wss://example.test/graphql' });
      const seen = collect();
      subscribe(request(), { next: seen.next, error: seen.error, complete: seen.complete });
      expect(seen.errors).toHaveLength(1);
      expect(messageOf(seen.errors[0])).toContain('No global WebSocket');
      subscribe.dispose();
    } finally {
      if (descriptor === undefined) {
        Reflect.deleteProperty(globalThis, 'WebSocket');
      } else {
        Object.defineProperty(globalThis, 'WebSocket', descriptor);
      }
    }
  });
});
